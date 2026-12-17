// Logic thuần của AI Studio (Sáng tạo hình ảnh — Nano Banana).
// Tách khỏi Edge Function để kiểm thử được bằng `deno test` mà không cần mạng.
// Nguyên tắc: KHÔNG BAO GIỜ tự dựng kết quả giả; mọi lỗi nhà cung cấp được ánh xạ thành câu chữ rõ ràng.

export const STUDIO_ASPECTS = ['16:9', '9:16', '1:1', '4:3', '3:4'] as const;
export type StudioAspect = typeof STUDIO_ASPECTS[number];
export type StudioMode = 'tao_moi' | 'chinh_sua';
export const MAX_PROMPT_LEN = 1200;
/** Giới hạn cứng của bucket company-photos — ảnh kết quả vượt giới hạn thì báo lỗi, không tự cắt. */
export const MAX_RESULT_BYTES = 12 * 1024 * 1024;

export interface StudioBrand {
  name?: unknown;
  palette?: { background?: unknown; accent?: unknown; ink?: unknown };
}

const HEX = /^#[0-9a-f]{6}$/i;

export const isHex = (v: unknown): v is string => typeof v === 'string' && HEX.test(v);

export function isStudioAspect(v: unknown): v is StudioAspect {
  return typeof v === 'string' && (STUDIO_ASPECTS as readonly string[]).includes(v);
}

/** Chuẩn hóa mô tả tiếng Việt của người dùng: gọn khoảng trắng, giới hạn độ dài. Rỗng → báo lỗi rõ. */
export function normalizeStudioPrompt(raw: unknown): { ok: true; prompt: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') return { ok: false, error: 'Vui lòng nhập mô tả ảnh bằng tiếng Việt.' };
  const prompt = raw.replace(/\s+/g, ' ').trim().slice(0, MAX_PROMPT_LEN);
  if (!prompt) return { ok: false, error: 'Vui lòng nhập mô tả ảnh bằng tiếng Việt.' };
  return { ok: true, prompt };
}

/**
 * Gói mô tả của người dùng thành prompt có guardrail, một nguồn duy nhất phía máy chủ:
 * - Tạo ảnh mới: CHỈ tạo NỀN quảng cáo — không vẽ xe, người, logo, chữ, số, biển số (chữ/số liệu nghiệp vụ
 *   được dựng bằng Canvas/UI ở giao diện, không phụ thuộc chữ do mô hình tự vẽ).
 * - Chỉnh sửa ảnh: chỉ chỉnh ánh sáng / phông nền / bố cục / chất lượng; TUYỆT ĐỐI giữ nguyên màu sơn,
 *   logo, biển số, tem, chữ và nhận diện phương tiện thật.
 */
export function buildStudioPrompt(
  mode: StudioMode,
  userPrompt: string,
  brand?: StudioBrand,
): string {
  const name = typeof brand?.name === 'string' ? brand.name.trim().slice(0, 80) : '';
  const palette = [
    isHex(brand?.palette?.background) ? `base ${brand!.palette!.background}` : '',
    isHex(brand?.palette?.accent) ? `accent ${brand!.palette!.accent}` : '',
    isHex(brand?.palette?.ink) ? `ink ${brand!.palette!.ink}` : '',
  ].filter(Boolean).join(', ');

  if (mode === 'tao_moi') {
    return [
      'Create ONE premium professional advertising BACKGROUND PLATE for a Vietnamese passenger transport company.',
      'Do not draw any bus, coach, car, vehicle, people, logo, brand name, license plate, letters, numbers, watermark or typography.',
      'Leave generous clean negative space for Vietnamese headline text and route information that will be composed later on canvas.',
      'Elegant cinematic lighting, polished commercial art direction, realistic depth, uncluttered composition.',
      palette ? `Use the tenant brand palette as color direction (${palette}); do not render any text or logo.` : '',
      name ? `Company context: ${name}. Do not render the company name as text.` : '',
      `User art direction (Vietnamese): ${userPrompt}`,
    ].filter(Boolean).join(' ');
  }
  return [
    'Edit the provided reference photo of a REAL vehicle or business asset for a Vietnamese passenger transport company.',
    'Only adjust lighting, background, composition, color grading and overall image quality as requested.',
    'STRICT IDENTITY PRESERVATION: the paint color, livery design, logo, company marks, license plate, stickers, decals, window layout, vehicle shape and every piece of text must remain EXACTLY unchanged, pixel-faithful.',
    'Any text, numbers, logos and brand marks must stay pixel-faithful, sharp and legible; never redraw, restyle, blur, replace or regenerate them.',
    'If the request would change any identity element, ignore that part and keep the identity intact.',
    'Do not add new vehicles, people, letters, numbers, logos or typography.',
    palette ? `Keep the tenant brand palette in mind for the surroundings (${palette}).` : '',
    `User edit request (Vietnamese): ${userPrompt}`,
  ].filter(Boolean).join(' ');
}

