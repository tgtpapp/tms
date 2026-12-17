// Khóa ngày và chu kỳ đổi banner — DÙNG CHUNG cho giao diện và Edge Function.
// Hai bản sao phải GIỐNG HỆT BYTE (kiểm bằng test:unit/dailyAiBanner.test.ts):
//   web/src/lib/dailyAiBanner.ts
//   supabase/functions/_shared/daily_ai_banner.ts
// Sửa một bên phải sửa cả bên kia, nếu không banner sẽ âm thầm không đổi theo ngày.

const DAY_MS = 24 * 60 * 60 * 1000;

function vietnamParts(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

/** Ngày lịch hiện tại ở Việt Nam, dùng để dựng bộ ảnh trước giờ kích hoạt buổi trưa. */
export function getVietnamCalendarDayKey(date: Date = new Date()): string {
  const p = vietnamParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

/** Khóa ngày banner: mỗi chu kỳ bắt đầu lúc 12:00 trưa theo giờ Việt Nam. */
export function getVietnamDayKey(date: Date = new Date()): string {
  const bannerDay = new Date(date.getTime() - 12 * 60 * 60 * 1000);
  return getVietnamCalendarDayKey(bannerDay);
}

/** Số mili-giây còn lại đến lần đổi banner lúc 12:00 trưa Việt Nam kế tiếp. */
export function getNextVietnamNoonDelay(now: Date = new Date()): number {
  const p = vietnamParts(now);
  const [year, month, day] = [Number(p.year), Number(p.month), Number(p.day)];
  const todayNoonUtc = Date.UTC(year, month - 1, day, 5, 0, 0);
  const target = now.getTime() < todayNoonUtc ? todayNoonUtc : todayNoonUtc + DAY_MS;
  return Math.max(1000, target - now.getTime());
}

/** Cùng bundle + cùng giờ máy chủ cho ra cùng slide trên mọi thiết bị; không phụ thuộc lần tải trang. */
export function getDailyBannerRotationIndex(day: string, now: Date, imageCount = 7, intervalMs = 10_000): number {
  if (imageCount < 1 || intervalMs < 1) return 0;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return 0;
  const noonUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 5, 0, 0);
  const elapsed = Math.max(0, now.getTime() - noonUtc);
  return Math.floor(elapsed / intervalMs) % imageCount;
}
