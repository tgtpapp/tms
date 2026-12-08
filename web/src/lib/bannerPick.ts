// Chọn ảnh banner theo ngày (thuần, không gọi mạng): mỗi ngày chọn ngẫu nhiên `count` ảnh trong kho,
// không trùng trong ngày, ưu tiên khác bộ của hôm trước, thứ tự xáo trộn. Cùng một ngày luôn cho cùng kết quả.

export const BANNER_TOTAL = 14;
export const BANNER_PER_DAY = 5;

/** Hạt giống từ chuỗi (FNV-1a) rồi bộ sinh số giả ngẫu nhiên mulberry32: cùng ngày → cùng dãy số. */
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

const ALL = Array.from({ length: BANNER_TOTAL }, (_, i) => i + 1);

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

/** Bộ ảnh của đúng một ngày: chọn `count` ảnh trong kho, ưu tiên không có trong bộ ngày liền trước (chuỗi từ EPOCH). */
function setOf(day: string, count: number): number[] {
  const key = `${day}|${count}`;
  const hit = memo.get(key);
  if (hit) return hit;
  let prev: number[] = [];
  if (day > EPOCH) prev = setOf(previousDay(day), count);
  const fresh = shuffle(ALL.filter((x) => !prev.includes(x)), rng(`pick|${day}`));
  const fill = shuffle(prev, rng(`fill|${day}`));
  const pool = fresh.length >= count ? fresh : [...fresh, ...fill];
  const out = pool.slice(0, count);
  memo.set(key, out);
  return out;
}

/** Danh sách số thứ tự ảnh (1..14) trình chiếu trong ngày `day`, đã xáo thứ tự. */
export function pickDaily(day: string, count: number = BANNER_PER_DAY): number[] {
  const n = clampPerDay(count);
  return shuffle(setOf(day, n), rng(`order|${day}`));
}

/** Tên file ảnh: banner-01.webp … banner-14.webp (trong public/banner). */
export function bannerSrc(index: number): string {
  return `/banner/banner-${String(index).padStart(2, '0')}.webp`;
}
