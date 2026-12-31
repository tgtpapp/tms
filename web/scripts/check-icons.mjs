// Validate Material Symbols Rounded aliases and navigation mappings.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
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
const aiBody = iconSource.match(/const AI_SHAPE[^=]*= \{([\s\S]*?)\n\};/)?.[1] ?? '';
const aiMap = new Map([...aiBody.matchAll(/(?:'([^']+)'|([A-Za-z][\w-]*))\s*:\s*'([^']+)'/g)].map((m) => [m[1] ?? m[2], m[3]]));
const missingAiKeys = [...mapped].filter((name) => !aiMap.has(name));
const artworkSource = readFileSync('src/components/IconPackArtwork.tsx', 'utf8');
const packModes = new Map([...artworkSource.matchAll(/'([^']+)':\s*\{[^\n]*mode:'([^']+)'/g)].map((m) => [m[1], m[2]]));
const expectedPacks = ['ai-outline','ai-solid','ai-3d-realistic','ai-glassy-pastel','ai-chrome-3d','ai-holographic','ai-liquid-glass','ai-sculpted-ceramic','ai-iridescent-titanium','ai-soft-clay-3d'];
const missingPacks = expectedPacks.filter((id) => !packModes.has(id));
if (missingPacks.length) { console.error('AI artwork pack definitions missing:', missingPacks.join(', ')); process.exit(1); }
if (packModes.get('ai-glassy-pastel') !== 'glass') { console.error('AI Glassy Pastel must use the glass material renderer.'); process.exit(1); }
if (packModes.get('ai-3d-realistic') !== 'realistic') { console.error('AI 3D Realistic must use its dedicated realistic material renderer.'); process.exit(1); }

const shapeKeys = new Set([...artworkSource.matchAll(/^\s{2}(?:'([^']+)'|([A-Za-z][\w-]*))\s*:\s*\{/gm)].map((m) => m[1] ?? m[2]));
const missingAiShapes = [...aiMap].filter(([, glyph]) => !shapeKeys.has(glyph)).map(([name, glyph]) => `${name} -> ${glyph}`);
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
// Verify the exact 5 x 10 standalone artwork set, transparent alpha, PNG integrity,
// manifest hashes, and absence of duplicate artwork bytes.
const coreGlyphs = ['home','ticket','bus','chart','settings'];
const pngPacks = ["ai-3d-realistic","ai-glassy-pastel","ai-holographic","ai-liquid-glass","ai-solid","ai-outline","ai-soft-clay-3d","ai-sculpted-ceramic","ai-chrome-3d","ai-iridescent-titanium"];
const root = 'public/assets/ai-icon-packs';
const manifestPath = join(root, 'manifest.json');
const errors = [];
const crc32 = (buffer) => {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
};
let manifest;
try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')); }
catch (error) { errors.push(`Manifest missing or invalid JSON: ${error.message}`); }
if (manifest) {
  if (manifest.schemaVersion !== 1 || manifest.format !== 'PNG' || manifest.colorType !== 'RGBA' ||
      manifest.width !== 1024 || manifest.height !== 1024 || manifest.background !== 'transparent') {
    errors.push('Manifest metadata must declare PNG RGBA 1024x1024 with transparent background.');
  }
  if (manifest.expectedCount !== 50 || manifest.assets?.length !== 50) errors.push('Manifest must contain exactly 50 assets.');
  if (JSON.stringify(manifest.packs) !== JSON.stringify(pngPacks)) errors.push('Manifest pack order/list does not match the required 10 styles.');
  if (JSON.stringify(manifest.glyphs) !== JSON.stringify(coreGlyphs)) errors.push('Manifest glyph order/list does not match the 5 core icons.');
  if (!String(manifest.artworkSource || '').includes('AI-generated independent PNG artwork') || !String(manifest.artworkSource).toLowerCase().includes('no procedural geometry')) errors.push('Manifest must attest genuinely AI-generated independent artwork and explicitly prohibit procedural geometry.');
}
const expectedPaths = new Set(pngPacks.flatMap(pack => coreGlyphs.map(glyph => `${root}/${pack}/${glyph}.png`)));
const manifestByPath = new Map((manifest?.assets ?? []).map(asset => [`public/${asset.path}`, asset]));
if (manifestByPath.size !== 50) errors.push('Manifest contains duplicate or missing asset paths.');
const digestOwners = new Map();
for (const path of expectedPaths) {
  try {
    const bytes = readFileSync(path);
    if (bytes.length < 33 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
      errors.push(`Invalid PNG signature or truncated IHDR: ${path}`); continue;
    }
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
    if (width !== 1024 || height !== 1024 || bytes[24] !== 8 || bytes[25] !== 6 ||
        bytes[26] !== 0 || bytes[27] !== 0 || bytes[28] !== 0) {
      errors.push(`PNG must be 1024x1024, RGBA8, non-interlaced: ${path}`); continue;
    }
    let offset = 8, idat = [], hasIend = false, firstChunk = true;
    while (offset + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(offset);
      const type = bytes.toString('ascii', offset + 4, offset + 8);
      if (offset + 12 + length > bytes.length) { errors.push(`Truncated PNG chunk: ${path}`); break; }
      const chunkData = bytes.subarray(offset + 4, offset + 8 + length);
      if (bytes.readUInt32BE(offset + 8 + length) !== crc32(chunkData)) {
        errors.push(`PNG CRC mismatch in ${type}: ${path}`); break;
      }
      if (firstChunk && type !== 'IHDR') { errors.push(`PNG IHDR must be the first chunk: ${path}`); break; }
      firstChunk = false;
      if (type === 'IDAT') idat.push(bytes.subarray(offset + 8, offset + 8 + length));
      if (type === 'IEND') {
        hasIend = length === 0 && offset + 12 === bytes.length;
        break;
      }
      offset += 12 + length;
    }
    if (!hasIend || !idat.length) { errors.push(`PNG missing/invalid IDAT or IEND: ${path}`); continue; }
    const filtered = inflateSync(Buffer.concat(idat));
    const stride = 1024 * 4;
    if (filtered.length !== (stride + 1) * 1024) { errors.push(`Unexpected decoded RGBA byte length: ${path}`); continue; }
    const raw = Buffer.alloc(stride * 1024);
    const paeth = (a, b, c) => {
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    };
    let sourceOffset = 0, filterError = false;
    for (let y = 0; y < 1024; y++) {
      const filter = filtered[sourceOffset++], row = y * stride, previous = row - stride;
      if (filter > 4) { errors.push(`Unsupported PNG filter ${filter}: ${path}`); filterError = true; break; }
      for (let x = 0; x < stride; x++) {
        const value = filtered[sourceOffset++];
        const left = x >= 4 ? raw[row + x - 4] : 0;
        const up = y > 0 ? raw[previous + x] : 0;
        const upperLeft = y > 0 && x >= 4 ? raw[previous + x - 4] : 0;
        const predictor = filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? up : filter === 3 ? Math.floor((left + up) / 2) : paeth(left, up, upperLeft);
        raw[row + x] = (value + predictor) & 255;
      }
    }
    if (filterError) continue;
    let visible = 0, transparent = 0, partialAlpha = 0, edgeVisible = false;
    for (let y = 0; y < 1024; y++) {
      const row = y * stride;
      for (let x = 0; x < 1024; x++) {
        const alpha = raw[row + x * 4 + 3];
        if (alpha) visible++;
        else transparent++;
        if (alpha > 0 && alpha < 255) partialAlpha++;
        if ((x === 0 || y === 0 || x === 1023 || y === 1023) && alpha) edgeVisible = true;
      }
    }
    if (!visible || !transparent || edgeVisible || partialAlpha === 0 || transparent < 1024 * 1024 * 0.08) errors.push(`Artwork must contain visible pixels, antialiased partial alpha, at least 8% transparent canvas, and clear outer edges: ${path}`);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (digestOwners.has(sha256)) errors.push(`Duplicate PNG artwork: ${path} duplicates ${digestOwners.get(sha256)}`);
    else digestOwners.set(sha256, path);
    const entry = manifestByPath.get(path);
    if (!entry || entry.pack !== path.split('/').at(-2) || entry.glyph !== path.split('/').at(-1).replace(/\\.png$/i, '') ||
        entry.sha256 !== sha256 || entry.bytes !== bytes.length || entry.width !== 1024 || entry.height !== 1024 || entry.format !== 'PNG' || entry.colorType !== 'RGBA' ||
        entry.alphaChannel !== true || entry.generatedByAI !== true || entry.generatedFromGeometry !== false) {
      errors.push(`Manifest integrity mismatch: ${path}`);
    }
  } catch (error) { errors.push(`Missing/unreadable/invalid PNG ${path}: ${error.message}`); }
}
const actualPngs = [];
const walkPngs = (dir) => readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
  const path = join(dir, entry.name);
  if (entry.isDirectory()) walkPngs(path);
  else if (entry.isFile() && path.endsWith('.png')) actualPngs.push(path);
});
walkPngs(root);
for (const path of actualPngs) if (!expectedPaths.has(path)) errors.push(`Unexpected PNG file outside the 50-icon contract: ${path}`);
for (const path of expectedPaths) if (!actualPngs.includes(path)) errors.push(`PNG file missing from generated asset inventory: ${path}`);
if (manifest) for (const path of manifestByPath.keys()) if (!expectedPaths.has(path)) errors.push(`Unexpected manifest asset: ${path}`);
if (errors.length) { console.error('AI artwork acceptance FAILED:' + String.fromCharCode(10) + errors.map(e => ` - ${e}`).join(String.fromCharCode(10))); process.exit(1); }
console.log(`AI artwork acceptance PASS: 50/50 standalone 1024x1024 RGBA PNGs, true transparent alpha, unique SHA-256, valid manifest integrity.`);
