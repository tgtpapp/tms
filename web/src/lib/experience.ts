export type ExperienceMode = 'classic' | 'premium';

const KEY = 'tms.experience-mode';
/** Đánh dấu đã chuyển mặc định sang Premium trên thiết bị này (một lần): các lựa chọn sau đó của người dùng luôn được ghi nhớ. */
const PREMIUM_DEFAULT_KEY = 'tms.premium-default-v1';

/** Premium Enterprise là giao diện MẶC ĐỊNH; Classic giữ làm phương án dự phòng —
 *  người dùng chọn Classic thì được ghi nhớ và ưu tiên hơn mặc định. */
export function getExperienceMode(): ExperienceMode {
  try { return localStorage.getItem(KEY) === 'classic' ? 'classic' : 'premium'; }
  catch { return 'premium'; }
}

export function setExperienceMode(mode: ExperienceMode): void {
  try { localStorage.setItem(KEY, mode); } catch { /* storage có thể bị chặn */ }
  // Đổi ngay trên máy chủ hiện tại — không tải lại trang, không mất phiên / dữ liệu đang nhập.
  document.documentElement.dataset.experience = mode;
  window.dispatchEvent(new Event('tms-experience'));
}

/** Áp dụng phong cách khi mở app. Lần đầu cập nhật bản Premium mặc định: thiết bị nào chưa từng chủ động
 *  chọn Classic/Premium sẽ sang Premium; sau đó mọi lựa chọn của người dùng được tôn trọng, không tự reset nữa. */
export function initExperienceMode(): void {
  try {
    if (localStorage.getItem(PREMIUM_DEFAULT_KEY) !== '1') {
      // Chỉ thiết bị CHƯA từng chủ động chọn mới sang Premium mặc định. Lựa chọn
      // Classic/Premium đã lưu từ trước (kể cả bản cũ chưa có dấu flag này) phải
      // được tôn trọng — trước đây nhánh này ghi đè cả lựa chọn Classic đã lưu.
      const saved = localStorage.getItem(KEY);
      if (saved !== 'classic' && saved !== 'premium') localStorage.setItem(KEY, 'premium');
      localStorage.setItem(PREMIUM_DEFAULT_KEY, '1');
    }
  } catch { /* storage có thể bị chặn; getExperienceMode vẫn mặc định Premium */ }
  document.documentElement.dataset.experience = getExperienceMode();
}
