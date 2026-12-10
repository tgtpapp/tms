// Read-only, permission-gated TMS context for the central AI assistant.
// All queries use the caller's JWT client: PostgreSQL grants and RLS remain authoritative.
// Never use service_role here; never accept tenant IDs, table names, columns or filters from the model/client.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';

type Resource = 'trips' | 'vehicles' | 'staff' | 'repairs' | 'fuel' | 'revenue';
type PermissionMap = Record<Resource, string[]>;

const REQUIRED: PermissionMap = {
  trips: ['trip.view'],
  vehicles: ['vehicle.view'],
  staff: ['staff.view'],
  repairs: ['repair.view'],
  fuel: ['fuel.view'],
  revenue: ['report.view', 'sell.view'],
};

export function detectAiResource(message: string): Resource | null {
  const s = message.toLocaleLowerCase('vi-VN').normalize('NFC');
  if (/doanh thu|tiền thu|thu tiền|doanh số|báo cáo thu|sổ thu/.test(s)) return 'revenue';
  if (/nhiên liệu|đổ dầu|tiêu hao|xăng dầu|lít dầu/.test(s)) return 'fuel';
  if (/sửa chữa|bảo dưỡng|hư hỏng|sắp bảo dưỡng|lịch bảo dưỡng/.test(s)) return 'repairs';
  if (/nhân viên|lái xe|tài xế|nhân sự/.test(s)) return 'staff';
  if (/xe nào|đội xe|danh sách xe|bao nhiêu xe|phương tiện/.test(s)) return 'vehicles';
  if (/chuyến xe|chuyến chạy|điều hành|số chuyến|chuyến trong/.test(s)) return 'trips';
  return null;
}

