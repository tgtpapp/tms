// SA05 — Ngữ nghĩa lịch bảo trì (thuần, kiểm thử được bằng deno test).
// Trích xuất từ index.ts giữ nguyên hành vi; cron action gọi các hàm này.
// Phân biệt rõ: `enabled` là công tắc toàn hệ thống; `schedule_mode` quyết định
// KHI NÀO cron được phép dispatch: manual = chỉ khi Super Admin đã chọn ngày đó
// (chạy theo yêu cầu, không tự chạy hằng ngày); recurring = theo thứ đã chọn
// (hoặc ngày được chọn thủ công); date_range = trong khoảng ngày (hoặc ngày được chọn).

export const TIME_ZONE = "Asia/Ho_Chi_Minh";

const WEEKDAY_BY_NAME: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export type ScheduleParts = { date: string; weekday: number; minutes: number };

export function localScheduleParts(now = new Date(), timeZone: string = TIME_ZONE): ScheduleParts {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now).map((part) => [part.type, part.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: WEEKDAY_BY_NAME[parts.weekday] ?? -1,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

// Cửa sổ giờ trong ngày; start === end nghĩa là cả ngày. Hỗ trợ qua nửa đêm
// (start > end, ví dụ 22:00→06:00) theo ngữ nghĩa [start, end) vòng tròn.
export function isWithinWindow(startValue: string, endValue: string, minutes: number): boolean {
  const parse = (value: string) => {
    const [hours, mins] = value.slice(0, 5).split(":").map(Number);
    return hours * 60 + mins;
  };
  const start = parse(startValue);
  const end = parse(endValue);
  if (start === end) return true;
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

export type ScheduleSettings = {
  schedule_mode: string;
  start_time: string;
  end_time: string;
  weekdays?: number[] | null;
  date_from?: string | null;
  date_to?: string | null;
  selected_dates?: string[] | null;
};

export function isDayAllowed(settings: ScheduleSettings, local: ScheduleParts): boolean {
  const selectedDates = (settings.selected_dates ?? []) as string[];
  const selectedToday = selectedDates.includes(local.date);
  const dateRangeToday = Boolean(settings.date_from && settings.date_to
    && settings.date_from <= local.date && local.date <= settings.date_to);
  const recurringToday = ((settings.weekdays ?? []) as number[]).includes(local.weekday);
  // Mode lạ (gõ sai/giá trị hỏng) → KHÔNG cho phép: nhánh cuối mặc định theo
  // date_range trước đây có thể tự dispatch khi cấu hình hỏng, trái học thuyết
  // fail-closed (isScheduleModeKnown). Chỉ ba mode đã biết mới có ngữ nghĩa.
  const dayAllowed = settings.schedule_mode === "manual" ? selectedToday
    : settings.schedule_mode === "recurring" ? recurringToday || selectedToday
    : settings.schedule_mode === "date_range" ? dateRangeToday || selectedToday
    : false;
  return dayAllowed;
}

export function isTickAllowed(settings: ScheduleSettings, local: ScheduleParts): boolean {
  return isDayAllowed(settings, local) && isWithinWindow(settings.start_time, settings.end_time, local.minutes);
}

// Chỉ nhận mode hợp lệ; mode lạ → false (fail-closed, không tự dispatch).
export function isScheduleModeKnown(mode: string): boolean {
  return mode === "manual" || mode === "recurring" || mode === "date_range";
}
