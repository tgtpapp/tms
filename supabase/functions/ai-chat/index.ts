// Edge Function: proxy "Hỏi AI" an toàn cho giao diện TMS (trình duyệt & PWA).
// - Xác thực phiên đăng nhập người dùng TMS qua JWT (không mở công khai).
// - Chỉ sử dụng Gemini theo cấu hình riêng của nhà xe. Hai chế độ: "chat" (hỏi đáp màn hình, chỉ đọc) và "messenger" (soạn nháp trả lời
//   tin Messenger Fanpage từ giá vé / giờ chạy / hotline thật của nhà xe; nhân viên sửa trước khi gửi).
// - Chỉ dùng Gemini API Key riêng của đúng nhà xe, đọc từ Supabase Vault qua RPC service_role; KHÔNG gửi khóa về client.
// - Không fallback sang GEMINI_API_KEY / AI_PROVIDERS dùng chung khi tenant chưa kết nối hoặc Vault lỗi.
// - Chỉ đọc / trả lời tư vấn, không thay đổi dữ liệu trong database.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { AiProviderExecutionError, availableModels, isGeminiTextModel, type ChatEnv, runAiChat, validateChatBody, verifyGeminiKey } from '../_shared/ai_chat.ts';
import { loadMessengerFacts } from '../_shared/messenger_facts.ts';
import { detectAiAnalysisIntent, detectAiResources, hasAiResourcePermissions, loadAiBusinessContext } from '../_shared/ai_business_context.ts';
import { ReaderError } from '../_shared/doc_reader.ts';
import { canReadTenantGeminiStatus, intersectTenantApprovedModels, loadApprovedFreeModels, resolveTenantGeminiSecret } from '../_shared/tenant_ai.ts';
import { createWorkerAiFetch } from '../_shared/ai_e2e_provider.ts';
import { knowledgeContextText, knowledgeSourceLines, loadAiIntelligenceContext, loadAiKnowledgeContext, persistKnowledgeSources } from '../_shared/ai_phase_context.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });

// Giới hạn tần suất đơn giản trong bộ nhớ mỗi worker (20 lượt / phút / người dùng)
const WINDOW_MS = 60_000;
const MAX_PER_MIN = 20;
const hits = new Map<string, number[]>();
function allowUser(uid: string): boolean {
  const now = Date.now();
  const prev = (hits.get(uid) ?? []).filter((t) => now - t < WINDOW_MS);
  if (prev.length >= MAX_PER_MIN) {
    hits.set(uid, prev);
    return false;
  }
  prev.push(now);
  hits.set(uid, prev);
  if (hits.size > 500) {
    for (const [k, v] of hits) {
      if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k);
    }
  }
  return true;
}

function readEnv(): ChatEnv {
  const rawTimeout = Number(Deno.env.get('AI_TIMEOUT_MS') ?? 0) || 30_000;
  return {
    aiProviders: Deno.env.get('AI_PROVIDERS'),
    geminiApiKey: Deno.env.get('GEMINI_API_KEY'),
    geminiModel: Deno.env.get('GEMINI_MODEL'),
    geminiBaseUrl: Deno.env.get('GEMINI_BASE_URL'),
    timeoutMs: Math.max(15_000, Math.min(45_000, rawTimeout)),
  };
}