function dateWindow(message: string): { from: string; to: string } {
  const now = new Date(Date.now() + 7 * 60 * 60_000); // UTC+7 để tính ngày Việt Nam
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const from = new Date(to);
  const s = message.toLocaleLowerCase('vi-VN');
  if (/hôm nay/.test(s)) { /* from = today */ }
  else if (/tháng này/.test(s)) from.setUTCDate(1);
  else if (/tháng trước/.test(s)) {
    from.setUTCMonth(from.getUTCMonth() - 1, 1);
    to.setUTCDate(0);
  } else if (/tuần này/.test(s)) from.setUTCDate(from.getUTCDate() - ((from.getUTCDay() + 6) % 7));
  else if (/quý này/.test(s)) from.setUTCMonth(Math.floor(from.getUTCMonth() / 3) * 3, 1);
  else from.setUTCDate(from.getUTCDate() - 29);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

const fmt = (n: number) => new Intl.NumberFormat('vi-VN').format(Math.round(n));
const errText = (e: unknown) => e instanceof Error ? e.message.slice(0, 180) : 'không đọc được dữ liệu';

export async function loadAiBusinessContext(
  db: SupabaseClient,
  message: string,
  permissions: string[],
): Promise<string> {
  const resource = detectAiResource(message);
  if (!resource) return '';
  const allowed = REQUIRED[resource].some((p) => permissions.includes(p));
  if (!allowed) return 'Người dùng hiện không có quyền xem dữ liệu thuộc nhóm ' + resource + '. Không được suy đoán hoặc tiết lộ dữ liệu nhóm này; hướng dẫn người dùng liên hệ quản trị viên để được cấp quyền phù hợp.';
  const { from, to } = dateWindow(message);
  const range = `Khoảng ngày: ${from} đến ${to} (ngày Việt Nam).`;
  try {
    if (resource === 'trips') {
      const [{ data, error }, countResult] = await Promise.all([
        db.from('trips').select('id,status,route_id,vehicle_id,service_date')
          .gte('service_date', from).lte('service_date', to).order('service_date', { ascending: false }).limit(1000),
        db.from('trips').select('id', { count: 'exact', head: true }).gte('service_date', from).lte('service_date', to),
      ]);
      if (error) throw error;
      if (countResult.error) throw countResult.error;
      const rows = data ?? [];
      const total = countResult.count ?? rows.length;
      const counts = new Map<string, number>();
      for (const row of rows) counts.set(String(row.status ?? 'không rõ'), (counts.get(String(row.status ?? 'không rõ')) ?? 0) + 1);
      const ids = [...new Set(rows.map((x) => x.route_id).filter((id): id is string => typeof id === 'string'))];
      let routes: Record<string, string> = {};
      if (ids.length) {
        const r = await db.from('routes').select('id,name').in('id', ids);
        if (r.error) throw r.error;
        routes = Object.fromEntries((r.data ?? []).map((x) => [x.id, x.name]));
      }
      const routeCounts = new Map<string, number>();
      for (const row of rows) { const name = routes[row.route_id] ?? 'Chưa gắn tuyến'; routeCounts.set(name, (routeCounts.get(name) ?? 0) + 1); }
      return `DỮ LIỆU TMS ĐÃ TRUY VẤN (chỉ đọc) — Điều hành chuyến. ${range}\nTổng số chuyến: ${fmt(rows.length)}.\nTheo trạng thái: ${[...counts].map(([k,v]) => `${k}: ${fmt(v)}`).join('; ') || 'không có dữ liệu'}.\nTheo tuyến: ${[...routeCounts].map(([k,v]) => `${k}: ${fmt(v)}`).join('; ') || 'không có dữ liệu'}.`;
    }
    if (resource === 'vehicles') {
      const [{ data, error }, countResult] = await Promise.all([
        db.from('vehicles').select('id,plate,vehicle_type_id,is_active,condition').order('plate').limit(500),
        db.from('vehicles').select('id', { count: 'exact', head: true }),
      ]);
      if (error) throw error;
      if (countResult.error) throw countResult.error;
      const rows = data ?? [];
      const total = countResult.count ?? rows.length;
      const ids = [...new Set(rows.map((x) => x.vehicle_type_id).filter((id): id is string => typeof id === 'string'))];
      let types: Record<string, string> = {};
      if (ids.length) {
        const t = await db.from('vehicle_types').select('id,name').in('id', ids);
        if (t.error) throw t.error;
        types = Object.fromEntries((t.data ?? []).map((x) => [x.id, x.name]));
      }
      const active = rows.filter((x) => x.is_active).length;
      const typeCounts = new Map<string, number>();
      for (const row of rows) { const name = types[row.vehicle_type_id] ?? 'Chưa phân loại'; typeCounts.set(name, (typeCounts.get(name) ?? 0) + 1); }
      return `DỮ LIỆU TMS ĐÃ TRUY VẤN (chỉ đọc) — Đội xe. Tổng: ${fmt(total)}; số xe trong mẫu: ${fmt(rows.length)}; đang hoạt động trong mẫu: ${fmt(active)}; ngừng hoạt động trong mẫu: ${fmt(rows.length-active)}.\nTheo loại: ${[...typeCounts].map(([k,v]) => `${k}: ${fmt(v)}`).join('; ')}.\nBiển số và tình trạng: ${rows.slice(0,80).map((x) => `${x.plate}: ${x.condition ?? (x.is_active ? 'đang hoạt động' : 'ngừng hoạt động')}`).join('; ')}.`;
    }
    if (resource === 'staff') {
      const [{ data, error }, countResult] = await Promise.all([
        db.from('staff_members').select('id,is_active,position,job_title').limit(1000),
        db.from('staff_members').select('id', { count: 'exact', head: true }),
      ]);
      if (error) throw error;
      if (countResult.error) throw countResult.error;
      const rows = data ?? [];
      const total = countResult.count ?? rows.length;
      const active = rows.filter((x) => x.is_active).length;
      const roles = new Map<string, number>();
      for (const row of rows) { const role = String(row.job_title || row.position || 'Chưa phân loại'); roles.set(role, (roles.get(role) ?? 0) + 1); }
      return `DỮ LIỆU TMS ĐÃ TRUY VẤN (chỉ đọc) — Nhân sự. Tổng hồ sơ theo quyền RLS: ${fmt(total)}; số hồ sơ trong mẫu: ${fmt(rows.length)}; đang làm việc trong mẫu: ${fmt(active)}; đã nghỉ/ngừng trong mẫu: ${fmt(rows.length-active)}.\nTheo vị trí: ${[...roles].map(([k,v]) => `${k}: ${fmt(v)}`).join('; ')}.`;
    }
    if (resource === 'repairs') {
      const [{ data, error }, countResult] = await Promise.all([
        db.from('repair_orders').select('code,repaired_on,kind,workshop,vehicle_id,odo_km')
          .gte('repaired_on', from).lte('repaired_on', to).order('repaired_on', { ascending: false }).limit(300),
        db.from('repair_orders').select('id', { count: 'exact', head: true }).gte('repaired_on', from).lte('repaired_on', to),
      ]);
      if (error) throw error;
      if (countResult.error) throw countResult.error;
      const rows = data ?? [];
      const total = countResult.count ?? rows.length;
      const ids = [...new Set(rows.map((x) => x.vehicle_id).filter((id): id is string => typeof id === 'string'))];
      let plates: Record<string, string> = {};
      if (ids.length) {
        const v = await db.from('vehicles').select('id,plate').in('id', ids);
        if (v.error) throw v.error;
        plates = Object.fromEntries((v.data ?? []).map((x) => [x.id, x.plate]));
      }
      const total = rows.length;
      return `DỮ LIỆU TMS ĐÃ TRUY VẤN (chỉ đọc) — Sửa chữa. ${range}\nSố phiếu theo quyền RLS: ${fmt(total)}; liệt kê tối đa 30 phiếu gần nhất.\nDanh sách gần nhất: ${rows.slice(0,30).map((x) => `${x.code} — ${x.repaired_on} — ${plates[x.vehicle_id] ?? 'chưa rõ xe'} — ${x.kind ?? ''} — ${x.workshop ?? ''} — ${x.odo_km ?? '?'} km`).join('; ') || 'không có phiếu trong khoảng ngày'}.`;
    }
    if (resource === 'fuel') {
      const [{ data, error }, countResult] = await Promise.all([
        db.from('fuel_entries').select('entry_date,kind,vehicle_id,liters,unit_price')
          .gte('entry_date', from).lte('entry_date', to).order('entry_date', { ascending: false }).limit(500),
        db.from('fuel_entries').select('id', { count: 'exact', head: true }).gte('entry_date', from).lte('entry_date', to),
      ]);
      if (error) throw error;
      if (countResult.error) throw countResult.error;
      const rows = data ?? [];
      const total = countResult.count ?? rows.length;
      const liters = rows.reduce((sum, x) => sum + Number(x.liters || 0), 0);
      const amount = rows.reduce((sum, x) => sum + Number(x.liters || 0) * Number(x.unit_price || 0), 0);
      return `DỮ LIỆU TMS ĐÃ TRUY VẤN (chỉ đọc) — Nhiên liệu. ${range}\nSố phiếu theo quyền RLS: ${fmt(total)}; số phiếu đã lấy mẫu: ${fmt(rows.length)}; lượng nhiên liệu trong mẫu: ${fmt(liters)} lít; giá trị mẫu tính từ số lít × đơn giá: ${fmt(amount)} đồng. Đây là số mẫu ghi nhận, chưa khẳng định là chi phí kế toán đã hạch toán.`;
    }
    if (resource === 'revenue') {
      const start = new Date(`${from}T00:00:00+07:00`).toISOString();
      const end = new Date(`${to}T23:59:59.999+07:00`).toISOString();
      const [{ data, error }, countResult] = await Promise.all([
        db.from('ledger_lines').select('account,debit,credit,ledger_transactions!inner(created_at)')
          .in('account', ['tien_mat','ngan_hang']).gte('ledger_transactions.created_at', start).lte('ledger_transactions.created_at', end).limit(1000),
        db.from('ledger_lines').select('id,ledger_transactions!inner(created_at)', { count: 'exact', head: true })
          .in('account', ['tien_mat','ngan_hang']).gte('ledger_transactions.created_at', start).lte('ledger_transactions.created_at', end),
      ]);
      if (error) throw error;
      if (countResult.error) throw countResult.error;
      const rows = data ?? [];
      const totalRows = countResult.count ?? rows.length;
      const complete = totalRows === rows.length;\n      const net = rows.reduce((sum, x) => sum + Number(x.debit || 0) - Number(x.credit || 0), 0);
      const cash = rows.filter((x) => x.account === 'tien_mat').reduce((sum, x) => sum + Number(x.debit || 0) - Number(x.credit || 0), 0);
      const bank = rows.filter((x) => x.account === 'ngan_hang').reduce((sum, x) => sum + Number(x.debit || 0) - Number(x.credit || 0), 0);
      return `DỮ LIỆU TMS ĐÃ TRUY VẤN (chỉ đọc) — Sổ tiền mặt/ngân hàng. ${range}\nSố dòng sổ được quyền truy cập: ${fmt(rows.length)}.\nPhát sinh thuần (Nợ trừ Có): ${fmt(net)} đồng; tiền mặt: ${fmt(cash)} đồng; ngân hàng: ${fmt(bank)} đồng. Không gọi đây là doanh thu bán vé nếu chưa đối chiếu tài khoản và báo cáo kế toán.`;
    }
    return '';
  } catch (e) {
    return `Không thể truy vấn dữ liệu nhóm ${resource} theo quyền hiện tại: ${errText(e)}. Không suy đoán số liệu; hướng dẫn người dùng mở module tương ứng hoặc kiểm tra quyền.`;
  }
}
