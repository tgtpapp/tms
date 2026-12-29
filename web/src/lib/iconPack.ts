// Bộ icon được lưu theo tài khoản trên thiết bị hiện tại.
export const ICON_PACKS = [
  { id: 'modern', name: 'Lucide Modern', desc: 'Bộ icon Lucide mới: nét outline rõ ràng, đồng nhất và tối giản.' },
] as const;
export type IconPackId = typeof ICON_PACKS[number]['id'];
export const ICON_PACK_CHANGED_EVENT = 'tms-icon-pack-changed';

export const GROUP_COLORS: Record<string, string> = {
  'Bán vé & điều hành': '#2563eb',
  'Danh mục': '#0d9488',
  'Quản trị': '#7c3aed',
};
export const NEUTRAL_ICON = '#64748b';
export interface IconPackChangeDetail { userId: string; pack: IconPackId }
export const ICON_PACK_DEF: IconPackId = 'modern';

const keyOf = (uid: string) => `tms_icon_pack_${uid}`;

export function getIconPack(uid: string | null | undefined): IconPackId {
  if (!uid) return ICON_PACK_DEF;
  try {
    const key = keyOf(uid);
    const value = localStorage.getItem(key);
    if (value !== 'modern') {
      if (value !== null) localStorage.setItem(key, 'modern');
      return ICON_PACK_DEF;
    }
    return 'modern';
  } catch { return ICON_PACK_DEF; }
}

export function applyIconPack(id: IconPackId): void {
  document.documentElement.setAttribute('data-icon-pack', id);
}

function emitIconPackChange(userId: string, pack: IconPackId) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<IconPackChangeDetail>(ICON_PACK_CHANGED_EVENT, { detail: { userId, pack } }));
  }
}

export function setIconPack(uid: string, id: IconPackId): void {
  try { localStorage.setItem(keyOf(uid), id); } catch { /* đổi trong phiên hiện tại */ }
  applyIconPack(id);
  emitIconPackChange(uid, id);
}

export function resetIconPack(uid: string): void {
  try { localStorage.removeItem(keyOf(uid)); } catch { /* đổi trong phiên hiện tại */ }
  applyIconPack(ICON_PACK_DEF);
  emitIconPackChange(uid, ICON_PACK_DEF);
}
