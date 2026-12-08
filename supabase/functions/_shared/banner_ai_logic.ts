// Logic thuần cho banner AI (dùng chung Edge Function banner-ai và test ở web/tests/unit).
// Không gọi mạng, không đụng database.

/** Giữ tối đa bao nhiêu ảnh AI đang hiển thị trong kho. */
export const KEEP_AI = 10;
/** Khoảng cách tối thiểu giữa hai lần tự động (giờ). Đặt 20 để cron 03:00 hằng ngày không bị lệch giờ. */
export const CRON_MIN_HOURS = 20;

/** Yêu cầu cho ảnh: phong cảnh chung, không chữ, không logo, không biển số, không mô tả xe thật của nhà xe. */
export const AI_PROMPT =
  'Ảnh minh họa phong cảnh đường quốc lộ Việt Nam buổi sáng, một chiếc xe khách 16 chỗ màu trắng đi trên đường xa, ' +
  'nền núi và cây xanh, ánh sáng dịu, phong cách chụp ảnh quảng cáo. Không có chữ, không có logo, không có biển số, ' +
  'không có người đứng gần ống kính.';

/** Các ảnh AI (đang còn hiệu lực) vượt quá KEEP_AI thì trả về số slot cần gỡ, ưu tiên gỡ ảnh cũ nhất (slot nhỏ nhất). */
export function aiToRetire(rows: { slot: number; source: string; removed: boolean }[], keep = KEEP_AI): number[] {
  const live = rows.filter((r) => r.source === 'ai' && !r.removed).map((r) => r.slot).sort((a, b) => b - a);
  return live.slice(Math.max(0, keep));
}

/** Số ảnh còn được tạo trong tháng. */
export function budgetLeft(cap: number, usedThisMonth: number): number {
  return Math.max(0, Math.floor(cap) - usedThisMonth);
}

/** Đã đến lượt tự động chưa: lần thành công gần nhất cách đủ CRON_MIN_HOURS. */
export function shouldRunCron(lastOkAt: Date | null, now: Date, minHours = CRON_MIN_HOURS): boolean {
  if (!lastOkAt) return true;
  return now.getTime() - lastOkAt.getTime() >= minHours * 3600_000;
}

/** Slot mới cho ảnh AI: luôn sau ảnh gốc (14) và sau slot lớn nhất đã có (kể cả ảnh đã gỡ). */
export function nextSlot(maxSlot: number | null | undefined): number {
  return Math.max(14, Number(maxSlot ?? 0)) + 1;
}

/** Mốc đầu tháng theo giờ Việt Nam (UTC+7), trả về ISO để so sánh với created_at. */
export function vnMonthStartIso(now: Date): string {
  const vn = new Date(now.getTime() + 7 * 3600_000);
  return new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), 1) - 7 * 3600_000).toISOString();
}
