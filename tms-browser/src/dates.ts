// Xử lý ngày thuần (không phụ thuộc trình duyệt). Múi giờ nghiệp vụ: Việt Nam (UTC+7).
import { AgentError, ERROR_CODES } from './errors.js';

export interface YMD {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
}

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseIsoDate(value: string): YMD {
  const m = ISO_RE.exec(value);
  if (!m) throw new AgentError(ERROR_CODES.BAD_DATE);
  const ymd = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  if (!isValidYmd(ymd)) throw new AgentError(ERROR_CODES.BAD_DATE);
  return ymd;
}

export function isValidYmd(d: YMD): boolean {
  if (d.month < 1 || d.month > 12 || d.day < 1) return false;
  return d.day <= daysInMonth(d.year, d.month);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function formatIsoDate(d: YMD): string {
  return `${String(d.year).padStart(4, '0')}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
}

export function formatViDate(d: YMD): string {
  return `${String(d.day).padStart(2, '0')}/${String(d.month).padStart(2, '0')}/${d.year}`;
}

// Chuỗi ngày hiển thị trên VeXeRe: dd/mm/yyyy (chấp nhận cả d/m/yyyy).
export function parseViDate(text: string): YMD | null {
  const m = /(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{4})/.exec(text);
  if (!m) return null;
  const d = { day: Number(m[1]), month: Number(m[2]), year: Number(m[3]) };
  return isValidYmd(d) ? d : null;
}

// Tháng/năm trong tiêu đề lịch: "Tháng 12 2026", "12/2026", "Tháng 12, 2026".
export function parseMonthYear(text: string): { year: number; month: number } | null {
  const a = /tháng\s*(\d{1,2})\D{0,4}(\d{4})/i.exec(text);
  if (a) return monthYear(Number(a[2]), Number(a[1]));
  const b = /(\d{1,2})\s*\/\s*(\d{4})/.exec(text);
  if (b) return monthYear(Number(b[2]), Number(b[1]));
  return null;
}

function monthYear(year: number, month: number): { year: number; month: number } | null {
  if (month < 1 || month > 12) return null;
  return { year, month };
}

// Số bước chuyển tháng từ (fromY, fromM) đến (toY, toM). Dương = tiến tới, âm = lùi.
export function monthsBetween(from: { year: number; month: number }, to: { year: number; month: number }): number {
  return (to.year - from.year) * 12 + (to.month - from.month);
}

// Múi giờ Việt Nam: lấy ngày lịch hiện tại theo UTC+7.
export function todayInVietnam(now: Date = new Date()): YMD {
  const vn = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return { year: vn.getUTCFullYear(), month: vn.getUTCMonth() + 1, day: vn.getUTCDate() };
}
