export type ExperienceMode = 'classic' | 'premium';

const KEY = 'tms.experience-mode';
const CLASSIC_ROLLOUT_KEY = 'tms.classic-default-rollout-v1';

/** Classic là mặc định; lựa chọn Premium chỉ được giữ nếu người dùng chọn lại sau đợt khôi phục Classic. */
export function getExperienceMode(): ExperienceMode {
  try { return localStorage.getItem(KEY) === 'premium' ? 'premium' : 'classic'; }
  catch { return 'classic'; }
}

export function setExperienceMode(mode: ExperienceMode): void {
  try { localStorage.setItem(KEY, mode); } catch { /* storage có thể bị chặn */ }
  document.documentElement.dataset.experience = mode;
  window.dispatchEvent(new Event('tms-experience'));
}

/** Đưa mọi thiết bị đang dùng mặc định Premium cũ về Classic đúng một lần khi cập nhật. */
export function initExperienceMode(): void {
  try {
    if (localStorage.getItem(CLASSIC_ROLLOUT_KEY) !== '1') {
      localStorage.setItem(KEY, 'classic');
      localStorage.setItem(CLASSIC_ROLLOUT_KEY, '1');
    }
  } catch { /* storage có thể bị chặn; getExperienceMode vẫn mặc định Classic */ }
  document.documentElement.dataset.experience = getExperienceMode();
}
