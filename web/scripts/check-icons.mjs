// Validate Material Symbols Rounded aliases and navigation mappings.
import { readFileSync, readdirSync, statSync } from 'node:fs';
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
const iconEntries = [...iconBody.matchAll(/(?:'([^']+)'|([A-Za-z][\w-]*))\s*:/g)].map((m) => m[1] ?? m[2]);
const duplicateIconKeys = iconEntries.filter((name, index) => iconEntries.indexOf(name) !== index);
if (duplicateIconKeys.length) {
  console.error('Duplicate semantic icon keys:', [...new Set(duplicateIconKeys)].join(', '));
  process.exit(1);
}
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
const expectedModes = new Map([['ai-outline','outline'],['ai-solid','solid'],['ai-3d-realistic','realistic'],['ai-glassy-pastel','glass'],['ai-chrome-3d','chrome'],['ai-holographic','holo'],['ai-liquid-glass','liquid'],['ai-sculpted-ceramic','ceramic'],['ai-iridescent-titanium','iridescent'],['ai-soft-clay-3d','clay']]);
const wrongModes = [...expectedModes].filter(([id, mode]) => packModes.get(id) !== mode).map(([id, mode]) => `${id}: expected ${mode}, got ${packModes.get(id) ?? 'missing'}`);
if (wrongModes.length || packModes.size !== expectedModes.size) { console.error('AI pack material definitions invalid:', wrongModes.join('; ') || `expected ${expectedModes.size} packs, found ${packModes.size}`); process.exit(1); }
if (missingPacks.length) { console.error('AI artwork pack definitions missing:', missingPacks.join(', ')); process.exit(1); }
if (packModes.get('ai-glassy-pastel') !== 'glass') { console.error('AI Glassy Pastel must use the glass material renderer.'); process.exit(1); }
if (packModes.get('ai-3d-realistic') !== 'realistic') { console.error('AI 3D Realistic must use its dedicated realistic material renderer.'); process.exit(1); }
const requiredMaterialSignatures = [
  ['ai-outline', /p\.mode === 'outline'/],
  ['ai-solid', /p\.mode === 'solid'/],
  ['ai-3d-realistic', /p\.mode === 'realistic'/],
  ['ai-glassy-pastel', /p\.mode === 'glass'/],
  ['ai-chrome-3d', /p\.mode === 'chrome'/],
  ['ai-holographic', /p\.mode === 'holo'/],
  ['ai-liquid-glass', /p\.mode === 'liquid'/],
  ['ai-sculpted-ceramic', /p\.mode === 'ceramic'/],
  ['ai-iridescent-titanium', /p\.mode === 'iridescent'/],
  ['ai-soft-clay-3d', /p\.mode === 'clay'/],
];
const missingMaterialRenderers = requiredMaterialSignatures
  .filter(([id, signature]) => !signature.test(artworkSource))
  .map(([id]) => id);
if (missingMaterialRenderers.length) {
  console.error('Dedicated material rendering branch missing:', missingMaterialRenderers.join(', '));
  process.exit(1);
}
if (!artworkSource.includes('clipPath id={uid+\'-silhouette\'}') ||
    !artworkSource.includes('uid+\'-titanium-glow\'') ||
    !artworkSource.includes('uid+\'-metal-ribbon\'')) {
  console.error('Iridescent Titanium surface treatment is incomplete.');
  process.exit(1);
}

// Composite-board crops are forbidden: every icon must resolve through standalone semantic artwork.
if (/REFERENCE_SPRITE|REFERENCE_TILE_CENTERS|data-investor-artwork|investor-reference\.png/.test(artworkSource)) {
  console.error('Composite reference-board artwork is still wired into runtime rendering.');
  process.exit(1);
}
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
// Verify the 50 standalone 1024px RGBA PNG masters are generated before app build.
const coreGlyphs = ['home','ticket','bus','chart','settings'];
const pngPacks = ['ai-outline','ai-solid','ai-3d-realistic','ai-glassy-pastel','ai-chrome-3d','ai-holographic','ai-liquid-glass','ai-sculpted-ceramic','ai-iridescent-titanium','ai-soft-clay-3d'];
const missingPngs = [];
const invalidPngs = [];
for (const pack of pngPacks) for (const glyph of coreGlyphs) {
  const path = join('public/assets/ai-icon-packs', pack, `${glyph}.png`);
  try {
    const bytes = readFileSync(path);
    const signature = '89504e470d0a1a0a';
    if (bytes.subarray(0, 8).toString('hex') !== signature ||
        bytes.readUInt32BE(16) !== 1024 || bytes.readUInt32BE(20) !== 1024 ||
        bytes[25] !== 6 || bytes.length < 1024) invalidPngs.push(path);
  } catch { missingPngs.push(path); }
}
if (missingPngs.length || invalidPngs.length) {
  if (missingPngs.length) console.error('Standalone AI PNG assets missing:', missingPngs.join(', '));
  if (invalidPngs.length) console.error('AI PNG assets must be 1024x1024 RGBA PNG:', invalidPngs.join(', '));
  process.exit(1);
}
console.log(`Icons OK: ${mapped.size} Material Symbols mappings, ${aiMap.size} AI mappings, ${shapeKeys.size} artwork glyphs, ${menuIcons.size} navigation icons, ${appIconNames.size} app-wide AppIcon usages, ${used.size} legacy aliases.`);
