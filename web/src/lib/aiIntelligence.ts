export type MetricQuality = 'thuc_te' | 'uoc_tinh' | 'du_bao' | 'khong_du_du_lieu';
export type Metric = { metric: string; label: string; unit: string; value: number | null; compare_prev: number | null; quality: MetricQuality; confidence: number | null; basis: Record<string, unknown> };
export type Factor = { metric: string; factor: string; detail: string; impact: number | null; impact_unit: string | null; evidence: Record<string, unknown> };
export type IntelRun = { run_id: string; metric_set: string; from_date: string; to_date: string; quality: string; coverage: number | null; scope: Record<string, unknown>; as_of: string; metrics: Metric[]; factors: Factor[]; conclusion?: string };
export type IntelHistory = { run_id: string; metric_set: string; from_date: string; to_date: string; quality: string; coverage: number | null; computed_at: string };
export const METRIC_SETS = [
  ['tong_quan', 'Tổng quan'], ['doanh_thu', 'Doanh thu'], ['chi_phi', 'Chi phí sửa chữa'], ['hieu_suat_xe', 'Hiệu suất xe'],
  ['hieu_qua_tuyen', 'Hiệu quả tuyến'], ['nhu_cau_van_chuyen', 'Nhu cầu vận chuyển'], ['du_bao_bao_duong', 'Dự báo bảo dưỡng'], ['chi_so_quan_tri', 'Chỉ số quản trị'],
] as const;
export const QUALITY: Record<MetricQuality, string> = { thuc_te: 'Thực tế', uoc_tinh: 'Ước tính', du_bao: 'Dự báo', khong_du_du_lieu: 'Không đủ dữ liệu' };
export const RUN_QUALITY: Record<string, string> = { day_du: 'Độ phủ tốt', mot_phan: 'Một phần kỳ', khong_du_du_lieu: 'Không đủ dữ liệu' };
export function metricValue(value: number | null, unit: string): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const number = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(value);
  const units: Record<string, string> = { dong: 'đ', phan_tram: '%', km: 'km', ngay: 'ngày', gio: 'giờ', chuyen: 'chuyến', so: '' };
  return `${number}${units[unit] ? ` ${units[unit]}` : ''}`;
}
export function qualityTone(q: string): 'ok' | 'warn' | 'bad' | 'muted' { return q === 'thuc_te' || q === 'day_du' ? 'ok' : q === 'uoc_tinh' || q === 'du_bao' || q === 'mot_phan' ? 'warn' : q === 'khong_du_du_lieu' ? 'bad' : 'muted'; }
export function dateAgo(days: number): string { const d = new Date(); d.setDate(d.getDate() - days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
export function validDates(from: string, to: string): boolean {
  const parse = (value: string): number => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number(value.slice(0, 4)) < 1) return NaN;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date.getTime() : NaN;
  };
  const a = parse(from), b = parse(to);
  return Number.isFinite(a) && Number.isFinite(b) && b >= a && (b - a) / 86400000 <= 1095;
}
export function intelRouteMatchesScope(route: { branch_id?: string | null; office_id?: string | null; branch_ids?: string[]; office_ids?: string[] }, branch: string, office: string): boolean {
  return (!branch || route.branch_id === branch || !!route.branch_ids?.includes(branch)) && (!office || route.office_id === office || !!route.office_ids?.includes(office));
}
export function intelVehicleMatchesScope(vehicle: { branch_id?: string | null; office_id?: string | null }, branch: string, office: string): boolean {
  return (!branch || vehicle.branch_id === branch) && (!office || vehicle.office_id === office);
}
export function metricSuggestion(m: Metric): string | null {
  if (m.quality === 'khong_du_du_lieu' || m.value === null) return 'Chưa đủ dữ liệu để đề xuất; bổ sung dữ liệu nguồn rồi tính lại.';
  if (m.metric === 'xe_sap_toi_moc_bao_duong' && m.value > 0) return 'Đối chiếu lịch và km hiện tại của xe trước khi lập kế hoạch bảo dưỡng. Đây là dự báo, không phải lệnh bảo dưỡng.';
  if (m.metric === 'xe_co_chay' && m.value === 0) return 'Kiểm tra xe chưa được phân công hoặc chưa có dữ liệu km trước khi kết luận về hiệu suất.';
  if (m.metric === 'lai_gop') return 'Đối chiếu thêm chi phí nhiên liệu/lương trước khi sử dụng số liệu này để ra quyết định.';
  if (m.metric.startsWith('tuyen_')) return 'Đối chiếu số chuyến và doanh thu từng tuyến trước khi điều chỉnh lịch chạy.';
  return null;
}
export function intelCsv(run: IntelRun): string {
  const escape = (v: unknown) => { let s = v == null ? '' : String(v); if (typeof v === 'string' && (/^[\s\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]*[=+@-]/u.test(s) || /^[\t\r\n]/.test(s))) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
  const rows: unknown[][] = [['Lượt', 'Chỉ số', 'Giá trị', 'Đơn vị', 'Loại', 'Độ tin cậy', 'Căn cứ', 'Từ', 'Đến', 'Thời điểm', 'Phạm vi']];
  for (const m of run.metrics) rows.push([run.run_id, m.label, m.value, m.unit, QUALITY[m.quality], m.confidence, JSON.stringify(m.basis), run.from_date, run.to_date, run.as_of, JSON.stringify(run.scope)]);
  return '\uFEFF' + rows.map((r) => r.map(escape).join(',')).join('\r\n');
}
