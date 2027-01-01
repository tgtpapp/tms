// Edge Function: cấp ephemeral token cho phiên Gemini Live của Trợ lý AI Đa phương thức.
// - Xác thực phiên đăng nhập TMS qua JWT (không mở công khai); giới hạn tần suất mỗi người dùng.
// - Khóa Gemini đọc từ Vault của TĐÚNG nhà xe (fail-closed, không dùng khóa dùng chung).
// - KHÓA cấu hình phiên (model, system instruction, danh sách công cụ) trong token qua
//   bidiGenerateContentSetup: trình browser không thể tự tiêm tool/system prompt lạ.
// - Trả về token + setup để trình duyệt mở WebSocket BidiGenerateContentConstrained.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { ReaderError } from '../_shared/doc_reader.ts';
import {
  buildLiveSetup,
  buildLiveSystemInstruction,
  LIVE_MODEL_DEFAULT,
  liveSetupProblems,
  liveToolDeclarations,
  normalizeLiveVoice,
  type LivePermissions,
} from '../_shared/ai_live.ts';
import { finalizeTenantAiQuota, reserveTenantAiQuota, resolveTenantAiRuntime, TenantAiPolicyError } from '../_shared/tenant_ai.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });

// Giới hạn tần suất: 8 lượt sinh token / phút / người dùng (mỗi lượt kết nối lại chỉ xin token mới).
const WINDOW_MS = 60_000;
const MAX_PER_MIN = 8;
const hits = new Map<string, number[]>();
function allowUser(uid: string): boolean {
  const now = Date.now();
  const prev = (hits.get(uid) ?? []).filter((t) => now - t < WINDOW_MS);
  if (prev.length >= MAX_PER_MIN) return false;
  prev.push(now);
  hits.set(uid, prev);
  if (hits.size > 500) for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k);
  return true;
}

