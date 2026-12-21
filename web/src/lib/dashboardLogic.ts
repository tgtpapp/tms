// Dashboard Premium Enterprise — phần LOGIC THUẦN (không import supabase, không gọi mạng).
// Tách riêng để `node --test` kiểm được mà không cần trình duyệt / máy chủ.
//
// Nguyên tắc:
//  - Không có số liệu giả. Thiếu dữ liệu ⇒ trả `null`, giao diện hiện "—" kèm lý do.
//  - Không tự suy đoán tên bảng / RPC: mọi nguồn đều có thật trong supabase/migrations
//    (xem chú thích từng nhóm bên dưới).
//  - Quyền chỉ dùng để ẨN/HIỆN ở giao diện. Server (RLS + security definer + app.has_permission)
//    vẫn là nơi quyết định cuối cùng; lỗi quyền từ server được hiển thị như một trạng thái,
//    không bị nuốt.

import type { Permissions } from './permissions';

// ---------------------------------------------------------------- Nguồn dữ liệu (đã xác minh)

/**
 * Các RPC đọc sẵn có — KHÔNG có RPC nào ở đây ghi dữ liệu.
 * Ghi chú vì sao loại `report_fuel`: hàm đó là `report_fuel(p jsonb) returns uuid` và THÊM
 * phiếu đổ dầu (insert vào public.fuel_reports) — tuyệt đối không gọi từ Dashboard.
 */
export const DASH_RPC = {
  /** public.report_sales(p_from date, p_to date) — security definer, đòi quyền report.view */
  sales: 'report_sales',
  /** public.report_transport(p_from date, p_to date) — security definer, đòi quyền report.view */
  transport: 'report_transport',
  /** public.company_overview() — mọi người trong nhà xe; chỉ số tổng, không dữ liệu cá nhân */
  overview: 'company_overview',
} as const;

/** Bảng đọc trực tiếp (RLS quyết định phạm vi). Mỗi bảng đều có `tenant_id` + policy select. */
export const DASH_TBL = {
  /** public.fuel_reports — policy select to authenticated using fuel.view hoặc hồ sơ của mình */
  fuelReports: 'fuel_reports',
  /** public.documents — policy theo can_read_documents(owner_kind) + phạm vi xe */
  documents: 'documents',
  /** public.shipments — grant select to authenticated + policy shipments_select */
  shipments: 'shipments',
  /** public.vehicles — policy có vehicle_self_only() cho vai trò chỉ thấy xe mình */
  vehicles: 'vehicles',
} as const;

// ---------------------------------------------------------------- Khoảng thời gian

export type Period = 'hom_nay' | '7_ngay' | '30_ngay' | 'thang_nay';

export const PERIODS: { id: Period; label: string }[] = [
  { id: 'hom_nay', label: 'Hôm nay' },
  { id: '7_ngay', label: '7 ngày' },
  { id: '30_ngay', label: '30 ngày' },
  { id: 'thang_nay', label: 'Tháng này' },
];

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Khoảng ngày [from, to] cho một kỳ, tính theo giờ ĐỊA PHƯƠNG của thiết bị.
 * `report_sales` / `report_transport` giới hạn tối đa 400 ngày — mọi kỳ ở đây đều dưới mức đó.
 */
export function periodRange(p: Period, now: Date = new Date()): { from: string; to: string } {
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let from: Date;
  switch (p) {
    case 'hom_nay': from = to; break;
    case '7_ngay': from = new Date(to); from.setDate(from.getDate() - 6); break;
    case '30_ngay': from = new Date(to); from.setDate(from.getDate() - 29); break;
    case 'thang_nay': from = new Date(now.getFullYear(), now.getMonth(), 1); break;
  }
  return { from: iso(from), to: iso(to) };
}

// ---------------------------------------------------------------- Quyền xem từng nhóm

/**
 * Mã quyền dùng ở Dashboard — TẤT CẢ đều có trong bảng public.permissions
 * (seed ở 20261118120000_nen_tang_phan_quyen.sql và các migration thêm mã sau đó).
 */
export const DASH_PERM = {
  revenue: 'report.view',
  tickets: 'report.view',
  trips: 'trip.view',
  parcels: 'parcel.view',
  vehicles: 'vehicle.view',
  fuel: 'fuel.view',
  staff: 'staff.view',
  repairs: 'repair.view',
  docs: 'archive.view',
  ai: 'ai.use',
} as const;

export type SectionKey = 'tn' | 'kh' | 'hd' | 'cc';

