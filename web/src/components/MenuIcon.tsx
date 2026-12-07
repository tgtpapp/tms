// Biểu tượng cho thanh tab dưới đáy và màn Menu Admin.
// Chỉ dùng tên có trong bộ biểu tượng đã sinh (iconPacks.css); "grid" và mũi tên vẽ bằng SVG để không phụ thuộc bộ font.
export function MenuIcon({ name }: { name: string }) {
  if (name === 'grid') {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <rect x="4" y="4" width="6" height="6" rx="1.5" /><rect x="14" y="4" width="6" height="6" rx="1.5" />
        <rect x="4" y="14" width="6" height="6" rx="1.5" /><rect x="14" y="14" width="6" height="6" rx="1.5" />
      </svg>
    );
  }
  return <i className={`fi fi-rr-${name}`} aria-hidden="true" />;
}

export function Chevron() {
  return (
    <svg className="adm-chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}
