// Read-only, permission-gated TMS context for the central AI assistant.
// All business queries use the caller's JWT client so PostgreSQL RLS remains authoritative.
// No service_role, dynamic table/column names, client-supplied tenant IDs, or write operations.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';

type Resource = 'trips' | 'vehicles' | 'staff' | 'repairs' | 'fuel' | 'revenue';
const REQUIRED: Record<Resource, string[]> = {
  trips: ['trip.view'], vehicles: ['vehicle.view'], staff: ['staff.view'],
  repairs: ['repair.view'], fuel: ['fuel.view'], revenue: ['report.view', 'sell.view'],
};

/**
 * Câu hỏi dạng TỔNG HỢP CÔNG VIỆC của nhà xe ("hôm nay có việc gì", "tổng hợp công việc tuần này",
 * "báo cáo tổng quan", "tình hình hoạt động") là loại câu quản lý hay dùng nhất nhưng trước đây
 * không khớp từ khoá nào ⇒ máy chủ không truy vấn dữ liệu và AI trả lời chung chung (Issue #278).
 *
 * Cách sửa: nhận diện ý định tổng hợp rồi gom ĐÚNG các nhóm dữ liệu vận hành cần cho một bản tổng hợp.
 * Quyền vẫn kiểm tra riêng cho từng nhóm như cũ (không nới quyền, không đọc thêm nhóm ngoài phạm vi).
 */
const WORK_SUMMARY_INTENT =
  /tổng hợp|tổng quan|tổng thể|toàn cảnh|báo cáo nhanh|việc gì|việc cần|việc đang|cần làm|cần xử lý|đầu việc|tình hình|kế hoạch|nhắc việc|hôm nay (có )?(những )?gì/;
/** Các nhóm dữ liệu vận hành tạo nên một bản tổng hợp công việc của nhà xe. */
const WORK_SUMMARY_RESOURCES: Resource[] = ['trips', 'repairs', 'fuel'];

export function detectAiResources(message: string): Resource[] {
  const s = message.toLocaleLowerCase('vi-VN').normalize('NFC');
  const found: Resource[] = [];
  if (/doanh thu|tiền thu|thu tiền|doanh số|báo cáo thu|sổ thu/.test(s)) found.push('revenue');
  if (/nhiên liệu|đổ dầu|tiêu hao|xăng dầu|lít dầu/.test(s)) found.push('fuel');
  if (/sửa chữa|bảo dưỡng|hư hỏng|sắp bảo dưỡng|lịch bảo dưỡng/.test(s)) found.push('repairs');
  if (/nhân viên|lái xe|tài xế|nhân sự/.test(s)) found.push('staff');
  if (/xe nào|đội xe|danh sách xe|bao nhiêu xe|số xe|phương tiện/.test(s)) found.push('vehicles');
  if (/chuyến|lượt chạy|điều hành/.test(s)) found.push('trips');

  // Câu tổng hợp công việc: chuyến (việc điều hành), sửa chữa (xe đang làm) và nhiên liệu (chờ duyệt).
  // Chỉ thêm nhóm CHƯA có để không lặp; quyền từng nhóm vẫn kiểm tra riêng ở loadOneAiBusinessContext.
  if (WORK_SUMMARY_INTENT.test(s)) {
    for (const r of WORK_SUMMARY_RESOURCES) if (!found.includes(r)) found.push(r);
  }
  return found;
}

export function detectAiResource(message: string): Resource | null {
  return detectAiResources(message)[0] ?? null;
}

/** Các yêu cầu phân tích sâu cần quyền ai.analyze, tách biệt với tra cứu số liệu đơn giản. */
export function detectAiAnalysisIntent(message: string): boolean {
  const s = message.toLocaleLowerCase('vi-VN').normalize('NFC');
  return /phân tích|so sánh|đánh giá|xu hướng|dự báo|tối ưu|đề xuất|tổng hợp|nguyên nhân|hiệu suất|hiệu quả|xếp hạng|thống kê/.test(s);
}

