// Khi mở hoặc sửa một mục (chuyến, form xếp xe, popup): cuộn tới đúng chỗ, làm nổi bật tạm rồi tự tắt, và focus ô nhập đầu tiên.
// Chỉ thao tác giao diện: không đổi dữ liệu, không tạo lớp phủ.

export const EDIT_FLASH_MS = 2000;

// Ô chọn / nhập được phép focus. Không focus nút bấm (tránh Enter bấm nhầm), không focus ô ẩn, chỉ đọc hoặc bị khóa.
const FIELD = [
  'input:not([type=hidden]):not([type=file]):not([type=button]):not([type=submit]):not([type=reset]):not([disabled]):not([readonly])',
  'select:not([disabled])',
  'textarea:not([disabled]):not([readonly])',
].join(', ');

const timers = new WeakMap<HTMLElement, number>();

function reduceMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** Cuộn mượt tới giữa màn hình rồi làm nổi bật viền trong 2 giây. */
export function revealEdit(el: Element | null | undefined): void {
  if (!(el instanceof HTMLElement)) return;
  el.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'center' });
  const old = timers.get(el);
  if (old !== undefined) window.clearTimeout(old);
  el.classList.remove('edit-flash');
  void el.offsetWidth; // khởi động lại hiệu ứng nếu vừa được làm nổi bật
  el.classList.add('edit-flash');
  timers.set(el, window.setTimeout(() => {
    el.classList.remove('edit-flash');
    timers.delete(el);
  }, EDIT_FLASH_MS));
}

/** Focus ô chọn / nhập đầu tiên trong vùng. Không làm gì nếu đã có ô đang được focus bên trong vùng. */
export function focusFirstField(root: Element | null | undefined): void {
  if (!root) return;
  const active = document.activeElement;
  if (active && active !== document.body && root.contains(active)) return;
  root.querySelector<HTMLElement>(FIELD)?.focus({ preventScroll: true });
}
