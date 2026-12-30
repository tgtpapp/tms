// Validate Material Symbols Rounded aliases and navigation mappings.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
const aliasesCss = readFileSync('src/iconPacks.css', 'utf8');
const available = new Set([...aliasesCss.matchAll(/\.fi-rr-([a-z0-9-]+)::before/g)].map((m) => m[1]));
const used = new Map();
const walk = (dir) => readdirSync(dir).forEach((file) => {
  const path = join(dir, file);
  if (statSync(path).isDirectory()) return walk(path);
  if (!/\.(tsx?|css)$/.test(file)) return;
  const source = readFileSync(path, 'utf8');
  for (const match of source.matchAll(/fi-rr-([a-z0-9-]+)/g)) used.set(match[1], path);
});
walk('src');
const missing = [...used].filter(([name]) => !available.has(name));
const dynamic = ['compress','expand','clock','wifi-slash','volume-mute','volume'].filter((name) => !available.has(name));
if (missing.length || dynamic.length) {
  console.error('Material Symbols aliases missing:', [...missing.map(([name,path]) => `${name} (${path})`), ...dynamic].join(', '));
  process.exit(1);
}
const mainSource = readFileSync('src/main.tsx', 'utf8');
if (!mainSource.includes("material-symbols/rounded.css")) {
  console.error('Material Symbols Rounded font is not loaded locally.');
  process.exit(1);
}
const iconSource = readFileSync('src/components/MenuIcon.tsx', 'utf8');
const iconBody = iconSource.match(/const ICONS[^=]*= \{([\s\S]*?)\n\};/)?.[1] ?? '';
const mapped = new Set([...iconBody.matchAll(/(?:'([^']+)'|([A-Za-z][\w-]*))\s*:/g)].map((m) => m[1] ?? m[2]));
const menuSource = readFileSync('src/screens/TenantShell.tsx', 'utf8');
const menuIcons = new Set([...menuSource.matchAll(/icon:\s*'([^']+)'/g)].map((m) => m[1]));
const adminMenuSource = readFileSync('src/lib/adminMenu.ts', 'utf8');
const adminIconBody = adminMenuSource.match(/export const MENU_ICONS[^=]*=\s*\{([\s\S]*?)\n\};/)?.[1] ?? '';
for (const match of adminIconBody.matchAll(/:\s*'([^']+)'/g)) menuIcons.add(match[1]);
for (const match of adminMenuSource.matchAll(/icon:\s*'([^']+)'/g)) menuIcons.add(match[1]);
const missingMenu = [...menuIcons].filter((name) => !mapped.has(name));
if (missingMenu.length) { console.error('Navigation icon not mapped:', missingMenu.join(', ')); process.exit(1); }

// Every Material Symbols navigation key must also resolve to native AI artwork;
// otherwise a selected AI pack silently falls back to Material Symbols.
const iconBody2 = iconSource.match(/const AI_SHAPE[^=]*= \{([\s\S]*?)\n\};/)?.[1] ?? '';
const aiMap = new Map([...iconBody2.matchAll(/(?:'([^']+)'|([A-Za-z][\w-]*))\s*:\s*'([^']+)'/g)].map((m) => [m[1] ?? m[2], m[3]]));
const missingAiKeys = [...mapped].filter((name) => !aiMap.has(name));

// ── Artwork thật: 10 bộ × 64 glyph, tệp SVG/PNG sinh bởi web/icon-artwork/build.mjs ──
const ARTWORK_DIR = join('public', 'assets', 'icon-pack-artwork');
let artworkManifest;
try {
  artworkManifest = JSON.parse(readFileSync(join(ARTWORK_DIR, 'manifest.json'), 'utf8'));
} catch {
  console.error('Artwork manifest is missing. Run `node build.mjs` in web/icon-artwork.');
  process.exit(1);
}
const catalog = readFileSync('src/lib/iconArtworkCatalog.ts', 'utf8');
const catalogList = (key) => {
  const body = catalog.match(new RegExp(`export const ${key} = \\[([^\\]]*)\\]`))?.[1] ?? '';
  return [...body.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
};
const catalogPacks = catalogList('ICON_ARTWORK_PACK_IDS');
const catalogGlyphs = catalogList('ICON_ARTWORK_GLYPHS');
const manifestPacks = artworkManifest.packs.map((pack) => pack.id);
const manifestGlyphs = artworkManifest.glyphs.map((glyph) => glyph.name);
if (catalogPacks.join() !== manifestPacks.join() || catalogPacks.length !== 10) {
  console.error('Icon artwork catalog packs do not match the manifest:', catalogPacks.join(), '!=', manifestPacks.join());
  process.exit(1);
}
if (catalogGlyphs.join() !== manifestGlyphs.join() || catalogGlyphs.length !== 64) {
  console.error('Icon artwork catalog glyphs do not match the manifest.');
  process.exit(1);
}

// Từng tệp khai báo trong manifest phải tồn tại và đúng dấu vân tay sha256.
const hashOf = (buffer) => createHash('sha256').update(buffer).digest('hex');
const broken = [];
const svgEntries = Object.entries(artworkManifest.files.svg ?? {});
const pngEntries = Object.entries(artworkManifest.files.png ?? {});
if (svgEntries.length !== 640) broken.push(`manifest khai báo ${svgEntries.length}/640 SVG`);
if (pngEntries.length !== 3200) broken.push(`manifest khai báo ${pngEntries.length}/3200 PNG`);
for (const [key, meta] of svgEntries) {
  const file = join(ARTWORK_DIR, meta.path);
  let buffer;
  try { buffer = readFileSync(file); } catch { broken.push(`${key}: thiếu tệp ${meta.path}`); continue; }
  if (hashOf(buffer) !== meta.sha256) broken.push(`${key}: sha256 lệch`);
  const svg = buffer.toString('utf8');
  if (!/viewBox="0 0 24 24"/.test(svg)) broken.push(`${key}: sai viewBox`);
  if (/<rect[^>]*width="24"[^>]*height="24"(?![^>]*fill="none")/.test(svg)) broken.push(`${key}: có nền đặc 24×24`);
  const fullCanvasPaint = svg.includes('M-6 -6H30V30H-6Z');
  if (fullCanvasPaint && !svg.includes('mask="url(#sil)"')) broken.push(`${key}: khối phủ toàn khung không qua mask`);
}
for (const [key, meta] of pngEntries) {
  let buffer;
  try { buffer = readFileSync(join(ARTWORK_DIR, meta.path)); } catch { broken.push(`${key}: thiếu tệp ${meta.path}`); continue; }
  if (hashOf(buffer) !== meta.sha256) broken.push(`${key}: sha256 lệch`);
}
if (broken.length) {
  console.error('Artwork files incomplete or corrupt:');
  for (const line of broken.slice(0, 12)) console.error(' -', line);
  if (broken.length > 12) console.error(` - ... và ${broken.length - 12} lỗi khác`);
  process.exit(1);
}

// Báo cáo QA phải có đủ 640 icon và không còn lỗi mức "error".
const qaReport = JSON.parse(readFileSync(join(ARTWORK_DIR, 'qa-report.json'), 'utf8'));
if (qaReport.perIcon.length !== 640) {
  console.error(`qa-report.json chỉ có ${qaReport.perIcon.length}/640 icon.`);
  process.exit(1);
}
const qaErrors = qaReport.checks.filter((check) => check.level === 'error');
if (qaErrors.length) {
  console.error('Artwork QA còn lỗi:', qaErrors.map((check) => `${check.id} (${check.detail})`).join('; '));
  process.exit(1);
}
for (const rel of ['qa-report.md', 'contact-sheets', 'review/index.html', 'tms-icon-artwork-v1.zip']) {
  try { statSync(join(ARTWORK_DIR, rel)); } catch {
    console.error(`Thiếu tệp bàn giao: ${rel}`);
    process.exit(1);
  }
}

// Renderer phải lấy đúng tệp đã sinh (không vẽ lại, không dùng ảnh sprite tham chiếu).
const artworkSource = readFileSync('src/components/IconPackArtwork.tsx', 'utf8');
if (!artworkSource.includes('iconArtworkSrc')) {
  console.error('IconPackArtwork.tsx must render the generated artwork files through iconArtworkSrc().');
  process.exit(1);
}
const spriteUsers = [];
walk('src');
const spriteRefs = [];
const scanSprite = (dir) => readdirSync(dir).forEach((file) => {
  const path = join(dir, file);
  if (statSync(path).isDirectory()) return scanSprite(path);
  if (!/\.(tsx?|css|html)$/.test(file)) return;
  const source = readFileSync(path, 'utf8');
  if (source.includes('investor-reference.png')) spriteRefs.push(path);
});
scanSprite('src');
for (const file of readdirSync('.')) {
  if (!file.endsWith('.html')) continue;
  if (readFileSync(file, 'utf8').includes('investor-reference.png')) spriteRefs.push(file);
}
if (spriteRefs.length) {
  console.error('Ảnh sprite tham chiếu không được dùng làm icon runtime:', spriteRefs.join(', '));
  process.exit(1);
}
const missingAiShapes = [...aiMap].filter(([, glyph]) => !catalogGlyphs.includes(glyph)).map(([name, glyph]) => `${name} -> ${glyph}`);
const legacyRendered = [];
const appIconNames = new Set();
const scanJsx = (dir) => readdirSync(dir).forEach((file) => {
  const path = join(dir, file);
  if (statSync(path).isDirectory()) return scanJsx(path);
  if (!/\.tsx?$/.test(file)) return;
  const source = readFileSync(path, 'utf8');
  // Catch legacy font glyphs on any JSX element, not only <i>; these bypass the global AI pack renderer.
  if (/<[a-z][\w.-]*\b[^>]*\bclassName\s*=\s*\{?\s*[\"'`][^\"'`}\n]*\bfi(?:-rr)?-[a-z0-9-]+/i.test(source)) legacyRendered.push(path);
  for (const match of source.matchAll(/<AppIcon\b[^>]*\bname=(?:"([^"]+)"|'([^']+)'|\{([^}]+)\})/gs)) {
    if (match[1] || match[2]) appIconNames.add(match[1] ?? match[2]);
    else for (const literal of match[3].matchAll(/'([^']+)'|"([^"]+)"/g)) {
      const name = literal[1] ?? literal[2];
      if (mapped.has(name) || aiMap.has(name)) appIconNames.add(name);
    }
  }
});
scanJsx('src');
const missingAppIcons = [...appIconNames].filter((name) => !aiMap.has(name));
if (missingAiKeys.length || missingAiShapes.length || legacyRendered.length || missingAppIcons.length) {
  if (missingAiKeys.length) console.error('AI pack mappings missing:', missingAiKeys.join(', '));
  if (missingAiShapes.length) console.error('AI artwork glyphs missing:', missingAiShapes.join(', '));
  if (missingAppIcons.length) console.error('AppIcon usages missing AI artwork:', missingAppIcons.join(', '));
  if (legacyRendered.length) console.error('Legacy rendered font icons remain:', legacyRendered.join(', '));
  process.exit(1);
}
console.log(`Icons OK: ${mapped.size} Material Symbols mappings, ${aiMap.size} AI mappings, ${catalogGlyphs.length} artwork glyphs × ${catalogPacks.length} packs, ${menuIcons.size} navigation icons, ${appIconNames.size} app-wide AppIcon usages, ${used.size} legacy aliases.`);
