// Renderer icon AI: dùng đúng các tệp SVG gốc trong public/assets/icon-pack-artwork/svg.
// Bản xem trước và icon trong ứng dụng cùng trỏ về một tệp → không còn khác biệt giữa
// "ảnh minh hoạ" và "file gốc". Danh mục do icon-artwork/build.mjs sinh ra.
import {
  ICON_ARTWORK_GLYPHS,
  ICON_ARTWORK_LABELS,
  ICON_ARTWORK_PACK_IDS,
  ICON_ARTWORK_PACKS,
  ICON_ARTWORK_SET,
  iconArtworkSrc,
  type IconArtworkPackMeta,
} from '../lib/iconArtworkCatalog';

export { ICON_ARTWORK_GLYPHS, ICON_ARTWORK_LABELS, iconArtworkSrc };

/** Thông tin bộ (màu thẻ, chế độ dựng) lấy từ cùng manifest đã sinh artwork. */
export const PACK: Record<string, IconArtworkPackMeta> = Object.fromEntries(ICON_ARTWORK_PACKS.map((pack) => [pack.id, pack]));

/** Toàn bộ glyph mà renderer hỗ trợ — dùng cho lưới rà soát trong màn hình cài đặt. */
export const ICON_ARTWORK_GALLERY: string[] = [...ICON_ARTWORK_GLYPHS];

const PACK_SET: ReadonlySet<string> = new Set(ICON_ARTWORK_PACK_IDS);

export interface PreviewIconProps {
  pack: string;
  name: string;
  size?: number;
}

/**
 * Icon của một bộ AI. Tệp nguồn: `public/assets/icon-pack-artwork/svg/<pack>/<name>.svg`
 * (lưới 24×24, nền trong suốt). Trả về null khi bộ hoặc glyph không tồn tại để giao diện
 * không hiển thị icon rỗng.
 */
export function PreviewIcon({ pack, name, size = 42 }: PreviewIconProps) {
  if (!PACK_SET.has(pack) || !ICON_ARTWORK_SET.has(name)) return null;
  const label = ICON_ARTWORK_LABELS[name] ?? name;
  return (
    <img
      src={iconArtworkSrc(pack, name)}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      loading="lazy"
      decoding="async"
      data-icon-artwork={`${pack}:${name}`}
      data-glyph={name}
      data-pack={pack}
      title={label}
      style={{ display: 'inline-block', width: size, height: size, flex: '0 0 auto' }}
    />
  );
}
