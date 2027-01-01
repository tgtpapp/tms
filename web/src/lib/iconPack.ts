import { supabase } from './supabase.ts';
// Approved styles and pack IDs follow docs/AI_ICON_ARTWORK_ACCEPTANCE.md exactly.
export const ICON_PACKS = [
  { id: 'ai-3d-realistic', name: '3D chân thực', desc: 'Khối nổi ba chiều, chiều sâu và ánh sáng vật liệu.' },
  { id: 'ai-glassy-pastel', name: 'Kính pastel', desc: 'Lớp kính trong mờ, sắc pastel dịu và phản chiếu mềm.' },
  { id: 'ai-holographic', name: 'Neon phát sáng', desc: 'Ánh sáng neon rực rỡ, viền phát quang công nghệ.' },
  { id: 'ai-liquid-glass', name: 'Chuyển sắc đa màu', desc: 'Dải màu chuyển sắc mượt, đa sắc và giàu năng lượng.' },
  { id: 'ai-solid', name: 'Tối giản', desc: 'Hình khối tinh gọn, màu rõ và độ tương phản cao.' },
  { id: 'ai-outline', name: 'Nét viền', desc: 'Đường nét gọn, tinh tế và dễ nhận diện.' },
  { id: 'ai-soft-clay-3d', name: 'Đất sét 3D mềm', desc: 'Khối nổi bo tròn, bề mặt mềm mại và thân thiện.' },
  { id: 'ai-sculpted-ceramic', name: 'Gốm sứ tông tối', desc: 'Chất liệu gốm điêu khắc, nền tối và ánh sáng lạnh.' },
  { id: 'ai-chrome-3d', name: 'Vàng kim sang trọng', desc: 'Kim loại ánh vàng cao cấp, bề mặt phản chiếu bóng.' },
  { id: 'ai-iridescent-titanium', name: 'Titan ánh sắc tương lai', desc: 'Kim loại ánh xà cừ, chuyển sắc đa màu hiện đại.' },
] as const;
export type IconPackId = typeof ICON_PACKS[number]['id'] | 'material-rounded';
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
    if (ICON_PACKS.some((pack) => pack.id === value) || value === ICON_PACK_DEF) return value as IconPackId;
    if (value !== null) localStorage.setItem(keyOf(uid), ICON_PACK_DEF);
    return ICON_PACK_DEF;
  } catch { return ICON_PACK_DEF; }
}
export function applyIconPack(id: IconPackId): void { document.documentElement.setAttribute('data-icon-pack', id); }
function emitIconPackChange(userId: string, pack: IconPackId) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<IconPackChangeDetail>(ICON_PACK_CHANGED_EVENT, { detail: { userId, pack } }));
}
export function setIconPack(uid: string, id: IconPackId): void {
  try { localStorage.setItem(keyOf(uid), id); } catch { /* đổi trong phiên hiện tại */ }
  applyIconPack(id); emitIconPackChange(uid, id);
}
export function resetIconPack(uid: string): void {
  try { localStorage.removeItem(keyOf(uid)); } catch { /* đổi trong phiên hiện tại */ }
  applyIconPack(ICON_PACK_DEF); emitIconPackChange(uid, ICON_PACK_DEF);
}
export async function loadIconPackForAccount(uid: string): Promise<IconPackId> {
  try {
    const { data, error } = await supabase.auth.getUser();
    if (error) throw error;
    if (!data.user || data.user.id !== uid) return getIconPack(uid);
    const remote = data.user.user_metadata?.tms_icon_pack;
    if (ICON_PACKS.some((pack) => pack.id === remote) || remote === ICON_PACK_DEF) {
      const pack = remote as IconPackId;
      setIconPack(uid, pack);
      return pack;
    }
    const local = getIconPack(uid);
    if (local !== ICON_PACK_DEF) {
      const { error: saveError } = await supabase.auth.updateUser({ data: { ...(data.user.user_metadata ?? {}), tms_icon_pack: local } });
      if (saveError) throw saveError;
    }
    return local;
  } catch { return getIconPack(uid); }
}
export async function saveIconPackForAccount(uid: string, pack: IconPackId): Promise<void> {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  if (!data.user || data.user.id !== uid) throw new Error('Phiên đăng nhập đã thay đổi. Vui lòng tải lại trang.');
  const { error: saveError } = await supabase.auth.updateUser({ data: { ...(data.user.user_metadata ?? {}), tms_icon_pack: pack } });
  if (saveError) throw saveError;
  if (pack === ICON_PACK_DEF) resetIconPack(uid);
  else setIconPack(uid, pack);
}
