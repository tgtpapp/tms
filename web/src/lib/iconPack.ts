import { supabase } from './supabase.ts';
// 10 phong cách theo đúng tên và thứ tự trên ảnh tham chiếu TMS.
export const ICON_PACKS = [
  { id: 'ai-outline', name: 'AI Outline', desc: 'Tinh tế, tối giản, hiện đại.' },
  { id: 'ai-solid', name: 'AI Solid', desc: 'Mạnh mẽ, rõ nét.' },
  { id: 'ai-3d-realistic', name: 'AI 3D Realistic', desc: 'Sống động, chân thực.' },
  { id: 'ai-glassy-pastel', name: 'AI Glassy Pastel', desc: 'Dịu mắt, sang trọng.' },
  { id: 'ai-chrome-3d', name: 'AI Chrome 3D', desc: 'Đẳng cấp, kim loại bóng.' },
  { id: 'ai-holographic', name: 'AI Holographic', desc: 'Công nghệ, tương lai.' },
  { id: 'ai-liquid-glass', name: 'AI Liquid Glass', desc: 'Trong suốt, uyển chuyển.' },
  { id: 'ai-sculpted-ceramic', name: 'AI Sculpted Ceramic', desc: 'Tinh xảo, nghệ thuật.' },
  { id: 'ai-iridescent-titanium', name: 'AI Iridescent Titanium', desc: 'Độc đáo, đổi màu.' },
  { id: 'ai-soft-clay-3d', name: 'AI Soft Clay 3D', desc: 'Thân thiện, dễ thương.' },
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
