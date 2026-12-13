// Dashboard Premium Enterprise — lớp dữ liệu Supabase (chỉ ĐỌC).
//
// MỌI nguồn ở đây đều đã đối chiếu với supabase/migrations:
//   report_sales(p_from date, p_to date)     — security definer, đòi report.view
//   report_transport(p_from date, p_to date) — security definer, đòi report.view
//   company_overview()                       — mọi người trong nhà xe, chỉ số tổng
//   public.fuel_reports / documents / shipments / vehicles — đọc trực tiếp, RLS quyết định phạm vi
//
// KHÔNG có hàm ghi nào ở đây. Đặc biệt KHÔNG dùng `report_fuel(jsonb)`: hàm đó là hàm GHI
// (thêm phiếu đổ dầu), tên dễ gây nhầm là hàm đọc.
//
// Quyền chỉ quyết định có GỌI hay không; phạm vi dữ liệu vẫn do server (RLS + has_permission)
// quyết định. Lỗi quyền từ server được trả về dưới dạng trạng thái 'denied', không nuốt.

import { supabase } from './supabase';
import {
  DASH_RPC, DASH_TBL, asReport, classifyError,
  type CompanyOverview, type SalesReport, type Source, type TransportReport,
} from './dashboardLogic';

/** Bọc một lần gọi: mọi lỗi thành `Source`, không bao giờ ném ra ngoài. */
type Reply = { data: unknown; error: { message: string; code?: string } | null };
async function wrap<T>(run: () => Reply | PromiseLike<Reply>): Promise<Source<T>> {
  try {
    const { data, error } = await run();
    if (error) return { state: classifyError(error.message, error.code), message: error.message };
    return { state: 'ok', data: data as T };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { state: classifyError(msg), message: msg };
  }
}

const skipped = <T,>(): Source<T> => ({ state: 'skipped' });

/** `report_sales` — doanh thu, vé bán, theo ngày / tuyến / kênh / người bán. */
export function loadSales(from: string, to: string): Promise<Source<SalesReport>> {
  return wrap<SalesReport>(() => supabase.rpc(DASH_RPC.sales, { p_from: from, p_to: to })).then((s) =>
    s.state === 'ok' ? (asReport<SalesReport>(s.data) ? s : { state: 'error', message: 'Máy chủ trả dữ liệu bán vé không hợp lệ.' }) : s,
  );
}

/** `report_transport` — chuyến, tuyến, xe, lái xe, hợp đồng trong kỳ. */
export function loadTransport(from: string, to: string): Promise<Source<TransportReport>> {
  return wrap<TransportReport>(() => supabase.rpc(DASH_RPC.transport, { p_from: from, p_to: to })).then((s) =>
    s.state === 'ok' ? (asReport<TransportReport>(s.data) ? s : { state: 'error', message: 'Máy chủ trả dữ liệu vận tải không hợp lệ.' }) : s,
  );
}

/** `company_overview` — số xe, tuyến, nhân sự, điểm dừng của cả nhà xe. */
export function loadOverview(): Promise<Source<CompanyOverview>> {
  return wrap<CompanyOverview>(() => supabase.rpc(DASH_RPC.overview)).then((s) =>
    s.state === 'ok' ? (asReport<CompanyOverview>(s.data) ? s : { state: 'error', message: 'Máy chủ trả dữ liệu tổng quan không hợp lệ.' }) : s,
  );
}

/**
 * Đếm phiếu đổ dầu đang chờ duyệt (`fuel_reports.status = 'cho'`).
 * RLS của bảng: `fuel.view` hoặc đúng hồ sơ của mình — nên con số này luôn nằm trong phạm vi
 * người dùng được xem. Chỉ lấy count, không tải nội dung phiếu.
 */
export function loadFuelPending(canView: boolean): Promise<Source<number>> {
  if (!canView) return Promise.resolve(skipped<number>());
  return wrap<number>(async () => {
    const { count, error } = await supabase
      .from(DASH_TBL.fuelReports)
      .select('id', { head: true, count: 'exact' })
      .eq('status', 'cho');
    return { data: count ?? 0, error };
  });
}

/**
 * Đếm hồ sơ (giấy tờ xe) hết hạn trong `days` ngày tới.
 * RLS `documents_select` áp `can_read_documents(owner_kind)` + phạm vi xe, nên người chỉ thấy
 * xe mình cũng chỉ đếm được giấy tờ của xe mình — đúng ý đồ phân quyền hiện có.
 */
export function loadDocsExpiring(canView: boolean, days = 30): Promise<Source<number>> {
  if (!canView) return Promise.resolve(skipped<number>());
  const to = new Date();
  to.setDate(to.getDate() + days);
  const iso = `${to.getFullYear()}-${String(to.getMonth() + 1).padStart(2, '0')}-${String(to.getDate()).padStart(2, '0')}`;
  const today = new Date();
  const from = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return wrap<number>(async () => {
    const { count, error } = await supabase
      .from(DASH_TBL.documents)
      .select('id', { head: true, count: 'exact' })
      .eq('is_current', true)
      .gte('expires_on', from)
      .lte('expires_on', iso);
    return { data: count ?? 0, error };
  });
}

/**
 * Đếm hàng hóa đang trên đường (chưa giao, chưa hủy).
 * `shipments.status` có 5 giá trị thật: nhan / tren_xe / den / giao / huy (xem migration gui_hang).
 */
export function loadParcelsInTransit(canView: boolean): Promise<Source<number>> {
  if (!canView) return Promise.resolve(skipped<number>());
  return wrap<number>(async () => {
    const { count, error } = await supabase
      .from(DASH_TBL.shipments)
      .select('id', { head: true, count: 'exact' })
      .in('status', ['nhan', 'tren_xe', 'den']);
    return { data: count ?? 0, error };
  });
}

/** Toàn bộ dữ liệu Dashboard của một kỳ, tải song song. Nguồn không có quyền ⇒ 'skipped'. */
export interface DashData {
  sales: Source<SalesReport>;
  transport: Source<TransportReport>;
  overview: Source<CompanyOverview>;
  fuelPending: Source<number>;
  docsExpiring: Source<number>;
  parcelsTransit: Source<number>;
}

export function loadDashboard(input: {
  from: string; to: string;
  can: { revenue: boolean; trips: boolean; fuel: boolean; docs: boolean; parcels: boolean };
}): Promise<DashData> {
  const { from, to, can } = input;
  return Promise.all([
    // Chỉ gọi khi có quyền: người không có report.view sẽ nhận trạng thái 'skipped' thay vì
    // một lỗi quyền — nhưng server vẫn là nơi kiểm tra nếu gọi sai.
    can.revenue ? loadSales(from, to) : Promise.resolve(skipped<SalesReport>()),
    can.trips ? loadTransport(from, to) : Promise.resolve(skipped<TransportReport>()),
    loadOverview(),
    loadFuelPending(can.fuel),
    loadDocsExpiring(can.docs),
    loadParcelsInTransit(can.parcels),
  ]).then(([sales, transport, overview, fuelPending, docsExpiring, parcelsTransit]) =>
    ({ sales, transport, overview, fuelPending, docsExpiring, parcelsTransit }));
}
