// 10 phong cách vật liệu. Mỗi phong cách có cách dựng khác nhau (line, flat, extrusion,
// thuỷ tinh trong, kim loại chrome, quang phổ, kính lỏng, gốm vát, titan xước, đất sét phồng).
// Nguyên tắc: nền trong suốt; mọi lớp màu và mọi nét bao đều nằm TRONG mask silhouette
// (không loang ra ngoài); chỉ bóng đổ mới được phép ra ngoài silhouette.
import { fillPrim, strokePrim, num } from './prims.mjs';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const partsByRole = (glyph, roles) => glyph.parts.filter((p) => roles.includes(p.role));

/** Mask độ sáng: trắng = đục, đen = trong suốt (lỗ khoét). Ngoài mask alpha = 0. */
export const maskDefs = (glyph) => `<mask id="sil" maskUnits="userSpaceOnUse" x="-6" y="-6" width="36" height="36" style="mask-type:luminance">
${partsByRole(glyph, ['mass', 'top']).map((p) => fillPrim(p.p, '#fff')).join('')}
${partsByRole(glyph, ['cut']).map((p) => fillPrim(p.p, '#000')).join('')}
${partsByRole(glyph, ['top']).map((p) => fillPrim(p.p, '#fff')).join('')}
</mask>`;

/** Mask nghịch: trắng ở mọi nơi TRỪ silhouette (lỗ khoét vẫn tính là ngoài) —
 *  dùng cho bóng đổ để bóng không lọt qua lỗ khoét thành mảng đen. */
export const outsideMaskDefs = (glyph) => `<mask id="out" maskUnits="userSpaceOnUse" x="-6" y="-6" width="36" height="36" style="mask-type:luminance">
<rect x="-6" y="-6" width="36" height="36" fill="#fff"/>
${partsByRole(glyph, ['mass', 'top']).map((p) => fillPrim(p.p, '#000')).join('')}
${partsByRole(glyph, ['cut']).map((p) => fillPrim(p.p, '#fff')).join('')}
${partsByRole(glyph, ['top']).map((p) => fillPrim(p.p, '#000')).join('')}
</mask>`;

const sil = (fill, transform = '') =>
  `<path d="M-6 -6H30V30H-6Z" fill="${fill}" mask="url(#sil)"${transform ? ` transform="${transform}"` : ''}/>`;

// Mask cố định trong hệ toạ độ gốc; transform chỉ áp cho nội dung bên trong
// (nếu transform cả nhóm, mask sẽ dịch theo và nét vát tràn ra ngoài silhouette).
const inside = (content, transform = '') =>
  `<g mask="url(#sil)">${transform ? `<g transform="${transform}">${content}</g>` : content}</g>`;

const strokeOf = (glyph, roles, color, width, extra = '') =>
  `<g fill="none" stroke="${color}" stroke-width="${num(width)}" stroke-linecap="round" stroke-linejoin="round"${extra}>${partsByRole(glyph, roles)
    .map((p) => strokePrim(p.p, `fill="none" stroke="${color}" stroke-width="${num(width)}"`))
    .join('')}</g>`;

/** Nét bao bên trong silhouette (một nửa nét hiện ra → cạnh sắc, không loang). */
const innerEdge = (glyph, color, visibleWidth, opacity = 1) =>
  inside(strokeOf(glyph, ['mass'], color, visibleWidth * 2, ` stroke-opacity="${opacity}"`));

