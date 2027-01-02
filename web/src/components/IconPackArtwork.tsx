import type { CSSProperties } from 'react';

export const CORE_ICON_GLYPHS = ['home', 'calendar', 'location', 'steering', 'ticket', 'signature', 'shieldWarning', 'fuel', 'road', 'tools', 'chart', 'bus', 'route', 'badge', 'clipboard', 'timesheet', 'network', 'building', 'document', 'folder', 'camera', 'users', 'shieldCheck', 'settings', 'history', 'user', 'headset', 'play', 'qr'] as const;
export type SidebarIconGlyph = typeof CORE_ICON_GLYPHS[number];
export type CoreIconGlyph = SidebarIconGlyph;

// Artwork files retain their uploaded source filenames. Map only clear glyph matches;
// unavailable glyphs remain absent rather than silently displaying a different symbol.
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

const ARTWORK_FILES: Record<string, Partial<Record<CoreIconGlyph, string>>> = {
  'ai-3d-realistic': {
    shieldCheck: 'ai-3d-realistic-admin-shield.png',
    clipboard: 'ai-3d-realistic-ai-checklist.png',
    bus: 'ai-3d-realistic-bus-announcement.png',
    calendar: 'ai-3d-realistic-calendar-check.png',
    timesheet: 'ai-3d-realistic-calendar-clock.png',
    document: 'ai-3d-realistic-document-scanner.png',
    users: 'ai-3d-realistic-driver-staff.png',
    user: 'ai-3d-realistic-driver.png',
    home: 'home.png',
  },
  'ai-glassy-pastel': {
    ticket: 'ai-glassy-pastel-bus-ticket.png',
    chart: 'ai-glassy-pastel-growth-chart.png',
    location: 'ai-glassy-pastel-location-pin.png',
    steering: 'ai-glassy-pastel-steering-wheel.png',
    home: 'home.png',
  },
  'ai-holographic': {
    bus: 'ai-holographic-bus.png',
    location: 'ai-holographic-bus-location-map.png',
    home: 'ai-holographic-command-center.png',
    settings: 'ai-holographic-control-center.png',
    chart: 'ai-holographic-finance.png',
    clipboard: 'ai-holographic-finance-operations.png',
    shieldWarning: 'ai-holographic-notification.png',
    qr: 'ai-holographic-qr-scanner.png',
    ticket: 'ai-holographic-shipment.png',
    users: 'ai-holographic-staff-roles.png',
    shieldCheck: 'ai-holographic-staff-security.png',
    road: 'ai-holographic-traffic-security.png',
  },
};

export function PreviewIcon({ pack, name, size = 42 }: { pack: string; name: string; size?: number }) {
  if (!(CORE_ICON_GLYPHS as readonly string[]).includes(name) || !PACK[pack]) return null;
  const filename = ARTWORK_FILES[pack]?.[name as CoreIconGlyph];
  if (!filename) return null;
  const style: CSSProperties = { objectFit: 'contain', width: size, height: size, flex: '0 0 auto' };
  return <img src={`/assets/ai-icon-packs/${pack}/${filename}`} width={size} height={size} alt="" aria-hidden="true" draggable={false} style={style} onError={(event) => { event.currentTarget.style.display = 'none'; }} />;
}