/** Đọc khóa Gemini riêng của nhà xe từ Vault; mọi lỗi hạ tầng đều fail-closed. */
async function tenantChatEnv(tenantId: string): Promise<ChatEnv | null> {
  const secret = await resolveTenantGeminiSecret(
    SERVICE_KEY,
    tenantId,
    async (id) => {
      const svc = createClient(SUPABASE_URL, SERVICE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      return await svc.rpc('svc_tenant_gemini_secret', { p_tenant: id });
    },
  );
  if (!secret) return null; // chỉ null khi tenant thực sự chưa có bản ghi kết nối.
  const platformApprovedFreeGeminiModels = await loadApprovedFreeModels(
    SERVICE_KEY,
    'gemini',
    'text',
    async (provider, capability) => {
      const svc = createClient(SUPABASE_URL, SERVICE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      return await svc.rpc('svc_platform_ai_approved_models', {
        p_provider: provider,
        p_capability: capability,
      });
    },
  );
  // Fallback phải đồng thời được Super Admin xác nhận ở cấp nền tảng
  // và nằm trong allowlist riêng của tenant. Không mở rộng chính sách tenant
  // chỉ vì một model khác đã được đánh dấu miễn phí toàn nền tảng.
  const tenantApprovedFreeGeminiModels = intersectTenantApprovedModels(
    platformApprovedFreeGeminiModels,
    secret.allowedModels,
  );
  const svc = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: policyRows, error: policyError } = await svc.rpc('svc_platform_ai_dispatch_policy', {
    p_capability: 'text',
  });
  const policy = !policyError && Array.isArray(policyRows)
    ? policyRows[0] as {
      primary_model_id?: unknown;
      fallback_model_ids?: unknown;
      allow_paid_fallback?: unknown;
      free_first?: unknown;
      max_attempts?: unknown;
      timeout_ms?: unknown;
    } | undefined
    : undefined;
  const tenantAllowed = new Set(secret.allowedModels);
  const dispatchModelOrder = [
    ...(typeof policy?.primary_model_id === 'string' ? [policy.primary_model_id] : []),
    ...(Array.isArray(policy?.fallback_model_ids)
      ? policy.fallback_model_ids.filter((model): model is string => typeof model === 'string')
      : []),
  ].filter((model) => isGeminiTextModel(model) && tenantAllowed.has(model));
  return {
    ...readEnv(),
    allowedGeminiModels: tenantApprovedFreeGeminiModels,
    aiProviders: null,
    geminiApiKey: secret.apiKey,
    geminiModel: secret.model,
    geminiBaseUrl: null,
    allowModelFallback: true,
    allowPaidFallback: policy?.allow_paid_fallback === true && dispatchModelOrder.length > 0,
    freeFirst: policy?.free_first !== false,
    dispatchModelOrder,
    dispatchPolicyConfigured: Boolean(policy),
    dispatchMaxAttempts: typeof policy?.max_attempts === 'number' ? policy.max_attempts : 3,
    dispatchTimeoutMs: typeof policy?.timeout_ms === 'number' ? policy.timeout_ms : 30_000,
    tenantKeyOnly: true,
  };
}

/** SA04: ghi nhật ký vận hành AI (chỉ provider/model/mã lỗi đã làm sạch). Best-effort:
 *  lỗi ghi log không bao giờ biến lượt AI thành công thành thất bại trước người dùng. */
async function recordAiOperation(entry: {
  tenantId: string | null;
  provider: string;
  modelId: string;
  status: 'success' | 'failed';
  latencyMs: number | null;
  fallbackCount: number;
  fallbackReason: string | null;
  errorCode: string | null;
}): Promise<void> {
  if (!SERVICE_KEY || !SUPABASE_URL) return;
  if (!['gemini', 'groq', 'cloudflare', 'mistral'].includes(entry.provider)) return;
  try {
    const svc = createClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    await svc.rpc('svc_platform_ai_operation_log', {
      p_tenant_id: entry.tenantId,
      p_provider: entry.provider,
      p_model_id: entry.modelId.slice(0, 120),
      p_capability: 'text',
      p_status: entry.status,
      p_latency_ms: entry.latencyMs,
      p_fallback_count: entry.fallbackCount,
      p_fallback_reason: entry.fallbackReason,
      p_error_code: entry.errorCode,
    });
  } catch {
    /* telemetry SA04 là best-effort; lỗi chính của AI đã được xử lý ở tầng trên */
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') {
    return json(405, { error: 'Chỉ nhận phương thức POST' });
  }
  try {
    const auth = req.headers.get('Authorization') ?? '';
    if (!auth.startsWith('Bearer ')) {
      throw new ReaderError(401, 'Vui lòng đăng nhập để sử dụng Hỏi AI');
    }

    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: uData, error: uErr } = await userClient.auth.getUser();
    if (uErr || !uData?.user) {
      throw new ReaderError(
        401,
        'Phiên đăng nhập không hợp lệ hoặc đã hết hạn',
      );
    }

    const { data: permissionRows, error: permErr } = await userClient.rpc(
      'my_permissions',
    );
    if (permErr || !Array.isArray(permissionRows)) {
      throw new ReaderError(403, 'Tài khoản chưa có quyền truy cập hệ thống');
    }
    // Chỉ mở truy vấn tổng hợp toàn nhà xe khi quyền có phạm vi tenant.
    // Quyền branch/office không được nâng thành quyền xem toàn nhà xe qua AI.
    const permissionCodes = permissionRows
      .map((row: { permission_code?: unknown }) => String(row?.permission_code ?? ''))
      .filter(Boolean);
    // Quyền dùng trợ lý có thể được cấp theo bất kỳ phạm vi; đọc dữ liệu/phân tích
    // bắt buộc quyền tenant và vẫn phải có quyền xem module tương ứng.
    const permissions = permissionRows
      .filter((row: { scope_type?: unknown }) => row?.scope_type === 'tenant')
      .map((row: { permission_code?: unknown }) => String(row?.permission_code ?? ''))
      .filter(Boolean);

    const body = await req.json().catch(() => null) as
      | Record<string, unknown>
      | null;

    // Xác minh khóa mới không phụ thuộc khóa tenant hiện tại (có thể đang chưa kết nối).
    // Chỉ người có quyền sửa cấu hình nhà xe; khóa không được ghi log, không trả lại trong phản hồi.
    if (body && body.action === 'verify_key') {
      const key = typeof body.apiKey === 'string' ? body.apiKey : '';
      const model = typeof body.model === 'string' ? body.model : 'gemini-3.8-flash';
      const verified = await verifyGeminiKey(key, model, {
        hasSettingsEdit: permissions.includes('settings.edit'),
        rateAllowed: allowUser(uData.user.id),
      });
      return json(200, verified);
    }

    // Trạng thái kết nối chỉ dành cho người được dùng AI hoặc sửa cấu hình của nhà xe.
    // Không đọc secret Vault cho tài khoản không có quyền truy cập.
    if (body && body.action === 'status') {
      if (!canReadTenantGeminiStatus(permissionCodes, permissions)) {
        throw new ReaderError(
          403,
          'Tài khoản chưa được cấp quyền xem trạng thái Gemini.',
        );
      }
    } else if (!permissionCodes.includes('ai.use')) {
      throw new ReaderError(
        403,
        'Tài khoản chưa được cấp quyền Sử dụng Hỏi AI. Vui lòng liên hệ quản trị viên.',
      );
    }

    const { data: tenantIdRow, error: tenantIdError } = await userClient.rpc(
      'my_tenant_id',
    );
    if (tenantIdError) {
      throw new ReaderError(
        503,
        'Không xác định được nhà xe để sử dụng Gemini riêng.',
      );
    }
    const tenantId = typeof tenantIdRow === 'string' ? tenantIdRow.trim() : '';
    if (!tenantId) {
      throw new ReaderError(503, 'Tài khoản chưa được gắn với nhà xe hợp lệ.');
    }
    const tenantEnv = await tenantChatEnv(tenantId);
    // Tuyệt đối không đọc GEMINI_API_KEY / AI_PROVIDERS dùng chung trong luồng tenant.
    const env: ChatEnv = tenantEnv ?? { tenantKeyOnly: true };

    if (body && body.action === 'status') {
      let runtime: Record<string, unknown> | null = null;
      let runtimeUpdatedAt: string | null = null;
      if (tenantEnv && SERVICE_KEY) {
        try {
          const svc = createClient(SUPABASE_URL, SERVICE_KEY, {
            auth: { persistSession: false, autoRefreshToken: false },
          });
          const { data: latest } = await svc.from('ai_activity_log')
            .select('message,created_at')
            .eq('tenant_id', tenantId)
            .like('message', 'AI_RUNTIME_OK %')
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (latest && typeof latest.message === 'string') {
            try {
              const parsed = JSON.parse(
                latest.message.slice('AI_RUNTIME_OK '.length),
              ) as Record<string, unknown>;
              if (
                typeof parsed.model === 'string' &&
                typeof parsed.provider === 'string'
              ) runtime = parsed;
              runtimeUpdatedAt = typeof latest.created_at === 'string' ? latest.created_at : null;
            } catch { /* old or malformed event: report no runtime value */ }
          }
        } catch {
          /* status must still show tenant connection if runtime telemetry is temporarily unavailable */
        }
      }
      return json(200, {
        available: availableModels(env),
        enabled: permissionCodes.includes('ai.use'),
        tenantKey: !!tenantEnv,
        runtime,
        runtimeUpdatedAt,
      });
    }
    if (!tenantEnv) {
      throw new ReaderError(
        503,
        'Nhà xe chưa kết nối Gemini API Key riêng. Vui lòng vào Cấu hình → AI & Sáng tạo để kết nối.',
      );
    }

    if (!allowUser(uData.user.id)) {
      throw new ReaderError(
        429,
        'Bạn gửi hơi nhanh, vui lòng chờ khoảng 1 phút rồi thử lại.',
      );
    }

    const input = validateChatBody(body);
    let knowledgeSources: Awaited<
      ReturnType<typeof loadAiKnowledgeContext>
    >['sources'] = [];
    // Hỏi AI chỉ truy vấn dữ liệu bằng JWT người dùng; RLS và quyền module vẫn có hiệu lực.
    // Quyền ai.data.view / ai.analyze phải có ở phạm vi toàn nhà xe; không nâng quyền chi nhánh/phòng vé.
    if (input.mode !== 'messenger') {
      const resources = detectAiResources(input.message);
      const analysisIntent = detectAiAnalysisIntent(input.message);
      const historyText = (input.history ?? []).map((turn) => turn.text).join(
        '\n',
      );
      const historyHasRestrictedData = detectAiResources(historyText).length > 0 &&
        (!permissions.includes('ai.data.view') ||
          !hasAiResourcePermissions(historyText, permissions));
      const historyHasRestrictedAnalysis = detectAiResources(historyText).length > 0 &&
        detectAiAnalysisIntent(historyText) &&
        !permissions.includes('ai.analyze');
      // Không cho phép dùng câu trả lời cũ trong lịch sử để vượt quyền vừa bị thu hồi.
      if (historyHasRestrictedData || historyHasRestrictedAnalysis) {
        input.history = [];
      }

      const knowledge = await loadAiKnowledgeContext(
        userClient,
        input.message,
        permissionCodes,
      );
      knowledgeSources = await persistKnowledgeSources(
        userClient,
        knowledge.sources,
      );
      const knowledgeText = knowledge.sources.length ? (knowledgeSources.length ? knowledgeContextText(knowledgeSources) : 'Kho tri thức: không xác minh được nguồn hiện hành; không bịa hoặc trích dẫn.') : knowledge.text;

      if (
        resources.length && analysisIntent &&
        !permissions.includes('ai.analyze')
      ) {
        input.history = [];
        input.trustedData = 'Người dùng chưa được cấp quyền Phân tích dữ liệu qua AI. Không thực hiện phân tích, so sánh, dự báo hoặc tổng hợp dữ liệu nghiệp vụ; hướng dẫn liên hệ quản trị viên.';
      } else if (resources.length && !permissions.includes('ai.data.view')) {
        input.history = [];
        input.trustedData = 'Người dùng chưa được cấp quyền Tra cứu dữ liệu nhà xe qua AI. Không truy vấn, suy đoán hoặc tiết lộ dữ liệu nghiệp vụ; hướng dẫn liên hệ quản trị viên.';
      } else {
        const [business, intelligence] = await Promise.all([
          loadAiBusinessContext(userClient, input.message, permissions),
          loadAiIntelligenceContext(userClient, input.message, permissions),
        ]);
        input.trustedData = [business, intelligence].filter(Boolean).join(
          '\n\n',
        );
      }
      input.trustedData = [input.trustedData, knowledgeText].filter(Boolean)
        .join('\n\n');
    }
    // Chế độ Messenger hiện hữu: máy chủ tự nạp dữ liệu thật của nhà xe (trình duyệt không được gửi facts)
    if (input.mode === 'messenger' && SERVICE_KEY && tenantId) {
      const svc = createClient(SUPABASE_URL, SERVICE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      input.facts = await loadMessengerFacts(svc, tenantId);
    }
    let result: Awaited<ReturnType<typeof runAiChat>>;
    const aiStartedAt = Date.now();
    try {
      result = await runAiChat(
        input,
        env,
        createWorkerAiFetch(
          Deno.env.get('TMS_AI_E2E_DETERMINISTIC_PROVIDER'),
          SUPABASE_URL,
        ),
      );
    } catch (error) {
      if (error instanceof AiProviderExecutionError && SERVICE_KEY) {
        try {
          const svc = createClient(SUPABASE_URL, SERVICE_KEY, {
            auth: { persistSession: false, autoRefreshToken: false },
          });
          await svc.from('ai_activity_log').insert({
            tenant_id: tenantId,
            level: 'loi',
            message: `AI_RUNTIME_FAILURE ${JSON.stringify(error.telemetry)}`
              .slice(0, 4000),
            actor_id: uData.user.id,
          });
        } catch {
          /* append-only telemetry is best-effort; preserve the original provider error */
        }
        await recordAiOperation({
          tenantId: tenantId ?? null,
          provider: error.telemetry.provider,
          modelId: error.telemetry.attemptedModels[0] ?? error.telemetry.configuredModel,
          status: 'failed',
          latencyMs: Date.now() - aiStartedAt,
          fallbackCount: error.telemetry.fallbackAttempts,
          fallbackReason: error.telemetry.fallbackReason,
          errorCode: error.telemetry.fallbackReason,
        });
      }
      throw error;
    }
    if (knowledgeSources.length) {
      result.reply += knowledgeSourceLines(knowledgeSources);
    }
    // Best-effort tenant-scoped runtime audit: no prompts, content, keys or provider response bodies.
    // Logging failure must not turn a successful answer into a failed user request.
    try {
      const svc = createClient(SUPABASE_URL, SERVICE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const runtimeEvent = {
        provider: result.provider,
        model: result.model,
        configuredModel: result.configuredModel,
        fallbackAttempts: result.fallbackAttempts,
        fallbackReason: result.fallbackReason,
      };
      await svc.from('ai_activity_log').insert({
        tenant_id: tenantId,
        level: result.fallbackAttempts > 0 ? 'canh_bao' : 'info',
        message: `AI_RUNTIME_OK ${JSON.stringify(runtimeEvent)}`.slice(0, 4000),
        actor_id: uData.user.id,
      });
    } catch {
      // Fail closed only for the AI operation itself; append-only telemetry is best-effort.
    }
    await recordAiOperation({
      tenantId: tenantId ?? null,
      provider: result.provider,
      modelId: result.model,
      status: 'success',
      latencyMs: Date.now() - aiStartedAt,
      fallbackCount: result.fallbackAttempts,
      fallbackReason: result.fallbackReason,
      errorCode: null,
    });
    return json(200, result);
  } catch (e) {
    const status = e instanceof ReaderError ? e.status : 500;
    const message = e instanceof Error ? e.message : 'Lỗi máy chủ khi gọi AI';
    return json(status, { error: message });
  }
});
