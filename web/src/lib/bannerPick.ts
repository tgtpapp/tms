// Chọn ảnh banner theo ngày (thuần, không gọi mạng): mỗi ngày chọn ngẫu nhiên `count` ảnh trong kho đang bật,
// không trùng trong ngày, ưu tiên khác bộ của ngày liền trước, thứ tự xáo trộn. Cùng một ngày và cùng kho cho cùng kết quả.
// Kho gồm 14 ảnh gốc (slot 1–14, trong repo) và ảnh admin tải lên (slot ≥ 15).

export const BUILTIN_COUNT = 14;
export const BANNER_TOTAL = BUILTIN_COUNT;
export const BANNER_PER_DAY = 5;
export const BUILTIN_SLOTS: readonly number[] = Array.from({ length: BUILTIN_COUNT }, (_, i) => i + 1);

export interface KhoRow { slot: number; is_active: boolean; removed: boolean }

/** Các slot đang bật, sắp tăng dần. Ảnh gốc bật mặc định; dòng trong kho ghi đè trạng thái. */
export function activeSlots(rows: KhoRow[], uploadedSlots: number[] = []): number[] {
  const on = new Set<number>(BUILTIN_SLOTS);
  for (const r of rows) {
    if (r.slot <= BUILTIN_COUNT) {
      if (!r.is_active || r.removed) on.delete(r.slot);
      else on.add(r.slot);
    }
  }
  for (const s of uploadedSlots) on.add(s);
  return [...on].sort((a, b) => a - b);
}

/** Hạt giống từ chuỗi (FNV-1a) rồi bộ sinh số giả ngẫu nhiên mulberry32: cùng chuỗi → cùng dãy số. */
function rng(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], rand: () => number): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Số ảnh mỗi ngày được kẹp trong khoảng 3–10 (quản trị viên chỉnh trong khoảng này). */
export function clampPerDay(n: number): number {
  if (!Number.isFinite(n)) return BANNER_PER_DAY;
  return Math.min(10, Math.max(3, Math.round(n)));
}

/** Ngày liền trước của một chuỗi YYYY-MM-DD. */
export function previousDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const t = Date.UTC(y!, m! - 1, d! - 1);
  return new Date(t).toISOString().slice(0, 10);
}

const EPOCH = '2026-01-01';
const memo = new Map<string, number[]>();

/** Bộ ảnh của đúng một ngày, chọn từ `pool`; ưu tiên không trùng bộ ngày liền trước (chuỗi từ EPOCH). */
function setOf(day: string, count: number, pool: number[]): number[] {
  const key = `${day}|${count}|${pool.join(',')}`;
  const hit = memo.get(key);
  if (hit) return hit;
  let prev: number[] = [];
  if (day > EPOCH) prev = setOf(previousDay(day), count, pool);
  const fresh = shuffle(pool.filter((x) => !prev.includes(x)), rng(`pick|${day}`));
  const fill = shuffle(prev.filter((x) => pool.includes(x)), rng(`fill|${day}`));
  const all = fresh.length >= count ? fresh : [...fresh, ...fill];
  const out = all.slice(0, count);
  memo.set(key, out);
  return out;
}

/** Danh sách slot trình chiếu trong ngày `day`, đã xáo thứ tự. `pool` mặc định là 14 ảnh gốc. */
export function pickDaily(day: string, count: number = BANNER_PER_DAY, pool: number[] = [...BUILTIN_SLOTS]): number[] {
  const p = pool.length ? [...pool].sort((a, b) => a - b) : [...BUILTIN_SLOTS];
  const n = Math.min(clampPerDay(count), p.length);
  return shuffle(setOf(day, n, p), rng(`order|${day}|${n}`));
}

/** Đường dẫn ảnh gốc trong repo: banner-01.webp … banner-14.webp (trong public/banner). */
export function bannerSrc(index: number): string {
  return `/banner/banner-${String(index).padStart(2, '0')}.webp`;
}
