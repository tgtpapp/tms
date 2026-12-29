import type { CSSProperties } from 'react';
// Bộ icon theo từng tài khoản: lưu trên máy này theo khóa tms_icon_pack_<userId>.
// Bộ glyph lấy trực tiếp từ Uicons; CSS chỉ tạo nền/màu pastel, không sinh hay vẽ lại hình icon.
export const ICON_PACKS = [
  { id: 'glassy', name: 'Pastel TMS', desc: 'Icon Uicons chính thức với nền pastel dịu, màu nhận diện theo nhóm chức năng.' },
] as const;
export type IconPackId = typeof ICON_PACKS[number]['id'];
export const ICON_PACK_CHANGED_EVENT = 'tms-icon-pack-changed';

/** Màu nền pastel theo nhóm menu. */
export const GROUP_COLORS: Record<string, string> = {
  'Bán vé & điều hành': '#2563eb',
  'Danh mục': '#0d9488',
  'Quản trị': '#7c3aed',
};
export const NEUTRAL_ICON = '#334155';
export interface IconPackChangeDetail { userId: string; pack: IconPackId }

/** Bảng màu pastel riêng cho từng nhóm chức năng. */
const GLASSY_TONES: Record<string, { a: string; b: string; ink: string }> = {
  'Bán vé & điều hành': { a: '#fce7f3', b: '#fbcfe8', ink: '#9d174d' },
  'Danh mục': { a: '#ccfbf1', b: '#99f6e4', ink: '#115e59' },
  'Quản trị': { a: '#ede9fe', b: '#ddd6fe', ink: '#5b21b6' },
};
const GLASSY_DEF = { a: '#e9d5ff', b: '#ddd6fe', ink: '#6b21a8' };
/** Biến màu nhận diện cho một mục menu (nhóm). */
export function glassyVars(group?: string): CSSProperties {
  const t = (group && GLASSY_TONES[group]) || GLASSY_DEF;
  return { '--gl-a': t.a, '--gl-b': t.b, '--gl-ink': t.ink } as CSSProperties;
}
export const ICON_PACK_DEF: IconPackId = 'glassy';

const keyOf = (uid: string) => `tms_icon_pack_${uid}`;

/** Bộ icon đã chọn của tài khoản (chưa chọn: Pastel TMS). */
export function getIconPack(uid: string | null | undefined): IconPackId {
  if (!uid) return ICON_PACK_DEF;
  try {
    const key = keyOf(uid);
    const v = localStorage.getItem(key);
    if (v !== 'glassy') {
      if (v !== null) localStorage.setItem(key, 'glassy');
      return ICON_PACK_DEF;
    }
    return 'glassy';
  } catch { return ICON_PACK_DEF; }
}

/** Áp dụng icon pack lên toàn giao diện ngay lập tức. */
export function applyIconPack(id: IconPackId): void {
  document.documentElement.setAttribute('data-icon-pack', id);
}

/** Chọn bộ icon cho tài khoản này và áp dụng ngay. */
function emitIconPackChange(userId: string, pack: IconPackId) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<IconPackChangeDetail>(ICON_PACK_CHANGED_EVENT, { detail: { userId, pack } }));
  }
}

export function setIconPack(uid: string, id: IconPackId): void {
  try { localStorage.setItem(keyOf(uid), id); } catch { /* bỏ qua: vẫn đổi trong phiên này */ }
  applyIconPack(id);
  emitIconPackChange(uid, id);
}

/** Khôi phục bộ Pastel TMS cho tài khoản này. */
export function resetIconPack(uid: string): void {
  try { localStorage.removeItem(keyOf(uid)); } catch { /* bỏ qua: vẫn áp dụng trong phiên này */ }
  applyIconPack(ICON_PACK_DEF);
  emitIconPackChange(uid, ICON_PACK_DEF);
}
