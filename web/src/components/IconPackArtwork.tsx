import type { CSSProperties } from 'react';

export const CORE_ICON_GLYPHS = ['home', 'calendar', 'location', 'steering', 'ticket', 'signature', 'shieldWarning', 'fuel', 'road', 'tools', 'chart', 'bus', 'route', 'badge', 'clipboard', 'timesheet', 'network', 'building', 'document', 'folder', 'camera', 'users', 'shieldCheck', 'settings', 'history', 'user', 'headset', 'play', 'qr'] as const;
export type SidebarIconGlyph = typeof CORE_ICON_GLYPHS[number];
export type CoreIconGlyph = SidebarIconGlyph;

// The only approved AI artwork source is the committed, independently generated PNG set.
// Missing files are intentionally not replaced by SVG, CSS, canvas, or procedural drawings.
export const ICON_ARTWORK_GALLERY: readonly CoreIconGlyph[] = CORE_ICON_GLYPHS;

export const PACK: Record<string, { bg: string }> = {
  'ai-3d-realistic': { bg: '#d9f1ff' },
  'ai-glassy-pastel': { bg: '#f0eaff' },
  'ai-holographic': { bg: '#061d55' },
  'ai-liquid-glass': { bg: '#eaf1ff' },
  'ai-solid': { bg: '#e5edff' },
  'ai-outline': { bg: '#edf5ff' },
  'ai-soft-clay-3d': { bg: '#e8f1fa' },
  'ai-sculpted-ceramic': { bg: '#071326' },
  'ai-chrome-3d': { bg: '#fff1c2' },
  'ai-iridescent-titanium': { bg: '#241b65' },
};

export function PreviewIcon({ pack, name, size = 42 }: { pack: string; name: string; size?: number }) {
  if (!(CORE_ICON_GLYPHS as readonly string[]).includes(name) || !PACK[pack]) return null;
  const style: CSSProperties = { objectFit: 'contain', width: size, height: size, flex: '0 0 auto' };
  return <img src={`/assets/ai-icon-packs/${pack}/${name}.png`} width={size} height={size} alt="" aria-hidden="true" draggable={false} style={style} onError={(event) => { event.currentTarget.style.display = 'none'; }} />;
}
