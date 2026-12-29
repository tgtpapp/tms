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
const rasterManifestDeclarations = [...artworkSource.matchAll(/const RASTER_ARTWORK\b/g)].length;
if (rasterManifestDeclarations !== 1) {
  console.error(`Expected exactly one local raster artwork manifest declaration; found ${rasterManifestDeclarations}.`);
  process.exit(1);
}
const packModes = new Map([...artworkSource.matchAll(/'([^']+)':\s*\{[^\n]*mode:'([^']+)'/g)].map((m) => [m[1], m[2]]));
const expectedPacks = ['ai-outline','ai-solid','ai-3d-realistic','ai-glassy-pastel','ai-chrome-3d','ai-holographic','ai-liquid-glass','ai-sculpted-ceramic','ai-iridescent-titanium','ai-soft-clay-3d'];
const missingPacks = expectedPacks.filter((id) => !packModes.has(id));
if (missingPacks.length) { console.error('AI artwork pack definitions missing:', missingPacks.join(', ')); process.exit(1); }
if (packModes.get('ai-glassy-pastel') !== 'glass') { console.error('AI Glassy Pastel must use the glass material renderer.'); process.exit(1); }
if (packModes.get('ai-3d-realistic') !== 'realistic') { console.error('AI 3D Realistic must use its dedicated realistic material renderer.'); process.exit(1); }

// The 10-pack investor board is a runtime sprite for the 5 core glyphs (50 pack/glyph tiles).
const referenceSpritePath = 'public/assets/ai-icon-artwork/investor-reference.png';
let referenceSprite;
try { referenceSprite = readFileSync(referenceSpritePath); } catch {
  console.error('Investor reference sprite is missing from the public runtime assets.');
  process.exit(1);
}
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const validPng = referenceSprite.length >= 24 && referenceSprite.subarray(0, 8).equals(pngSignature);
const spriteWidth = validPng ? referenceSprite.readUInt32BE(16) : 0;
const spriteHeight = validPng ? referenceSprite.readUInt32BE(20) : 0;
if (!validPng || spriteWidth !== 1536 || spriteHeight !== 1024) {
  console.error(`Investor reference sprite must be a valid 1536x1024 PNG; received ${validPng ? `${spriteWidth}x${spriteHeight}` : 'invalid PNG data'}.`);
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

// Validate optional independent raster artwork overrides. Empty is valid until real assets are approved.
const rasterManifest = artworkSource.match(/const RASTER_ARTWORK[^=]*= \{([\s\S]*?)\n\};/)?.[1];
if (rasterManifest === undefined) {
  console.error('Local raster artwork manifest is missing.');
  process.exit(1);
}
const allowedRasterPacks = new Set(expectedPacks);
const primaryShapeBody = artworkSource.match(/const ICON_SHAPES[^=]*= \{([\s\S]*?)\n\};/)?.[1] ?? '';
const extraShapeBody = artworkSource.match(/const EXTRA_ICON_SHAPES[^=]*= \{([\s\S]*?)\n\};/)?.[1] ?? '';
const shapeKeys = new Set([...`${primaryShapeBody}\n${extraShapeBody}`.matchAll(/^\s{2}(?:'([^']+)'|([A-Za-z][\w-]*))\s*:\s*\{/gm)].map((m) => m[1] ?? m[2]));
const allowedRasterGlyphs = new Set(shapeKeys);
const rasterEntries = [];
const rasterPackBlocks = [...rasterManifest.matchAll(/^\s{2}'([^']+)'\s*:\s*\{([\s\S]*?)^\s{2}\},?\s*$/gm)];
for (const packMatch of rasterPackBlocks) {
  const pack = packMatch[1];
  if (!allowedRasterPacks.has(pack)) {
    console.error(`Unknown raster artwork pack: ${pack}`);
    process.exit(1);
  }
  const glyphEntries = [...packMatch[2].matchAll(/^\s{4}'([^']+)'\s*:\s*['"]([^'"]+)['"],?\s*$/gm)];
  for (const glyphMatch of glyphEntries) {
    const glyph = glyphMatch[1];
    const assetPath = glyphMatch[2];
    if (!allowedRasterGlyphs.has(glyph)) {
      console.error(`Unknown raster artwork glyph for ${pack}: ${glyph}`);
      process.exit(1);
    }
    const expectedPath = new RegExp(`^/assets/ai-icon-packs/${pack}/${glyph}\\.(png|webp)$`, 'i');
    if (!expectedPath.test(assetPath) || assetPath.includes('..')) {
      console.error(`Raster artwork path must match its pack/glyph and use local PNG/WebP: ${assetPath}`);
      process.exit(1);
    }
    rasterEntries.push({ pack, glyph, assetPath });
  }
}
const rasterValues = [...rasterManifest.matchAll(/:\s*['"]([^'"]+)['"]/g)].map((match) => match[1]);
if (rasterEntries.length !== rasterValues.length) {
  console.error('Raster manifest entries must use the explicit pack -> glyph -> local path structure.');
  process.exit(1);
}
// A pack is considered independently complete only when all five approved reference glyphs exist.
const coreRasterGlyphs = ['home','ticket','bus','chart','settings'];
const rasterGlyphsByPack = new Map();
for (const { pack, glyph } of rasterEntries) {
  if (!rasterGlyphsByPack.has(pack)) rasterGlyphsByPack.set(pack, new Set());
  rasterGlyphsByPack.get(pack).add(glyph);
}
for (const [pack, glyphs] of rasterGlyphsByPack) {
  const missingCore = coreRasterGlyphs.filter((glyph) => !glyphs.has(glyph));
  if (missingCore.length) {
    console.error(`Raster pack ${pack} is incomplete; missing approved core glyphs: ${missingCore.join(', ')}`);
    process.exit(1);
  }
}
const rasterPaths = rasterEntries.map((entry) => entry.assetPath);
if (new Set(rasterPaths).size !== rasterPaths.length) {
  console.error('Duplicate raster artwork paths found; each pack/glyph needs its own asset.');
  process.exit(1);
}
for (const { assetPath } of rasterEntries) {
  try { readFileSync(`public${assetPath}`); } catch {
    console.error(`Raster artwork file is missing: public${assetPath}`);
    process.exit(1);
  }
}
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
console.log(`Icons OK: ${mapped.size} Material Symbols mappings, ${aiMap.size} AI mappings, ${shapeKeys.size} artwork glyphs, ${menuIcons.size} navigation icons, ${appIconNames.size} app-wide AppIcon usages, ${used.size} legacy aliases.`);
