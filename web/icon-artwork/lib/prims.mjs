// Hình học cơ sở cho bộ artwork icon 24×24.
// Mỗi glyph chỉ khai báo MỘT lần hình học; 10 phong cách chỉ khác cách dựng vật liệu.
// Toạ độ thiết kế: lưới 24×24, vùng sống 2…22, bán kính bo góc 1–4.

const n = (v) => {
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? '0' : String(r);
};

export const P = {
  rr: (x, y, w, h, r = 0) => ({ t: 'rr', x, y, w, h, r }),
  c: (cx, cy, r) => ({ t: 'c', cx, cy, r }),
  bar: (x1, y1, x2, y2, w) => ({ t: 'bar', x1, y1, x2, y2, w }),
  poly: (pts, round = 0) => ({ t: 'poly', pts, round }),
  path: (d, round = 0) => ({ t: 'path', d, round }),
  ring: (cx, cy, ro, ri) => ({ t: 'ring', cx, cy, ro, ri }),
  rectRing: (x, y, w, h, r, th) => ({ t: 'rectRing', x, y, w, h, r, th }),
  arc: (cx, cy, r, a0, a1, w) => ({ t: 'arc', cx, cy, r, a0, a1, w }),
  star: (cx, cy, ro, ri, points = 5, rot = -90) => ({ t: 'star', cx, cy, ro, ri, points, rot }),
};

export const m = (p) => ({ role: 'mass', p });
export const k = (p) => ({ role: 'cut', p });
export const top = (p) => ({ role: 'top', p });

const polar = (cx, cy, r, deg) => {
  const a = (deg * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
};

export function circlePath(cx, cy, r) {
  return `M${n(cx - r)} ${n(cy)}a${n(r)} ${n(r)} 0 1 0 ${n(r * 2)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-r * 2)} 0Z`;
}

export function roundRectPath(x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  if (!rad) return `M${n(x)} ${n(y)}H${n(x + w)}V${n(y + h)}H${n(x)}Z`;
  return `M${n(x + rad)} ${n(y)}H${n(x + w - rad)}A${n(rad)} ${n(rad)} 0 0 1 ${n(x + w)} ${n(y + rad)}V${n(y + h - rad)}A${n(rad)} ${n(rad)} 0 0 1 ${n(x + w - rad)} ${n(y + h)}H${n(x + rad)}A${n(rad)} ${n(rad)} 0 0 1 ${n(x)} ${n(y + h - rad)}V${n(y + rad)}A${n(rad)} ${n(rad)} 0 0 1 ${n(x + rad)} ${n(y)}Z`;
}

function starPath(cx, cy, ro, ri, points, rot) {
  const out = [];
  const step = 360 / (points * 2);
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? ro : ri;
    const [x, y] = polar(cx, cy, r, rot + i * step);
    out.push(`${i === 0 ? 'M' : 'L'}${n(x)} ${n(y)}`);
  }
  return `${out.join('')}Z`;
}

function polyPath(pts) {
  return `${pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${n(x)} ${n(y)}`).join('')}Z`;
}

function arcPath(p) {
  const [x0, y0] = polar(p.cx, p.cy, p.r, p.a0);
  const [x1, y1] = polar(p.cx, p.cy, p.r, p.a1);
  const sweep = p.a1 > p.a0 ? 1 : 0;
  const large = Math.abs(p.a1 - p.a0) % 360 > 180 ? 1 : 0;
  return `M${n(x0)} ${n(y0)}A${n(p.r)} ${n(p.r)} 0 ${large} ${sweep} ${n(x1)} ${n(y1)}`;
}

/** Path d cho mọi primitive dạng "khối". */
export function geomPath(p) {
  switch (p.t) {
    case 'poly': return polyPath(p.pts);
    case 'path': return p.d;
    case 'ring': return `${circlePath(p.cx, p.cy, p.ro)}${circlePath(p.cx, p.cy, p.ri)}`;
    case 'rectRing': return `${roundRectPath(p.x, p.y, p.w, p.h, p.r)}${roundRectPath(p.x + p.th, p.y + p.th, p.w - p.th * 2, p.h - p.th * 2, Math.max(0, p.r - p.th))}`;
    case 'arc': return arcPath(p);
    case 'star': return starPath(p.cx, p.cy, p.ro, p.ri, p.points, p.rot);
    default: return null;
  }
}

const evenOdd = (p) => (p.t === 'ring' || p.t === 'rectRing' ? ' fill-rule="evenodd"' : '');

/** Vẽ primitive dưới dạng khối đặc (fill). */
export function fillPrim(p, paint, extra = '') {
  const f = `fill="${paint}"${evenOdd(p)}${extra ? ` ${extra}` : ''}`;
  switch (p.t) {
    case 'rr':
      return `<rect x="${n(p.x)}" y="${n(p.y)}" width="${n(p.w)}" height="${n(p.h)}"${p.r ? ` rx="${n(p.r)}"` : ''} ${f}/>`;
    case 'c':
      return `<circle cx="${n(p.cx)}" cy="${n(p.cy)}" r="${n(p.r)}" ${f}/>`;
    case 'bar':
      return `<line x1="${n(p.x1)}" y1="${n(p.y1)}" x2="${n(p.x2)}" y2="${n(p.y2)}" stroke="${paint}" stroke-width="${n(p.w)}" stroke-linecap="round"/>`;
    default: {
      const d = geomPath(p);
      if (!d) return '';
      const round = p.round ? ` stroke="${paint}" stroke-width="${n(p.round * 2)}" stroke-linejoin="round" stroke-linecap="round"` : '';
      const arcStroke = p.t === 'arc' ? ` stroke="${paint}" stroke-width="${n(p.w)}" stroke-linecap="round" fill="none"` : '';
      if (p.t === 'arc') return `<path d="${d}"${arcStroke}/>`;
      return `<path d="${d}" ${f}${round}/>`;
    }
  }
}

/** Vẽ đường bao (contour) của primitive, nét mảnh — dùng cho phong cách line. */
export function strokePrim(p, attrs) {
  const a = attrs;
  switch (p.t) {
    case 'rr':
      return `<rect x="${n(p.x)}" y="${n(p.y)}" width="${n(p.w)}" height="${n(p.h)}"${p.r ? ` rx="${n(p.r)}"` : ''} ${a}/>`;
    case 'c':
      return `<circle cx="${n(p.cx)}" cy="${n(p.cy)}" r="${n(p.r)}" ${a}/>`;
    case 'bar':
      return `<line x1="${n(p.x1)}" y1="${n(p.y1)}" x2="${n(p.x2)}" y2="${n(p.y2)}" ${a}/>`;
    case 'ring':
      return `<circle cx="${n(p.cx)}" cy="${n(p.cy)}" r="${n(p.ro)}" ${a}/><circle cx="${n(p.cx)}" cy="${n(p.cy)}" r="${n(p.ri)}" ${a}/>`;
    case 'rectRing': {
      const inner = roundRectPath(p.x + p.th, p.y + p.th, p.w - p.th * 2, p.h - p.th * 2, Math.max(0, p.r - p.th));
      return `<rect x="${n(p.x)}" y="${n(p.y)}" width="${n(p.w)}" height="${n(p.h)}"${p.r ? ` rx="${n(p.r)}"` : ''} ${a}/><path d="${inner}" ${a}/>`;
    }
    default: {
      const d = geomPath(p);
      return d ? `<path d="${d}" ${a}/>` : '';
    }
  }
}

export const num = n;
