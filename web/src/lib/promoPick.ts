// Ảnh quảng bá: chọn 2–3 ảnh khác nhau mỗi lần và bố cục ghép. Hàm thuần (không gọi máy chủ) để kiểm tra riêng được.
// Lần trước dùng ảnh nào thì lần sau ưu tiên ảnh khác; hết ảnh mới thì mới dùng lại.

export type PromoLayout = 'split' | 'stack' | 'hero' | 'strips';
export interface Rect { x: number; y: number; w: number; h: number }

/** Trộn ngẫu nhiên (Fisher–Yates), không sửa mảng gốc */
export function shuffle<T>(xs: readonly T[], rnd: () => number = Math.random): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Chọn tối đa `count` ảnh khác nhau. Ưu tiên ảnh không nằm trong `avoid` (lần trước). */
export function pickPhotos(all: readonly string[], count: number, avoid: readonly string[] = [], rnd: () => number = Math.random): string[] {
  const uniq = [...new Set(all)];
  const fresh = shuffle(uniq.filter((n) => !avoid.includes(n)), rnd);
  const old = shuffle(uniq.filter((n) => avoid.includes(n)), rnd);
  return [...fresh, ...old].slice(0, Math.min(count, uniq.length));
}

/** Bố cục ngẫu nhiên đúng cho số ảnh: 2 ảnh (cạnh nhau / xếp trên dưới), 3 ảnh (1 lớn + 2 nhỏ / 3 dải dọc) */
export function pickLayout(count: number, rnd: () => number = Math.random): PromoLayout {
  const opts: PromoLayout[] = count >= 3 ? ['hero', 'strips'] : ['split', 'stack'];
  return opts[Math.floor(rnd() * opts.length)] ?? opts[0]!;
}

/** Vùng ảnh trên khung W×H (không chừa chỗ cho chữ: chữ nằm đè lên dải dưới). gap: khoảng cách giữa các ảnh. */
export function layoutRects(layout: PromoLayout, count: number, W: number, H: number, gap = 12): Rect[] {
  if (count <= 0) return [];
  if (layout === 'split' || (layout === 'stack' && count === 1)) {
    const half = (W - gap) / 2;
    return [{ x: 0, y: 0, w: half, h: H }, { x: half + gap, y: 0, w: half, h: H }].slice(0, count);
  }
  if (layout === 'stack') {
    const half = (H - gap) / 2;
    return [{ x: 0, y: 0, w: W, h: half }, { x: 0, y: half + gap, w: W, h: half }].slice(0, count);
  }
  if (layout === 'hero') {
    const top = Math.round(H * 0.56);
    const half = (W - gap) / 2;
    const bottomY = top + gap;
    return [
      { x: 0, y: 0, w: W, h: top },
      { x: 0, y: bottomY, w: half, h: H - bottomY },
      { x: half + gap, y: bottomY, w: half, h: H - bottomY },
    ].slice(0, count);
  }
  // strips: 3 dải dọc bằng nhau
  const w = (W - gap * (count - 1)) / count;
  return Array.from({ length: count }, (_, i) => ({ x: i * (w + gap), y: 0, w, h: H }));
}
