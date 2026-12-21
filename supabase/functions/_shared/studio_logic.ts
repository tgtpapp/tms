// Logic thuần của AI Studio (Sáng tạo hình ảnh — Nano Banana).
// Tách khỏi Edge Function để kiểm thử được bằng `deno test` mà không cần mạng.
// Nguyên tắc: KHÔNG BAO GIỜ tự dựng kết quả giả; mọi lỗi nhà cung cấp được ánh xạ thành câu chữ rõ ràng.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';
import { ReaderError } from './doc_reader.ts';
import { imageMime, MAX_IMAGE_BYTES } from './ai_image.ts';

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
  return typeof v === 'string' &&
    (STUDIO_ASPECTS as readonly string[]).includes(v);
}

/** Chuẩn hóa mô tả tiếng Việt của người dùng: gọn khoảng trắng, giới hạn độ dài. Rỗng → báo lỗi rõ. */
export function normalizeStudioPrompt(
  raw: unknown,
): { ok: true; prompt: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Vui lòng nhập mô tả ảnh bằng tiếng Việt.' };
  }
  const prompt = raw.replace(/\s+/g, ' ').trim().slice(0, MAX_PROMPT_LEN);
  if (!prompt) {
    return { ok: false, error: 'Vui lòng nhập mô tả ảnh bằng tiếng Việt.' };
  }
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
export function extractGeminiImage(
  payload: unknown,
): { mime: string; data: string } | null {
  const root = payload as {
    candidates?: { content?: { parts?: Record<string, unknown>[] } }[];
  } | null;
  const parts = root?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return null;
  for (const part of parts) {
    const inline = (part.inlineData ?? part.inline_data) as {
      mimeType?: unknown;
      mime_type?: unknown;
      data?: unknown;
    } | undefined;
    const data = typeof inline?.data === 'string' ? inline.data : '';
    if (!data) continue;
    const mime = typeof inline?.mimeType === 'string' && inline.mimeType ? inline.mimeType : typeof (inline as { mime_type?: unknown })?.mime_type === 'string' ? String((inline as { mime_type: unknown }).mime_type) : 'image/png';
    return { mime, data: data.replace(/^data:[^;]+;base64,/, '') };
  }
  return null;
}

/** Lý do nhà cung cấp không trả ảnh (chặn an toàn, rỗng…) để báo đúng nguyên nhân. */
export function geminiFinishReason(payload: unknown): string {
  const root = payload as {
    candidates?: { finishReason?: unknown }[];
    promptFeedback?: { blockReason?: unknown };
  } | null;
  const fromCandidate = typeof root?.candidates?.[0]?.finishReason === 'string' ? String(root.candidates[0].finishReason) : '';
  const fromFeedback = typeof root?.promptFeedback?.blockReason === 'string' ? String(root.promptFeedback.blockReason) : '';
  return fromFeedback || fromCandidate;
}

/** Che khóa AI trong thông điệp lỗi: mọi dạng AIza… và chính khóa đã dùng đều bị thay bằng nhãn. */
function redactKey(text: string, apiKey?: string): string {
  let out = text.replace(/AIza[0-9A-Za-z_-]{8,}/g, '[REDACTED_KEY]');
  if (apiKey && apiKey.length >= 8) {
    out = out.split(apiKey).join('[REDACTED_KEY]');
  }
  return out;
}