/** Bốn nhóm của Dashboard, mỗi nhóm chỉ hiện khi người dùng có ít nhất một quyền trong nhóm. */
export const SECTIONS: { key: SectionKey; title: string; hint: string; needs: string[] }[] = [
  { key: 'tn', title: 'Tài chính', hint: 'Doanh thu & vé bán', needs: [DASH_PERM.revenue] },
  { key: 'kh', title: 'Khách hàng', hint: 'Chuyến & hàng hóa', needs: [DASH_PERM.trips, DASH_PERM.parcels] },
  { key: 'hd', title: 'Hoạt động', hint: 'Phương tiện & nhiên liệu', needs: [DASH_PERM.vehicles, DASH_PERM.fuel, DASH_PERM.repairs] },
  { key: 'cc', title: 'Nguồn lực', hint: 'Nhân sự & hồ sơ', needs: [DASH_PERM.staff, DASH_PERM.docs] },
];

/** Nhóm nào được hiện. Chủ nhà xe (có mọi quyền) thấy cả bốn. */
export function visibleSections(has: (perm: string) => boolean): SectionKey[] {
  return SECTIONS.filter((s) => s.needs.some((n) => has(n))).map((s) => s.key);
}

/**
 * Quyền chi tiết theo từng thẻ/biểu đồ. `false` = không truy vấn nguồn đó (không tải dữ liệu
 * mình không được xem) và thẻ không hiện.
 */
export function dashCapabilities(perms: Permissions): Record<keyof typeof DASH_PERM, boolean> {
  const has = (p: string) => perms.hasAnywhere(p);
  return {
    revenue: has(DASH_PERM.revenue),
    tickets: has(DASH_PERM.tickets),
    trips: has(DASH_PERM.trips),
    parcels: has(DASH_PERM.parcels),
    vehicles: has(DASH_PERM.vehicles),
    fuel: has(DASH_PERM.fuel),
    staff: has(DASH_PERM.staff),
    repairs: has(DASH_PERM.repairs),
    docs: has(DASH_PERM.docs),
    ai: has(DASH_PERM.ai),
  };
}

/** Có ít nhất một nhóm để hiện (nếu không: màn hình nói rõ "chưa được cấp quyền xem số liệu"). */
export const hasAnyDashboardData = (caps: Record<keyof typeof DASH_PERM, boolean>) =>
  caps.revenue || caps.trips || caps.parcels || caps.vehicles || caps.fuel || caps.staff || caps.docs || caps.repairs;

// ---------------------------------------------------------------- Trạng thái nạp

/** Một nguồn dữ liệu: hoặc có dữ liệu, hoặc không xem được kèm lý do cụ thể. */
export type Source<T> =
  | { state: 'ok'; data: T }
  | { state: 'skipped' }                                  // không có quyền ⇒ không gọi
  | { state: 'denied'; message: string }                  // server từ chối quyền
  | { state: 'network'; message: string }                 // mất kết nối
  | { state: 'error'; message: string };                  // lỗi máy chủ / lỗi truy vấn khác

/** Phân loại câu lỗi Postgres/PostgREST. Dùng chung cho mọi nguồn. */
export function classifyError(message: string, code?: string): 'denied' | 'network' | 'error' {
  const m = (message || '').toLowerCase();
  if (code === '42501' || code === 'PGRST301' || code === 'PGRST302') return 'denied';
  if (/permission denied|không có quyền|row-level security|not authorized|jwt/.test(m)) return 'denied';
  if (/failed to fetch|networkerror|network error|econnreset|econnrefused|etimedout|timeout|aborted|offline/.test(m)) return 'network';
  return 'error';
}

/** Câu tiếng Việt cho người dùng cuối, theo trạng thái của một nguồn. */
export function sourceNote<T>(s: Source<T>, what: string): string | null {
  if (s.state === 'ok') return null;
  if (s.state === 'skipped') return null;
  if (s.state === 'denied') return `Bạn không có quyền xem ${what}.`;
  if (s.state === 'network') return `Mất kết nối khi tải ${what}.`;
  return `Không tải được ${what}.`;
}

export const dataOf = <T,>(s: Source<T>): T | null => (s.state === 'ok' ? s.data : null);

// ---------------------------------------------------------------- Số liệu

/**
 * Định dạng số theo cách người Việt đọc: 1.234.567. Giá trị null/không hợp lệ ⇒ "—"
 * (không bao giờ hiện 0 thay cho "không có dữ liệu").
 */
export function fmtNum(v: unknown, digits = 0): string {
  const n = typeof v === 'number' ? v : Number(v);
  if (v === null || v === undefined || v === '' || !Number.isFinite(n)) return '—';
  return n.toLocaleString('vi-VN', { maximumFractionDigits: digits });
}

