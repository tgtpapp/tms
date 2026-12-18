// Luồng AI thử nghiệm: chỉ đọc VeXeRe và trả snapshot về TMS. Không import / RPC / ghi dữ liệu nghiệp vụ.
import { createClient } from '@supabase/supabase-js';
import { CONFIG } from './config.js';
import { candidateTabs, readTab, hintNgay } from './reader.js';

const FLAG = 'aiReadRealtimeEnabled';
const ACTIVE = new Set();
const HDR = { apikey: CONFIG.key, 'Content-Type': 'application/json' };
const api = (path) => `${CONFIG.url}/rest/v1/${path}`;
const aiReadEnabled = async () => (await chrome.storage.local.get(FLAG))[FLAG] === true;

async function patch(token, id, cond, fields) {
  const r = await fetch(`${api('extension_commands')}?id=eq.${encodeURIComponent(id)}${cond}`, {
    method: 'PATCH', headers: { ...HDR, Authorization: `Bearer ${token}`, Prefer: 'return=representation' },
    body: JSON.stringify({ ...fields, updated_at: new Date().toISOString() }),
  });
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error(body?.message || `HTTP ${r.status}`);
  return body;
}

async function processCommand(token, userId, cmd) {
  if (ACTIVE.has(cmd.id)) return;
  ACTIVE.add(cmd.id);
  try {
    const claimed = await patch(token, cmd.id, '&status=eq.cho', { status: 'dang_xu_ly', claimed_by: userId });
    if (!claimed?.length) return;
    if (!(await aiReadEnabled())) throw new Error('AI đọc VeXeRe realtime đã được tắt; không gửi snapshot.');
    const day = hintNgay(cmd.hint) || new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
    const tabs = candidateTabs(await chrome.tabs.query({}), 'vexere').filter((tab) =>
      /nhaxe\.vexere\.com\/bus-management-ver2/i.test(tab.url ?? '') || /điều hành xe/i.test(tab.title ?? '')
    );
    if (!tabs.length) throw new Error('Không tìm thấy tab Điều hành xe VeXeRe đang mở.');
    let snapshot = null;
    let lastError = null;
    for (const tab of tabs) {
      try {
        const read = await readTab(tab, day);
        if (read.complete !== true || read.pageDate !== day || read.allRoutesVerified !== true) {
          throw new Error('Snapshot chưa xác minh đủ ngày và tất cả tuyến; từ chối gửi dữ liệu thiếu.');
        }
        const scheduleText = String(read.tablesText ?? '')
          .replace(/(?<!\d)(?:\+?84|0)(?:[\s.-]?\d){8,10}(?!\d)/g, '[đã ẩn số điện thoại]')
          .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[đã ẩn email]')
          .trim();
        if (!scheduleText) throw new Error('Không tìm thấy bảng lịch VeXeRe để tạo snapshot an toàn; không gửi nội dung trang có thể chứa dữ liệu ngoài lịch.');
        snapshot = {
          source: 'vexere', mode: 'read_only', captured_at: new Date().toISOString(),
          requested_date: day, page_date: read.pageDate, complete: true,
          all_routes_verified: true, page_count: read.pageCount,
          raw_text: scheduleText,
        };
        break;
      } catch (e) { lastError = e; }
    }
    if (!snapshot) throw lastError || new Error('Không đọc được VeXeRe.');
    if (!(await aiReadEnabled())) throw new Error('AI đọc VeXeRe realtime đã được tắt; không gửi snapshot.');
    await patch(token, cmd.id, '&status=eq.dang_xu_ly', { status: 'xong', result: snapshot, error: null });
  } catch (e) {
    await patch(token, cmd.id, '&status=eq.dang_xu_ly', { status: 'loi', error: String(e?.message || e).slice(0, 1000) }).catch(() => {});
  } finally { ACTIVE.delete(cmd.id); }
}

export async function startAiReadRealtime(session) {
  if (!(await aiReadEnabled()) || !session?.access_token || !session?.tenant_id) return null;
  const client = createClient(CONFIG.url, CONFIG.key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${session.access_token}` } },
    realtime: { params: { eventsPerSecond: 10 } },
  });
  await client.realtime.setAuth(session.access_token);
  const channel = client.channel(`ai-vexere-read-${session.tenant_id}`)
    .on('postgres_changes', {
      event: 'INSERT', schema: 'public', table: 'extension_commands',
      filter: `tenant_id=eq.${session.tenant_id}`,
    }, (payload) => {
      const cmd = payload.new;
      if (cmd?.kind === 'ai_read_vexere' && cmd.status === 'cho') {
        void processCommand(session.access_token, session.user_id, cmd);
      }
    })
    .subscribe((status) => {
      // Bắt lại lệnh đang chờ khi vừa kết nối / tự kết nối lại, phòng trường hợp INSERT đến lúc socket chưa sẵn sàng.
      if (status === 'SUBSCRIBED') {
        void fetch(`${api('extension_commands')}?select=id,kind,hint,status&tenant_id=eq.${encodeURIComponent(session.tenant_id)}&kind=eq.ai_read_vexere&status=eq.cho&order=created_at.asc&limit=10`, {
          headers: { ...HDR, Authorization: `Bearer ${session.access_token}` },
        }).then(async (response) => {
          if (!response.ok) return [];
          return response.json();
        }).then((rows) => rows.forEach((cmd) => void processCommand(session.access_token, session.user_id, cmd)))
          .catch(() => {});
      }
    });
  return { client, channel };
}

export async function stopAiReadRealtime(handle) {
  if (!handle) return;
  await handle.client.removeChannel(handle.channel);
}
