// Bộ icon điều hướng TMS: SVG nét phẳng, không phụ thuộc font/glyph Flaticon.
const ICON_PATHS: Record<string, string> = {
  'calendar-day': 'M7 3v3 M17 3v3 M4 9h16 M5 5h14a1 1 0 0 1 1 1v13H4V6a1 1 0 0 1 1-1Z M8 13h3v3H8z',
  'location-arrow': 'M20 4 4 11l7 2 2 7 7-16Z',
  'steering-wheel': 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M3.5 9h17 M12 12l-4 7 M12 12l4 7 M12 12V3',
  ticket: 'M4 7a2 2 0 0 0 0 4v2a2 2 0 0 0 0 4h16v-4a2 2 0 0 1 0-4V5H4v2Z M14 8v1 M14 12v1',
  'file-signature': 'M6 3h8l4 4v14H6z M14 3v5h5 M9 14l2-2 2 2 3-3',
  'shield-exclamation': 'M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z M12 8v5 M12 17h.01',
  'gas-pump': 'M4 21V4h11v17 M4 9h11 M7 6h5 M15 11h2l2 2v5a2 2 0 0 0 4 0V9l-3-3',
  road: 'M8 3 5 21 M16 3l3 18 M12 4v3 M12 11v3 M12 18v2',
  tools: 'M14 7a5 5 0 0 0-6-6l3 3-3 3-3-3a5 5 0 0 0 6 6l8 8 3-3-8-8Z',
  'chart-histogram': 'M4 20V4 M4 20h17 M8 16v-5h3v5 M14 16V7h3v9',
  bus: 'M5 17V6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v11 M5 10h14 M7 17v3 M17 17v3 M8 14h.01 M16 14h.01',
  route: 'M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z M18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z M8 17h3a3 3 0 0 0 3-3V8 M14 6h-3a3 3 0 0 0-3 3v2',
  'id-badge': 'M8 4h8 M9 3v3 M15 3v3 M5 6h14v15H5z M12 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z M8 17c1-3 7-3 8 0',
  'clipboard-list': 'M8 4h8 M9 3h6v3H9z M6 5H4v16h16V5h-2 M8 11h8 M8 15h8 M8 18h4',
  'calendar-check': 'M7 3v3 M17 3v3 M4 9h16 M5 5h14v15H5z M9 14l2 2 4-4',
  sitemap: 'M12 3v5 M5 8h14 M5 8v5 M19 8v5 M12 8v5 M3 13h4v5H3z M10 13h4v5h-4z M17 13h4v5h-4z',
  building: 'M4 21V5l8-3 8 3v16 M8 8h2 M14 8h2 M8 12h2 M14 12h2 M10 21v-5h4v5',
  'document-signed': 'M6 3h9l4 4v14H6z M15 3v5h4 M9 12h6 M9 16l2 2 4-4',
  folder: 'M3 6h7l2 2h9v11H3z',
  camera: 'M3 8h4l2-3h6l2 3h4v12H3z M12 14a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  users: 'M16 20v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M10 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M16 4a3 3 0 0 1 0 6 M20 20v-2a4 4 0 0 0-3-3.9',
  'shield-check': 'M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z M8 12l3 3 5-6',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-1.8 3.1-.2-.1a1.7 1.7 0 0 0-1.8 0l-.2.1h-3.6l-.1-.2a1.7 1.7 0 0 0-1.5-1l-.2.1-3.1-1.8.1-.2a1.7 1.7 0 0 0 0-1.8l-.1-.2v-3.6l.2-.1a1.7 1.7 0 0 0 1-1.5l-.1-.2 1.8-3.1.2.1a1.7 1.7 0 0 0 1.8 0l.2-.1h3.6l.1.2a1.7 1.7 0 0 0 1.5 1l.2-.1 3.1 1.8-.1.2a1.7 1.7 0 0 0 0 1.8l.1.2v3.6Z',
  computer: 'M4 4h16v12H4z M2 20h20 M9 16v4 M15 16v4',
  'time-past': 'M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5 M12 7v5l4 2',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
  headset: 'M3 13v-1a9 9 0 0 1 18 0v1 M3 13h4v7H5a2 2 0 0 1-2-2z M21 13h-4v7h2a2 2 0 0 0 2-2z',
  play: 'm8 5 11 7-11 7z',
  qrcode: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h3v3h-3z M19 14v2 M19 19h2 M14 20v1',
  grid: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z',
};
export function MenuIcon({ name }: { name: string }) {
  const d = ICON_PATHS[name] ?? 'M12 8h.01 M11 12h1v5 M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z';
  return <svg className="tms-ai-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}
export function Chevron() {
  return <svg className="adm-chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>;
}
