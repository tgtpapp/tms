import type { CSSProperties } from 'react';
// Bộ icon theo từng tài khoản: lưu trên máy này theo khóa tms_icon_pack_<userId>, áp dụng ngay lên toàn giao diện
// (thuộc tính data-icon-pack trên <html>; luật ánh xạ nằm trong iconPacks.css, sinh bởi scripts/gen-icon-packs.mjs).
export const ICON_PACKS = [
  { id: 'glassy', name: 'Kính mờ Pastel', desc: 'Bộ nhận diện icon duy nhất của TMS: nền kính mờ trong suốt, gradient pastel lavender–mint, viền sáng và bóng nổi nhẹ.' },
] as const;
export type IconPackId = typeof ICON_PACKS[number]['id'];
export const ICON_PACK_CHANGED_EVENT = 'tms-icon-pack-changed';

/** Màu nền phụ cho nhóm menu; không phải lựa chọn bộ icon. */
export const GROUP_COLORS: Record<string, string> = {
  'Bán vé & điều hành': '#2563eb',
  'Danh mục': '#0d9488',
  'Quản trị': '#7c3aed',
};
export const NEUTRAL_ICON = '#334155';
export interface IconPackChangeDetail { userId: string; pack: IconPackId }

/** Bộ "Kính mờ Pastel": cặp gradient pastel và màu nét theo nhóm chức năng; mục ngoài nhóm dùng cặp mặc định (tím lavender → xanh mint) */
const GLASSY_TONES: Record<string, { a: string; b: string; ink: string }> = {
  'Bán vé & điều hành': { a: '#fbcfe8', b: '#e9d5ff', ink: '#9d174d' }, // hồng phấn → tím nhạt
  'Danh mục': { a: '#ccfbf1', b: '#bae6fd', ink: '#115e59' },         // xanh ngọc → xanh dương nhạt
  'Quản trị': { a: '#fed7aa', b: '#fef9c3', ink: '#7c2d12' },         // cam đào → vàng nhạt
};
const GLASSY_DEF = { a: '#e9d5ff', b: '#ccfbf1', ink: '#3b0764' };
/** Biến CSS của bộ Kính mờ cho một mục menu (nhóm) — dùng trên phần tử chứa icon */
export function glassyVars(group?: string): CSSProperties {
  const t = (group && GLASSY_TONES[group]) || GLASSY_DEF;
  return { '--gl-a': t.a, '--gl-b': t.b, '--gl-ink': t.ink } as CSSProperties;
}
export const ICON_PACK_DEF: IconPackId = 'glassy';

const keyOf = (uid: string) => `tms_icon_pack_${uid}`;

/** Bộ icon đã chọn của tài khoản (chưa chọn: mặc định Kính mờ Pastel) */
export function getIconPack(uid: string | null | undefined): IconPackId {
  if (!uid) return ICON_PACK_DEF;
  try {
    const key = keyOf(uid);
    const v = localStorage.getItem(key);
    // TMS chỉ còn một bộ icon Pastel kính mờ; mọi lựa chọn cũ được chuẩn hóa về bộ duy nhất.
    if (v !== 'glassy') {
      if (v !== null) localStorage.setItem(key, 'glassy');
      return ICON_PACK_DEF;
    }
    return 'glassy';
  } catch { return ICON_PACK_DEF; }
}

/** Áp dụng bộ icon lên toàn giao diện ngay lập tức */
export function applyIconPack(id: IconPackId): void {
  document.documentElement.setAttribute('data-icon-pack', id);
}

/** Chọn bộ icon cho tài khoản này và áp dụng ngay */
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

/** Khôi phục mặc định (Kính mờ Pastel) cho tài khoản này */
export function resetIconPack(uid: string): void {
  try { localStorage.removeItem(keyOf(uid)); } catch { /* bỏ qua */ }
  applyIconPack(ICON_PACK_DEF);
  emitIconPackChange(uid, ICON_PACK_DEF);
}
