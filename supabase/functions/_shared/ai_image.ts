// Đọc kết quả tạo ảnh của Cloudflare Workers AI.
// Model ảnh hiện có hai kiểu trả về:
//  - Ảnh nhị phân trực tiếp (Content-Type: image/*, ví dụ FLUX.2 qua multipart) → trả về base64.
//  - JSON { success, result: { image: '<base64 | data URI | https URL>' } } (ví dụ các model cũ/Bria).
// Hàm dưới đây chấp nhận cả hai để không phụ thuộc vào một model cụ thể, và luôn trả về base64 thuần.

const MAX_IMAGE_BYTES = 12 * 1024 * 1024;

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

function base64FromBytes(bytes: Uint8Array): string {
  let out = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(out);
}

function bytesFromBase64(text: string): Uint8Array {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** Chuẩn hoá chuỗi ảnh base64/data URI thành base64 thuần (bỏ tiền tố, kiểm tra hợp lệ). */
export function normalizeImageBase64(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  let text = value.trim();
  if (!text) return null;
  const dataUri = /^data:image\/[a-z0-9.+-]+;base64,(.*)$/i.exec(text);
  if (dataUri) text = dataUri[1];
  text = text.replace(/\s+/g, '');
  if (text.length < 64 || text.length % 4 !== 0 || !BASE64.test(text)) return null;
  if (bytesFromBase64(text).length > MAX_IMAGE_BYTES) return null;
  return text;
}

/** Nhận dạng ảnh theo chữ ký nhị phân (PNG / JPEG / WebP) để chắc chắn không trả nhầm dữ liệu khác. */
export function imageMime(bytes: Uint8Array): string | null {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length > 12 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  return null;
}

/**
 * Đọc phản hồi của Workers AI thành ảnh base64.
 * Trả `null` khi phản hồi không chứa ảnh (lỗi model, JSON thiếu `result.image`, dữ liệu quá lớn).
 */
export async function readAiImage(response: Response): Promise<string | null> {
  const type = (response.headers.get('content-type') ?? '').toLowerCase();
  // 1. Nhị phân: model trả thẳng bytes ảnh (không phải JSON)
  if (type.startsWith('image/') || (!type.includes('json') && type !== 'text/plain')) {
    const raw = new Uint8Array(await response.arrayBuffer());
    if (raw.length > MAX_IMAGE_BYTES || !imageMime(raw)) return null;
    return base64FromBytes(raw);
  }
  // 2. JSON: base64, data URI hoặc URL ảnh tạm
  const payload = await response.json().catch(() => null) as
    { success?: boolean; result?: { image?: unknown } | string; image?: unknown; errors?: { message?: string }[] } | null;
  if (!payload) return null;
  const result = payload.result;
  const candidates: unknown[] = [
    typeof result === 'string' ? result : result?.image,
    payload.image,
  ];
  for (const value of candidates) {
    if (typeof value !== 'string') continue;
    if (/^https:\/\//i.test(value)) {
      const downloaded = await fetch(value, { signal: AbortSignal.timeout(30_000) }).catch(() => null);
      if (downloaded?.ok) {
        const raw = new Uint8Array(await downloaded.arrayBuffer());
        if (raw.length <= MAX_IMAGE_BYTES && imageMime(raw)) return base64FromBytes(raw);
      }
      continue;
    }
    const clean = normalizeImageBase64(value);
    if (clean) return clean;
  }
  return null;
}

/** Thông điệp lỗi gọn từ phản hồi Workers AI (giữ nguyên tiếng Việt cho người dùng). */
export function aiErrorDetail(payload: unknown): string | null {
  const errors = (payload as { errors?: { message?: unknown }[] } | null)?.errors;
  const first = Array.isArray(errors) ? errors[0]?.message : null;
  return typeof first === 'string' && first.trim() ? first.trim().slice(0, 220) : null;
}
