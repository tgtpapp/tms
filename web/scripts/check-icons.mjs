// Validate Material Symbols Rounded aliases and navigation mappings.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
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
const adminIconEntries = [...adminIconBody.matchAll(/'([^']+)'\s*:\s*'([^']+)'/g)].map((m) => ({ key: m[1], icon: m[2] }));
const duplicateAdminIcons = adminIconEntries
  .filter((entry, index, all) => all.findIndex((candidate) => candidate.icon === entry.icon) !== index)
  .map((entry) => `${entry.key} -> ${entry.icon}`);
if (duplicateAdminIcons.length) {
  console.error('Admin navigation items reuse an icon glyph:', duplicateAdminIcons.join(', '));
  process.exit(1);
}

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

// The 10-pack investor board is a runtime sprite for the 5 core glyphs (50 pack/glyph tiles).
const referenceSpritePath = 'public/assets/ai-icon-artwork/investor-reference.png';
try { readFileSync(referenceSpritePath); } catch {
  console.error('Investor reference sprite is missing from the public runtime assets.');
  process.exit(1);
}
const referenceMapBody = artworkSource.match(/const REFERENCE_TILE_CENTERS[^=]*= \{([\s\S]*?)\n\};/)?.[1] ?? '';
const referencePacks = [...referenceMapBody.matchAll(/^\s*'([^']+)': \[(.*)\],?$/gm)];
const referenceMap = new Map(referencePacks.map((m) => [m[1], [...m[2].matchAll(/\[\d+,\d+\]/g)].length]));
const missingReferenceTiles = expectedPacks.filter((id) => referenceMap.get(id) !== 5);
if (missingReferenceTiles.length) {
  console.error('Investor artwork sprite must map exactly five core glyphs for each pack:', missingReferenceTiles.join(', '));
  process.exit(1);
}

const pastelShapeBody = iconSource.split('const PASTEL_MENU_SHAPE: Record<string, string> = {')[1]?.split('\n};')[0] ?? '';
const pastelMenuEntries = pastelShapeBody.split('\n').map((line) => line.trim()).filter((line) => line.includes(':')).map((line) => {
  const [rawKey, rawGlyph] = line.replace(/,$/, '').split(':');
  return [rawKey.trim().replace(/^'|'$/g, ''), rawGlyph.trim().replace(/^'|'$/g, '')];
});
const pastelMenuMap = new Map(pastelMenuEntries);
const pastelArtworkBody = artworkSource.split('const PASTEL_UPLOADED_ARTWORK: Record<string, string> = {')[1]?.split('\n};')[0] ?? '';
const pastelArtworkKeys = new Set(pastelArtworkBody.split('\n').map((line) => line.trim().split(':')[0].replace(/,$/, '')).filter(Boolean));
const missingPastelArtwork = [...pastelMenuMap].filter(([, glyph]) => !pastelArtworkKeys.has(glyph)).map(([name, glyph]) => String(name) + ' -> ' + String(glyph));
if (pastelMenuMap.size !== 17 || new Set(pastelMenuMap.values()).size !== 17 || missingPastelArtwork.length) {
  console.error('Pastel navigation must map 17 unique menu glyphs to the 17 uploaded artworks:', missingPastelArtwork.join(', '));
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
// Validate the approved PNG manifest against the files actually shipped in public/.
const manifestPath = 'public/assets/ai-icon-packs/manifest.json';
if (!existsSync(manifestPath)) {
  console.error('AI icon-pack manifest is missing.');
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
if (!Array.isArray(manifest.assets) || manifest.assets.length !== manifest.expectedCount) {
  console.error(`AI icon manifest count mismatch: expected ${manifest.expectedCount}, found ${manifest.assets?.length ?? 0}.`);
  process.exit(1);
}
const manifestPaths = manifest.assets.map((asset) => asset.path);
const duplicateAssetPaths = manifestPaths.filter((path, index) => manifestPaths.indexOf(path) !== index);
const missingAssetPaths = manifestPaths.filter((path) => !existsSync(`public/${path.replace(/^assets\//, 'assets/')}`));
if (duplicateAssetPaths.length || missingAssetPaths.length) {
  if (duplicateAssetPaths.length) console.error('Duplicate AI icon asset paths:', [...new Set(duplicateAssetPaths)].join(', '));
  if (missingAssetPaths.length) console.error('Missing AI icon asset files:', missingAssetPaths.join(', '));
  process.exit(1);
}

console.log(`Icons OK: ${mapped.size} Material Symbols mappings, ${aiMap.size} AI mappings, ${shapeKeys.size} artwork glyphs, ${menuIcons.size} navigation icons, ${appIconNames.size} app-wide AppIcon usages, ${used.size} legacy aliases.`);
