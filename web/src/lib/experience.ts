export type ExperienceMode = 'classic' | 'premium';

const KEY = 'tms.experience-mode';

/** Premium Enterprise là mặc định cho thiết bị chưa từng tùy chỉnh; lựa chọn Classic đã lưu vẫn được tôn trọng. */
export function getExperienceMode(): ExperienceMode {
  try { return localStorage.getItem(KEY) === 'classic' ? 'classic' : 'premium'; }
  catch { return 'premium'; }
}

export function setExperienceMode(mode: ExperienceMode): void {
  try { localStorage.setItem(KEY, mode); } catch { /* storage có thể bị chặn */ }
  document.documentElement.dataset.experience = mode;
  window.dispatchEvent(new Event('tms-experience'));
}

/** Áp dụng lựa chọn riêng của thiết bị trước khi React vẽ giao diện. */
export function initExperienceMode(): void {
  document.documentElement.dataset.experience = getExperienceMode();
}
