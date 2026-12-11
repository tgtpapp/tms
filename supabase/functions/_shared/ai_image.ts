// Đọc kết quả tạo ảnh của Cloudflare Workers AI.
// Model ảnh trả về bytes trực tiếp hoặc JSON chứa base64/data URI.
// Không tải URL do payload cung cấp: tránh SSRF và không cần thiết với API Workers AI.
export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_JSON_BYTES = 16 * 1024 * 1024;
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

/** Đọc stream với giới hạn cứng; không cấp phát toàn bộ response trước khi kiểm tra kích thước. */
async function readLimitedBytes(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  if (!response.body) return new Uint8Array();

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => {});
    return null;
  }

  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

/** Chuẩn hoá chuỗi ảnh base64/data URI thành base64 thuần (bỏ tiền tố, kiểm tra hợp lệ). */
export function normalizeImageBase64(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  let text = value.trim();
  if (!text) return null;
  const dataUri = /^data:image\/[a-z0-9.+-]+;base64,(.*)$/i.exec(text);
  if (dataUri) text = dataUri[1];
  text = text.replace(/\s+/g, '');
  const maxEncodedLength = Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4;
  if (text.length < 64 || text.length > maxEncodedLength || text.length % 4 !== 0 || !BASE64.test(text)) return null;
  try {
    const bytes = bytesFromBase64(text);
    if (bytes.length > MAX_IMAGE_BYTES || !imageMime(bytes)) return null;
  } catch {
    return null;
  }
  return text;
}

/** Nhận dạng ảnh theo chữ ký nhị phân (PNG / JPEG / WebP). */
export function imageMime(bytes: Uint8Array): string | null {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length > 12 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  return null;
}

/**
 * Đọc phản hồi của Workers AI thành ảnh base64.
 * Trả null nếu không có ảnh, payload chỉ chứa URL, hoặc dữ liệu vượt giới hạn.
 */
export async function readAiImage(response: Response): Promise<string | null> {
  const type = (response.headers.get('content-type') ?? '').toLowerCase();
  if (type.startsWith('image/') || (!type.includes('json') && type !== 'text/plain')) {
    const raw = await readLimitedBytes(response, MAX_IMAGE_BYTES);
    if (!raw || !imageMime(raw)) return null;
    return base64FromBytes(raw);
  }

  const jsonBytes = await readLimitedBytes(response, MAX_JSON_BYTES);
  if (!jsonBytes?.length) return null;
  const payload = (() => {
    try {
      return JSON.parse(new TextDecoder().decode(jsonBytes)) as
        { success?: boolean; result?: { image?: unknown } | string; image?: unknown } | null;
    } catch {
      return null;
    }
  })();
  if (!payload) return null;

  const result = payload.result;
  const candidates: unknown[] = [
    typeof result === 'string' ? result : result?.image,
    payload.image,
  ];
  for (const value of candidates) {
    if (typeof value !== 'string') continue;
    // Không fetch URL do nhà cung cấp trả về: scheme HTTPS không ngăn SSRF,
    // redirect hoặc response lớn; API Workers AI hỗ trợ trả ảnh dạng base64/bytes.
    if (/^https?:\/\//i.test(value)) continue;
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
