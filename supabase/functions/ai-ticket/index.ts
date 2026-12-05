// Edge Function: "Nhắn tin cho AI để lưu vé + lịch chạy".
// - Xác thực phiên đăng nhập TMS bằng JWT (không mở công khai), kiểm tra quyền bán vé / điều hành.
// - Client chỉ gửi NỘI DUNG người dùng dán. Máy chủ gọi AI (lần lượt từng AI, mỗi AI tối đa 10 giây),
//   ép AI trả đúng một đối tượng JSON theo khuôn cố định, tự kiểm tra lại rồi mới ghi qua RPC cho phép
//   (public.ai_apply / public.ai_undo). AI không quyết định tên bảng hay câu SQL.
// - Vé đọc rõ: ghi luôn, trả kết quả để hiện trong khung chat kèm nút Hoàn tác.
//   Có lịch chạy: chưa ghi, trả bảng so sánh (mới thêm / đã có / khác biệt) để người dùng bấm "Cập nhật"
//   (action "ghi") — ghi cả lịch chạy lẫn vé trong một lần.
// - Khóa AI đọc từ Supabase Secrets (GEMINI_API_KEY / AI_PROVIDERS); KHÔNG bao giờ gửi khóa về trình duyệt.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { ReaderError } from '../_shared/doc_reader.ts';
import { readTicketMessage, oneQuestion, type ParsedMessage, type ReadEnv } from '../_shared/ai_ticket.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });

// Giới hạn tần suất trong bộ nhớ mỗi worker (20 lượt / phút / người dùng)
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
  if (hits.size > 500) for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k);
  return true;
}

function readEnv(): ReadEnv {
  const rawTimeout = Number(Deno.env.get('AI_TIMEOUT_MS') ?? 0) || 0;
  return {
    aiProviders: Deno.env.get('AI_PROVIDERS'),
    geminiApiKey: Deno.env.get('GEMINI_API_KEY'),
    geminiModel: Deno.env.get('GEMINI_MODEL'),
    geminiBaseUrl: Deno.env.get('GEMINI_BASE_URL'),
    // Mỗi AI tối đa 10 giây: quá giờ thì chuyển AI sau (không bắt người dùng chờ lâu)
    aiTimeoutMs: rawTimeout ? Math.min(10_000, Math.max(3_000, rawTimeout)) : 10_000,
  };
}

interface Perms {
  ticketSell: boolean;
  tripManage: boolean;
  orderAdd: boolean;
  tripEdit: boolean;
}

async function readPerms(client: { rpc: (fn: string) => PromiseLike<{ data: unknown; error: { message: string } | null }> }): Promise<Perms> {
  const { data, error } = await client.rpc('my_permissions');
  if (error) throw new ReaderError(403, 'Tài khoản chưa có quyền truy cập hệ thống');
  const list = new Set((Array.isArray(data) ? data : []).map((x: unknown) => String(x)));
  return {
    ticketSell: list.has('sell.add'),
    tripManage: list.has('trip.edit'),
    orderAdd: list.has('order.add') || list.has('trip.edit'),
    tripEdit: list.has('trip.edit'),
  };
}

const rowsOf = (v: unknown, max: number): Record<string, unknown>[] =>
  Array.isArray(v) ? (v.slice(0, max).filter((x) => x && typeof x === 'object') as Record<string, unknown>[]) : [];

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Chỉ nhận phương thức POST' });
  try {
    const auth = req.headers.get('Authorization') ?? '';
    if (!auth.startsWith('Bearer ')) throw new ReaderError(401, 'Vui lòng đăng nhập để dùng khung nhắn tin AI');

    const client = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: uData, error: uErr } = await client.auth.getUser();
    if (uErr || !uData?.user) throw new ReaderError(401, 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn');
    const perms = await readPerms(client);
    if (!perms.ticketSell && !perms.tripManage && !perms.orderAdd) {
      throw new ReaderError(403, 'Tài khoản không có quyền bán vé / điều hành');
    }

    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) throw new ReaderError(400, 'Dữ liệu gửi lên không hợp lệ');
    const action = String(body.action ?? 'doc');

    if (action === 'status') {
      const env = readEnv();
      const { resolveProviders } = await import('../_shared/ai_ticket.ts');
      return json(200, { available: resolveProviders(env).length > 0 });
    }

    if (!allowUser(uData.user.id)) {
      throw new ReaderError(429, 'Bạn gửi hơi nhanh, vui lòng chờ khoảng 1 phút rồi thử lại.');
    }

    // ---------------------------------------------------------------- đọc nội dung dán
    if (action === 'doc') {
      const textBody = typeof body.text === 'string' ? body.text : '';
      const parsed: ParsedMessage = await readTicketMessage(textBody, readEnv());
      if (parsed.kind === 'hoi_lai') {
        return json(200, { kind: 'hoi_lai', question: oneQuestion(parsed.question), provider: parsed.provider, attempts: parsed.attempts });
      }
      if (parsed.kind === 'khong_co') {
        return json(200, { kind: 'khong_co', question: 'Mình chưa thấy thông tin vé hoặc lịch chạy trong nội dung này, bạn dán lại giúp mình nhé?',
          provider: parsed.provider, attempts: parsed.attempts });
      }
      // Có lịch chạy: chưa ghi, trả bảng so sánh để người dùng bấm Cập nhật (ghi cả lịch lẫn vé một lần)
      if (parsed.schedules.length > 0) {
        const { data: preview, error } = await client.rpc('ai_schedule_preview', { p_items: parsed.schedules });
        if (error) throw new ReaderError(403, error.message);
        return json(200, {
          kind: parsed.kind,
          tickets: parsed.tickets,
          schedules: parsed.schedules,
          preview: Array.isArray(preview) ? preview : [],
          warnings: parsed.warnings,
          provider: parsed.provider,
          attempts: parsed.attempts,
        });
      }
      // Chỉ có vé: đọc rõ thì ghi luôn
      const { data: applied, error } = await client.rpc('ai_apply', { p_ve: parsed.tickets, p_lich: [] });
      if (error) throw new ReaderError(error.code === '42501' ? 403 : 400, error.message);
      return json(200, {
        kind: 've',
        tickets: parsed.tickets,
        schedules: [],
        applied,
        warnings: parsed.warnings,
        provider: parsed.provider,
        attempts: parsed.attempts,
      });
    }

    // ---------------------------------------------------------------- bấm "Cập nhật": ghi lịch + vé
    if (action === 'ghi') {
      const ve = rowsOf(body.tickets, 200);
      const lich = rowsOf(body.schedules, 100);
      if (!ve.length && !lich.length) throw new ReaderError(400, 'Không có dòng nào để ghi');
      const { data: applied, error } = await client.rpc('ai_apply', { p_ve: ve, p_lich: lich });
      if (error) throw new ReaderError(error.code === '42501' ? 403 : 400, error.message);
      return json(200, { applied });
    }

    // ---------------------------------------------------------------- Hoàn tác lần ghi gần nhất
    if (action === 'hoan_tac') {
      const id = typeof body.action_id === 'string' && body.action_id ? body.action_id : null;
      const { data: undone, error } = await client.rpc('ai_undo', { p_action_id: id });
      if (error) throw new ReaderError(error.code === '42501' ? 403 : 400, error.message);
      return json(200, { undone });
    }

    throw new ReaderError(400, 'Hành động không hợp lệ');
  } catch (e) {
    const status = e instanceof ReaderError ? e.status : 400;
    const message = e instanceof Error ? e.message : 'Lỗi máy chủ khi xử lý nội dung';
    return json(status, { error: message });
  }
});