/** Kiểm tra quyền module cho mọi nhóm dữ liệu được nhắc tới trong lịch sử hội thoại. */
export function hasAiResourcePermissions(message: string, permissions: string[]): boolean {
  return detectAiResources(message).every((resource) =>
    REQUIRED[resource].some((permission) => permissions.includes(permission)),
  );
}

function dateWindow(message: string): { from: string; to: string } {
  const vn = new Date(Date.now() + 7 * 60 * 60_000);
  const to = new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate()));
  const from = new Date(to);
  const s = message.toLocaleLowerCase('vi-VN');
  if (/hôm nay/.test(s)) { /* today */ }
  else if (/tháng này/.test(s)) from.setUTCDate(1);
  else if (/tháng trước/.test(s)) { from.setUTCMonth(from.getUTCMonth() - 1, 1); to.setUTCDate(0); }
  else if (/tuần này/.test(s)) from.setUTCDate(from.getUTCDate() - ((from.getUTCDay() + 6) % 7));
  else if (/quý này/.test(s)) from.setUTCMonth(Math.floor(from.getUTCMonth() / 3) * 3, 1);
  else from.setUTCDate(from.getUTCDate() - 29);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

const fmt = (n: number) => new Intl.NumberFormat('vi-VN').format(Math.round(n));
const idsOf = (values: unknown[]) => [...new Set(values.filter((x): x is string => typeof x === 'string' && x.length > 0))];

