// Pure safeguards shared by the Daily AI Banner generator and Node unit tests.
// The actual inference calls and Storage writes stay inside the Supabase Edge Function.

export const DAILY_BANNER_SIZE = 7;
export const DAILY_BANNER_IDEA_MODEL = '@cf/google/gemma-4-26b-a4b-it';
export const DAILY_BANNER_IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell';
export const DAILY_BANNER_QUALITY_MODEL = '@cf/moondream/moondream3.1-9B-A2B';
export const DAILY_BANNER_PROMPT_VERSION = 'tms-command-center-v1';
export const DAILY_BANNER_MAX_BYTES = 8 * 1024 * 1024;
export const DAILY_BANNER_MIN_BYTES = 25_000;
export const DAILY_BANNER_MIN_WIDTH = 768;
export const DAILY_BANNER_MIN_HEIGHT = 512;

export interface BannerIdea {
  title: string;
  alt_text: string;
  prompt: string;
}

export interface GeneratedBannerBytes {
  bytes: Uint8Array;
  mime: string;
}

export interface ValidatedBannerImage {
  mime: 'image/jpeg';
  width: number;
  height: number;
  sha256: string;
  byteLength: number;
}

export function normalizeBannerIdea(value: unknown): BannerIdea | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  const title = typeof item.title === 'string' ? item.title.trim().replace(/\s+/g, ' ') : '';
  const altText = typeof item.alt_text === 'string' ? item.alt_text.trim().replace(/\s+/g, ' ') : '';
  const prompt = typeof item.prompt === 'string' ? item.prompt.trim().replace(/\s+/g, ' ') : '';
  if (title.length < 4 || title.length > 120 || altText.length < 8 || altText.length > 240 || prompt.length < 40 || prompt.length > 1600) return null;
  // Keep the generated artwork clean; the Vietnamese headline and all typography belong to HTML/CSS.
  const guardedPrompt = `${prompt}. No text, letters, numbers, logos, brands, watermarks, or readable UI labels; cinematic premium AI operations center artwork.`;
  return { title, alt_text: altText, prompt: guardedPrompt };
}

export function extractIdeaResponse(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const result = (payload as { result?: unknown }).result;
  if (!result || typeof result !== 'object') return '';
  const value = result as { choices?: Array<{ message?: { content?: unknown } }>; response?: unknown; generated_text?: unknown };
  const choiceText = value.choices?.[0]?.message?.content;
  if (typeof choiceText === 'string') return choiceText;
  if (typeof value.response === 'string') return value.response;
  return typeof value.generated_text === 'string' ? value.generated_text : '';
}

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(trimmed); } catch { /* Some models prepend a short sentence; extract only the JSON object. */ }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(trimmed.slice(start, end + 1)); } catch { return null; }
}

function tokenSet(text: string): Set<string> {
  return new Set(text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]{3,}/g) ?? []);
}

/** High token overlap means two prompts are too similar to count as independent ideas. */
export function ideaSimilarity(a: string, b: string): number {
  const aa = tokenSet(a);
  const bb = tokenSet(b);
  if (!aa.size || !bb.size) return 1;
  let intersection = 0;
  for (const token of aa) if (bb.has(token)) intersection++;
  return intersection / (aa.size + bb.size - intersection);
}

export function parseBannerIdeas(modelText: string): BannerIdea[] | null {
  const parsed = extractJsonObject(modelText) as { ideas?: unknown } | null;
  if (!parsed || !Array.isArray(parsed.ideas) || parsed.ideas.length !== DAILY_BANNER_SIZE) return null;
  const ideas = parsed.ideas.map(normalizeBannerIdea);
  if (ideas.some((idea) => !idea)) return null;
  const valid = ideas as BannerIdea[];
  for (let i = 0; i < valid.length; i++) {
    for (let j = i + 1; j < valid.length; j++) {
      if (ideaSimilarity(valid[i].title + ' ' + valid[i].prompt, valid[j].title + ' ' + valid[j].prompt) >= 0.68) return null;
    }
  }
  return valid;
}

