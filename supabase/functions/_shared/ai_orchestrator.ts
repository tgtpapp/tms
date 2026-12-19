// AI Orchestrator: điều phối provider/model AI theo chính sách (Mục 17, 20, PHẦN V.9).
// - Hỗ trợ Gemini (primary) + OpenRouter (fallback miễn phí). Provider hiện có
//   (Groq/Cloudflare AI/Mistral) được giữ nguyên; OpenRouter là bổ sung, không thay thế.
// - Chỉ dùng provider/model được phép cho đúng tenant; không dùng key tenant khác.
// - Khi Gemini quota/rate-limit → thử model Gemini miễn phí tiếp theo → mở
//   OpenRouter chỉ với model có giá input/output = 0.
// - Không chuyển sang model trả phí; không retry vô hạn; có circuit breaker.
// - Trả lại model thực tế đang dùng để AI Command Center hiển thị đúng.

export type ProviderKind = 'gemini' | 'openrouter';

export interface OrchestratorConfig {
  /** Provider được phép cho tenant (giấu bí mật ở phía máy chủ). */
  allowedProviders: ProviderKind[];
  /** Key/model riêng của tenant (do EF đọc từ Vault; không từ client). */
  tenantSecrets?: Record<string, { apiKey: string; model?: string }>;
  /** Fallback: Gemini model miễn phí theo thứ tự ưu tiên. */
  geminiFallbackModels: string[];
  /** OpenRouter chỉ dùng model free (đã xác minh giá = 0). */
  openrouterFreeModels: string[];
  timeoutMs: number;
  maxRetries: number;
}

export interface OrchestratorResult {
  reply: string;
  /** Model thực tế đang dùng (AI Command Center hiển thị chính xác). */
  model: string;
  provider: ProviderKind;
  /** Trạng thái fallback (none/gemini_fallback/openrouter_fallback/all_unavailable). */
  fallbackState: 'none' | 'gemini_fallback' | 'openrouter_fallback' | 'all_unavailable';
}

export class OrchestratorError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

/** Circuit breaker theo provider: tạm khóa sau khi lỗi quota/rate-limit. */
const breakers = new Map<string, { open: boolean; resetAt: number }>();
const BREAKER_COOLDOWN_MS = 60_000;

function breakerOpen(key: string): boolean {
  const b = breakers.get(key);
  if (!b) return false;
  if (b.open && Date.now() < b.resetAt) return true;
  if (b.open && Date.now() >= b.resetAt) { breakers.delete(key); return false; }
  return false;
}

function breakerTrip(key: string): void {
  breakers.set(key, { open: true, resetAt: Date.now() + BREAKER_COOLDOWN_MS });
}

function isQuotaOrRateLimit(status: number, text: string): boolean {
  if (status === 429) return true;
  if (status === 403) return /quota|rate|limit/i.test(text);
  return false;
}

/** Gọi Gemini generateContent. Throw khi quota/rate-limit/lỗi. */
async function callGemini(
  apiKey: string, model: string, prompt: string, timeoutMs: number, fetchFn: FetchFn,
): Promise<{ text: string; status: number }> {
  const res = await fetchFn(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }] }),
      signal: AbortSignal.timeout(timeoutMs),
    },
  );
  const body = await res.text();
  return { text: body, status: res.status };
}

/** Gọi OpenRouter chat completions (chỉ model free đã xác minh). */
async function callOpenRouter(
  apiKey: string, model: string, prompt: string, timeoutMs: number, fetchFn: FetchFn,
): Promise<{ text: string; status: number }> {
  const res = await fetchFn(
    `https://openrouter.ai/api/v1/chat/completions`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'HTTP-Referer': 'https://tms.local',
        'X-Title': 'TMS AI',
      },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }] }),
      signal: AbortSignal.timeout(timeoutMs),
    },
  );
  const body = await res.text();
  return { text: body, status: res.status };
}

export type FetchFn = (input: string, init: RequestInit) => Promise<Response>;

function extractGeminiText(raw: string): string {
  try {
    const j = JSON.parse(raw);
    return j?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  } catch { return ''; }
}

function extractOpenRouterText(raw: string): string {
  try {
    const j = JSON.parse(raw);
    return j?.choices?.[0]?.message?.content ?? '';
  } catch { return ''; }
}

/**
 * Orchestrator dispatch: thử Gemini tenant → Gemini fallback → OpenRouter free.
 * Không retry vô hạn; không chuyển model trả phí; không dùng key tenant khác.
 */
export async function orchestrate(
  config: OrchestratorConfig,
  prompt: string,
  fetchFn: FetchFn = (u, i) => fetch(u, i),
): Promise<OrchestratorResult> {
  if (config.allowedProviders.length === 0) {
    throw new OrchestratorError('Tenant chưa được cấp provider AI', 403);
  }

  const geminiSecret = config.tenantSecrets?.gemini;
  const geminiModels = [
    geminiSecret?.model,
    ...config.geminiFallbackModels,
  ].filter((m): m is string => typeof m === 'string' && m.length > 0);

  // 1. Gemini (primary + fallback miễn phí).
  if (config.allowedProviders.includes('gemini') && geminiSecret?.apiKey) {
    for (const model of geminiModels) {
      if (breakerOpen(`gemini:${model}`)) continue;
      let attempt = 0;
      while (attempt < config.maxRetries) {
        try {
          const r = await callGemini(geminiSecret.apiKey, model, prompt, config.timeoutMs, fetchFn);
          if (r.status === 200) {
            const text = extractGeminiText(r.text);
            if (text) {
              return { reply: text, model, provider: 'gemini',
                fallbackState: model === geminiSecret.model ? 'none' : 'gemini_fallback' };
            }
          }
          if (isQuotaOrRateLimit(r.status, r.text)) {
            breakerTrip(`gemini:${model}`);
            break; // chuyển model kế tiếp
          }
          // Lỗi khác: không fallback sai (auth/config/business) → báo đúng nguyên nhân.
          throw new OrchestratorError(
            `Gemini ${model} trả lỗi ${r.status}`, r.status >= 500 ? 502 : r.status,
          );
        } catch (err) {
          if (err instanceof OrchestratorError) throw err;
          // network/timeout: retry có giới hạn.
          attempt++;
        }
      }
    }
  }

  // 2. OpenRouter: chỉ model free có giá = 0 (đã xác minh).
  if (config.allowedProviders.includes('openrouter')) {
    const orSecret = config.tenantSecrets?.openrouter;
    if (orSecret?.apiKey && config.openrouterFreeModels.length > 0) {
      for (const model of config.openrouterFreeModels) {
        if (breakerOpen(`openrouter:${model}`)) continue;
        try {
          const r = await callOpenRouter(orSecret.apiKey, model, prompt, config.timeoutMs, fetchFn);
          if (r.status === 200) {
            const text = extractOpenRouterText(r.text);
            if (text) {
              return { reply: text, model, provider: 'openrouter',
                fallbackState: 'openrouter_fallback' };
            }
          }
          if (isQuotaOrRateLimit(r.status, r.text)) {
            breakerTrip(`openrouter:${model}`);
            continue;
          }
          throw new OrchestratorError(
            `OpenRouter ${model} trả lỗi ${r.status}`, r.status >= 500 ? 502 : r.status,
          );
        } catch (err) {
          if (err instanceof OrchestratorError) throw err;
        }
      }
    }
  }

  // 3. Tất cả provider miễn phí không khả dụng → dừng an toàn, báo rõ.
  return {
    reply: '',
    model: '',
    provider: 'gemini',
    fallbackState: 'all_unavailable',
  };
}
