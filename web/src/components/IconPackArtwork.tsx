import { useId } from 'react';
const ICON_SHAPES: Record<string, { body: string; detail: string[] }> = {
  home: { body: 'M2 10.8 12 2.2l10 8.6-1.8 2.1-1.7-1.45V21H5.5v-9.55L3.8 12.9z', detail: ['M9.2 21v-6.1h5.6V21','M7.1 11.2h2.2v2.2H7.1z','M14.7 11.2h2.2v2.2h-2.2z'] },
  ticket: { body: 'M4 5h16a1.8 1.8 0 0 1 1.8 1.8v2.3a3 3 0 0 0 0 5.8v2.3A1.8 1.8 0 0 1 20 19H4a1.8 1.8 0 0 1-1.8-1.8v-2.3a3 3 0 0 0 0-5.8V6.8A1.8 1.8 0 0 1 4 5z', detail: ['M12 6.8v1.3','M12 15.9v1.3','M12 9.4l.8 1.7 1.9.3-1.35 1.3.32 1.9L12 13.7l-1.67.9.32-1.9-1.35-1.3 1.9-.3z'] },
  bus: { body: 'M6.2 2.5h11.6a3.2 3.2 0 0 1 3.2 3.2v11.1a2.2 2.2 0 0 1-2.2 2.2H5.2A2.2 2.2 0 0 1 3 16.8V5.7a3.2 3.2 0 0 1 3.2-3.2z', detail: ['M5.5 6h13v6.2h-13z','M5.4 14.3h1.1','M17.5 14.3h1.1','M6.5 19v2.2h2.4V19','M15.1 19v2.2h2.4V19','M3.2 8.5H2v5h1.2','M20.8 8.5H22v5h-1.2'] },
  chart: { body: 'M3 19.5h18v1.7H3z M4.5 13h3.8v6.5H4.5z M10.1 9h3.8v10.5h-3.8z M15.7 4.5h3.8v15h-3.8z', detail: ['M4.5 13h3.8v6.5H4.5z','M10.1 9h3.8v10.5h-3.8z','M15.7 4.5h3.8v15h-3.8z','M4.2 10.2 10 7.7l4.4-2.1 4.1-2.1','M15.8 2.8l2.9.1-.1 2.9'] },
  settings: { body: 'M10.1 2.2h3.8l.65 2.35 1.85.78 2.2-1.05 2.7 2.7-1.05 2.2.78 1.85 2.35.65v3.8l-2.35.65-.78 1.85 1.05 2.2-2.7 2.7-2.2-1.05-1.85.78-.65 2.35h-3.8l-.65-2.35-1.85-.78-2.2 1.05-2.7-2.7 1.05-2.2-.78-1.85-2.35-.65v-3.8l2.35-.65.78-1.85-1.05-2.2 2.7-2.7 2.2 1.05 1.85-.78z', detail: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z'] },
};
const EXTRA_ICON_SHAPES = {
  calendar: { body: 'M4 5h16v16H4z', detail: ['M8 2.8v4.4','M16 2.8v4.4','M4 9h16','M8 13h2','M14 13h2','M8 17h2'] },
  location: { body: 'M12 22s7-7.1 7-13A7 7 0 0 0 5 9c0 5.9 7 13 7 13z', detail: ['M12 6.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z'] },
  route: { body: 'M6 4a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z M18 15a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z', detail: ['M8.5 6.5h3a3 3 0 0 1 3 3v3a3 3 0 0 0 3 3'] },
  shield: { body: 'M12 2.5 20 5v6c0 5-3.4 8.4-8 10.5C7.4 19.4 4 16 4 11V5z', detail: ['M8 11.8l2.5 2.5 5.5-5.5'] },
  building: { body: 'M3 21h18V7l-9-4-9 4z', detail: ['M8 9h2','M14 9h2','M8 13h2','M14 13h2','M10 21v-4h4v4'] },
  tools: { body: 'M14.5 5.5a5 5 0 0 0 6 6L11 21l-4-4 9.5-9.5z', detail: ['M4 4l5 5','M3 8l5-5'] },
  fuel: { body: 'M5 3h10v18H5z', detail: ['M7.5 6h5v5h-5z','M15 7h2l2 2v8a2 2 0 0 1-4 0v-4'] },
  road: { body: 'M7 3H4L2 21h5z M17 3h3l2 18h-5z', detail: ['M12 4v3','M12 10v4','M12 17v3'] },
  users: { body: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21a8 6 0 0 1 16 0z', detail: ['M18 5a3 3 0 0 1 0 6','M20 14a5 5 0 0 1 2 4'] },
  document: { body: 'M6 2.8h8l4 4V21H6z', detail: ['M14 3v5h4','M9 12h6','M9 16h6'] },
  folder: { body: 'M2.5 6h7l2 2h10v11.5h-19z', detail: ['M2.5 9h19'] },
  camera: { body: 'M3 7h4l1.5-2h7L17 7h4v12H3z', detail: ['M12 9a4 4 0 1 0 0 8 4 4 0 0 0 0-8z'] },
  play: { body: 'M6 3.5 20 12 6 20.5z', detail: [] },
  badge: { body: 'M12 2.5a7 7 0 1 0 0 14 7 7 0 0 0 0-14z', detail: ['M8 15.5 6.5 22l5.5-2.5 5.5 2.5-1.5-6.5'] },
  clipboard: { body: 'M8 4h8l1 2h3v15H4V6h3z', detail: ['M9 3h6v4H9z','M8 11h8','M8 15h8','M8 18h5'] },
  network: { body: 'M12 3a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z M5 16a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z M19 16a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z', detail: ['M12 8v4','M5 16v-2h14v2'] },
  qr: { body: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z', detail: ['M14 14h3v3h-3z','M19 14h2v2h-2z','M19 19h2v2h-2z','M14 19h2v2h-2z'] },
  computer: { body: 'M3 4h18v13H3z', detail: ['M8 21h8','M12 17v4'] },
  history: { body: 'M4 8a9 9 0 1 1-1 6', detail: ['M4 3v5h5','M12 7v5l3 2'] },
  user: { body: 'M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z M4 21a8 6 0 0 1 16 0z', detail: [] },
  timesheet: { body: 'M4 5h16v16H4z', detail: ['M8 2.8v4.4','M16 2.8v4.4','M4 9h16','M8 13h3','M8 17h3','M15 13l1.5 1.5L19 12'] },
  steering: { body: 'M12 3a9 9 0 0 0-9 9v4h3v-4a6 6 0 0 1 12 0v4h3v-4a9 9 0 0 0-9-9z', detail: ['M8 13h8','M12 13l-2 4h4l-2-4'] },
  signature: { body: 'M6 2.8h8l4 4V21H6z', detail: ['M14 3v5h4','M8 12h7','M8 16c2-3 3 3 5 0s2 0 3 0'] },
  shieldCheck: { body: 'M12 2.5 20 5v6c0 5-3.4 8.4-8 10.5C7.4 19.4 4 16 4 11V5z', detail: ['M8 11.8l2.5 2.5 5.5-5.5'] },
  warning: { body: 'M12 3 22 20H2z', detail: ['M12 9v5','M12 17.5v.2'] },
  grid: { body: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z', detail: [] },
  video: { body: 'M3 6h13v12H3z', detail: ['M16 10l5-3v10l-5-3z'] },
  expand: { body: 'M3 9V3h6 M15 3h6v6 M21 15v6h-6 M9 21H3v-6', detail: ['M3 3l7 7','M21 3l-7 7','M21 21l-7-7','M3 21l7-7'] },
  info: { body: 'M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19z', detail: ['M12 10.5v5','M12 7v.2'] },
  lock: { body: 'M5 10h14v11H5z', detail: ['M8 10V7a4 4 0 0 1 8 0v3','M12 14v3'] },
  refresh: { body: 'M20 7V3l-3 3a8 8 0 1 0 2.2 9', detail: ['M20 3v4h-4'] },
  plus: { body: 'M10.5 3.5h3v7h7v3h-7v7h-3v-7h-7v-3h7z', detail: [] },
  copy: { body: 'M8 8h12v13H8z M4 3h12v4H7v12H4z', detail: [] },
  eye: { body: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z', detail: ['M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'] },
  stop: { body: 'M6 3h12l3 3v12l-3 3H6l-3-3V6z', detail: [] },
  wifi: { body: 'M2 8a15 15 0 0 1 20 0', detail: ['M5 12a10 10 0 0 1 14 0','M8.5 15.5a5 5 0 0 1 7 0','M12 19h.1'] },
  volume: { body: 'M3 9h4l5-4v14l-5-4H3z', detail: ['M16 9a5 5 0 0 1 0 6','M18 6a9 9 0 0 1 0 12'] },
  mobile: { body: 'M7 2.5h10v19H7z', detail: ['M10 5h4','M11 18.5h2'] },
  logout: { body: 'M4 3h9v3H7v12h6v3H4z', detail: ['M11 12h10','M17 8l4 4-4 4'] },
  download: { body: 'M4 18h16v3H4z', detail: ['M12 3v12','M7 10l5 5 5-5'] },
  search: { body: 'M10.5 3a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z', detail: ['M16 16l5 5'] },
  clock: { body: 'M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19z', detail: ['M12 6v6l4 2'] },
  compress: { body: 'M9 3H3v6 M15 3h6v6 M3 15v6h6 M21 15v6h-6', detail: ['M3 3l7 7','M21 3l-7 7','M3 21l7-7','M21 21l-7-7'] },
  wifiOff: { body: 'M2 8a15 15 0 0 1 20 0', detail: ['M5 12a10 10 0 0 1 14 0','M8.5 15.5a5 5 0 0 1 7 0','M3 3l18 18'] },
  mute: { body: 'M3 9h4l5-4v14l-5-4H3z', detail: ['M16 10l5 5','M21 10l-5 5'] },
  shieldWarning: { body: 'M12 2.5 20 5v6c0 5-3.4 8.4-8 10.5C7.4 19.4 4 16 4 11V5z', detail: ['M12 8v5','M12 16v.2'] },
  bell: { body: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9z', detail: ['M10 21a2 2 0 0 0 4 0'] },
  printer: { body: 'M6 3h12v6H6z M4 9h16a2 2 0 0 1 2 2v6h-4v4H6v-4H2v-6a2 2 0 0 1 2-2z', detail: ['M6 14h12v7H6z','M18 12h.1'] },
  pin: { body: 'M12 22s7-7.1 7-13A7 7 0 0 0 5 9c0 5.9 7 13 7 13z', detail: ['M12 6.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z'] },
  unlock: { body: 'M5 10h14v11H5z', detail: ['M8 10V7a4 4 0 0 1 7.6-1.7','M12 14v3'] },
  'more-vertical': { body: 'M12 4a1.7 1.7 0 1 0 0 3.4A1.7 1.7 0 0 0 12 4z M12 10.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4z M12 16.6a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4z', detail: [] },
  'more-horizontal': { body: 'M4 12a1.7 1.7 0 1 0 3.4 0A1.7 1.7 0 0 0 4 12z M10.3 12a1.7 1.7 0 1 0 3.4 0 1.7 1.7 0 0 0-3.4 0z M16.6 12a1.7 1.7 0 1 0 3.4 0 1.7 1.7 0 0 0-3.4 0z', detail: [] },
  close: { body: 'M6 4l6 6 6-6 2 2-6 6 6 6-2 2-6-6-6 6-2-2 6-6-6-6z', detail: [] },
  'new-chat': { body: 'M4 3.5h11.5v17H4z', detail: ['M7 8h5','M7 12h4','M15 15l5-5 2 2-5 5-3 1z'] },
  'thumb-up': { body: 'M7 10.8v9.2H4.6A1.6 1.6 0 0 1 3 18.4v-6a1.6 1.6 0 0 1 1.6-1.6H7z', detail: ['M7 10.8l4.1-7A1.75 1.75 0 0 1 14.3 5.6L13.5 10h5.6a2 2 0 0 1 2 2.4l-1.3 5.6a2 2 0 0 1-2 1.6H7'] },
  'thumb-down': { body: 'M17 13.2V4h2.4A1.6 1.6 0 0 1 21 5.6v6a1.6 1.6 0 0 1-1.6 1.6H17z', detail: ['M17 13.2l-4.1 7a1.75 1.75 0 0 1-3.2-1.8l.8-4.4H5a2 2 0 0 1-2-2.4l1.3-5.6a2 2 0 0 1 2-1.6H17'] },
  mic: { body: 'M12 15a3.5 3.5 0 0 0 3.5-3.5V6a3.5 3.5 0 0 0-7 0v5.5A3.5 3.5 0 0 0 12 15z', detail: ['M18 11.5a6 6 0 0 1-12 0','M12 17.5V21'] },
  'arrow-up': { body: 'M11 10h2v10h-2z', detail: ['M6 11l6-6 6 6'] },
  headset: { body: 'M4 13V11a8 8 0 0 1 16 0v2', detail: ['M4 12h3v7H5a2 2 0 0 1-2-2v-3a2 2 0 0 1 1-2z','M20 12h-3v7h2a2 2 0 0 0 2-2v-3a2 2 0 0 0-1-2z'] },
};
Object.assign(ICON_SHAPES, EXTRA_ICON_SHAPES);

const HOLOGRAPHIC_UPLOADED_ARTWORK: Record<string, string> = {
  qr: '/assets/ai-icon-packs/ai-holographic/ai-holographic-upload-01-qr-scanner.png',
  timesheet: '/assets/ai-icon-packs/ai-holographic/ai-holographic-upload-02-calendar-timesheet.png',
  play: '/assets/ai-icon-packs/ai-holographic/ai-holographic-upload-03-ai-media-studio.png',
  settings: '/assets/ai-icon-packs/ai-holographic/ai-holographic-upload-04-fleet-maintenance.png',
  grid: '/assets/ai-icon-packs/ai-holographic/ai-holographic-upload-05-operations-dashboard.png',
  info: '/assets/ai-icon-packs/ai-holographic/ai-holographic-upload-06-bus-announcement.png',
  chart: '/assets/ai-icon-packs/ai-holographic/ai-holographic-upload-08-analytics-insights.png',
};

const PASTEL_UPLOADED_ARTWORK: Record<string, string> = {
  home: '/assets/ai-icon-packs/ai-glassy-pastel/home.png',
  settings: '/assets/ai-icon-packs/ai-glassy-pastel/ai-glassy-pastel-advanced-system-settings.png',
  bell: '/assets/ai-icon-packs/ai-glassy-pastel/ai-glassy-pastel-ai-incident-monitor.png',
  users: '/assets/ai-icon-packs/ai-glassy-pastel/ai-glassy-pastel-ai-workforce.png',
  chart: '/assets/ai-icon-packs/ai-glassy-pastel/ai-glassy-pastel-analytics-dashboard.png',
  pin: '/assets/ai-icon-packs/ai-glassy-pastel/ai-glassy-pastel-bus-live-tracking.png',
  network: '/assets/ai-icon-packs/ai-glassy-pastel/ai-glassy-pastel-data-synchronization.png',
  document: '/assets/ai-icon-packs/ai-glassy-pastel/ai-glassy-pastel-document-management.png',
  warning: '/assets/ai-icon-packs/ai-glassy-pastel/ai-glassy-pastel-emergency-alert.png',
  fuel: '/assets/ai-icon-packs/ai-glassy-pastel/ai-glassy-pastel-fuel-station.png',
  tools: '/assets/ai-icon-packs/ai-glassy-pastel/ai-glassy-pastel-maintenance-tools.png',
  calendar: '/assets/ai-icon-packs/ai-glassy-pastel/ai-glassy-pastel-operations-calendar.png',
  ticket: '/assets/ai-icon-packs/ai-glassy-pastel/ai-glassy-pastel-passenger-trip.png',
  qr: '/assets/ai-icon-packs/ai-glassy-pastel/ai-glassy-pastel-qr-bus-ticket.png',
  route: '/assets/ai-icon-packs/ai-glassy-pastel/ai-glassy-pastel-route-navigation.png',
  shieldWarning: '/assets/ai-icon-packs/ai-glassy-pastel/ai-glassy-pastel-security-warning.png',
  user: '/assets/ai-icon-packs/ai-glassy-pastel/ai-glassy-pastel-staff-profile.png',
  headset: '/assets/ai-icon-packs/ai-glassy-pastel/ai-glassy-pastel-tms-support-assistant.png',
};

const CORE_ICON_GLYPHS = ['home','ticket','bus','chart','settings'];
// The investor's uploaded 10-pack board contains the exact 50 approved glyph artworks.
// Each style card has five large glyph tiles; crop those tiles from the original board
// rather than approximating these five core symbols with generic SVG geometry.
const REFERENCE_SPRITE = '/assets/ai-icon-artwork/investor-reference.png';
const REFERENCE_TILE_CENTERS: Record<string, Array<[number, number]>> = {
  'ai-outline': [[62,318],[117,318],[172,318],[226,318],[279,318]],
  'ai-solid': [[366,318],[421,318],[476,318],[531,318],[584,318]],
  'ai-3d-realistic': [[667,318],[721,318],[777,318],[831,318],[886,318]],
  'ai-glassy-pastel': [[967,318],[1021,318],[1076,318],[1131,318],[1186,318]],
  'ai-chrome-3d': [[1268,318],[1322,318],[1376,318],[1430,318],[1483,318]],
  'ai-holographic': [[61,693],[116,693],[171,693],[226,693],[279,693]],
  'ai-liquid-glass': [[365,693],[420,693],[475,693],[530,693],[583,693]],
  'ai-sculpted-ceramic': [[666,693],[720,693],[775,693],[829,693],[883,693]],
  'ai-iridescent-titanium': [[967,693],[1020,693],[1075,693],[1129,693],[1183,693]],
  'ai-soft-clay-3d': [[1267,693],[1321,693],[1375,693],[1429,693],[1483,693]],
};
export const ICON_ARTWORK_GALLERY = [...CORE_ICON_GLYPHS, ...Object.keys(ICON_SHAPES).filter((name) => !CORE_ICON_GLYPHS.includes(name)).sort()];
export const PACK: Record<string, { top: string; mid: string; side: string; edge: string; bg: string; glow: string; mode: string }> = {
  'ai-outline': { top:'#ffffff', mid:'#dcecff', side:'#9bb9e9', edge:'#0756d9', bg:'#edf5ff', glow:'#8ebaff', mode:'outline' },
  'ai-solid': { top:'#4d8dff', mid:'#1456df', side:'#082f9d', edge:'#063ba8', bg:'#e5edff', glow:'#5b8cff', mode:'solid' },
  'ai-3d-realistic': { top:'#b5f2ff', mid:'#20baff', side:'#07518f', edge:'#043c70', bg:'#d9f1ff', glow:'#3dcbff', mode:'realistic' },
  'ai-glassy-pastel': { top:'#ffffff', mid:'#a8e9ff', side:'#b79aff', edge:'#76caff', bg:'#f0eaff', glow:'#c4a7ff', mode:'glass' },
  'ai-chrome-3d': { top:'#ffffff', mid:'#c7d6e8', side:'#52677f', edge:'#243b58', bg:'#e3eaf3', glow:'#ffffff', mode:'chrome' },
  'ai-holographic': { top:'#73ffff', mid:'#275aff', side:'#9b43ff', edge:'#00eaff', bg:'#061d55', glow:'#00f0ff', mode:'holo' },
  'ai-liquid-glass': { top:'#ffffff', mid:'#9ce8ff', side:'#398ddc', edge:'#1674d2', bg:'#e1f5ff', glow:'#a6e7ff', mode:'liquid' },
  'ai-sculpted-ceramic': { top:'#fffdf7', mid:'#f0e3d2', side:'#b9a38e', edge:'#8d7967', bg:'#eee2d5', glow:'#fff7e9', mode:'ceramic' },
  'ai-iridescent-titanium': { top:'#8bffff', mid:'#8b72ff', side:'#ec63f4', edge:'#4c3db5', bg:'#241b65', glow:'#e879ff', mode:'iridescent' },
  'ai-soft-clay-3d': { top:'#ffe17b', mid:'#ff9b35', side:'#dc641f', edge:'#b94b16', bg:'#e8f1fa', glow:'#ffd66b', mode:'clay' },
};
export function PreviewIcon({ pack, name, size=42 }: { pack: string; name: string; size?: number }) {
  const p = PACK[pack] ?? PACK['ai-outline'];
  // Hooks must run in the same order even when a glyph is temporarily unavailable.
  const instanceId = useId();
  const shape = ICON_SHAPES[name];
  if (!shape) return null;
  const uploadedArtwork = pack === 'ai-holographic'
    ? HOLOGRAPHIC_UPLOADED_ARTWORK[name]
    : pack === 'ai-glassy-pastel' ? PASTEL_UPLOADED_ARTWORK[name] : undefined;
  if (uploadedArtwork) {
    return <img src={uploadedArtwork} alt="" aria-hidden="true" width={size} height={size} style={{ objectFit: 'contain', display: 'block', flex: '0 0 auto' }} />;
  }
  // SVG fragment IDs must be unique per rendered instance, not just per pack/glyph.
  const uid = `ip-${pack}-${name}-${instanceId}`.replace(/[^a-z0-9-]/gi,'');
  const coreGlyphIndex = CORE_ICON_GLYPHS.indexOf(name);
  const referenceCenter = REFERENCE_TILE_CENTERS[pack]?.[coreGlyphIndex];
  if (coreGlyphIndex >= 0 && referenceCenter) {
    const crop = 54;
    const scale = size / crop;
    const left = referenceCenter[0] - crop / 2;
    const top = referenceCenter[1] - crop / 2;
    return <span
      aria-hidden="true"
      data-investor-artwork={`${pack}:${name}`}
      style={{
        display: 'inline-block', width: size, height: size, flex: '0 0 auto',
        borderRadius: Math.max(5, Math.round(size * .18)),
        backgroundImage: `url(${REFERENCE_SPRITE})`, backgroundRepeat: 'no-repeat',
        backgroundSize: `${1536 * scale}px ${1024 * scale}px`,
        backgroundPosition: `${-left * scale}px ${-top * scale}px`,
      }}
    />;
  }
  const faceOpacity = p.mode === 'liquid' ? .68 : 1;
  if (p.mode === 'outline') return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={p.edge} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" style={{filter:'drop-shadow(0 2px 2px #8ebaff)',flex:'0 0 auto'}} aria-hidden="true"><path d={shape.body}/>{shape.detail.map((d,i)=><path key={i} d={d}/>)}</svg>;
  if (p.mode === 'solid') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        style={{ filter: 'drop-shadow(0 3px 1px #082f9d)', flex: '0 0 auto' }}
        aria-hidden="true"
      >
        <path d={shape.body} fill={p.mid} stroke={p.edge} strokeWidth="1.2" />
        {shape.detail.map((d, i) => (
          <path key={i} d={d} fill="none" stroke="#dbeafe" strokeWidth="1.5" strokeLinecap="round" />
        ))}
      </svg>
    );
  }
  return <svg width={size} height={size} viewBox="0 0 24 24" style={{overflow:'visible',filter:`drop-shadow(0 3px 2px ${p.side}) drop-shadow(0 0 4px ${p.glow})`,flex:'0 0 auto'}} aria-hidden="true">
    <defs>
      <linearGradient id={uid+'-face'} x1="0" y1="0" x2="1" y2="1">
        {p.mode === 'holo' || p.mode === 'iridescent' ? <>
          <stop offset="0" stopColor={p.mode === 'holo' ? '#39f7ff' : '#57f5ed'}/>
          <stop offset=".24" stopColor={p.mode === 'holo' ? '#4e7bff' : '#8a67ff'}/>
          <stop offset=".48" stopColor={p.mode === 'holo' ? '#c25cff' : '#f05fc8'}/>
          <stop offset=".72" stopColor={p.mode === 'holo' ? '#43e8df' : '#f4c36a'}/>
          <stop offset="1" stopColor={p.mode === 'holo' ? '#2262d8' : '#55b7ff'}/>
        </> : p.mode === 'chrome' ? <>
          <stop offset="0" stopColor="#ffffff"/><stop offset=".16" stopColor="#71849a"/>
          <stop offset=".3" stopColor="#f8fbff"/><stop offset=".52" stopColor="#9aabba"/>
          <stop offset=".68" stopColor="#ffffff"/><stop offset=".84" stopColor="#52677f"/>
          <stop offset="1" stopColor="#e8f0f8"/>
        </> : p.mode === 'ceramic' ? <>
          <stop offset="0" stopColor="#fffdf8"/><stop offset=".55" stopColor="#eee1d0"/><stop offset="1" stopColor="#c5b09a"/>
        </> : p.mode === 'clay' ? <>
          <stop offset="0" stopColor="#fff0a8"/><stop offset=".45" stopColor="#ffad45"/><stop offset="1" stopColor="#df6b25"/>
        </> : p.mode === 'liquid' ? <>
          <stop offset="0" stopColor="#ffffff" stopOpacity=".96"/><stop offset=".38" stopColor="#b9f1ff" stopOpacity=".58"/><stop offset="1" stopColor="#4a9ee7" stopOpacity=".78"/>
        </> : <>
          <stop offset="0" stopColor={p.top}/><stop offset=".42" stopColor={p.mid}/><stop offset="1" stopColor={p.side}/>
        </>}
      </linearGradient>
      <linearGradient id={uid+'-side'} x1="0" y1="0" x2="0" y2="1">
        {p.mode === 'realistic' ? <><stop offset="0" stopColor={p.mid}/><stop offset=".35" stopColor={p.side}/><stop offset="1" stopColor="#061e39"/></> : p.mode === 'chrome' ? <><stop offset="0" stopColor="#9aaabd"/><stop offset=".45" stopColor="#263b55"/><stop offset="1" stopColor="#dce6f1"/></> :
         p.mode === 'holo' || p.mode === 'iridescent' ? <><stop offset="0" stopColor="#2c6ee9"/><stop offset=".5" stopColor="#7b36c9"/><stop offset="1" stopColor="#13b9c7"/></> :
         <><stop offset="0" stopColor={p.mid}/><stop offset="1" stopColor={p.side}/></>}
      </linearGradient>
      <linearGradient id={uid+'-shine'} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".98"/><stop offset=".45" stopColor="#fff" stopOpacity=".3"/><stop offset="1" stopColor="#fff" stopOpacity="0"/></linearGradient>
    </defs>
    {/* Extruded sidewall: offset silhouette plus a dark lower bevel. */}
    <path d={shape.body} transform="translate(0 2.15)" fill={p.side} stroke={p.edge} strokeWidth="1.25" strokeLinejoin="round"/>
    <path d={shape.body} transform="translate(0 1.05)" fill={`url(#${uid}-side)`} stroke={p.edge} strokeWidth=".75" strokeLinejoin="round"/>
    {/* Main sculpted face with material-specific gradient. */}
    <path d={shape.body} fill={`url(#${uid}-face)`} fillOpacity={faceOpacity} stroke={p.edge} strokeWidth={p.mode==='chrome'?'1.35':p.mode==='ceramic'?'1.15':'1'} strokeLinejoin="round"/>
    {/* Broad specular reflection and fine rim light. */}
    <path d={shape.body} fill="none" stroke={`url(#${uid}-shine)`} strokeWidth="1.5" strokeLinejoin="round" transform="translate(-.35 -.4)"/>
    {p.mode === 'realistic' && <>
      <path d={shape.body} fill="none" stroke="#fff" strokeOpacity=".82" strokeWidth=".9" strokeLinejoin="round" transform="translate(-.55 -.65)"/>
      <path d={shape.body} fill="none" stroke="#062b4c" strokeOpacity=".58" strokeWidth="1.1" strokeLinejoin="round" transform="translate(.35 .65)"/>
      <path d="M4 7 Q8 3 13 4" fill="none" stroke="#fff" strokeWidth=".8" strokeLinecap="round" opacity=".75"/>
    </>}
    {p.mode === 'chrome' && <path d={shape.body} fill="none" stroke="#fff" strokeOpacity=".95" strokeWidth=".65" strokeLinejoin="round" transform="translate(-.7 -.7)"/>}
    {p.mode === 'glass' && <>
      <path d={shape.body} fill={`url(#${uid}-shine)`} opacity=".46" stroke="#fff" strokeOpacity=".95" strokeWidth=".7" transform="translate(.15 .1)"/>
      <path d={shape.body} fill="none" stroke="#fff" strokeWidth=".55" strokeOpacity=".95" transform="translate(-.65 -.7)"/>
      <path d="M5 7.5 Q9 3.5 14 4.5" fill="none" stroke="#fff" strokeWidth="1.15" strokeLinecap="round" opacity=".92"/>
      <path d="M7 17 Q11 19 16 15" fill="none" stroke="#8bdcff" strokeWidth=".75" strokeLinecap="round" opacity=".9"/>
      <ellipse cx="16.8" cy="8" rx="1.1" ry="2.1" fill="#fff" opacity=".62" transform="rotate(28 16.8 8)"/>
    </>}
    {p.mode === 'pastel' && <><path d={shape.body} fill={`url(#${uid}-shine)`} opacity=".52" stroke="#fff" strokeOpacity=".9" strokeWidth=".65" transform="translate(-.1 -.15)"/><path d={shape.body} fill="none" stroke="#fff" strokeWidth="1.1" strokeOpacity=".85" transform="translate(-.55 -.55)"/><ellipse cx="8" cy="6" rx="3.2" ry="1.2" fill="#fff" opacity=".55" transform="rotate(-28 8 6)"/></>}
    {p.mode === 'liquid' && <><path d={shape.body} fill={`url(#${uid}-shine)`} opacity=".58" stroke="#fff" strokeWidth=".9" strokeOpacity=".95" transform="translate(.1 -.1)"/><path d="M5 8 Q8 4 12 6 T19 5" fill="none" stroke="#fff" strokeWidth="1.25" strokeLinecap="round" opacity=".95"/><path d="M6 15 Q10 12 14 14 T19 13" fill="none" stroke="#dff8ff" strokeWidth=".8" strokeLinecap="round" opacity=".85"/><circle cx="17.5" cy="7" r=".8" fill="#fff" opacity=".9"/></>}
    {p.mode === 'holo' && <path d={shape.body} fill="none" stroke="#fff" strokeWidth=".7" strokeDasharray="1.2 1.1" opacity=".8"/>}
    {p.mode === 'iridescent' && <path d={shape.body} fill="none" stroke="#fff" strokeWidth=".9" strokeOpacity=".75" strokeDasharray="4 1.5" transform="translate(-.35 -.3)"/>}
    {p.mode === 'ceramic' && <path d={shape.body} fill="none" stroke="#fff" strokeWidth=".8" strokeOpacity=".7" transform="translate(-.4 -.35)"/>}
    {p.mode === 'clay' && <path d={shape.body} fill="none" stroke="#fff6d8" strokeWidth="1.2" strokeOpacity=".8" transform="translate(-.45 -.5)"/>}
    {shape.detail.map((d,i)=><g key={i}><path d={d} fill="none" stroke={p.side} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" transform="translate(0 .75)"/><path d={d} fill="none" stroke={p.edge} strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round"/><path d={d} fill="none" stroke="#fff" strokeOpacity=".92" strokeWidth=".65" strokeLinecap="round" transform="translate(-.3 -.35)"/></g>)}
  </svg>;
}