/** Ánh xạ lỗi nhà cung cấp thành câu chữ tiếng Việt rõ ràng cho từng tình huống (không lộ khóa). */
export function mapProviderError(
  status: number,
  payload: unknown,
  apiKey?: string,
  mode?: StudioMode,
): string {
  const detail = (payload as { error?: { message?: unknown; status?: unknown } } | null)
    ?.error;
  const message = typeof detail?.message === 'string' ? redactKey(detail.message, apiKey) : '';
  const apiStatus = typeof detail?.status === 'string' ? detail.status : '';
  if (status === 429 || apiStatus === 'RESOURCE_EXHAUSTED') {
    return mode === 'chinh_sua' ? 'Hết hạn mức Gemini (quota) cho thao tác chỉnh sửa ảnh. Cloudflare dự phòng chỉ tạo nền mới, không chỉnh sửa ảnh tham chiếu; hãy thử lại khi quota hồi phục hoặc kiểm tra hạn mức/khóa Gemini của nhà xe.' : 'Hết hạn mức Gemini (quota). Hãy thử lại khi quota hồi phục hoặc dùng nền dự phòng Cloudflare; nền dự phòng không thay thế thao tác chỉnh sửa ảnh thật.';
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
export function cloudflareSizeFor(
  aspect: StudioAspect,
): { width: string; height: string } {
  switch (aspect) {
    case '16:9':
      return { width: '1024', height: '576' };
    case '9:16':
      return { width: '576', height: '1024' };
    case '4:3':
      return { width: '1024', height: '768' };
    case '3:4':
      return { width: '768', height: '1024' };
    default:
      return { width: '768', height: '768' };
  }
}

export const MAX_RESPONSE_TEXT_BYTES = 2 * 1024 * 1024; // phản hồi lỗi/văn bản của provider chỉ cần đọc 2 MB đầu.
/** Trần đọc phản hồi CHỨA ẢNH: base64 của ảnh ≤ 12 MiB (~16 MiB) + phong bì JSON → 20 MB. Đặt thấp hơn
 *  sẽ nuốt ảnh hợp lệ và báo sai "không trả về ảnh nào" (do bộ test image-size phát hiện). */
export const MAX_IMAGE_RESPONSE_TEXT_BYTES = 20 * 1024 * 1024;

/**
 * Đọc thân phản hồi với trần byte cứng: phản hồi lỗi khổng lồ từ nhà cung cấp
 * không được gây cạn bộ nhớ worker. Vượt trần → trả chuỗi rỗng (đi vào nhánh "phản hồi không đọc được").
 */
export async function readCappedText(
  response: Response,
  maxBytes = MAX_RESPONSE_TEXT_BYTES,
): Promise<string> {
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

/* ===== Chuyển đổi base64 dùng chung cho ảnh tham chiếu và kết quả ===== */

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(out);
}

export function base64ToBytes(text: string): Uint8Array {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

export interface RefImage {
  mime: string;
  data: string;
}

export interface RefImages {
  images: RefImage[];
  ids: string[];
}

export interface VariantResult {
  mime: string;
  data: string;
  bytes: number;
}

/**
 * Gọi Gemini (Nano Banana) tạo MỘT ảnh; không có ảnh trong phản hồi → lỗi rõ ràng, không dựng giả.
 * `fetchImpl` được truyền tường minh để kiểm thử bằng fetch giả (không gọi mạng thật).
 */
export async function callGeminiImage(
  apiKey: string,
  model: string,
  mode: StudioMode,
  userPrompt: string,
  aspect: string,
  variantIndex: number,
  refs: RefImage[],
  brand?: StudioBrand,
  baseIsAiPlate = false,
  fetchImpl: typeof fetch = fetch,
): Promise<VariantResult> {
  const prompt = buildStudioPrompt(mode, userPrompt, brand);
  const parts: Record<string, unknown>[] = [{ text: prompt }];
  for (const ref of refs) {
    parts.push({ inline_data: { mime_type: ref.mime, data: ref.data } });
  }
  if (baseIsAiPlate) {
    parts.push({
      text: 'The first reference image is a previously generated AI plate from this same studio; apply the same identity-preservation rules to any real vehicle, logo or text it already contains.',
    });
  }
  if (variantIndex > 0) {
    parts.push({
      text: `Variation ${variantIndex + 1}: offer a clearly different composition and lighting mood than a standard take. Keep every other instruction.`,
    });
  }
  parts.push({ text: `Output image aspect ratio: ${aspect}.` });

  let response: Response;
  try {
    response = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'x-goog-api-key': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            responseModalities: ['IMAGE'],
            imageConfig: { aspectRatio: aspect },
          },
        }),
        signal: AbortSignal.timeout(90_000),
      },
    );
  } catch (e) {
    if (
      e instanceof DOMException &&
      (e.name === 'TimeoutError' || e.name === 'AbortError')
    ) {
      throw new ReaderError(
        504,
        'Nhà cung cấp AI quá thời gian chờ (90 giây). Vui lòng thử lại.',
      );
    }
    throw new ReaderError(
      502,
      'Không kết nối được nhà cung cấp AI. Vui lòng thử lại sau.',
    );
  }

  // Trần đọc riêng cho phản hồi chứa ảnh base64 (2 MB mặc định chỉ dành cho phản hồi lỗi/văn bản).
  const rawText = await readCappedText(response, MAX_IMAGE_RESPONSE_TEXT_BYTES)
    .catch(() => '');
  let payload: unknown = null;
  try {
    payload = rawText ? JSON.parse(rawText) : null;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const apiStatus = (payload as { error?: { status?: unknown } } | null)
      ?.error?.status;
    const isQuota = response.status === 429 ||
      apiStatus === 'RESOURCE_EXHAUSTED';
    throw new ReaderError(
      isQuota ? 429 : response.status,
      mapProviderError(response.status, payload, apiKey, mode),
    );
  }

  const image = extractGeminiImage(payload);
  if (!image) {
    const reason = geminiFinishReason(payload);
    throw new ReaderError(
      502,
      reason ? `Nhà cung cấp AI không tạo được ảnh (lý do: ${reason}). Nội dung yêu cầu có thể vi phạm chính sách an toàn.` : 'Nhà cung cấp AI không trả về ảnh nào. Vui lòng thử lại với mô tả khác.',
    );
  }
  const bytes = base64ToBytes(image.data);
  if (!bytes.length) {
    throw new ReaderError(502, 'Ảnh trả về từ nhà cung cấp AI bị rỗng.');
  }
  if (bytes.length > MAX_RESULT_BYTES) {
    throw new ReaderError(
      502,
      'Ảnh kết quả vượt giới hạn lưu trữ 12 MiB. Vui lòng thử lại.',
    );
  }
  const mime = imageMime(bytes) ?? image.mime;
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(mime)) {
    throw new ReaderError(
      502,
      `Nhà cung cấp AI trả định dạng ảnh (${mime}) ngoài danh sách được phép lưu trữ. Vui lòng thử lại.`,
    );
  }
  if (!mime.startsWith('image/')) {
    throw new ReaderError(502, 'Dữ liệu trả về không phải ảnh hợp lệ.');
  }
  return { mime, data: image.data, bytes: bytes.length };
}

