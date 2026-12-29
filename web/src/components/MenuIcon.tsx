// Icon điều hướng dùng trực tiếp bộ Uicons đã cài; không tự vẽ SVG/path.
export function MenuIcon({ name }: { name: string }) {
  const glyph = name === 'grid' ? 'apps' : name;
  return <i className={`fi fi-rr-${glyph} tms-menu-icon`} aria-hidden="true" />;
}
export function Chevron() {
  return <i className="fi fi-rr-angle-right adm-chev" aria-hidden="true" />;
}
