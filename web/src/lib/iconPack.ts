import { supabase } from './supabase.ts';
// Danh mục 10 bộ icon theo đúng ảnh phác họa do người dùng cung cấp.
export const ICON_PACKS = [
  { id: 'ai-3d-realistic', name: '01 · Modern 3D', desc: 'Khối nổi, chiều sâu và phản sáng chân thực.' },
  { id: 'ai-glassy-pastel', name: '02 · Glassmorphism', desc: 'Kính mờ trong suốt, highlight mềm.' },
  { id: 'ai-holographic', name: '03 · Neon Glow', desc: 'Ánh neon phát sáng, tương phản mạnh.' },
  { id: 'ai-liquid-glass', name: '04 · Gradient Color', desc: 'Chuyển sắc nhiều lớp, liền mạch.' },
  { id: 'ai-solid', name: '05 · Minimalist', desc: 'Hình khối gọn, rõ ở kích thước nhỏ.' },
  { id: 'ai-outline', name: '06 · Outline Style', desc: 'Nét viền thanh, nền trong suốt.' },
  { id: 'ai-soft-clay-3d', name: '07 · Soft 3D', desc: 'Khối mềm, bo tròn và bóng dịu.' },
  { id: 'ai-sculpted-ceramic', name: '08 · Dark Mode', desc: 'Nền tối sâu, điểm sáng công nghệ.' },
  { id: 'ai-chrome-3d', name: '09 · Luxury Gold', desc: 'Kim loại vàng sang trọng, phản chiếu.' },
  { id: 'ai-iridescent-titanium', name: '10 · Futuristic AI', desc: 'Titan ánh sắc, cảm giác tương lai.' },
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
  } catch {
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
