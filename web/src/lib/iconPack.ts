// Danh mục 10 bộ icon đã yêu cầu xem trước. Chỉ Material Symbols Rounded hiện là bộ đang áp dụng trong giao diện.
export const ICON_PACKS = [
  { id: 'material-rounded', name: 'Material Symbols Rounded · Đang dùng', desc: 'Bộ icon hiện đang được áp dụng trong TMS.' },
  { id: 'lucide-modern', name: '01 · Lucide Modern', desc: 'Nét mảnh, tối giản, chuyên nghiệp. Bản xem trước.' },
  { id: 'phosphor', name: '02 · Phosphor', desc: 'Nhiều kiểu nét, hiện đại. Bản xem trước.' },
  { id: 'iconoir', name: '03 · Iconoir', desc: 'Thanh thoát, tinh tế. Bản xem trước.' },
  { id: 'tabler', name: '04 · Tabler', desc: 'Đồng đều, nhiều biểu tượng nghiệp vụ. Bản xem trước.' },
  { id: 'ai-chrome-3d', name: '05 · AI Chrome 3D', desc: 'Kim loại bóng, sang trọng. Bản xem trước, chưa áp dụng.' },
  { id: 'ai-holographic', name: '06 · AI Holographic', desc: 'Hologram, ánh sáng neon. Bản xem trước, chưa áp dụng.' },
  { id: 'ai-liquid-glass', name: '07 · AI Liquid Glass', desc: 'Kính lỏng, trong suốt. Bản xem trước, chưa áp dụng.' },
  { id: 'ai-sculpted-ceramic', name: '08 · AI Sculpted Ceramic', desc: 'Gốm điêu khắc, tinh xảo. Bản xem trước, chưa áp dụng.' },
  { id: 'ai-iridescent-titanium', name: '09 · AI Iridescent Titanium', desc: 'Titan đổi màu. Bản xem trước, chưa áp dụng.' },
  { id: 'ai-soft-clay-3d', name: '10 · AI Soft Clay 3D', desc: 'Khối mềm, thân thiện. Bản xem trước, chưa áp dụng.' },
] as const;
export type IconPackId = typeof ICON_PACKS[number]['id'];
export const ICON_PACK_CHANGED_EVENT = 'tms-icon-pack-changed';
export const GROUP_COLORS: Record<string, string> = {
  'Bán vé & điều hành': '#2563eb', 'Danh mục': '#0d9488', 'Quản trị': '#7c3aed',
};
export const NEUTRAL_ICON = '#64748b';
export interface IconPackChangeDetail { userId: string; pack: IconPackId }
export const ICON_PACK_DEF: IconPackId = 'material-rounded';
const keyOf = (uid: string) => `tms_icon_pack_${uid}`;
export function getIconPack(uid: string | null | undefined): IconPackId {
  if (!uid) return ICON_PACK_DEF;
  try {
    const value = localStorage.getItem(keyOf(uid));
    if (value === 'material-rounded') return value;
    if (value !== null) localStorage.setItem(keyOf(uid), ICON_PACK_DEF);
    return ICON_PACK_DEF;
  } catch { return ICON_PACK_DEF; }
}
export function applyIconPack(id: IconPackId): void { document.documentElement.setAttribute('data-icon-pack', id); }
function emitIconPackChange(userId: string, pack: IconPackId) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<IconPackChangeDetail>(ICON_PACK_CHANGED_EVENT, { detail: { userId, pack } }));
}
export function setIconPack(uid: string, id: IconPackId): void {
  // Các pack trong gallery đang ở trạng thái preview-only; không ghi đè lựa chọn đang chạy.
  if (id !== ICON_PACK_DEF) return;
  try { localStorage.setItem(keyOf(uid), id); } catch { /* đổi trong phiên hiện tại */ }
  applyIconPack(id); emitIconPackChange(uid, id);
}
export function resetIconPack(uid: string): void {
  try { localStorage.removeItem(keyOf(uid)); } catch { /* đổi trong phiên hiện tại */ }
  applyIconPack(ICON_PACK_DEF); emitIconPackChange(uid, ICON_PACK_DEF);
}
