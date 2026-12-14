// Edge Function: proxy "Hỏi AI" an toàn cho giao diện TMS (trình duyệt & PWA).
// - Xác thực phiên đăng nhập người dùng TMS qua JWT (không mở công khai).
// - Chỉ dùng Gemini. Hai chế độ: "chat" (hỏi đáp màn hình, chỉ đọc) và "messenger" (soạn nháp trả lời
//   tin Messenger Fanpage từ giá vé / giờ chạy / hotline thật của nhà xe; nhân viên sửa trước khi gửi).
// - Đọc khóa API từ Supabase Secrets (GEMINI_API_KEY hoặc AI_PROVIDERS mục type "gemini"); KHÔNG gửi khóa về client.
// - Chỉ đọc / trả lời tư vấn, không thay đổi dữ liệu trong database.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { availableModels, runAiChat, validateChatBody, verifyGeminiKey, type ChatEnv } from '../_shared/ai_chat.ts';
import { loadMessengerFacts } from '../_shared/messenger_facts.ts';
import { detectAiAnalysisIntent, detectAiResources, hasAiResourcePermissions, loadAiBusinessContext } from '../_shared/ai_business_context.ts';
import { ReaderError } from '../_shared/doc_reader.ts';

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
    for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k);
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

/** Đọc khóa Gemini riêng của nhà xe từ Supabase Vault bằng quyền máy chủ.
 *  Chỉ trả null khi tenant thực sự chưa có bản ghi kết nối; lỗi hạ tầng luôn fail-closed.
 *  Khóa không bao giờ trả về trình duyệt, không ghi log. */
