// Renderer icon AI: mỗi icon là MỘT tệp PNG riêng trong repo, không cắt sprite, không dùng SVG.
//  - 5 icon chính của mỗi bộ (Home, Ticket, Bus, Analytics, Settings) → ảnh gốc 1024 px:
//      public/assets/icon-pack-artwork/original/<bộ>/{home,ticket,bus,analytics,settings}.png
//  - các glyph nghiệp vụ còn lại → ảnh PNG 128 px cùng bộ:
//      public/assets/icon-pack-artwork/png/128/<bộ>/<glyph>.png
// Danh mục do icon-artwork/build.mjs sinh ra, không sửa tay.
import {
  ICON_ARTWORK_CORE,
  ICON_ARTWORK_GLYPHS,
  ICON_ARTWORK_LABELS,
  ICON_ARTWORK_ORIGINALS,
  ICON_ARTWORK_PACK_IDS,
  ICON_ARTWORK_PACKS,
  ICON_ARTWORK_RUNTIME_PNG_SIZE,
  ICON_ARTWORK_SET,
  iconArtworkOriginalSrc,
  iconArtworkPngSrc,
  type IconArtworkPackMeta,
} from '../lib/iconArtworkCatalog';

export {
  ICON_ARTWORK_CORE,
  ICON_ARTWORK_GLYPHS,
  ICON_ARTWORK_LABELS,
  ICON_ARTWORK_ORIGINALS,
  ICON_ARTWORK_RUNTIME_PNG_SIZE,
  iconArtworkOriginalSrc,
  iconArtworkPngSrc,
};

/** Thông tin bộ (màu thẻ, chế độ dựng) lấy từ cùng manifest đã sinh artwork. */
export const PACK: Record<string, IconArtworkPackMeta> = Object.fromEntries(ICON_ARTWORK_PACKS.map((pack) => [pack.id, pack]));

/** Toàn bộ glyph mà renderer hỗ trợ — dùng cho lưới rà soát trong màn hình cài đặt. */
export const ICON_ARTWORK_GALLERY: string[] = [...ICON_ARTWORK_GLYPHS];

const PACK_SET: ReadonlySet<string> = new Set(ICON_ARTWORK_PACK_IDS);

/**
 * Đường dẫn tệp PNG của một icon AI. Luôn là một tệp PNG riêng:
 *  - glyph chính → `original/<bộ>/<tên>.png` (1024 px)
 *  - glyph khác  → `png/128/<bộ>/<glyph>.png`
 */
export const iconArtworkFileSrc = (pack: string, glyph: string): string =>
  iconArtworkOriginalSrc(pack, glyph) ?? iconArtworkPngSrc(pack, glyph, ICON_ARTWORK_RUNTIME_PNG_SIZE);

export interface PreviewIconProps {
  pack: string;
  name: string;
  size?: number;
}

/**
 * Icon của một bộ AI — tải trực tiếp tệp PNG tương ứng, không cắt ảnh tổng hợp và không dựng SVG.
 * Trả về null khi bộ hoặc glyph không tồn tại để giao diện không hiển thị icon rỗng.
 */
export function PreviewIcon({ pack, name, size = 42 }: PreviewIconProps) {
  if (!PACK_SET.has(pack) || !ICON_ARTWORK_SET.has(name)) return null;
  const original = iconArtworkOriginalSrc(pack, name);
  const src = original ?? iconArtworkPngSrc(pack, name, ICON_ARTWORK_RUNTIME_PNG_SIZE);
  const label = ICON_ARTWORK_LABELS[name] ?? name;
  return (
    <img
      src={src}
      width={size}
      height={size}
      alt={label}
      draggable={false}
      loading="lazy"
      decoding="async"
      data-icon-artwork={`${pack}:${name}`}
      data-source={original ? 'original-1024' : `png-${ICON_ARTWORK_RUNTIME_PNG_SIZE}`}
      data-glyph={name}
      data-pack={pack}
      title={label}
      style={{ display: 'inline-block', width: size, height: size, flex: '0 0 auto', objectFit: 'contain' }}
    />
  );
}
