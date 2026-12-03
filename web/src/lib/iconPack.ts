// Bộ icon theo từng tài khoản: lưu trên máy này theo khóa tms_icon_pack_<userId>, áp dụng ngay lên toàn giao diện
// (thuộc tính data-icon-pack trên <html>; luật ánh xạ nằm trong iconPacks.css, sinh bởi scripts/gen-icon-packs.mjs).
export const ICON_PACKS = [
  { id: 'outline', name: 'Nét mảnh hiện đại', desc: 'Nét thanh mảnh đều nhau, đơn sắc trung tính, dễ nhìn lâu. Mặc định.' },
  { id: 'solid', name: 'Đổ đầy rõ nét', desc: 'Biểu tượng đặc ruột, tương phản cao, dễ nhận diện nhanh.' },
  { id: 'rounded', name: 'Bo tròn thân thiện', desc: 'Nét bo góc mềm mại, hiện đại.' },
  { id: 'colored', name: 'Đa sắc phân nhóm', desc: 'Mỗi nhóm mục menu một màu riêng, dễ nhớ theo màu.' },
] as const;
export type IconPackId = typeof ICON_PACKS[number]['id'];

/** Màu theo nhóm chức năng của thanh bên — chỉ bộ "Đa sắc phân nhóm" dùng; các bộ khác dùng một tông trung tính */
export const GROUP_COLORS: Record<string, string> = {
  'Bán vé & điều hành': '#2563eb',
  'Danh mục': '#0d9488',
  'Quản trị': '#7c3aed',
};
export const NEUTRAL_ICON = '#334155';
export const ICON_PACK_DEF: IconPackId = 'outline';

const isPack = (v: string | null): v is IconPackId => ICON_PACKS.some((p) => p.id === v);
const keyOf = (uid: string) => `tms_icon_pack_${uid}`;

/** Bộ icon đã chọn của tài khoản (chưa chọn: mặc định Nét mảnh) */
export function getIconPack(uid: string | null | undefined): IconPackId {
  if (!uid) return ICON_PACK_DEF;
  try { const v = localStorage.getItem(keyOf(uid)); return isPack(v) ? v : ICON_PACK_DEF; } catch { return ICON_PACK_DEF; }
}

/** Áp dụng bộ icon lên toàn giao diện ngay lập tức */
export function applyIconPack(id: IconPackId): void {
  document.documentElement.setAttribute('data-icon-pack', id);
}

/** Chọn bộ icon cho tài khoản này và áp dụng ngay */
export function setIconPack(uid: string, id: IconPackId): void {
  try { localStorage.setItem(keyOf(uid), id); } catch { /* bỏ qua: vẫn đổi trong phiên này */ }
  applyIconPack(id);
}

/** Khôi phục mặc định (Nét mảnh hiện đại) cho tài khoản này */
export function resetIconPack(uid: string): void {
  try { localStorage.removeItem(keyOf(uid)); } catch { /* bỏ qua */ }
  applyIconPack(ICON_PACK_DEF);
}
