import { supabase } from './supabase';
// Danh mục 10 bộ icon theo đúng ảnh phác họa do người dùng cung cấp.
export const ICON_PACKS = [
  { id: 'ai-outline', name: '01 · AI Outline', desc: 'Tinh tế, tối giản, hiện đại.' },
  { id: 'ai-solid', name: '02 · AI Solid', desc: 'Mạnh mẽ, rõ nét.' },
  { id: 'ai-3d-realistic', name: '03 · AI 3D Realistic', desc: 'Sống động, chân thực.' },
  { id: 'ai-glassy-pastel', name: '04 · AI Glassy Pastel', desc: 'Dịu mắt, sang trọng.' },
  { id: 'ai-chrome-3d', name: '05 · AI Chrome 3D', desc: 'Đẳng cấp, kim loại bóng.' },
  { id: 'ai-holographic', name: '06 · AI Holographic', desc: 'Công nghệ, tương lai.' },
  { id: 'ai-liquid-glass', name: '07 · AI Liquid Glass', desc: 'Trong suốt, uyển chuyển.' },
  { id: 'ai-sculpted-ceramic', name: '08 · AI Sculpted Ceramic', desc: 'Tinh xảo, nghệ thuật.' },
  { id: 'ai-iridescent-titanium', name: '09 · AI Iridescent Titanium', desc: 'Độc đáo, đổi màu.' },
  { id: 'ai-soft-clay-3d', name: '10 · AI Soft Clay 3D', desc: 'Thân thiện, dễ thương.' },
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
  // Chỉ lưu bộ sau khi người dùng nhấn nút xác nhận trong màn hình cài đặt.
  try { localStorage.setItem(keyOf(uid), id); } catch { /* đổi trong phiên hiện tại */ }
  applyIconPack(id); emitIconPackChange(uid, id);
}
export function resetIconPack(uid: string): void {
  try { localStorage.removeItem(keyOf(uid)); } catch { /* đổi trong phiên hiện tại */ }
  applyIconPack(ICON_PACK_DEF); emitIconPackChange(uid, ICON_PACK_DEF);
}


/** Đọc lựa chọn từ metadata của tài khoản để đồng bộ giữa các thiết bị.
 * Local storage chỉ là cache/offline fallback, không còn là nguồn dữ liệu chính.
 */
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
    // Tự nâng cấp lựa chọn cũ từ localStorage lên tài khoản một lần.
    const local = getIconPack(uid);
    if (local !== ICON_PACK_DEF) {
      const { error: saveError } = await supabase.auth.updateUser({
        data: { ...(data.user.user_metadata ?? {}), tms_icon_pack: local },
      });
      if (saveError) throw saveError;
    }
    return local;
  } catch (error) {
    // Khi mất mạng, tiếp tục dùng cache cục bộ và không làm hỏng giao diện.
    return getIconPack(uid);
  }
}

/** Ghi vào metadata tài khoản trước, chỉ cập nhật giao diện sau khi server xác nhận. */
export async function saveIconPackForAccount(uid: string, pack: IconPackId): Promise<void> {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  if (!data.user || data.user.id !== uid) throw new Error('Phiên đăng nhập đã thay đổi. Vui lòng tải lại trang.');
  const { error: saveError } = await supabase.auth.updateUser({
    data: { ...(data.user.user_metadata ?? {}), tms_icon_pack: pack },
  });
  if (saveError) throw saveError;
  if (pack === ICON_PACK_DEF) resetIconPack(uid);
  else setIconPack(uid, pack);
}
