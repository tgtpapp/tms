// Lớp tính toán số liệu dùng chung. Mọi tổng, đếm, đối chiếu trên app đi qua đây (xem CLAUDE.md, mục 9 "Số liệu").
// Màn hình và câu chữ chỉ đọc kết quả đã tính, không tự cộng lại hay viết thêm con số.

/**
 * Chuẩn hóa một giá trị thành số.
 * - null, undefined, chuỗi trống → 0 (ô bỏ trống coi như 0).
 * - Số hữu hạn → giữ nguyên.
 * - Chuỗi kiểu Việt Nam: "1.500.000" và "1,500,000" → 1500000 (dấu hàng nghìn); "1,5" và "1.5" → 1.5 (thập phân).
 * - Không đọc được (chữ, NaN, Infinity…) → null: đây là lỗi dữ liệu, không được coi là 0 một cách âm thầm.
 */
export function toNumber(v: unknown): number | null {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const s = v.trim().replace(/\s/g, '');
    if (s === '') return 0;
    if (/^-?\d{1,3}([.,]\d{3})+$/.test(s)) return Number(s.replace(/[.,]/g, ''));
    if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
    if (/^-?\d+,\d+$/.test(s)) return Number(s.replace(',', '.'));
    return null;
  }
  return null;
}

export interface Sum {
  /** Tổng các dòng đọc được */
  total: number;
  /** Số dòng đã cộng vào tổng */
  count: number;
  /** Số dòng không đọc được số (không cộng vào tổng); khác 0 nghĩa là dữ liệu nguồn có lỗi */
  invalid: number;
}

/** Cộng các dòng theo hàm chọn số. Dòng lỗi số được đếm riêng, không làm sai tổng. */
export function sumBy<T>(rows: readonly T[], pick: (r: T) => unknown): Sum {
  let total = 0, count = 0, invalid = 0;
  for (const r of rows) {
    const n = toNumber(pick(r));
    if (n === null) { invalid++; continue; }
    total += n;
    count++;
  }
  return { total, count, invalid };
}

export interface Counts {
  /** Tổng đầu vào */
  inputCount: number;
  /** Số hợp lệ / đã xử lý */
  processedCount: number;
  /** Số bị bỏ qua / không khớp điều kiện */
  skippedCount: number;
  /** Tổng đầu ra sau xử lý */
  outputCount: number;
}

export interface Reconcile {
  ok: boolean;
  /** Lý do không khớp, để hiện cho người dùng thay vì số liệu mập mờ */
  problems: string[];
}

/** Đối chiếu bốn mốc: đầu vào = đã xử lý + bỏ qua; đầu ra = đã xử lý. Số âm hoặc không nguyên là lỗi. */
export function reconcile(c: Counts): Reconcile {
  const problems: string[] = [];
  const parts: [string, number][] = [['đầu vào', c.inputCount], ['đã xử lý', c.processedCount], ['bỏ qua', c.skippedCount], ['đầu ra', c.outputCount]];
  for (const [name, n] of parts) {
    if (!Number.isInteger(n) || n < 0) problems.push(`Số ${name} không hợp lệ (${n})`);
  }
  if (problems.length) return { ok: false, problems };
  if (c.processedCount + c.skippedCount !== c.inputCount) {
    problems.push(`Đầu vào ${c.inputCount} không khớp: đã xử lý ${c.processedCount} + bỏ qua ${c.skippedCount}`);
  }
  if (c.outputCount !== c.processedCount) {
    problems.push(`Đầu ra ${c.outputCount} không khớp đã xử lý ${c.processedCount}`);
  }
  return { ok: problems.length === 0, problems };
}

/** Thành tiền một dòng = số lượng × đơn giá. Trả null nếu một trong hai không đọc được. */
export function lineAmount(qty: unknown, unitPrice: unknown): number | null {
  const q = toNumber(qty), p = toNumber(unitPrice);
  return q === null || p === null ? null : q * p;
}

/** Hiển thị tiền VND. Chỉ định dạng, không tính toán. */
export function formatVnd(n: number): string {
  return `${Math.round(n).toLocaleString('vi-VN')} đ`;
}