function isoIn(ms: number): string {
  return new Date(Date.now() + ms).toISOString();
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    if (req.method !== 'POST') throw new ReaderError(405, 'Chỉ hỗ trợ POST.');
    const auth = req.headers.get('Authorization') ?? '';
    if (!auth.startsWith('Bearer ')) throw new ReaderError(401, 'Vui lòng đăng nhập để dùng Trợ lý giọng nói');

    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: uData, error: uErr } = await userClient.auth.getUser();
    if (uErr || !uData.user) throw new ReaderError(401, 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại');

    const { data: permissionRows, error: permErr } = await userClient.rpc('my_permissions');
    if (permErr || !Array.isArray(permissionRows)) throw new ReaderError(403, 'Tài khoản chưa có quyền truy cập hệ thống');
    const codes = permissionRows.map((row: { permission_code?: unknown }) => String(row?.permission_code ?? ''));
    if (!codes.includes('ai.use')) throw new ReaderError(403, 'Tài khoản chưa được cấp quyền Sử dụng AI. Vui lòng liên hệ quản trị viên.');
    const perm: LivePermissions = {
      data: codes.includes('ai.data.view'),
      sell: codes.includes('ticket.sell'),
      tripEdit: codes.includes('trip.edit'),
    };

    const { data: tenantIdRow, error: tenantIdError } = await userClient.rpc('my_tenant_id');
    if (tenantIdError) throw new ReaderError(503, 'Không xác định được nhà xe để dùng Trợ lý giọng nói.');
    const tenantId = typeof tenantIdRow === 'string' ? tenantIdRow.trim() : '';
    if (!tenantId) throw new ReaderError(503, 'Tài khoản chưa gắn với nhà xe hợp lệ.');

    // Công tắc bật/tắt Trợ lý của nhà xe (Cấu hình → AI & Sáng tạo):
    // tắt = không cấp token, không mở được phiên — quyết định tại máy chủ, không phụ thuộc giao diện.
    const { data: swRow } = await userClient.from('tenant_settings').select('value').eq('key', 'ai.tro_ly_da_phuong_thuc').maybeSingle();
    if (swRow && (swRow as { value?: unknown }).value === false) {
      throw new ReaderError(403, 'Trợ lý AI Đa phương thức đang tắt trong Cấu hình nhà xe. Bạn liên hệ quản trị viên để bật lại.');
    }

    const svc = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    // Cấu hình cấp phát AI của đúng nhà xe (Super Admin gán) — không dùng model mặc định
    // ngoài danh sách được cấp, không dùng khóa dùng chung.
    let runtime: Awaited<ReturnType<typeof resolveTenantAiRuntime>>;
    try {
      runtime = await resolveTenantAiRuntime(SERVICE_KEY, tenantId, 'audio', async (id, capability) =>
        await svc.rpc('svc_tenant_ai_runtime_config', { p_tenant: id, p_capability: capability }));
    } catch (error) {
      if (error instanceof TenantAiPolicyError) throw new ReaderError(error.status, error.message);
      throw error;
    }

    if (!allowUser(uData.user.id)) throw new ReaderError(429, 'Bạn mở trợ lý hơi nhiều lần, vui lòng chờ khoảng 1 phút rồi thử lại.');

    const body = (await req.json().catch(() => ({}))) as { screen?: unknown; day?: unknown };
    const screen = typeof body.screen === 'string' && body.screen.trim() ? body.screen.trim().slice(0, 120) : 'Không rõ';
    const day = typeof body.day === 'string' && body.day.trim() ? body.day.trim().slice(0, 40) : new Date().toLocaleDateString('vi-VN');

    // Tên nhà xe đọc qua RLS (mỗi người dùng chỉ thấy nhà xe của mình).
    const { data: tenantRow } = await userClient.from('tenants').select('name').maybeSingle();
    const tenantName = String((tenantRow as { name?: unknown } | null)?.name ?? '').trim() || 'nhà xe';
    const metaName = String((uData.user.user_metadata as Record<string, unknown> | undefined)?.full_name ?? '').trim();

    // Model Live phải do Super Admin cấp cho đúng nhà xe; env chỉ là giá trị dự phòng
    // khi bản ghi cấp phát chưa ghi model cụ thể.
    const model = runtime.configuredModel.trim() || (Deno.env.get('GEMINI_LIVE_MODEL') ?? '').trim() || LIVE_MODEL_DEFAULT;
    if (!/-live\b/i.test(model)) {
      throw new ReaderError(503, 'Model âm thanh được cấp cho nhà xe không phải model Gemini Live. Vui lòng liên hệ quản trị nền tảng.');
    }
    const voice = normalizeLiveVoice(Deno.env.get('GEMINI_LIVE_VOICE'));
    const setup = buildLiveSetup({
      model,
      voice,
      systemInstruction: buildLiveSystemInstruction({
        tenantName,
        userName: metaName || uData.user.phone || 'người dùng',
        screen,
        day,
        perm,
      }),
      tools: liveToolDeclarations(perm),
    });
    // Chốt chặn cuối trước khi gửi Google: setup phải đúng cấu trúc proto (voice_config chỉ
    // MỘT trường, thống nhất camelCase). Sai cấu trúc thì ghi log rõ để sửa ngay, thay vì để
    // auth_tokens trả về thông báo "(oneof) … Cannot set 'voice'" khó lần ra nguồn.
    const setupProblems = liveSetupProblems(setup);
    if (setupProblems.length) {
      console.error('[gemini-live-token] cấu hình phiên sai cấu trúc:', setupProblems.join(' | '));
    }

    // Reserve one quota unit before issuing the ephemeral Live token.
    const reservationId = await reserveTenantAiQuota(
      SERVICE_KEY, tenantId, 'audio', runtime.provider, model,
      async (tenant, capability, provider, modelId, units) => await svc.rpc('svc_tenant_ai_quota_reserve', {
        p_tenant: tenant, p_capability: capability, p_provider: provider, p_model_id: modelId,
        p_units: units, p_ttl_seconds: 1800,
      }),
    );
    let payload: { name?: string; error?: { message?: string } } | null = null;
    try {
      // Xin ephemeral token có cấu hình khóa: expireTime = hạn dùng phiên (30 phút),
      // newSessionExpireTime = hạn mở kết nối mới (2 phút).
      const base = (Deno.env.get('GEMINI_BASE_URL') ?? 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20_000);
      let res: Response;
      try {
        res = await fetch(`${base}/v1beta/auth_tokens`, {
          method: 'POST',
          headers: { 'x-goog-api-key': runtime.apiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uses: 1,
            expireTime: isoIn(30 * 60_000),
            newSessionExpireTime: isoIn(2 * 60_000),
            bidiGenerateContentSetup: setup,
          }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      payload = await res.json().catch(() => null) as { name?: string; error?: { message?: string } } | null;
      if (!res.ok || !payload?.name) {
        const raw = payload?.error?.message ?? '';
        const hint = /model|permission|quota|403|429|denied|not\s+(found|supported)/i.test(raw)
          ? ' (Khóa Gemini của nhà xe cần dùng được Gemini Live — model gemini-3.8-live; kiểm tra gói/hạn mức tại Google AI Studio.)'
          : '';
        throw new ReaderError(502, raw ? `Gemini từ chối mở phiên: ${raw}${hint}` : 'Không mở được phiên Trợ lý giọng nói, vui lòng thử lại.');
      }
      await finalizeTenantAiQuota(
        SERVICE_KEY, reservationId, true, runtime.provider, model,
        async (id, success, provider, modelId, units) => await svc.rpc('svc_tenant_ai_quota_finalize', {
          p_reservation_id: id, p_success: success, p_provider: provider, p_model_id: modelId, p_consumed_units: units,
        }),
      );
    } catch (error) {
      await finalizeTenantAiQuota(
        SERVICE_KEY, reservationId, false, runtime.provider, model,
        async (id, success, provider, modelId, units) => await svc.rpc('svc_tenant_ai_quota_finalize', {
          p_reservation_id: id, p_success: success, p_provider: provider, p_model_id: modelId, p_consumed_units: units,
        }),
      );
      if (error instanceof ReaderError) throw error;
      throw new ReaderError(502, 'Không kết nối được dịch vụ Gemini để mở phiên trợ lý.');
    }

    return json(200, {
      token: payload.name,
      expiresAt: isoIn(30 * 60_000),
      model,
      setup,
    });
  } catch (e) {
    const msg = e instanceof ReaderError ? e.message : 'Lỗi máy chủ Trợ lý giọng nói';
    const status = e instanceof ReaderError ? e.status : 500;
    return json(status, { error: msg });
  }
});