async function loadOneAiBusinessContext(db: SupabaseClient, message: string, permissions: string[], resource: Resource): Promise<string> {
  if (!REQUIRED[resource].some((p) => permissions.includes(p))) {
    return `Người dùng hiện không có quyền toàn nhà xe để xem nhóm dữ liệu ${resource}. Không suy đoán hoặc tiết lộ dữ liệu; hướng dẫn liên hệ quản trị viên cấp quyền phù hợp.`;
  }
  const { from, to } = dateWindow(message);
  const range = `Khoảng ngày: ${from} đến ${to} (ngày Việt Nam).`;
  try {
    if (resource === 'trips') {
      const [{ data, error }, count] = await Promise.all([
        db.from('trips').select('status,route_id,service_date').gte('service_date', from).lte('service_date', to).order('service_date', { ascending: false }).limit(1000),
        db.from('trips').select('id', { count: 'exact', head: true }).gte('service_date', from).lte('service_date', to),
      ]);
      if (error) throw error; if (count.error) throw count.error;
      const rows = data ?? [];
      const routeIds = idsOf(rows.map((x) => x.route_id));
      const routeResult = routeIds.length ? await db.from('routes').select('id,name').in('id', routeIds) : { data: [], error: null };
      if (routeResult.error) throw routeResult.error;
      const names = Object.fromEntries((routeResult.data ?? []).map((x) => [x.id, x.name]));
      const group = (key: string) => {
        const m = new Map<string, number>();
        for (const x of rows) { const k = key === 'route' ? (names[String(x.route_id ?? '')] ?? 'Chưa gắn tuyến') : String(x.status ?? 'Không rõ'); m.set(k, (m.get(k) ?? 0) + 1); }
        return [...m].map(([k,v]) => `${k}: ${fmt(v)}`).join('; ') || 'không có dữ liệu';
      };
      return `DỮ LIỆU TMS ĐÃ TRUY VẤN — Điều hành chuyến. ${range}\nTổng chuyến chính xác theo RLS: ${fmt(count.count ?? rows.length)}. Phân bố trạng thái và tuyến chỉ tính trên tối đa 1.000 chuyến mới nhất: trạng thái ${group('status')}; tuyến ${group('route')}.`;
    }
    if (resource === 'vehicles') {
      const [{ data, error }, count] = await Promise.all([
        db.from('vehicles').select('id,plate,vehicle_type_id,is_active,condition').order('plate').limit(500),
        db.from('vehicles').select('id', { count: 'exact', head: true }),
      ]);
      if (error) throw error; if (count.error) throw count.error;
      const rows = data ?? [];
      const typeIds = idsOf(rows.map((x) => x.vehicle_type_id));
      const types = typeIds.length ? await db.from('vehicle_types').select('id,name').in('id', typeIds) : { data: [], error: null };
      if (types.error) throw types.error;
      const typeNames = Object.fromEntries((types.data ?? []).map((x) => [x.id, x.name]));
      const active = rows.filter((x) => x.is_active).length;
      const groups = new Map<string, number>();
      for (const x of rows) { const k = typeNames[String(x.vehicle_type_id ?? '')] ?? 'Chưa phân loại'; groups.set(k, (groups.get(k) ?? 0) + 1); }
      return `DỮ LIỆU TMS ĐÃ TRUY VẤN — Đội xe. Tổng xe chính xác theo RLS: ${fmt(count.count ?? rows.length)}; mẫu hiển thị: ${rows.length}; đang hoạt động trong mẫu: ${active}. Theo loại trong mẫu: ${[...groups].map(([k,v]) => `${k}: ${fmt(v)}`).join('; ')}. Biển số/tình trạng tối đa 80 xe: ${rows.slice(0,80).map((x) => `${x.plate}: ${x.condition ?? (x.is_active ? 'đang hoạt động' : 'ngừng hoạt động')}`).join('; ')}.`;
    }
    if (resource === 'staff') {
      const [{ data, error }, count] = await Promise.all([
        db.from('staff_members').select('id,is_active,position,job_title').limit(1000),
        db.from('staff_members').select('id', { count: 'exact', head: true }),
      ]);
      if (error) throw error; if (count.error) throw count.error;
      const rows = data ?? [];
      const active = rows.filter((x) => x.is_active).length;
      const roles = new Map<string, number>();
      for (const x of rows) { const k = String(x.job_title || x.position || 'Chưa phân loại'); roles.set(k, (roles.get(k) ?? 0) + 1); }
      return `DỮ LIỆU TMS ĐÃ TRUY VẤN — Nhân sự. Tổng hồ sơ chính xác theo RLS: ${fmt(count.count ?? rows.length)}; số hồ sơ lấy mẫu: ${rows.length}; đang hoạt động trong mẫu: ${active}. Theo vị trí trong mẫu: ${[...roles].map(([k,v]) => `${k}: ${fmt(v)}`).join('; ')}.`;
    }
    if (resource === 'repairs') {
      const [{ data, error }, count] = await Promise.all([
        db.from('repair_orders').select('code,repaired_on,kind,workshop,vehicle_id,odo_km').gte('repaired_on', from).lte('repaired_on', to).order('repaired_on', { ascending: false }).limit(300),
        db.from('repair_orders').select('id', { count: 'exact', head: true }).gte('repaired_on', from).lte('repaired_on', to),
      ]);
      if (error) throw error; if (count.error) throw count.error;
      const rows = data ?? [];
      const vehicleIds = idsOf(rows.map((x) => x.vehicle_id));
      const vehicles = vehicleIds.length ? await db.from('vehicles').select('id,plate').in('id', vehicleIds) : { data: [], error: null };
      if (vehicles.error) throw vehicles.error;
      const plates = Object.fromEntries((vehicles.data ?? []).map((x) => [x.id, x.plate]));
      return `DỮ LIỆU TMS ĐÃ TRUY VẤN — Sửa chữa. ${range} Số phiếu chính xác theo RLS: ${fmt(count.count ?? rows.length)}; liệt kê tối đa 30 phiếu gần nhất: ${rows.slice(0,30).map((x) => `${x.code} — ${x.repaired_on} — ${plates[String(x.vehicle_id ?? '')] ?? 'chưa rõ xe'} — ${x.kind ?? ''} — ${x.workshop ?? ''} — ${x.odo_km ?? '?'} km`).join('; ') || 'không có phiếu'}.`;
    }
    if (resource === 'fuel') {
      const [{ data, error }, count] = await Promise.all([
        db.from('fuel_entries').select('entry_date,liters,unit_price').gte('entry_date', from).lte('entry_date', to).order('entry_date', { ascending: false }).limit(500),
        db.from('fuel_entries').select('id', { count: 'exact', head: true }).gte('entry_date', from).lte('entry_date', to),
      ]);
      if (error) throw error; if (count.error) throw count.error;
      const rows = data ?? [];
      const liters = rows.reduce((n, x) => n + Number(x.liters || 0), 0);
      const amount = rows.reduce((n, x) => n + Number(x.liters || 0) * Number(x.unit_price || 0), 0);
      const full = (count.count ?? rows.length) === rows.length;
      return `DỮ LIỆU TMS ĐÃ TRUY VẤN — Nhiên liệu. ${range} Số phiếu chính xác theo RLS: ${fmt(count.count ?? rows.length)}; mẫu đã lấy: ${rows.length}; ${full ? 'tổng' : 'tổng mẫu'} lượng: ${fmt(liters)} lít; ${full ? 'giá trị' : 'giá trị mẫu'} theo lít × đơn giá: ${fmt(amount)} đồng. Không khẳng định đây là chi phí kế toán đã hạch toán.`;
    }
    if (resource === 'revenue') {
      const start = new Date(`${from}T00:00:00+07:00`).toISOString();
      const end = new Date(`${to}T23:59:59.999+07:00`).toISOString();
      const [{ data, error }, count] = await Promise.all([
        db.from('ledger_lines').select('account,debit,credit,ledger_transactions!inner(created_at)').in('account', ['tien_mat','ngan_hang']).gte('ledger_transactions.created_at', start).lte('ledger_transactions.created_at', end).limit(1000),
        db.from('ledger_lines').select('id,ledger_transactions!inner(created_at)', { count: 'exact', head: true }).in('account', ['tien_mat','ngan_hang']).gte('ledger_transactions.created_at', start).lte('ledger_transactions.created_at', end),
      ]);
      if (error) throw error; if (count.error) throw count.error;
      const rows = data ?? [];
      const totalRows = count.count ?? rows.length;
      if (totalRows !== rows.length) return `DỮ LIỆU TMS ĐÃ TRUY VẤN — Sổ tiền mặt/ngân hàng. ${range} Có ${fmt(totalRows)} dòng sổ theo quyền RLS, nhưng chỉ lấy được ${fmt(rows.length)} dòng mẫu. Không cộng thành tổng kỳ để tránh báo sai; cần báo cáo kế toán có phân trang.`;
      const net = rows.reduce((n, x) => n + Number(x.debit || 0) - Number(x.credit || 0), 0);
      const cash = rows.filter((x) => x.account === 'tien_mat').reduce((n, x) => n + Number(x.debit || 0) - Number(x.credit || 0), 0);
      const bank = rows.filter((x) => x.account === 'ngan_hang').reduce((n, x) => n + Number(x.debit || 0) - Number(x.credit || 0), 0);
      return `DỮ LIỆU TMS ĐÃ TRUY VẤN — Sổ tiền mặt/ngân hàng. ${range} Số dòng sổ: ${fmt(rows.length)}. Phát sinh thuần (Nợ trừ Có): ${fmt(net)} đồng; tiền mặt: ${fmt(cash)} đồng; ngân hàng: ${fmt(bank)} đồng. Đây không tự động đồng nghĩa với doanh thu bán vé; cần đối chiếu báo cáo kế toán.`;
    }
    return '';
  } catch (e) {
    const reason = e instanceof Error ? e.message.slice(0, 180) : 'không đọc được dữ liệu';
    return `Không thể truy vấn dữ liệu nhóm ${resource}: ${reason}. Không suy đoán số liệu; hướng dẫn người dùng mở module tương ứng hoặc kiểm tra quyền.`;
  }
}


/** Một câu hỏi có thể kết hợp nhiều nhóm dữ liệu; mỗi nhóm vẫn được kiểm tra quyền riêng. */
export async function loadAiBusinessContext(db: SupabaseClient, message: string, permissions: string[]): Promise<string> {
  const resources = detectAiResources(message);
  if (!resources.length) return '';
  const parts = await Promise.all(resources.map((resource) => loadOneAiBusinessContext(db, message, permissions, resource)));
  return parts.filter(Boolean).join('\n\n');
}
