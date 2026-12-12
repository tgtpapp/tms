// Logic thuần cho hộp chọn ảnh từ "Thư viện ảnh nhà xe" trong Canvas.
// Tách khỏi BannerCanvasStudio để kiểm thử được bằng Node (unit) mà không cần trình duyệt.
// Không chứa khóa, không gọi mạng: mọi truy vấn vẫn đi qua Supabase client của người dùng (RLS quyết định).

export type LibraryAsset = {
  id: string;
  tenant_id?: string;
  category: string;
  original_path: string;
  original_mime: string;
  original_size: number;
  original_name: string;
};

export type LibraryPhoto = LibraryAsset & { url: string };

export const PHOTO_LIBRARY_BUCKET = 'company-photos';
export const PHOTO_LIBRARY_MIME = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const PHOTO_LIBRARY_MAX_BYTES = 12 * 1024 * 1024;
/** Số ảnh lấy về mỗi lần mở hộp chọn (mới nhất trước). */
export const PHOTO_LIBRARY_LIMIT = 100;
/** Hạn của liên kết xem ảnh (giây) — hết hạn thì phải xin liên kết mới. */
export const PHOTO_LIBRARY_URL_TTL_SECONDS = 3600;
/** Chờ tối đa khi tải ảnh đã chọn về trình duyệt. */
export const PHOTO_FETCH_TIMEOUT_MS = 30_000;

/** Thông báo cho từng tình huống lỗi (giữ nguyên câu chữ cũ cho các trường hợp đã có). */
export const LIBRARY_TEXT = {
  empty: 'Thư viện chưa có ảnh. Hãy tải ảnh trong tab Thư viện ảnh nhà xe trước.',
  emptyPicker: 'Chưa có ảnh để chọn. Tải ảnh thật lên trong tab “Thư viện ảnh nhà xe”.',
  ready: 'Chọn ảnh gốc muốn đưa vào Canvas. Ảnh sẽ được dùng nguyên bản.',
  pickFailed: 'Không tải được ảnh đã chọn. Hãy đóng cửa sổ và mở thư viện lại.',
  expired: 'Liên kết xem ảnh đã hết hạn và không làm mới được. Hãy đóng cửa sổ và mở lại thư viện.',
  timeout: 'Tải ảnh quá lâu nên đã dừng. Kiểm tra mạng rồi thử lại.',
  tooBigOrEmpty: 'Ảnh không hợp lệ hoặc vượt quá 12 MiB.',
  signedUrlFailed: 'Không tạo được liên kết xem ảnh.',
} as const;

/** Chỉ nhận ảnh thuộc đúng nhà xe đang đăng nhập (phòng thủ thêm cho RLS, không thay thế RLS). */
export function isSameTenant(assetTenantId: string | undefined, tenantId: string): boolean {
  if (!tenantId) return false;
  return assetTenantId === tenantId;
}

/** Lọc phòng thủ: bỏ mọi bản ghi không thuộc nhà xe hiện tại. */
export function pickTenantAssets<T extends { tenant_id?: string }>(rows: readonly T[] | null | undefined, tenantId: string): T[] {
  return (rows ?? []).filter((row) => isSameTenant(row.tenant_id, tenantId));
}

/**
 * Ghép ảnh với liên kết xem ảnh vừa tạo.
 * `missing` là số ảnh không tạo được liên kết (hết hạn/không có quyền) để giao diện báo rõ, không im lặng bỏ.
 */
export function joinSignedUrls(
  assets: readonly LibraryAsset[],
  signed: readonly { path?: string | null; signedUrl?: string | null }[] | null | undefined,
  tenantId: string,
): { photos: LibraryPhoto[]; missing: number } {
  const byPath = new Map<string, string>();
  for (const item of signed ?? []) {
    if (item?.path && item.signedUrl) byPath.set(item.path, item.signedUrl);
  }
  const photos: LibraryPhoto[] = [];
  let missing = 0;
  for (const asset of pickTenantAssets(assets, tenantId)) {
    const url = byPath.get(asset.original_path) ?? '';
    if (url) photos.push({ ...asset, url });
    else missing += 1;
  }
  return { photos, missing };
}

/** Mã HTTP của Storage khi liên kết xem ảnh không còn dùng được (hết hạn / sai chữ ký / đã xóa). */
export function isStaleLinkStatus(status: number): boolean {
  return status === 400 || status === 401 || status === 403 || status === 404;
}

/**
 * MIME lấy từ phản hồi tải xuống, không lấy từ metadata của thư viện.
 * Nếu cả Content-Type và Blob.type có giá trị thì chúng phải khớp nhau.
 */
export function resolveDownloadedPhotoMime(
  responseContentType: string | null | undefined,
  blobType: string | null | undefined,
): string | null {
  const responseMime = (responseContentType ?? '').split(';', 1)[0]!.trim().toLowerCase();
  const actualBlobMime = (blobType ?? '').split(';', 1)[0]!.trim().toLowerCase();
  if (!(PHOTO_LIBRARY_MIME as readonly string[]).includes(actualBlobMime)) return null;
  if (responseMime && responseMime !== actualBlobMime) return null;
  return actualBlobMime;
}

/** Nhận diện chữ ký nhị phân để không tin Content-Type/Blob.type giả mạo. */
export function sniffPhotoMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 8 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  return null;
}

/** Kiểm tra tệp trước khi đưa vào Canvas (dùng chung cho tệp từ máy và ảnh tải từ thư viện). */
export function validatePhotoFile(file: { type: string; size: number } | null | undefined): { ok: true } | { ok: false; message: string } {
  if (!file || !file.size) return { ok: false, message: 'Ảnh rỗng hoặc không đọc được. Hãy chọn ảnh khác.' };
  if (!(PHOTO_LIBRARY_MIME as readonly string[]).includes(file.type)) {
    return { ok: false, message: 'Ảnh xe chỉ nhận JPG, PNG, WebP và tối đa 12 MiB.' };
  }
  if (file.size > PHOTO_LIBRARY_MAX_BYTES) {
    return { ok: false, message: 'Ảnh xe chỉ nhận JPG, PNG, WebP và tối đa 12 MiB.' };
  }
  return { ok: true };
}

/** Thông báo trạng thái sau khi mở thư viện. */
export function libraryStatus(total: number, missing: number): string {
  if (total === 0) return LIBRARY_TEXT.empty;
  if (missing > 0) return `${LIBRARY_TEXT.ready} (${missing} ảnh chưa tạo được liên kết xem, hãy mở lại thư viện nếu cần.)`;
  return LIBRARY_TEXT.ready;
}

/** Câu báo lỗi khi tải ảnh đã chọn thất bại, dựa trên mã HTTP nhận được. */
export function selectErrorMessage(status: number): string {
  return isStaleLinkStatus(status) ? LIBRARY_TEXT.expired : LIBRARY_TEXT.pickFailed;
}
