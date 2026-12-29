import type { CSSProperties } from 'react';
// Bộ icon theo từng tài khoản: lưu trên máy này theo khóa tms_icon_pack_<userId>, áp dụng ngay lên toàn giao diện
// (thuộc tính data-icon-pack trên <html>; luật ánh xạ nằm trong iconPacks.css, sinh bởi scripts/gen-icon-packs.mjs).
export const ICON_PACKS = [
  { id: 'outline', name: 'Nét mảnh hiện đại', desc: 'Nét thanh mảnh đều nhau, đơn sắc trung tính, dễ nhìn lâu. Mặc định.' },
  { id: 'solid', name: 'Đổ đầy rõ nét', desc: 'Biểu tượng đặc ruột, tương phản cao, dễ nhận diện nhanh.' },
  { id: 'ai-neural', name: 'AI Neural · Mạng nơ-ron', desc: 'Phong cách AI tương lai: lõi gradient xanh–tím, viền phát sáng và mạch kết nối dạng node; khác biệt rõ với bộ nét mảnh và đổ đầy.' },
  { id: 'colored', name: 'Đa sắc phân nhóm', desc: 'Mỗi nhóm mục menu một màu riêng, dễ nhớ theo màu.' },
  { id: 'glassy', name: 'Kính mờ Pastel hiện đại (Glassy Gradient)', desc: 'Icon đặt trong khung vuông bo góc nền gradient pastel, hiệu ứng kính mờ (glassmorphism) và đổ bóng nổi khối nhẹ.' },
] as const;
export type IconPackId = typeof ICON_PACKS[number]['id'];
export const ICON_PACK_CHANGED_EVENT = 'tms-icon-pack-changed';
export interface IconPackChangeDetail { userId: string; pack: IconPackId }

/** Màu theo nhóm chức năng của thanh bên — chỉ bộ "Đa sắc phân nhóm" dùng; các bộ khác dùng một tông trung tính */
export const GROUP_COLORS: Record<string, string> = {
  'Bán vé & điều hành': '#2563eb',
  'Danh mục': '#0d9488',
  'Quản trị': '#7c3aed',
};
export const NEUTRAL_ICON = '#334155';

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
export const ICON_PACK_DEF: IconPackId = 'outline';

const isPack = (v: string | null): v is IconPackId => ICON_PACKS.some((p) => p.id === v);
const keyOf = (uid: string) => `tms_icon_pack_${uid}`;

/** Bộ icon đã chọn của tài khoản (chưa chọn: mặc định Nét mảnh) */
export function getIconPack(uid: string | null | undefined): IconPackId {
  if (!uid) return ICON_PACK_DEF;
  try {
    const key = keyOf(uid);
    const v = localStorage.getItem(key);
    // Tự chuyển lựa chọn Rounded cũ sang AI Neural để người dùng không bị đổi về mặc định sau cập nhật.
    if (v === 'rounded') {
      localStorage.setItem(key, 'ai-neural');
      return 'ai-neural';
    }
    return isPack(v) ? v : ICON_PACK_DEF;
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

/** Khôi phục mặc định (Nét mảnh hiện đại) cho tài khoản này */
export function resetIconPack(uid: string): void {
  try { localStorage.removeItem(keyOf(uid)); } catch { /* bỏ qua */ }
  applyIconPack(ICON_PACK_DEF);
  emitIconPackChange(uid, ICON_PACK_DEF);
}
