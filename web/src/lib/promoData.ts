// Dữ liệu cho ảnh quảng bá: thư viện ảnh của nhà xe (tệp trên Drive, bảng file_store), tuyến và giá vé thật, thông tin nhà xe.
import { listFiles, putFile, delFile, getBlobs, blobUrl } from './fileStore';
import { loadBrand } from './brand';
import { supabase } from './supabase';

/** Mọi ảnh quảng bá của nhà xe nằm trong thư mục này (tên tệp: <mã nhà xe>/quang_ba/<mã ngẫu nhiên>.jpg) */
export const promoPrefix = (tenantId: string) => `${tenantId}/quang_ba/`;

export async function loadPromoNames(tenantId: string): Promise<string[]> {
  const rows = await listFiles(promoPrefix(tenantId));
  return rows.map((r) => r.name).filter((n) => /\.jpe?g$/i.test(n)).sort();
}

/** Ảnh xem thử (địa chỉ blob) cho các tên tệp */
export async function promoThumbs(names: string[]): Promise<Map<string, string>> {
  const blobs = await getBlobs(names);
  const out = new Map<string, string>();
  for (const [n, b] of blobs) if (b) out.set(n, blobUrl(n, b));
  return out;
}

/** Thu nhỏ ảnh về cạnh dài tối đa `px`, JPEG: nhẹ để lưu và tải nhanh trên điện thoại */
export async function compressPhoto(file: Blob, px = 1080, q = 0.85): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, px / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Trình duyệt không xử lý được ảnh');
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('Không nén được ảnh'))), 'image/jpeg', q));
}

export async function uploadPromoPhoto(tenantId: string, file: Blob): Promise<string> {
  const blob = await compressPhoto(file);
  const name = `${promoPrefix(tenantId)}${crypto.randomUUID()}.jpg`;
  await putFile(name, blob, 'image/jpeg');
  return name;
}

export const deletePromoPhoto = (name: string) => delFile(name);

export interface RouteOption { id: string; label: string; name: string; price: number | null }

/** Tuyến đang chạy kèm giá vé áp dụng hôm nay (giá nguyên tuyến: dòng không có điểm lên/xuống) */
export async function loadRouteOptions(): Promise<RouteOption[]> {
  const today = ymd(new Date());
  const [r, f] = await Promise.all([
    supabase.from('routes').select('id, code, name').eq('is_active', true).order('code'),
    supabase.from('route_fares').select('route_id, price, effective_from').is('from_stop_id', null).lte('effective_from', today).order('effective_from', { ascending: false }),
  ]);
  const price = new Map<string, number>();
  for (const x of (f.data ?? []) as { route_id: string; price: number | null }[]) {
    if (!price.has(x.route_id) && x.price != null) price.set(x.route_id, x.price);
  }
  return ((r.data ?? []) as { id: string; code: string; name: string }[]).map((x) => ({
    id: x.id, label: `${x.code} · ${x.name}`, name: x.name, price: price.get(x.id) ?? null,
  }));
}

export interface PlateOption { id: string; plate: string; plate_color: 'vang' | 'trang' }
/** Biển số các xe đang hoạt động của nhà xe (dữ liệu thật, không nhập tay) */
export async function loadPlates(): Promise<PlateOption[]> {
  const { data } = await supabase.from('vehicles').select('id, plate, plate_color').eq('is_active', true).order('plate');
  return ((data ?? []) as PlateOption[]).map((x) => ({ id: x.id, plate: x.plate, plate_color: x.plate_color === 'trang' ? 'trang' : 'vang' }));
}

export interface PromoCompany { company: string; hotline: string; logoUrl: string | null }
export async function loadPromoCompany(): Promise<PromoCompany> {
  const b = await loadBrand();
  return { company: b.name, hotline: b.hotline || b.phone, logoUrl: b.logo };
}

export const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Ảnh lần trước đã dùng (trên máy này) để lần sau chọn ảnh khác
const lastKey = (tenantId: string) => `tms.promo_last.${tenantId}`;
export function lastUsed(tenantId: string): string[] {
  try { return JSON.parse(localStorage.getItem(lastKey(tenantId)) ?? '[]') as string[]; } catch { return []; }
}
export function rememberUsed(tenantId: string, names: string[]): void {
  try { localStorage.setItem(lastKey(tenantId), JSON.stringify(names)); } catch { /* đầy bộ nhớ: lần sau có thể trùng ảnh */ }
}