export class StudioProviderExecutionError extends ReaderError {
  readonly telemetry: {
    provider: 'gemini';
    configuredModel: string;
    attemptedModels: string[];
    fallbackAttempts: number;
    fallbackReason: string;
  };

  constructor(
    status: number,
    message: string,
    telemetry: StudioProviderExecutionError['telemetry'],
  ) {
    super(status, message);
    this.name = 'StudioProviderExecutionError';
    this.telemetry = telemetry;
  }
}

export function isGeminiImageModel(model: string): boolean {
  return /^gemini-[a-z0-9][a-z0-9._-]{0,99}$/i.test(model) &&
    /(?:image|nano-banana)/i.test(model);
}

function canFallbackStudioImage(error: unknown): error is ReaderError {
  if (
    !(error instanceof ReaderError) ||
    ![404, 429, 500, 502, 503, 504].includes(error.status)
  ) return false;
  // Avoid retrying an ambiguous timeout/network failure or safety/input rejection: the upstream
  // may already have generated an image, and duplicate generation would burn tenant quota.
  return !/(?:quá thời gian|không kết nối|lý do:|vi phạm|khóa .*không hợp lệ|không được phép|không trả về ảnh)/i
    .test(error.message);
}

/** Fallback uses only explicitly free-approved image models; request content and reference images are unchanged. */
export async function callGeminiImageWithFallback(
  apiKey: string,
  primaryModel: string,
  approvedFallbackModels: readonly string[],
  mode: StudioMode,
  userPrompt: string,
  aspect: string,
  variantIndex: number,
  refs: RefImage[],
  brand?: StudioBrand,
  baseIsAiPlate = false,
  fetchImpl: typeof fetch = fetch,
): Promise<
  {
    model: string;
    variant: VariantResult;
    fallbackAttempts: number;
    fallbackReason: string | null;
  }
