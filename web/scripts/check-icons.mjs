// Validate Material Symbols Rounded aliases and navigation mappings.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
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
    if (rasterEntries.some((entry) => entry.pack === pack && entry.glyph === glyph)) {
      console.error(`Duplicate raster artwork glyph: ${pack}/${glyph}`);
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
// Validate raster structure and dimensions; PNG must contain genuinely transparent pixels, WebP must declare alpha support.
const crc32 = (buffer) => {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
};
const validatePng = (data) => {
  if (data.length < 45 || !data.subarray(0, 8).equals(pngSignature)) throw new Error('invalid PNG signature or truncated file');
  let offset = 8, width = 0, height = 0, bitDepth = 0, colorType = -1, interlace = -1, sawHeader = false, sawData = false, endedData = false, sawEnd = false;
  const compressedImageData = [];
  while (offset + 12 <= data.length) {
    const length = data.readUInt32BE(offset);
    const type = data.toString('ascii', offset + 4, offset + 8);
    const end = offset + 12 + length;
    if (end > data.length) throw new Error(`truncated PNG ${type} chunk`);
    const payload = data.subarray(offset + 8, offset + 8 + length);
    const expectedCrc = data.readUInt32BE(offset + 8 + length);
    if (crc32(data.subarray(offset + 4, offset + 8 + length)) !== expectedCrc) throw new Error(`PNG ${type} CRC mismatch`);
    if (!sawHeader) {
      if (type !== 'IHDR' || length !== 13) throw new Error('PNG IHDR must be the first valid 13-byte chunk');
      width = payload.readUInt32BE(0); height = payload.readUInt32BE(4);
      bitDepth = payload[8]; colorType = payload[9]; interlace = payload[12]; sawHeader = true;
      if (payload[10] !== 0 || payload[11] !== 0) throw new Error('PNG uses an unsupported compression or filter method');
    } else if (type === 'IHDR') throw new Error('PNG contains duplicate IHDR');
    if (type === 'IDAT') {
      if (endedData) throw new Error('PNG IDAT chunks must be consecutive');
      sawData = true;
      compressedImageData.push(payload);
    } else if (sawData && type !== 'IEND') endedData = true;
    // Unknown critical chunks (uppercase first character) must not be silently ignored.
    if (sawHeader && type !== 'IHDR' && type !== 'IDAT' && type !== 'IEND' && (type.charCodeAt(0) & 0x20) === 0) {
      throw new Error(`unsupported critical PNG chunk ${type}`);
    }
    if (type === 'IEND') {
      if (length !== 0) throw new Error('PNG IEND chunk must be empty');
      sawEnd = true;
      if (end !== data.length) throw new Error('PNG contains trailing bytes after IEND');
      break;
    }
    offset = end;
  }
  if (!sawHeader || !sawData || !sawEnd) throw new Error('PNG is missing IHDR, IDAT or IEND');
  if (!width || !height || width < 64 || height < 64) throw new Error(`PNG must be at least 64x64; received ${width}x${height}`);
  if (width * height > 16777216) throw new Error(`PNG exceeds the 16-megapixel validation limit: ${width}x${height}`);
  if (![4, 6].includes(colorType) || bitDepth !== 8) throw new Error('PNG must use 8-bit grayscale-alpha or RGBA pixels so real transparency can be verified');
  if (interlace !== 0) throw new Error('interlaced PNG is not supported for alpha-pixel verification; export a non-interlaced PNG');
  const bytesPerPixel = colorType === 6 ? 4 : 2;
  const stride = width * bytesPerPixel;
  let decoded;
  try { decoded = inflateSync(Buffer.concat(compressedImageData)); } catch { throw new Error('PNG image data failed zlib integrity validation'); }
  if (decoded.length !== height * (stride + 1)) throw new Error('PNG decompressed pixel data length does not match its dimensions');
  let previous = Buffer.alloc(stride), hasTransparentPixel = false, cursor = 0;
  for (let y = 0; y < height; y++) {
    const filter = decoded[cursor++];
    const row = Buffer.from(decoded.subarray(cursor, cursor + stride)); cursor += stride;
    for (let i = 0; i < stride; i++) {
      const left = i >= bytesPerPixel ? row[i - bytesPerPixel] : 0;
      const above = previous[i];
      const upperLeft = i >= bytesPerPixel ? previous[i - bytesPerPixel] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = above;
      else if (filter === 3) predictor = Math.floor((left + above) / 2);
      else if (filter === 4) {
        const p = left + above - upperLeft;
        const pa = Math.abs(p - left), pb = Math.abs(p - above), pc = Math.abs(p - upperLeft);
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? above : upperLeft;
      } else if (filter !== 0) throw new Error(`unsupported PNG row filter ${filter}`);
      row[i] = (row[i] + predictor) & 0xff;
    }
    const alphaOffset = colorType === 6 ? 3 : 1;
    for (let i = alphaOffset; i < stride; i += bytesPerPixel) if (row[i] < 255) { hasTransparentPixel = true; break; }
    previous = row;
  }
  if (!hasTransparentPixel) throw new Error('PNG has an alpha channel but no actually transparent or translucent pixels');
  return { width, height };
};
const validateWebp = (data) => {
  if (data.length < 30 || data.toString('ascii', 0, 4) !== 'RIFF' || data.toString('ascii', 8, 12) !== 'WEBP') throw new Error('invalid or truncated WebP RIFF container');
  if (data.readUInt32LE(4) + 8 !== data.length) throw new Error('WebP RIFF size does not match file length');
  let offset = 12, width = 0, height = 0, imageWidth = 0, imageHeight = 0, hasAlpha = false, vp8xAlpha = false, imageAlpha = false, sawAlphaChunk = false, imageType = '', sawImage = false, sawVp8x = false, animated = false;
  while (offset + 8 <= data.length) {
    const type = data.toString('ascii', offset, offset + 4);
    const length = data.readUInt32LE(offset + 4);
    const payloadStart = offset + 8, end = payloadStart + length;
    const paddedEnd = end + (length & 1);
    if (paddedEnd > data.length) throw new Error(`truncated WebP ${type} chunk or missing padding byte`);
    if ((length & 1) && data[end] !== 0) throw new Error(`invalid non-zero WebP ${type} padding byte`);
    if (type === 'VP8X') {
      if (offset !== 12 || length !== 10 || sawVp8x) throw new Error('VP8X must be the first chunk and contain exactly 10 bytes');
      sawVp8x = true;
      const flags = data[payloadStart];
      if (flags & 0xc1 || data[payloadStart + 1] || data[payloadStart + 2] || data[payloadStart + 3]) throw new Error('VP8X contains non-zero reserved flag or padding bytes');
      if (flags & 0x02) animated = true;
      vp8xAlpha = Boolean(flags & 0x10);
      width = 1 + data.readUIntLE(payloadStart + 4, 3);
      height = 1 + data.readUIntLE(payloadStart + 7, 3);
    } else if (type === 'ALPH') {
      if (length < 2) throw new Error('WebP ALPH chunk must contain an alpha header and image data');
      if (sawAlphaChunk || sawImage || !sawVp8x) throw new Error('WebP ALPH must appear once before a lossy VP8 image in an extended container');
      const alphaHeader = data[payloadStart];
      if ((alphaHeader & 0xc0) || (alphaHeader & 0x03) > 1) throw new Error('WebP ALPH header contains reserved bits or an unsupported compression method');
      sawAlphaChunk = true;
    }
    else if (type === 'VP8L') {
      if (length < 5 || data[payloadStart] !== 0x2f) throw new Error('invalid VP8L image header');
      const bits = data.readUInt32LE(payloadStart + 1);
      if (bits >>> 29) throw new Error('VP8L image header contains unsupported version bits');
      if (sawImage || sawAlphaChunk) throw new Error('WebP must contain exactly one still-image bitstream and VP8L cannot use a separate ALPH chunk');
      imageType = 'VP8L';
      imageAlpha = Boolean(bits & 0x10000000);
      imageWidth = 1 + (bits & 0x3fff);
      imageHeight = 1 + ((bits >>> 14) & 0x3fff);
      width ||= imageWidth;
      height ||= imageHeight;
      sawImage = true;
    } else if (type === 'VP8 ') {
      if (length < 10 || (data[payloadStart] & 1) !== 0 || data[payloadStart + 3] !== 0x9d || data[payloadStart + 4] !== 0x01 || data[payloadStart + 5] !== 0x2a) throw new Error('invalid VP8 keyframe header');
      if (sawImage) throw new Error('WebP must contain exactly one still-image bitstream');
      imageType = 'VP8';
      imageWidth = data.readUInt16LE(payloadStart + 6) & 0x3fff;
      imageHeight = data.readUInt16LE(payloadStart + 8) & 0x3fff;
      if (!imageWidth || !imageHeight) throw new Error('VP8 image dimensions must be non-zero');
      width ||= imageWidth;
      height ||= imageHeight;
      sawImage = true;
    }
    offset = paddedEnd;
  }
  if (offset !== data.length || !sawImage) throw new Error('WebP chunks are incomplete or malformed');
  if (animated) throw new Error('animated WebP is not accepted for static icon artwork');
  hasAlpha = imageAlpha || sawAlphaChunk;
  if (sawAlphaChunk && imageType !== 'VP8') throw new Error('WebP ALPH is only valid with a lossy VP8 image');
  if (sawVp8x && vp8xAlpha !== hasAlpha) throw new Error('WebP VP8X alpha flag does not match the actual image alpha data');
  if (sawVp8x && (width !== imageWidth || height !== imageHeight)) throw new Error('WebP VP8X canvas dimensions do not match its image bitstream');
  if (!width || !height || width < 64 || height < 64) throw new Error(`WebP must be at least 64x64; received ${width}x${height}`);
  if (width * height > 16777216) throw new Error(`WebP exceeds the 16-megapixel validation limit: ${width}x${height}`);
  if (!hasAlpha) throw new Error('WebP must declare an alpha channel');
  return { width, height };
};
for (const { pack, glyph, assetPath } of rasterEntries) {
  let data;
  try { data = readFileSync(`public${assetPath}`); } catch {
    console.error(`Raster artwork file is missing: public${assetPath}`);
    process.exit(1);
  }
  try {
    const dimensions = assetPath.toLowerCase().endsWith('.png') ? validatePng(data) : validateWebp(data);
    console.log(`Raster OK: ${pack}/${glyph} ${dimensions.width}x${dimensions.height} (alpha validated)`);
  } catch (error) {
    console.error(`Invalid raster artwork public${assetPath}: ${error.message}`);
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