export function imageDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  // JPEG SOF markers. Ignore standalone markers and walk length-delimited segments defensively.
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 < bytes.length) {
      if (bytes[offset] !== 0xff) { offset++; continue; }
      const marker = bytes[offset + 1];
      offset += 2;
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) return null;
      const length = (bytes[offset] << 8) | bytes[offset + 1];
      if (length < 2 || offset + length > bytes.length) return null;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        if (length < 7) return null;
        return { height: (bytes[offset + 3] << 8) | bytes[offset + 4], width: (bytes[offset + 5] << 8) | bytes[offset + 6] };
      }
      offset += length;
    }
    return null;
  }
  // PNG dimensions are stored in the IHDR chunk.
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  return null;
}

export async function validateBannerImage(image: GeneratedBannerBytes): Promise<ValidatedBannerImage | null> {
  const { bytes } = image;
  if (image.mime !== 'image/jpeg' || bytes.byteLength < DAILY_BANNER_MIN_BYTES || bytes.byteLength > DAILY_BANNER_MAX_BYTES) return null;
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) return null;
  const dimensions = imageDimensions(bytes);
  if (!dimensions || dimensions.width < DAILY_BANNER_MIN_WIDTH || dimensions.height < DAILY_BANNER_MIN_HEIGHT) return null;
  const digestBytes = new Uint8Array(bytes);
  const digest = await crypto.subtle.digest('SHA-256', digestBytes.buffer as ArrayBuffer);
  const sha256 = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return { mime: 'image/jpeg', ...dimensions, sha256, byteLength: bytes.byteLength };
}

export interface GeneratedPosition {
  position: number;
  idea: BannerIdea;
  image: GeneratedBannerBytes;
  validation: ValidatedBannerImage;
  qualityScore: number;
}

/**
 * Generate missing positions sequentially, allowing at most three image attempts per slot.
 * Each accepted result is persisted immediately by onAccepted; the caller only marks the bundle
 * ready after all seven unique positions have been stored.
 */
export async function generateMissingBannerImages(options: {
  ideas: BannerIdea[];
  existing: Array<{ position: number; sha256: string }>;
  generate: (prompt: string) => Promise<GeneratedBannerBytes>;
  review?: (image: GeneratedBannerBytes, idea: BannerIdea) => Promise<number | null>;
  onAccepted: (entry: GeneratedPosition) => Promise<void>;
  maxAttemptsPerImage?: number;
  generationAttempt?: number;
}): Promise<{ generated: number; complete: boolean }> {
  if (options.ideas.length !== DAILY_BANNER_SIZE) throw new Error('Cần đúng 7 ý tưởng');
  const existingPositions = new Set(options.existing.map((item) => item.position));
  const hashes = new Set(options.existing.map((item) => item.sha256));
  let generated = 0;
  const maxAttempts = Math.max(1, Math.min(3, options.maxAttemptsPerImage ?? 3));

  for (let index = 0; index < options.ideas.length; index++) {
    const position = index + 1;
    if (existingPositions.has(position)) continue;
    const idea = options.ideas[index];
    let accepted: GeneratedPosition | null = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const variationNumber = (options.generationAttempt ?? 1) + attempt - 1;
      const variation = variationNumber === 1 ? '' : ` Recompose substantially for generation retry ${variationNumber}: change camera angle, visual focal point, lighting, and spatial arrangement; do not duplicate an earlier image.`;
      const image = await options.generate(`${idea.prompt}${variation}`);
      const validation = await validateBannerImage(image);
      if (!validation || hashes.has(validation.sha256)) continue;
      const qualityScore = options.review ? await options.review(image, idea) : 10;
      if (qualityScore === null || qualityScore < 7 || qualityScore > 10) continue;
      accepted = { position, idea, image, validation, qualityScore };
      break;
    }
    if (!accepted) throw new Error(`Ảnh vị trí ${position} không đạt kiểm tra sau ${maxAttempts} lần thử`);
    await options.onAccepted(accepted);
    hashes.add(accepted.validation.sha256);
    existingPositions.add(position);
    generated++;
  }
  return { generated, complete: existingPositions.size === DAILY_BANNER_SIZE && hashes.size === DAILY_BANNER_SIZE };
}
