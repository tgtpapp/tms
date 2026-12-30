// Xem nhanh: lưới glyph × phong cách, ghép pixel để giữ nguyên id nội bộ từng file.
import { Resvg } from '@resvg/resvg-js';
import { writeFileSync, mkdirSync } from 'node:fs';
import { GLYPHS } from './lib/glyphs.mjs';
import { STYLE_IDS, renderIcon } from './lib/styles.mjs';
import { decodePng, encodePng, composeSheet } from './lib/png.mjs';

const args = process.argv.slice(2);
const names = args[0] ? args[0].split(',') : ['home', 'ticket', 'bus', 'chart', 'settings'];
const styles = args[1] ? args[1].split(',') : STYLE_IDS;
const cell = Number(args[2] || 100);
const perRow = Number(args[3] || names.length);
const cols = Math.min(perRow, names.length);
const rows = Math.ceil(names.length / cols) * styles.length;
const gap = 6, pad = 6;
const cells = [];
let i = 0;
for (let si = 0; si < styles.length; si++) {
  for (let ni = 0; ni < names.length; ni++) {
    const svg = renderIcon(styles[si], names[ni], GLYPHS[names[ni]]);
    const png = new Resvg(svg, { fitTo: { mode: 'width', value: cell }, background: 'rgba(0,0,0,0)' }).render().asPng();
    const block = si * Math.ceil(names.length / cols);
    cells.push({ img: decodePng(Buffer.from(png)), col: ni % cols, row: block + Math.floor(ni / cols) });
    i++;
  }
}
const sheet = composeSheet(cells, cols, rows, cell, pad, gap);
mkdirSync('/tmp/preview', { recursive: true });
writeFileSync('/tmp/preview/sheet.png', encodePng(sheet.width, sheet.height, sheet.data));
console.log(`${names.length} glyphs × ${styles.length} styles → /tmp/preview/sheet.png`);
