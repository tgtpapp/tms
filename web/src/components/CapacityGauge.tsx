/** Đồng hồ kim dung lượng dùng chung (giữ nguyên cơ chế needle gauge).
 *  Ngưỡng cảnh báo: xanh < 70% · vàng 70–85% · đỏ ≥ 85% (vùng đỏ từ 85, kim báo % thực tế).
 *  Được dùng bởi khu vực Dung lượng của Tổng quan nền tảng và Quản lý hạ tầng SV1. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return bytes + ' B';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return value.toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + ' ' + units[unit];
}

export function CapacityGauge({ label, usedBytes, limitMb, pctOverride }: {
  label: string;
  usedBytes: number;
  limitMb: number;
  /** % tính sẵn từ logic thuần (platformOverview); nếu không có thì tính từ used/limit. */
  pctOverride?: number | null;
}) {
  const safeLimitMb = Number.isFinite(limitMb) && limitMb > 0 ? limitMb : 1;
  const pct = pctOverride !== null && pctOverride !== undefined && Number.isFinite(pctOverride)
    ? Math.min(100, Math.max(0, pctOverride))
    : Math.min(100, Math.max(0, (usedBytes / (safeLimitMb * 1048576)) * 100));
  const cls = pct >= 85 ? 'bad' : pct >= 70 ? 'warn' : '';
  const point = (p: number, radius: number) => {
    const angle = Math.PI * (1 - p / 100);
    return `${(100 + radius * Math.cos(angle)).toFixed(2)} ${(100 - radius * Math.sin(angle)).toFixed(2)}`;
  };
  const arc = (from: number, to: number, radius: number) => `M ${point(from, radius)} A ${radius} ${radius} 0 0 1 ${point(to, radius)}`;
  const angle = 180 * (pct / 100) - 90;
  return (
    <div className="use-gauge">
      <svg viewBox="0 0 200 118" role="meter" aria-label={label} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
        <path d={arc(0, 100, 78)} className="g-track" />
        <path d={arc(0, 70, 92)} className="g-zone ok" />
        <path d={arc(70, 85, 92)} className="g-zone warn" />
        <path d={arc(85, 100, 92)} className="g-zone bad" />
        {pct > 0 && <path d={arc(0, pct, 78)} className={`g-val ${cls}`} />}
        <g transform={`rotate(${angle} 100 100)`}><path d="M 97 100 L 100 34 L 103 100 Z" className="g-needle" /></g>
        <circle cx="100" cy="100" r="7" className="g-needle" />
        {[0, 25, 50, 75, 100].map((tick) => {
          const [x, y] = point(tick, 62).split(' ');
          return <text key={tick} x={x} y={Number(y) + 4} className="g-tick">{tick}</text>;
        })}
      </svg>
      <b className={`g-pct ${cls}`}>{pct.toFixed(0)}%</b>
      <b>{label}</b>
      <span className={cls === 'bad' ? 'danger-text small' : 'small'}>{formatBytes(usedBytes)} / {formatBytes(safeLimitMb * 1048576)}</span>
      <span className="muted small">Xanh dưới 70% · Vàng 70–85% · Đỏ từ 85%</span>
    </div>
  );
}