/** Tiền: rút gọn cho thẻ KPI lớn (1,2 tỷ / 350 triệu / 12.500 đ). */
export function fmtMoney(v: unknown): string {
  const n = typeof v === 'number' ? v : Number(v);
  if (v === null || v === undefined || v === '' || !Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} tỷ`;
  if (a >= 1e6) return `${(n / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tr`;
  return `${Math.round(n).toLocaleString('vi-VN')} đ`;
}

/** Phần trăm có kẹp 0..100; mẫu số 0 ⇒ "--" (không chia cho 0 để ra Infinity). */
export function pct(part: unknown, whole: unknown): string {
  const p = Number(part), w = Number(whole);
  if (!Number.isFinite(p) || !Number.isFinite(w) || w <= 0) return '—';
  return `${Math.max(0, Math.min(100, (p / w) * 100)).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%`;
}

// ---------------------------------------------------------------- Hình dạng dữ liệu RPC

/** `report_sales` — chỉ khai báo trường Dashboard dùng, đúng theo jsonb hàm trả về. */
export interface SalesReport {
  total?: { tickets?: number; paid?: number; revenue?: number; unpaid?: number; seats?: number; trips?: number };
  days?: { day: string; trips?: number; seats?: number; tickets?: number; revenue?: number; unpaid?: number }[];
  routes?: { name: string; trips?: number; tickets?: number; revenue?: number; unpaid?: number }[];
  channels?: { name: string; tickets?: number; revenue?: number }[];
  sellers?: { name: string; tickets?: number; revenue?: number }[];
}

/** `report_transport` */
export interface TransportReport {
  routes?: { name: string; trips?: number; cancelled?: number; no_vehicle?: number; km?: number }[];
  vehicles?: { plate: string; trips?: number; days?: number; km_gps?: number; fuel_l?: number; repair_cost?: number; charters?: number }[];
  drivers?: { name: string; main?: number; second?: number; assistant?: number; days?: number }[];
  charters?: { count?: number; value?: number };
}

/** `company_overview` */
export interface CompanyOverview {
  vehicles?: { total?: number; types?: { name: string; count: number }[] };
  routes?: { name: string; km?: number; di?: number; ve?: number; first?: string; last?: string }[];
  staff?: { lanes?: number; crew?: number; office?: number };
  stops?: number;
  offices?: string[];
}

/**
 * Đọc `jsonb` trả về mà không tin tưởng hình dạng: nếu không phải object thì coi như lỗi
 * (tránh vẽ biểu đồ từ `null`).
 */
export function asReport<T>(v: unknown): T | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as T) : null;
}

// ---------------------------------------------------------------- Biểu đồ (SVG thuần)

export interface ChartPoint { label: string; value: number }

/**
 * Thu gọn chuỗi điểm cho biểu đồ: bỏ điểm không có số, gộp về tối đa `max` điểm bằng cách
 * cộng dồn theo nhóm liên tiếp. Giữ nguyên thứ tự thời gian.
 */
export function chartPoints(rows: { label?: unknown; value?: unknown }[] | undefined, max = 14): ChartPoint[] {
  const pts: ChartPoint[] = [];
  for (const r of rows ?? []) {
    // Chú ý: Number(null) === 0 và Number('') === 0 — phải loại null/rỗng TRƯỚC khi đổi số,
    // nếu không ngày không có doanh thu sẽ bị vẽ thành điểm 0 (sai bản chất dữ liệu).
    const raw = r?.value;
    if (raw === null || raw === undefined || raw === '') continue;
    const v = Number(raw);
    if (!Number.isFinite(v)) continue;
    pts.push({ label: String(r?.label ?? ''), value: v });
  }
  if (pts.length <= max) return pts;
  const size = Math.ceil(pts.length / max);
  const out: ChartPoint[] = [];
  for (let i = 0; i < pts.length; i += size) {
    const chunk = pts.slice(i, i + size);
    out.push({ label: chunk[0].label, value: chunk.reduce((s, x) => s + x.value, 0) });
  }
  return out;
}

/**
 * Toạ độ cho biểu đồ cột/đường trong khung w×h, chừa lề trên/dưới.
 * Trả `null` nếu không có điểm nào có giá trị > 0 — giao diện hiện "chưa có dữ liệu"
 * thay vì vẽ một đường phẳng gây hiểu nhầm là doanh thu bằng 0.
 */
export function sparkGeometry(points: ChartPoint[], w: number, h: number): { x: number; y: number; v: number; label: string }[] | null {
  const real = points.filter((p) => Number.isFinite(p.value));
  if (!real.length) return null;
  const maxV = Math.max(...real.map((p) => p.value), 0);
  if (maxV <= 0) return null;                       // toàn 0 ⇒ không có gì để vẽ
  const pad = 6;
  const usable = Math.max(1, h - pad * 2);
  const step = real.length > 1 ? w / (real.length - 1) : 0;
  return real.map((p, i) => ({
    x: real.length > 1 ? i * step : w / 2,
    y: pad + usable - (Math.max(0, p.value) / maxV) * usable,
    v: p.value,
    label: p.label,
  }));
}

/** Đường polyline SVG từ hình học ở trên (rỗng nếu không có gì để vẽ). */
export function sparkPath(geo: { x: number; y: number }[] | null): string {
  if (!geo || !geo.length) return '';
  return geo.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
}

/** Nhãn ngày ngắn: 2026-12-05 → 05/12. Không hợp lệ thì trả nguyên chuỗi. */
export function shortDay(day: unknown): string {
  const s = String(day ?? '');
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? `${m[3]}/${m[2]}` : s;
}

// ---------------------------------------------------------------- Cảnh báo vận hành

export type AlertTone = 'bad' | 'warn' | 'info';
export interface Alert { tone: AlertTone; title: string; detail: string; count: number }

/**
 * Dựng danh sách cảnh báo TỪ DỮ LIỆU THẬT đã tải, không bịa mục nào.
 * Mỗi mục chỉ xuất hiện khi con số tương ứng > 0.
 */
export function buildAlerts(input: {
  sales: SalesReport | null;
  transport: TransportReport | null;
  overview: CompanyOverview | null;
  fuelPending: number | null;
  docsExpiring: number | null;
}): Alert[] {
  const out: Alert[] = [];

  // Chuyến chưa xếp xe — report_transport.routes[].no_vehicle (đếm trip status='mo' and vehicle_id is null)
  const noVehicle = (input.transport?.routes ?? []).reduce((s, r) => s + Number(r.no_vehicle ?? 0), 0);
  if (noVehicle > 0) out.push({ tone: 'bad', title: 'Chuyến chưa xếp xe', detail: 'Cần phân công xe trước giờ khởi hành.', count: noVehicle });

  // Chuyến đã hủy trong kỳ
  const cancelled = (input.transport?.routes ?? []).reduce((s, r) => s + Number(r.cancelled ?? 0), 0);
  if (cancelled > 0) out.push({ tone: 'warn', title: 'Chuyến đã hủy trong kỳ', detail: 'Kiểm tra lý do hủy và hoàn tiền cho khách.', count: cancelled });

  // Vé đặt chưa thanh toán — report_sales.total.unpaid là TIỀN, không phải số vé
  const unpaid = Number(input.sales?.total?.unpaid ?? 0);
  if (unpaid > 0) out.push({ tone: 'warn', title: 'Vé đặt chưa thu tiền', detail: 'Theo dõi để thu trước khi xe chạy.', count: unpaid });

  // Hồ sơ xe sắp hết hạn — số đếm lấy từ truy vấn documents
  if (input.docsExpiring !== null && input.docsExpiring > 0) {
    out.push({ tone: 'warn', title: 'Hồ sơ sắp hết hạn', detail: 'Giấy tờ xe hết hạn trong 30 ngày tới.', count: input.docsExpiring });
  }

  // Phiếu đổ dầu chờ duyệt — fuel_reports.status = 'cho'
  if (input.fuelPending !== null && input.fuelPending > 0) {
    out.push({ tone: 'info', title: 'Phiếu dầu chờ duyệt', detail: 'Mở Nhiên liệu để duyệt phiếu lái xe gửi.', count: input.fuelPending });
  }

  return out;
}

/** Tổng số việc đang chờ xử lý (dùng cho huy hiệu trên Header). */
export const alertTotal = (alerts: Alert[]) => alerts.reduce((s, a) => s + a.count, 0);

/** Lời chào theo giờ trong ngày (giờ địa phương của thiết bị). */
export function greeting(now: Date = new Date()): string {
  const h = now.getHours();
  if (h < 11) return 'Chào buổi sáng';
  if (h < 14) return 'Chào buổi trưa';
  if (h < 18) return 'Chào buổi chiều';
  return 'Chào buổi tối';
}

/** Tên gọi ngắn: "Nguyễn Văn An" → "An" (lấy từ cuối); rỗng thì trả chuỗi rỗng. */
export function firstName(full: string | null | undefined): string {
  const parts = String(full ?? '').trim().split(/\s+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}

// ---------------------------------------------------------------- Ngày giờ

/** "Thứ Sáu, 05/12/2026" theo giờ địa phương. */
export function longDate(d: Date = new Date()): string {
  const thu = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'][d.getDay()];
  return `${thu}, ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

/** "14:35" */
export function clock(d: Date = new Date()): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
