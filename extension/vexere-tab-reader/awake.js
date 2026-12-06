// Giữ máy văn phòng không ngủ hệ thống khi tiện ích đang đăng nhập TMS, để vẫn nghe lệnh Hỏi AI
// khi màn hình tắt (CPU vẫn chạy). Chỉ chặn ngủ hệ thống ('system'), không giữ màn hình sáng.
// Cần quyền "power" trong manifest. Không có API (trình duyệt cũ) thì không làm gì.
let on = false;

export function setKeepAwake(want, power = globalThis.chrome?.power) {
  if (!power?.requestKeepAwake || !power?.releaseKeepAwake) return false;
  if (want && !on) {
    power.requestKeepAwake('system');
    on = true;
  } else if (!want && on) {
    power.releaseKeepAwake();
    on = false;
  }
  return on;
}
