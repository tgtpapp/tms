// Hạ tầng âm thanh cho Trợ lý AI Đa phương thức (Gemini Live).
//
// Hai bài học xương máu mà tệp này khoá lại:
// (1) TRÌNH DUYỆT DI ĐỘNG CHẶN AUTOPLAY: AudioContext tạo/resume ngoài "thao tác chạm"
//     bị treo 'suspended' vĩnh viễn ⇒ mic chết (AI nghe im lặng) VÀ không nghe thấy tiếng AI.
//     Phải prime NGAY trong handler bấm chạm (primeLiveAudio), kèm tự resume khi chạm bất kỳ.
// (2) Model có thể trả audio/pcm với TỶ LỆ LẤY MẪU khác 24kHz — phát cứng 24kHz sẽ méo
//     cao độ (giọng nữ nghe thành giọng nam và ngược lại). Luôn đọc rate từ mimeType rồi
//     quy đổi về PLAY_RATE trước khi phát.

/** Tốc độ lấy mẫu mặc định của phản hồi Gemini Live (PCM16 mono). */
export const DEFAULT_PLAY_RATE = 24000;

/**
 * Đọc tốc độ lấy mẫu từ mimeType của inlineData (`audio/pcm;rate=16000`).
 * Không thấy rate hợp lệ (8–96kHz) thì dùng mặc định — không đoán bừa.
 */
export function parseAudioRate(mime: string | null | undefined, fallback = DEFAULT_PLAY_RATE): number {
  const m = /rate=(\d+)/i.exec(mime ?? '');
  const r = m ? Number.parseInt(m[1], 10) : 0;
  return r >= 8000 && r <= 96000 ? r : fallback;
}

/**
 * Quy đổi PCM16 LE sang tỷ lệ lấy mẫu khác bằng nội suy tuyến tính (giữ biên độ).
 * Cùng rate → trả về nguyên gốc. Dùng cho đường PHÁT — đường mic đã có Resampler16k riêng.
 */
export function resamplePcm16(bytes: Uint8Array, fromRate: number, toRate: number): Uint8Array {
  const n = Math.floor(bytes.length / 2);
  if (fromRate === toRate || n <= 1) return bytes;
  const outN = Math.max(1, Math.round((n * toRate) / fromRate));
  const out = new Uint8Array(outN * 2);
  const at = (i: number): number => {
    let v = bytes[i * 2] | (bytes[i * 2 + 1] << 8);
    if (v & 0x8000) v -= 0x10000;
    return v;
  };
  for (let i = 0; i < outN; i++) {
    const pos = (i * (n - 1)) / Math.max(1, outN - 1);
    const i0 = Math.floor(pos);
    const i1 = Math.min(n - 1, i0 + 1);
    const v = Math.max(-32768, Math.min(32767, Math.round(at(i0) + (at(i1) - at(i0)) * (pos - i0))));
    out[i * 2] = v & 0xff;
    out[i * 2 + 1] = (v >> 8) & 0xff;
  }
  return out;
}

// ---------- AudioContext dùng chung (singleton theo trang) ----------

let playCtx: AudioContext | null = null;
let micCtx: AudioContext | null = null;

function ensureCtx(current: AudioContext | null): AudioContext {
  if (current && current.state !== 'closed') return current;
  const g = globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  if (!Ctor) throw new Error('Trình duyệt này không hỗ trợ AudioContext.');
  return new Ctor();
}

export function getPlayCtx(): AudioContext {
  playCtx = ensureCtx(playCtx);
  return playCtx;
}

export function getMicCtx(): AudioContext {
  micCtx = ensureCtx(micCtx);
  return micCtx;
}

/** Context mic bị đóng (hết phiên) — phiên sau tự tạo lại. */
export function closeMicCtx(): void {
  const ctx = micCtx;
  micCtx = null;
  if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => undefined);
}

/** Đường phát có đang chạy thật không (phục vụ cảnh báo "chạm để bật tiếng"). */
export function playbackRunning(): boolean {
  return playCtx?.state === 'running';
}

let autoArmed = false;

/**
 * Gọi NGAY TRONG thao tác chạm (click/pointerup/keydown) trước khi mở phiên:
 * tạo + resume cả hai context trong gesture, trình duyệt cho phép phát/ghi ngay.
 */
export function primeLiveAudio(): void {
  try {
    for (const ctx of [getPlayCtx(), getMicCtx()]) {
      if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    }
    armAutoResume();
  } catch { /* trình duyệt thiếu AudioContext — phần gọi xử lý lỗi riêng */ }
}

/**
 * Lưới an toàn: nếu context vẫn 'suspended' (bỏ lỡ cửa sổ gesture), CHẠM BẤT KỲ
 * lên trang sẽ resume chúng. Tự gỡ listener khi cả hai đã chạy.
 */
function armAutoResume(): void {
  if (autoArmed || typeof window === 'undefined') return;
  autoArmed = true;
  const wake = () => {
    const ctxs = [playCtx, micCtx].filter((c): c is AudioContext => !!c && c.state !== 'closed');
    for (const c of ctxs) if (c.state === 'suspended') void c.resume().catch(() => undefined);
    if (ctxs.length && ctxs.every((c) => c.state === 'running')) disarm();
    if (!ctxs.length) disarm();
  };
  const disarm = () => {
    autoArmed = false;
    window.removeEventListener('pointerdown', wake);
    window.removeEventListener('keydown', wake);
  };
  window.addEventListener('pointerdown', wake, { passive: true });
  window.addEventListener('keydown', wake);
}