> {
  // Model ảnh Free đã xác minh được ưu tiên trước; model cấu hình chính là phương án cuối.
  const freeCandidates = [...new Set(approvedFallbackModels.filter((model) =>
    model.length <= 100 && isGeminiImageModel(model)
  ))];
  const candidates = [
    ...freeCandidates,
    ...(freeCandidates.includes(primaryModel) ? [] : [primaryModel]),
  ];
  let lastError: unknown;
  let fallbackReason: string | null = null;
  const attemptedModels: string[] = [];
  for (let index = 0; index < candidates.length; index++) {
    const model = candidates[index];
    attemptedModels.push(model);
    try {
      const variant = await callGeminiImage(
        apiKey,
        model,
        mode,
        userPrompt,
        aspect,
        variantIndex,
        refs,
        brand,
        baseIsAiPlate,
        fetchImpl,
      );
      return { model, variant, fallbackAttempts: index, fallbackReason };
    } catch (error) {
      lastError = error;
      if (!canFallbackStudioImage(error)) {
        if (index > 0 && error instanceof ReaderError) {
          throw new StudioProviderExecutionError(error.status, error.message, {
            provider: 'gemini',
            configuredModel: primaryModel,
            attemptedModels,
            fallbackAttempts: index,
            fallbackReason: `non_retryable_provider_error_${error.status}`,
          });
        }
        throw error;
      }
      fallbackReason = `provider_failure_${error.status}`;
      if (index + 1 >= candidates.length) {
        throw new StudioProviderExecutionError(error.status, error.message, {
          provider: 'gemini',
          configuredModel: primaryModel,
          attemptedModels,
          fallbackAttempts: Math.max(0, attemptedModels.length - 1),
          fallbackReason,
        });
      }
    }
  }
  throw lastError instanceof Error ? lastError : new ReaderError(502, 'Không có model hình ảnh miễn phí khả dụng.');
}

/* ===== Phanh tần suất tập trung trong DB (hiệu lực cả khi chạy nhiều instance song song) ===== */

export const STUDIO_DB_BRAKE_WINDOW_MS = 60_000;
export const STUDIO_DB_BRAKE_MAX_IMAGES = 12;

/**
 * Đếm số ảnh tạo thành công trong 60 giây vừa qua của chính người dùng (qua RLS client của họ:
 * tenant + ai.use). ≥ ngưỡng → chặn. Lỗi đọc → fail-open (phanh in-memory vẫn hoạt động).
 */
export async function exceededDbRateBrake(
  userClient: SupabaseClient,
  userId: string,
  nowMs: number = Date.now(),
): Promise<boolean> {
  try {
    const { count, error } = await userClient
      .from('ai_studio_creations')
      .select('id', { count: 'exact', head: true })
      .eq('created_by', userId)
      .gte(
        'created_at',
        new Date(nowMs - STUDIO_DB_BRAKE_WINDOW_MS).toISOString(),
      );
    if (error) return false;
    return typeof count === 'number' && count >= STUDIO_DB_BRAKE_MAX_IMAGES;
  } catch {
    return false;
  }
}
