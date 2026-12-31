/**
 * Manifest-only step for supplied independent AI artwork PNGs.
 * This file never draws, synthesizes, crops, recolors, or rasterizes artwork.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
const root = 'public/assets/ai-icon-packs';
const packs = ["ai-3d-realistic","ai-glassy-pastel","ai-holographic","ai-liquid-glass","ai-solid","ai-outline","ai-soft-clay-3d","ai-sculpted-ceramic","ai-chrome-3d","ai-iridescent-titanium"];
const glyphs = ['home','ticket','bus','chart','settings'];
const expected = packs.flatMap(pack => glyphs.map(glyph => join(root,pack,glyph+'.png')));
const missing = expected.filter(path => !existsSync(path));
if (missing.length) {
  console.error('Missing required independent AI artwork PNGs; no artwork was generated:');
  missing.forEach(path => console.error(' - '+path));
  process.exit(1);
}
const assets = expected.map(path => {
  const bytes = readFileSync(path);
  if (bytes.length < 33 || bytes.subarray(0,8).toString('hex') !== '89504e470d0a1a0a' ||
      bytes.readUInt32BE(16) !== 1024 || bytes.readUInt32BE(20) !== 1024 || bytes[24] !== 8 || bytes[25] !== 6) {
    throw new Error('Expected valid 1024x1024 RGBA8 PNG: '+path);
  }
  return {pack:path.split('/').at(-2),glyph:path.split('/').at(-1).replace(/\.png$/i,''),path:path.replaceAll('\\','/').replace(/^public\//,''),format:'PNG',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),width:1024,height:1024,colorType:'RGBA',alphaChannel:true,generatedByAI:true,generatedFromGeometry:false};
});
const actual=[];
const walk=dir=>readdirSync(dir,{withFileTypes:true}).forEach(entry=>{const p=join(dir,entry.name);if(entry.isDirectory())walk(p);else if(entry.isFile()&&p.toLowerCase().endsWith('.png'))actual.push(p.replaceAll('\\','/'));});
walk(root);
const expectedSet=new Set(expected.map(p=>p.replaceAll('\\','/')));
const extras=actual.filter(p=>!expectedSet.has(p));
if(extras.length)throw new Error('Unexpected PNG files: '+extras.join(', '));
const seen=new Map();
for(const asset of assets){if(seen.has(asset.sha256))throw new Error('Duplicate artwork bytes: '+asset.path+' duplicates '+seen.get(asset.sha256));seen.set(asset.sha256,asset.path);}
const manifest={schemaVersion:1,format:'PNG',bitDepth:8,colorType:'RGBA',width:1024,height:1024,background:'transparent',packs,glyphs,expectedCount:50,artworkSource:'AI-generated independent PNG artwork; no procedural geometry or sprite-sheet crops',assets};
mkdirSync(root,{recursive:true});
writeFileSync(join(root,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
console.log('Manifest created from 50 supplied independent AI PNGs. No artwork generated.');
