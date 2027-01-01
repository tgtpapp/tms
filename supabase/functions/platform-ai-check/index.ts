// Edge Function: kiểm tra kết nối AI của MỘT nhà xe (chỉ Super Admin gọi).
// - Không bao giờ trả khóa API về trình duyệt, không ghi khóa vào log.
// - Dùng đúng cấu hình cấp phát của nhà xe (svc_tenant_ai_runtime_config): nếu runtime đang
//   bị chặn (thu hồi / hết hạn mức / provider tắt) thì báo 'degraded' kèm nguyên nhân,
//   KHÔNG gọi Google và KHÔNG ghi nhận lượt sử dụng.
// - Khi runtime hợp lệ: gọi GET models/{model} bằng khóa của chính nhà xe (không sinh nội dung,
//   không phát sinh chi phí) để xác nhận khóa + model dùng được thật.
// - Ghi lịch sử kiểm tra qua RPC platform_ai_check_record (bắt buộc Super Admin ở database).
// Triển khai: supabase functions deploy platform-ai-check
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const GEMINI_HOST = 'https://generativelanguage.googleapis.com';
const TIMEOUT_MS = 15_000;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

type CheckStatus = 'ok' | 'degraded' | 'down';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });

interface RuntimeRow {
  api_key?: string | null;
  provider?: string | null;
  configured_model?: string | null;
  blocked?: boolean | null;
  block_reason?: string | null;
}

const BLOCK_MESSAGE: Record<string, string> = {
  policy_disabled: 'Nhà xe đang bị thu hồi quyền dùng AI (chính sách tắt).',
  capability_not_allocated: 'Nhà xe chưa được cấp model cho năng lực này.',
  quota_exceeded: 'Nhà xe đã dùng hết hạn mức tháng này.',
  provider_disabled: 'Nhà cung cấp đang tắt trên nền tảng.',
};

async function callerIsPlatformAdmin(userClient: SupabaseClient): Promise<void> {
  const { data, error } = await userClient.rpc('my_account_context').single();
  if (error || !data) throw new Error('Phiên đăng nhập không hợp lệ');
  const ctx = data as { user_id: string | null; is_platform_admin: boolean };
  if (!ctx.user_id) throw new Error('Phiên đăng nhập không hợp lệ');
  if (!ctx.is_platform_admin) throw new Error('Chỉ Super Admin');
}

interface ProbeResult {
  status: CheckStatus;
  httpStatus: number | null;
  latencyMs: number;
  message: string;
}

async function probeGemini(apiKey: string, model: string): Promise<ProbeResult> {
  const started = Date.now();
  const timer = new AbortController();
  const timeout = setTimeout(() => timer.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${GEMINI_HOST}/v1beta/models/${encodeURIComponent(model)}`, {
      method: 'GET',
      headers: { 'x-goog-api-key': apiKey },
      signal: timer.signal,
    });
    const latencyMs = Date.now() - started;
    const raw = await res.text().catch(() => '');
    let detail = '';
    try {
      detail = (JSON.parse(raw) as { error?: { message?: string } }).error?.message ?? '';
    } catch {
      detail = '';
    }
    const short = detail.slice(0, 200);
    if (res.ok) {
      return { status: 'ok', httpStatus: res.status, latencyMs, message: 'Khóa và model dùng được.' };
    }
    if (res.status === 429) {
      return {
        status: 'degraded',
        httpStatus: res.status,
        latencyMs,
        message: short ? `Hết hạn mức (429): ${short}` : 'Hết hạn mức của Google (429).',
      };
    }
    if (res.status === 401 || res.status === 403) {
      return {
        status: 'down',
        httpStatus: res.status,
        latencyMs,
        message: short ? `Khóa bị từ chối (${res.status}): ${short}` : `Khóa API bị từ chối (${res.status}).`,
      };
    }
    if (res.status === 404) {
      return {
        status: 'down',
        httpStatus: res.status,
        latencyMs,
        message: `Khóa không truy cập được model "${model}" (404).`,
      };
    }
    return {
      status: 'down',
      httpStatus: res.status,
      latencyMs,
      message: short ? `Google trả lỗi ${res.status}: ${short}` : `Google trả lỗi ${res.status}.`,
    };
  } catch (e) {
    const latencyMs = Date.now() - started;
    const aborted = e instanceof Error && e.name === 'AbortError';
    return {
      status: 'down',
      httpStatus: null,
      latencyMs,
      message: aborted ? 'Quá thời gian kết nối tới Google.' : 'Không kết nối được tới Google.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return json(204, {});
  if (req.method !== 'POST') return json(405, { error: 'Chỉ cho phép POST' });
  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) return json(500, { error: 'Thiếu cấu hình máy chủ' });

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return json(401, { error: 'Chưa đăng nhập' });

  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  try {
    await callerIsPlatformAdmin(userClient);
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Không có quyền';
    return json(message === 'Chỉ Super Admin' ? 403 : 401, { error: message });
  }

  const body = await req.json().catch(() => null) as
    | { tenant_id?: string; capability?: string }
    | null;
  const tenantId = (body?.tenant_id ?? '').trim();
  const capability = (body?.capability ?? 'text').trim();
  if (!/^[0-9a-f-]{36}$/i.test(tenantId)) return json(400, { error: 'Thiếu nhà xe cần kiểm tra' });
  if (!['text', 'image', 'audio', 'embedding'].includes(capability)) {
    return json(400, { error: 'Năng lực không hợp lệ' });
  }

  const service = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await service.rpc('svc_tenant_ai_runtime_config', {
    p_tenant: tenantId,
    p_capability: capability,
  });
  if (error) return json(500, { error: error.message });
  const row = (Array.isArray(data) ? data[0] : data) as RuntimeRow | null;
  if (!row) return json(404, { error: 'Không đọc được cấu hình AI của nhà xe' });

  const provider = (row.provider ?? 'gemini').trim() || 'gemini';
  const model = (row.configured_model ?? '').trim();

  let result: ProbeResult;
  if (row.blocked === true || !row.api_key || !model) {
    const reason = (row.block_reason ?? '').trim();
    result = {
      status: 'degraded',
      httpStatus: null,
      latencyMs: 0,
      message: BLOCK_MESSAGE[reason] ?? 'Nhà xe chưa có cấu hình AI khả dụng.',
    };
  } else if (provider !== 'gemini') {
    result = {
      status: 'degraded',
      httpStatus: null,
      latencyMs: 0,
      message: 'Nền tảng chưa có bộ kiểm tra cho nhà cung cấp này.',
    };
  } else {
    result = await probeGemini(row.api_key.trim(), model);
  }

  const { error: recordError } = await userClient.rpc('platform_ai_check_record', {
    p_scope: 'tenant_key',
    p_provider: provider,
    p_model_id: model || null,
    p_tenant_id: tenantId,
    p_status: result.status,
    p_latency_ms: result.latencyMs,
    p_http_status: result.httpStatus,
    p_message: result.message,
  });

  return json(200, {
    status: result.status,
    provider,
    model: model || null,
    capability,
    latency_ms: result.latencyMs,
    http_status: result.httpStatus,
    message: result.message,
    recorded: !recordError,
    recorded_error: recordError?.message ?? null,
  });
}

export default async (req: Request): Promise<Response> => handle(req);