const inkLayers = (glyph, { color, width, light, lightWidth = 0.55, dark, darkWidth = 0.5, opacity = 1 }) => {
  const out = [];
  if (dark) out.push(glyph.ink.map((d) => `<path d="${d}" fill="none" stroke="${dark}" stroke-width="${num(darkWidth)}" stroke-linecap="round" stroke-linejoin="round" transform="translate(0.34 0.42)" opacity=".6"/>`).join(''));
  if (light) out.push(glyph.ink.map((d) => `<path d="${d}" fill="none" stroke="${light}" stroke-width="${num(lightWidth)}" stroke-linecap="round" stroke-linejoin="round" transform="translate(-0.32 -0.38)" opacity=".85"/>`).join(''));
  if (color) out.push(glyph.ink.map((d) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${num(width)}" stroke-linecap="round" stroke-linejoin="round" opacity="${opacity}"/>`).join(''));
  return out.join('');
};

const linear = (id, stops, coords = 'x1="0" y1="0" x2="1" y2="1"') =>
  `<linearGradient id="${id}" ${coords}>${stops.map(([o, col, op]) => `<stop offset="${o}" stop-color="${col}"${op === undefined ? '' : ` stop-opacity="${op}"`}/>`).join('')}</linearGradient>`;

/** Bóng đổ mềm dựng bằng nhiều lớp silhouette phóng nhẹ — thuần hình học,
 *  không dùng filter nên mọi trình rasterize (resvg, Chrome, Safari) cho cùng kết quả. */
const shadowLayer = (glyph, { dy = 1.2, spread = 1.06, color = '#0b2a4a', opacity = 0.28 } = {}) => {
  const d = Math.min(dy, 1.25);
  const rings = [
    [1 + (spread - 1) * 1.1, opacity * 0.16, d * 1.2],
    [1 + (spread - 1) * 0.55, opacity * 0.24, d * 1.08],
    [1, opacity * 0.4, d],
  ];
  const body = partsByRole(glyph, ['mass', 'top']).map((p) => fillPrim(p.p, color)).join('');
  return rings
    .map(([scale, op, offset]) =>
      `<g opacity="${op.toFixed(3)}"><g mask="url(#out)"><g transform="translate(12 ${num(12 + offset)}) scale(${num(scale)}) translate(-12 -12)">${body}</g></g></g>`)
    .join('');
};

const ellipse = (cx, cy, rx, ry, fill, opacity = 1, rotate = 0) =>
  `<ellipse cx="${num(cx)}" cy="${num(cy)}" rx="${num(rx)}" ry="${num(ry)}" fill="${fill}" opacity="${opacity}"${rotate ? ` transform="rotate(${rotate} ${num(cx)} ${num(cy)})"` : ''}/>`;

const bevel = (glyph, { light = '#ffffff', lightW = 1.1, lightOp = 0.9, dark = '#0a1c2e', darkW = 1.1, darkOp = 0.45 }) => [
  inside(strokeOf(glyph, ['mass'], dark, darkW * 2, ` stroke-opacity="${darkOp}"`), 'translate(0.45 0.55)'),
  inside(strokeOf(glyph, ['mass'], light, lightW * 2, ` stroke-opacity="${lightOp}"`), 'translate(-0.45 -0.55)'),
].join('');

/** Lỗ khoét nhỏ (chấm lịch, đèn xe, đèn báo) không thể vẽ bằng nét bao ở cỡ 24 px:
 *  nét 1,9 sẽ lấp kín lỗ. Ở phong cách line, các lỗ này được vẽ đặc cho dễ đọc. */
const isSmallCut = (p) =>
  (p.t === 'c' && p.r < 1.6) ||
  (p.t === 'rr' && Math.min(p.w, p.h) < 3.2 && Math.max(p.w, p.h) <= 4.4);

const outlineBody = (glyph, color, width) => {
  const parts = [];
  parts.push(strokeOf(glyph, ['mass', 'top'], color, width));
  for (const part of glyph.parts.filter((p) => p.role === 'cut')) {
    parts.push(isSmallCut(part.p) ? fillPrim(part.p, color) : strokePrim(part.p, `fill="none" stroke="${color}" stroke-width="${num(width)}"`));
  }
  return parts.join('');
};

export const STYLES = {
  'ai-outline': {
    name: '01 · AI Outline',
    vi: 'Nét mảnh một màu xanh, không đổ khối, không bóng đổ.',
    en: 'Single-weight blue line art, no fill, no shadow.',
    mode: 'outline',
    bg: '#eef4ff',
    render: (g) => `<g fill="none" stroke="#0f62fe" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
${outlineBody(g, '#0f62fe', 1.9)}
${g.ink.map((d) => `<path d="${d}" fill="none" stroke="#0f62fe" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>`).join('')}
</g>`,
  },

  'ai-solid': {
    name: '02 · AI Solid',
    vi: 'Silhouette xanh đặc, phẳng, lỗ khoét trong suốt, không gradient.',
    en: 'Flat single-blue silhouette with transparent knockouts.',
    mode: 'solid',
    bg: '#e6edff',
    render: (g) => `<g>
${sil('#2563eb')}
${inkLayers(g, { color: '#dbeafe', width: 1.7 })}
</g>`,
  },

  'ai-3d-realistic': {
    name: '03 · AI 3D Realistic',
    vi: 'Khối đùn sâu, mặt bóng ướt xanh sáng, vát sáng và bóng đổ mềm.',
    en: 'Extruded depth, bright wet-gloss face, bevel light, soft contact shadow.',
    mode: 'realistic',
    bg: '#d9f1ff',
    render: (g) => `<defs>
${linear('face', [[0, '#9fe6ff'], [0.24, '#57cbf7'], [0.55, '#1a9fe4'], [0.85, '#0b6cae'], [1, '#08497f']])}
${linear('side', [[0, '#0d6ba8'], [1, '#053f6b']], 'x1="0" y1="0" x2="0" y2="1"')}
${linear('gloss', [[0, '#ffffff', 0.55], [0.55, '#ffffff', 0.16], [1, '#ffffff', 0]])}
</defs>
<g>
${shadowLayer(g, { dy: 0.9, color: '#06304f', opacity: 0.3 })}
${sil('#053152', 'translate(0 1.3)')}
${sil('url(#side)', 'translate(0 0.65)')}
${sil('url(#face)')}
${inside(`${ellipse(8.4, 6.4, 5.6, 2.6, 'url(#gloss)', 0.6, -30)}${ellipse(13.6, 19, 8, 3.2, '#034a7d', 0.35, -14)}${ellipse(17.4, 8.6, 1.5, 2.6, '#ffffff', 0.35, 32)}`)}
${bevel(g, { light: '#ffffff', lightW: 0.85, lightOp: 0.8, dark: '#033a63', darkW: 0.85, darkOp: 0.4 })}
${innerEdge(g, '#043a62', 0.75, 0.95)}
${inkLayers(g, { color: '#053a63', width: 1.5, light: '#e6faff', lightWidth: 0.55 })}
</g>`,
  },

  'ai-glassy-pastel': {
    name: '04 · AI Glassy Pastel',
    vi: 'Kính pastel trong, viền khúc xạ, ánh sáng tán sắc; alpha thật trong file.',
    en: 'Translucent pastel glass with refraction rim and dispersed light; true alpha.',
    mode: 'glass',
    bg: '#f2ecff',
    render: (g) => `<defs>
${linear('face', [[0, '#fff0fb', 0.86], [0.26, '#f0b6ee', 0.66], [0.58, '#c9b6ff', 0.62], [1, '#ff9ed0', 0.74]])}
${linear('refr', [[0, '#8afff0', 0.85], [0.26, '#8afff0', 0], [0.66, '#c46bff', 0], [1, '#ff5fbf', 0.9]], 'x1="0" y1="0" x2="1" y2="1"')}
${linear('gloss', [[0, '#ffffff', 0.95], [0.55, '#ffffff', 0.2], [1, '#ffffff', 0]])}
${linear('caustic', [[0, '#7fe0ff', 0], [0.5, '#7fe0ff', 0.5], [1, '#8b6bff', 0.4]], 'x1="0" y1="1" x2="0.6" y2="0"')}
</defs>
<g>
${shadowLayer(g, { dy: 1, color: '#7f6ec4', opacity: 0.2 })}
${sil('url(#face)')}
${inside(`<rect x="-6" y="-6" width="36" height="36" fill="url(#refr)" opacity=".55"/>`)}
${inside(`${ellipse(8.2, 6.2, 7, 3.1, 'url(#gloss)', 0.95, -32)}${ellipse(15, 18.4, 6, 2.5, 'url(#caustic)', 0.8, -18)}`)}
${inside(strokeOf(g, ['mass'], '#ffffff', 3.2, ' stroke-opacity=".75"'))}
${innerEdge(g, '#9d7dff', 0.5, 0.5)}
${inkLayers(g, { color: '#ffffff', width: 1.65, dark: '#6f4fc9', darkWidth: 0.7 })}
</g>`,
  },

  'ai-chrome-3d': {
    name: '05 · AI Chrome 3D',
    vi: 'Kim loại chrome xám bạc, dải phản chiếu gương, cạnh vát sắc.',
    en: 'Silver chrome metal with mirrored bands and sharp machined bevel.',
    mode: 'chrome',
    bg: '#e6ecf3',
    render: (g) => `<defs>
${linear('face', [[0, '#ffffff'], [0.08, '#f2f7fc'], [0.17, '#a9bacb'], [0.3, '#fdfeff'], [0.41, '#cfdae5'], [0.53, '#7e90a2'], [0.65, '#ffffff'], [0.77, '#dde7f0'], [0.89, '#8b9dae'], [1, '#f4f8fc']], 'x1="0" y1="0" x2="0.1" y2="1"')}
${linear('side', [[0, '#9aafc1'], [1, '#3d4f60']], 'x1="0" y1="0" x2="0" y2="1"')}
${linear('streak', [[0, '#ffffff', 0.8], [1, '#ffffff', 0]])}
</defs>
<g>
${shadowLayer(g, { dy: 1.2, color: '#131f2a', opacity: 0.35 })}
${sil('#1a2733', 'translate(0 1.2)')}
${sil('url(#side)', 'translate(0 0.6)')}
${sil('url(#face)')}
${inside(`<polygon points="-6,-6 7,-6 -3,30 -6,30" fill="url(#streak)" opacity=".65"/><polygon points="13,-6 18,-6 7,30 2,30" fill="#ffffff" opacity=".25"/><polygon points="21,-6 30,-6 22,18 19,18" fill="#ffffff" opacity=".15"/>`)}
${bevel(g, { light: '#ffffff', lightW: 1, lightOp: 0.95, dark: '#0d1a24', darkW: 1, darkOp: 0.55 })}
${innerEdge(g, '#1b2836', 0.6, 0.9)}
${inkLayers(g, { color: '#17242f', width: 1.4, light: '#ffffff', lightWidth: 0.5 })}
</g>`,
  },

  'ai-holographic': {
    name: '06 · AI Holographic',
    vi: 'Quang phổ đổi màu trên nền tối, viền lăng kính, dải sáng nghiêng.',
    en: 'Spectral colour-shift on dark base, prism rim, diagonal light bands.',
    mode: 'holo',
    bg: '#08183c',
    dark: true,
    render: (g) => `<defs>
${linear('face', [[0, '#2ff2ff'], [0.19, '#3d7bff'], [0.39, '#8a45ff'], [0.57, '#ff5ecd'], [0.74, '#37ffd0'], [0.88, '#1f6bff'], [1, '#c04bff']])}
${linear('prism', [[0, '#00f0ff'], [0.5, '#ff5ecd'], [1, '#00f0ff']])}
${linear('sheen', [[0, '#ffffff', 0], [0.5, '#ffffff', 0.5], [1, '#ffffff', 0]])}
</defs>
<g>
${shadowLayer(g, { dy: 1.2, color: '#3f6bff', opacity: 0.45 })}
${sil('#080d28', 'translate(0 1.2)')}
${sil('url(#face)')}
${inside(`<polygon points="-6,1 -2,-6 2,-6 -2,1" fill="url(#sheen)" opacity=".75"/><polygon points="9,-6 12,-6 5,30 2,30" fill="#ffffff" opacity=".2"/><polygon points="18,-6 20,-6 13,30 11,30" fill="#ffffff" opacity=".15"/><polygon points="24,-6 30,-6 23,22 21,22" fill="#ffffff" opacity=".1"/>`)}
${inside(strokeOf(g, ['mass'], '#ffffff', 2.2, ' stroke-opacity=".3"'))}
${innerEdge(g, 'url(#prism)', 0.7, 0.95)}
${innerEdge(g, '#ffffff', 0.35, 0.75)}
${inkLayers(g, { color: '#06123a', width: 1.5, light: '#eafcff', lightWidth: 0.5 })}
</g>`,
  },

  'ai-liquid-glass': {
    name: '07 · AI Liquid Glass',
    vi: 'Thân kính xanh dày, highlight chất lỏng, viền sáng, bóng loang.',
    en: 'Thick aqua glass body, liquid highlights, bright rim, pooled caustics.',
    mode: 'liquid',
    bg: '#dff4ff',
    render: (g) => `<defs>
${linear('face', [[0, '#e8ffff', 0.92], [0.26, '#7fdcff', 0.7], [0.58, '#1d90d8', 0.8], [1, '#0a4f95', 0.94]])}
${linear('gloss', [[0, '#ffffff', 0.98], [0.5, '#ffffff', 0.25], [1, '#ffffff', 0]])}
${linear('inner', [[0, '#094b83', 0], [1, '#053254', 0.55]], 'x1="0" y1="0" x2="0" y2="1"')}
${linear('caustic', [[0, '#d6fbff', 0.9], [1, '#d6fbff', 0]])}
</defs>
<g>
${shadowLayer(g, { dy: 1.4, color: '#0f5f96', opacity: 0.26 })}
${sil('url(#face)')}
${inside(`${ellipse(8.4, 6, 6.8, 3, 'url(#gloss)', 0.95, -32)}${ellipse(9.4, 20, 8.2, 3.2, 'url(#inner)', 0.95, -8)}${ellipse(15, 18, 5.4, 2.4, 'url(#caustic)', 0.85, -16)}`)}
${inside(strokeOf(g, ['mass'], '#ffffff', 4, ' stroke-opacity=".55"'))}
${innerEdge(g, '#ffffff', 0.65, 0.95)}
${inkLayers(g, { color: '#ffffff', width: 1.75, dark: '#0a4d84', darkWidth: 0.8 })}
</g>`,
  },

  'ai-sculpted-ceramic': {
    name: '08 · AI Sculpted Ceramic',
    vi: 'Gốm ngà, men bóng, cạnh vát điêu khắc hai tông và chữ khắc chìm.',
    en: 'Ivory glazed ceramic, two-tone sculpted bevel, engraved detail.',
    mode: 'ceramic',
    bg: '#f2e7da',
    render: (g) => `<defs>
${linear('face', [[0, '#fffefb'], [0.38, '#f7ecdd'], [0.74, '#e9d8c1'], [1, '#d2bda2']])}
${linear('gloss', [[0, '#ffffff', 0.85], [1, '#ffffff', 0]])}
</defs>
<g>
${shadowLayer(g, { dy: 1.5, color: '#6b5138', opacity: 0.28 })}
${sil('#a68e72', 'translate(0 1.4)')}
${sil('url(#face)')}
${inside(`${ellipse(8.4, 6.4, 7, 3, 'url(#gloss)', 0.7, -30)}${ellipse(15.6, 18.4, 5.6, 2.6, '#9a8064', 0.14, -18)}`)}
${bevel(g, { light: '#fffdf6', lightW: 1, lightOp: 0.98, dark: '#9c805f', darkW: 1, darkOp: 0.5 })}
${innerEdge(g, '#8b7457', 0.55, 0.85)}
${inkLayers(g, { color: '#8a7052', width: 1.4, light: '#fffbf2', lightWidth: 0.6 })}
</g>`,
  },

  'ai-iridescent-titanium': {
    name: '09 · AI Iridescent Titanium',
    vi: 'Titan xước, ánh cầu vồng đổi góc, cạnh máy CNC sắc lạnh.',
    en: 'Brushed titanium, angle-shifting rainbow sheen, cold machined edge.',
    mode: 'titanium',
    bg: '#2a3442',
    dark: true,
    render: (g) => `<defs>
${linear('face', [[0, '#b8c7da'], [0.18, '#5d6b81'], [0.38, '#222a34'], [0.58, '#8e9fb6'], [0.8, '#1e2630'], [1, '#4c5a6e']], 'x1="0" y1="0" x2="0.6" y2="1"')}
${linear('rain', [[0, '#4ff0ff', 0.55], [0.26, '#5f8bff', 0.5], [0.5, '#c46bff', 0.5], [0.74, '#ff6fae', 0.45], [1, '#63ffd6', 0.55]])}
${linear('streak', [[0, '#ffffff', 0.45], [1, '#ffffff', 0]])}
</defs>
<g>
${shadowLayer(g, { dy: 1.3, color: '#0d1620', opacity: 0.4 })}
${sil('#1d262f', 'translate(0 1.2)')}
${sil('url(#face)')}
${inside(`<rect x="-6" y="-6" width="36" height="36" fill="url(#rain)" opacity=".5"/><polygon points="-6,19 30,-3 30,2 -6,24" fill="url(#streak)" opacity=".8"/>
<path d="M-6 2.5h36M-6 6h36M-6 9.5h36M-6 13h36M-6 16.5h36M-6 20h36M-6 23.5h36" stroke="#ffffff" stroke-opacity=".1" stroke-width=".5" fill="none"/>
<path d="M-6 4.2h36M-6 7.7h36M-6 11.2h36M-6 14.7h36M-6 18.2h36M-6 21.7h36" stroke="#0f1a24" stroke-opacity=".14" stroke-width=".45" fill="none"/>`)}
${bevel(g, { light: '#ffffff', lightW: 0.9, lightOp: 0.8, dark: '#26313c', darkW: 0.9, darkOp: 0.5 })}
${innerEdge(g, '#33414e', 0.6, 0.9)}
${inkLayers(g, { color: '#101821', width: 1.5, light: '#f2f8ff', lightWidth: 0.55 })}
</g>`,
  },

  'ai-soft-clay-3d': {
    name: '10 · AI Soft Clay 3D',
    vi: 'Đất sét phồng, bo tròn mềm, bóng đổ ấm, chi tiết dập nổi.',
    en: 'Puffy clay volume, soft rounding, warm shadow, embossed detail.',
    mode: 'clay',
    bg: '#e8f1fa',
    render: (g) => `<defs>
${linear('face', [[0, '#ffeeb4'], [0.28, '#ffc978'], [0.66, '#fb9a4c'], [1, '#e8742f']])}
${linear('gloss', [[0, '#ffffff', 0.85], [0.48, '#ffffff', 0.2], [1, '#ffffff', 0]])}
${linear('shade', [[0, '#c2551d', 0], [1, '#b74911', 0.5]], 'x1="0" y1="0" x2="0" y2="1"')}
</defs>
<g>
${shadowLayer(g, { dy: 1.4, color: '#a45214', opacity: 0.34 })}
${sil('url(#face)', 'translate(12 12) scale(1.05) translate(-12 -12)')}
${inside(`${ellipse(8.4, 6.2, 7.4, 3.4, 'url(#gloss)', 0.92, -32)}${ellipse(14.2, 20.4, 7.4, 3.2, 'url(#shade)', 0.95, -14)}`, 'translate(12 12) scale(1.05) translate(-12 -12)')}
${inkLayers(g, { color: '#d0641f', width: 1.7, light: '#fff4e0', lightWidth: 0.9, opacity: 0.92 })}
</g>`,
  },
};

export const STYLE_IDS = Object.keys(STYLES);

/** Dựng một file SVG hoàn chỉnh, nền trong suốt, lưới 24×24. */
export function renderIcon(packId, glyphName, glyph) {
  const style = STYLES[packId];
  if (!style) throw new Error(`Unknown pack: ${packId}`);
  const label = `${glyph.label} — ${style.name}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" role="img" aria-label="${esc(label)}" data-glyph="${glyphName}" data-pack="${packId}" data-mode="${style.mode}" data-grid="24">
<title>${esc(label)}</title>
<desc>Bộ ${esc(style.name)} · glyph ${glyphName} · lưới 24×24 · nền trong suốt · ${esc(style.en)}</desc>
<defs>${maskDefs(glyph)}${outsideMaskDefs(glyph)}</defs>
${style.render(glyph)}
</svg>
`;
}
