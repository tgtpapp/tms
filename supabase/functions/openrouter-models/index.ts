// Super Admin: đồng bộ danh sách model OpenRouter + kiểm tra giá/trạng thái miễn phí.
// - GET /api/v1/models là endpoint công khai (không tính phí, không cần key).
// - Chỉ chọn model có pricing.prompt = 0 và pricing.completion = 0 (miễn phí thực tế).
//   Nếu không xác minh được giá → không tự động sử dụng (trở về chưa xác minh).
// - Ưu tiên model có hậu tố `:free` và nhóm `openrouter/free`.
// - Không nạp tiền, không chuyển sang model trả phí, không retry vô hạn.
// - Không ghi prompt/dữ liệu nhà xe vào log.

const OPENROUTER_API = 'https://openrouter.ai/api/v1';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

interface OpenRouterModel {
  id: string;
  name: string;
  description?: string;
  context_length?: number;
  pricing?: { prompt?: string; completion?: string };
  supported_endpoint_types?: string[];
}

function isFreePrice(prompt: unknown, completion: unknown): boolean {
  // Giá bằng 0 → miễn phí. Giá null/undefined → không xác minh → không tự động dùng.
  const p = Number(prompt);
  const c = Number(completion);
  return Number.isFinite(p) && Number.isFinite(c) && p === 0 && c === 0;
}

function classifyModel(m: OpenRouterModel): {
  free: boolean; freeReason: string; supportedModalities: string[];
} {
  const isFreeSuffix = m.id.endsWith(':free') || m.id.startsWith('openrouter/free');
  const free = isFreePrice(m.pricing?.prompt, m.pricing?.completion);
  let freeReason: string;
  if (free && isFreeSuffix) freeReason = 'miễn phí (hậu tố :free + giá bằng 0)';
  else if (free) freeReason = 'miễn phí (giá input/output bằng 0)';
  else if (!Number.isFinite(Number(m.pricing?.prompt))) freeReason = 'chưa xác minh (không có giá)';
  else freeReason = 'trả phí (giá > 0)';

  // Modality: OpenRouter không có field modality rõ ràng; suy từ name/description.
  const modalities: string[] = [];
  const text = `${m.id} ${m.name ?? ''} ${m.description ?? ''}`.toLowerCase();
  if (/vision|image|multimodal/.test(text)) modalities.push('vision');
  if (!/vision|image/.test(text) || modalities.includes('vision')) modalities.push('text');
  return { free, freeReason, supportedModalities: modalities };
}

async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return json(204, {});
  if (req.method !== 'POST') return json(405, { error: 'Chỉ cho phép POST' });

  try {
    // Kiểm tra Super Admin qua RPC my_account_context.
    const authHeader = req.headers.get('Authorization') ?? '';
    if (!authHeader.startsWith('Bearer ')) return json(401, { error: 'Chưa đăng nhập' });

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    if (!supabaseUrl || !anonKey) return json(500, { error: 'Thiếu cấu hình máy chủ' });

    // Kiểm tra quyền thông qua RPC (không dùng service role).
    const { createClient } = await import('npm:@supabase/supabase-js@2.45.4');
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const ctx = await userClient.rpc('my_account_context').single();
    if (ctx.error || !(ctx.data as { is_platform_admin?: boolean })?.is_platform_admin) {
      return json(403, { error: 'Chỉ Super Admin' });
    }

    // Đồng bộ danh sách model (endpoint công khai, không tính phí).
    const res = await fetch(`${OPENROUTER_API}/models`, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      return json(502, { error: `OpenRouter trả mã ${res.status}`, synced: false });
    }
    const data = (await res.json()) as { data?: OpenRouterModel[] };
    const models = Array.isArray(data.data) ? data.data : [];

    const freeModels = models
      .filter((m) => classifyModel(m).free)
      .map((m) => {
        const c = classifyModel(m);
        return {
          id: m.id,
          name: m.name ?? m.id,
          free: c.free,
          freeReason: c.freeReason,
          context_length: m.context_length ?? null,
          supported_modalities: c.supportedModalities,
        };
      })
      // Ưu tiên :free suffix và openrouter/free.
      .sort((a, b) => {
        const score = (s: string) =>
          (s.endsWith(':free') || s.startsWith('openrouter/free') ? 0 : 1);
        return score(a.id) - score(b.id);
      });

    // Lưu vào metadata (thông tin công khai, không phải secret).
    return json(200, {
      ok: true,
      total: models.length,
      free_count: freeModels.length,
      free_models: freeModels,
      note: 'Chỉ tự động chọn model có giá input/output bằng 0; không xác minh được giá thì không dùng.',
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Không ghi payload/prompt; chỉ lỗi kỹ thuật tổng hợp.
    return json(500, { error: 'Không đồng bộ được danh sách model OpenRouter', detail: msg.slice(0, 200) });
  }
}

Deno.serve({ port: 54321 }, async (req: Request) => {
  try {
    return await handle(req);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return json(500, { error: 'Lỗi máy chủ', detail: msg.slice(0, 200) });
  }
});