/** Đọc ảnh kết quả trong phản hồi của Gemini (Nano Banana): hỗ trợ cả inlineData lẫn inline_data. */
export function extractGeminiImage(payload: unknown): { mime: string; data: string } | null {
  const root = payload as { candidates?: { content?: { parts?: Record<string, unknown>[] } }[] } | null;
  const parts = root?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return null;
  for (const part of parts) {
    const inline = (part.inlineData ?? part.inline_data) as { mimeType?: unknown; mime_type?: unknown; data?: unknown } | undefined;
    const data = typeof inline?.data === 'string' ? inline.data : '';
    if (!data) continue;
    const mime = typeof inline?.mimeType === 'string' && inline.mimeType
      ? inline.mimeType
      : typeof (inline as { mime_type?: unknown })?.mime_type === 'string' ? String((inline as { mime_type: unknown }).mime_type) : 'image/png';
    return { mime, data: data.replace(/^data:[^;]+;base64,/, '') };
  }
  return null;
}

/** Lý do nhà cung cấp không trả ảnh (chặn an toàn, rỗng…) để báo đúng nguyên nhân. */
export function geminiFinishReason(payload: unknown): string {
  const root = payload as { candidates?: { finishReason?: unknown }[]; promptFeedback?: { blockReason?: unknown } } | null;
  const fromCandidate = typeof root?.candidates?.[0]?.finishReason === 'string' ? String(root.candidates[0].finishReason) : '';
  const fromFeedback = typeof root?.promptFeedback?.blockReason === 'string' ? String(root.promptFeedback.blockReason) : '';
  return fromFeedback || fromCandidate;
}

/** Ánh xạ lỗi nhà cung cấp thành câu chữ tiếng Việt rõ ràng cho từng tình huống (không lộ khóa). */
export function mapProviderError(status: number, payload: unknown): string {
  const detail = (payload as { error?: { message?: unknown; status?: unknown } } | null)?.error;
  const message = typeof detail?.message === 'string' ? detail.message : '';
  const apiStatus = typeof detail?.status === 'string' ? detail.status : '';
  if (status === 429 || apiStatus === 'RESOURCE_EXHAUSTED') {
    return 'Hết hạn mức của nhà cung cấp AI (quota). Chờ ít phút rồi thử lại, hoặc dùng ảnh nền dự phòng Cloudflare cho chế độ Tạo ảnh.';
  }
  if (status === 401 || (status === 400 && /api[_ ]?key/i.test(message))) {
    return 'Khóa Gemini riêng của nhà xe không hợp lệ hoặc đã thu hồi. Kiểm tra lại ở Cấu hình → AI.';
  }
  if (status === 403 || apiStatus === 'PERMISSION_DENIED') {
    return 'Khóa Gemini của nhà xe không được phép tạo ảnh với model này. Kiểm tra hạn mức và quyền của khóa ở Google AI Studio.';
  }
  if (status === 404) {
    return 'Model tạo ảnh không còn khả dụng với khóa này. Cần chủ nhà xe cập nhật model ở Cấu hình → AI.';
  }
  if (status === 500 || status === 503 || apiStatus === 'UNAVAILABLE') {
    return 'Nhà cung cấp AI đang quá tải hoặc bảo trì. Thử lại sau ít phút.';
  }
  const clipped = message.replace(/\s+/g, ' ').slice(0, 200);
  return clipped ? `Nhà cung cấp AI trả lỗi ${status}: ${clipped}` : `Nhà cung cấp AI trả lỗi ${status}.`;
}

/** Kích thước khung ảnh dự phòng của Cloudflare Workers AI theo tỷ lệ đã chọn. */
export function cloudflareSizeFor(aspect: StudioAspect): { width: string; height: string } {
  switch (aspect) {
    case '16:9': return { width: '1024', height: '576' };
    case '9:16': return { width: '576', height: '1024' };
    case '4:3': return { width: '1024', height: '768' };
    case '3:4': return { width: '768', height: '1024' };
    default: return { width: '768', height: '768' };
  }
}

export const MAX_RESPONSE_TEXT_BYTES = 2 * 1024 * 1024; // phản hồi lỗi/văn bản của provider chỉ cần đọc 2 MB đầu.

/**
 * Đọc thân phản hồi với trần byte cứng: phản hồi lỗi khổng lồ từ nhà cung cấp
 * không được gây cạn bộ nhớ worker. Vượt trần → trả chuỗi rỗng (đi vào nhánh "phản hồi không đọc được").
 */
export async function readCappedText(response: Response, maxBytes = MAX_RESPONSE_TEXT_BYTES): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => {});
    return '';
  }
  if (!response.body) return '';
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
        return '';
      }
      chunks.push(value);
    }
  } catch {
    return '';
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}