async function tenantChatEnv(tenantId: string): Promise<ChatEnv | null> {
  if (!SERVICE_KEY) throw new ReaderError(503, 'Máy chủ chưa cấu hình quyền đọc khóa Gemini riêng.');
  if (!tenantId) throw new ReaderError(503, 'Không xác định được nhà xe để đọc cấu hình Gemini riêng.');
  try {
    const svc = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await svc.rpc('svc_tenant_gemini_secret', { p_tenant: tenantId });
    if (error) throw new ReaderError(503, 'Không đọc được cấu hình Gemini riêng của nhà xe.');
    const row = (Array.isArray(data) ? data[0] : data) as { api_key?: string; model?: string } | null;
    if (!row) return null; // chưa kết nối: status có thể hiển thị nút kết nối; chat sẽ bị chặn bên dưới.
    const key = typeof row.api_key === 'string' ? row.api_key.trim() : '';
    if (!key) throw new ReaderError(503, 'Khóa Gemini riêng của nhà xe đang thiếu hoặc không hợp lệ.');
    return {
      ...readEnv(),
      aiProviders: null,
      geminiApiKey: key,
      geminiModel: row.model ? String(row.model) : 'gemini-2.5-flash',
      geminiBaseUrl: null,
      allowModelFallback: false,
      tenantKeyOnly: true,
    };
  } catch (error) {
    if (error instanceof ReaderError) throw error;
    throw new ReaderError(503, 'Không thể đọc cấu hình Gemini riêng của nhà xe.');
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Chỉ nhận phương thức POST' });
  try {
    const auth = req.headers.get('Authorization') ?? '';
    if (!auth.startsWith('Bearer ')) throw new ReaderError(401, 'Vui lòng đăng nhập để sử dụng Hỏi AI');

    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: uData, error: uErr } = await userClient.auth.getUser();
    if (uErr || !uData?.user) throw new ReaderError(401, 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn');

    const { data: permissionRows, error: permErr } = await userClient.rpc('my_permissions');
    if (permErr || !Array.isArray(permissionRows)) throw new ReaderError(403, 'Tài khoản chưa có quyền truy cập hệ thống');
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

    const body = await req.json().catch(() => null) as Record<string, unknown> | null;

    // Xác minh khóa mới không phụ thuộc khóa tenant hiện tại (có thể đang chưa kết nối).
    // Chỉ người có quyền sửa cấu hình nhà xe; khóa không được ghi log, không trả lại trong phản hồi.
    if (body && body.action === 'verify_key') {
      const key = typeof body.apiKey === 'string' ? body.apiKey : '';
      const model = typeof body.model === 'string' ? body.model : 'gemini-2.5-flash';
      const verified = await verifyGeminiKey(key, model, {
        hasSettingsEdit: permissionCodes.includes('settings.edit'),
        rateAllowed: allowUser(uData.user.id),
      });
      return json(200, verified);
    }

    const { data: tenantIdRow, error: tenantIdError } = await userClient.rpc('my_tenant_id');
    if (tenantIdError) throw new ReaderError(503, 'Không xác định được nhà xe để sử dụng Gemini riêng.');
    const tenantId = typeof tenantIdRow === 'string' ? tenantIdRow.trim() : '';
    if (!tenantId) throw new ReaderError(503, 'Tài khoản chưa được gắn với nhà xe hợp lệ.');
    const tenantEnv = await tenantChatEnv(tenantId);
    // Tuyệt đối không đọc GEMINI_API_KEY / AI_PROVIDERS dùng chung trong luồng tenant.
    const env: ChatEnv = tenantEnv ?? { tenantKeyOnly: true };

    if (body && body.action === 'status') {
      return json(200, { available: availableModels(env), enabled: permissionCodes.includes('ai.use'), tenantKey: !!tenantEnv });
    }
    if (!tenantEnv) throw new ReaderError(503, 'Nhà xe chưa kết nối Gemini API Key riêng. Vui lòng vào Cấu hình → AI & Sáng tạo để kết nối.');

    if (!allowUser(uData.user.id)) {
      throw new ReaderError(429, 'Bạn gửi hơi nhanh, vui lòng chờ khoảng 1 phút rồi thử lại.');
    }

    const input = validateChatBody(body);
    if (!permissionCodes.includes('ai.use')) {
      throw new ReaderError(403, 'Tài khoản chưa được cấp quyền Sử dụng Hỏi AI. Vui lòng liên hệ quản trị viên.');
    }
    // Hỏi AI chỉ truy vấn dữ liệu bằng JWT người dùng; RLS và quyền module vẫn có hiệu lực.
    // Quyền ai.data.view / ai.analyze phải có ở phạm vi toàn nhà xe; không nâng quyền chi nhánh/phòng vé.
    if (input.mode !== 'messenger') {
      const resources = detectAiResources(input.message);
      const analysisIntent = detectAiAnalysisIntent(input.message);
      const historyText = (input.history ?? []).map((turn) => turn.text).join('\n');
      const historyHasRestrictedData =
        detectAiResources(historyText).length > 0 &&
        (!permissions.includes('ai.data.view') || !hasAiResourcePermissions(historyText, permissions));
      const historyHasRestrictedAnalysis =
        detectAiResources(historyText).length > 0 && detectAiAnalysisIntent(historyText) && !permissions.includes('ai.analyze');
      // Không cho phép dùng câu trả lời cũ trong lịch sử để vượt quyền vừa bị thu hồi.
      if (historyHasRestrictedData || historyHasRestrictedAnalysis) input.history = [];

      if (resources.length && analysisIntent && !permissions.includes('ai.analyze')) {
        input.history = [];
        input.trustedData = 'Người dùng chưa được cấp quyền Phân tích dữ liệu qua AI. Không thực hiện phân tích, so sánh, dự báo hoặc tổng hợp dữ liệu nghiệp vụ; hướng dẫn liên hệ quản trị viên.';
      } else if (resources.length && !permissions.includes('ai.data.view')) {
        input.history = [];
        input.trustedData = 'Người dùng chưa được cấp quyền Tra cứu dữ liệu nhà xe qua AI. Không truy vấn, suy đoán hoặc tiết lộ dữ liệu nghiệp vụ; hướng dẫn liên hệ quản trị viên.';
      } else {
        input.trustedData = await loadAiBusinessContext(userClient, input.message, permissions);
      }
    }
    // Chế độ Messenger hiện hữu: máy chủ tự nạp dữ liệu thật của nhà xe (trình duyệt không được gửi facts)
    if (input.mode === 'messenger' && SERVICE_KEY && tenantId) {
      const svc = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
      input.facts = await loadMessengerFacts(svc, tenantId);
    }
    const result = await runAiChat(input, env);
    return json(200, result);
  } catch (e) {
    const status = e instanceof ReaderError ? e.status : 500;
    const message = e instanceof Error ? e.message : 'Lỗi máy chủ khi gọi AI';
    return json(status, { error: message });
  }
});
