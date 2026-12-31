import { mkdirSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const SIZE = 1024;
const SCALE = 2;
const WORK_SIZE = SIZE * SCALE;
const ROOT = 'public/assets/ai-icon-packs';
const packs = [
  ['ai-3d-realistic', ['#b5f2ff','#20baff','#07518f','#3dcbff'], 'realistic'],
  ['ai-glassy-pastel', ['#ffffff','#a8e9ff','#8e83d8','#c4a7ff'], 'glass'],
  ['ai-holographic', ['#39f7ff','#4e7bff','#9b43ff','#00f0ff'], 'holo'],
  ['ai-liquid-glass', ['#f2b4ff','#45a5ff','#1b4bd8','#55f3e6'], 'gradient'],
  ['ai-solid', ['#4d8dff','#1456df','#082f9d','#5b8cff'], 'solid'],
  ['ai-outline', ['#ffffff','#dcecff','#0756d9','#8ebaff'], 'outline'],
  ['ai-soft-clay-3d', ['#fff0a8','#ffad45','#df6b25','#ffd66b'], 'clay'],
  ['ai-sculpted-ceramic', ['#101827','#26364d','#050a14','#4aa3ff'], 'dark'],
  ['ai-chrome-3d', ['#fff0a6','#d49a25','#74430b','#ffe08a'], 'gold'],
  ['ai-iridescent-titanium', ['#202b3c','#19dce5','#8060e9','#e879ff'], 'iridescent'],
];
const P = (a) => a.map(([x,y]) => [Math.round(x*WORK_SIZE), Math.round(y*WORK_SIZE)]);
const shapes = {
  chart: { body:P([[.18,.2],[.82,.2],[.82,.67],[.18,.67]]), details:[{type:'poly',p:P([[.42,.68],[.58,.68],[.58,.76],[.42,.76]]),fill:true},{type:'poly',p:P([[.3,.76],[.7,.76],[.7,.81],[.3,.81]]),fill:true},{type:'poly',p:P([[.28,.49],[.39,.49],[.39,.62],[.28,.62]]),fill:true},{type:'poly',p:P([[.45,.4],[.56,.4],[.56,.62],[.45,.62]]),fill:true},{type:'poly',p:P([[.62,.32],[.73,.32],[.73,.62],[.62,.62]]),fill:true},{type:'line',p:P([[.27,.44],[.46,.33],[.61,.27],[.76,.13]])}] },
  ticket: { body:P([[.22,.25],[.78,.25],[.78,.39],[.74,.42],[.74,.47],[.78,.5],[.78,.75],[.22,.75],[.22,.5],[.26,.47],[.26,.42],[.22,.39]]), details:[{type:'star',cx:.5,cy:.5,r:.15},{type:'line',p:P([[.5,.32],[.5,.38]])},{type:'line',p:P([[.5,.62],[.5,.68]])}] },
  bus: { body:P([[.3,.14],[.7,.14],[.79,.23],[.79,.76],[.72,.84],[.28,.84],[.21,.76],[.21,.23]]), details:[{type:'poly',p:P([[.29,.25],[.71,.25],[.71,.48],[.29,.48]]),fill:false},{type:'line',p:P([[.5,.25],[.5,.48]])},{type:'line',p:P([[.23,.56],[.77,.56]])},{type:'circle',cx:.32,cy:.72,r:.045},{type:'circle',cx:.68,cy:.72,r:.045},{type:'poly',p:P([[.31,.84],[.31,.9],[.39,.9],[.39,.84]]),fill:true},{type:'poly',p:P([[.61,.84],[.61,.9],[.69,.9],[.69,.84]]),fill:true}] },
  camera: { body:P([[.18,.39],[.34,.39],[.42,.28],[.69,.28],[.79,.39],[.84,.42],[.84,.65],[.77,.72],[.34,.72],[.24,.65],[.18,.58]]), details:[{type:'circle',cx:.58,cy:.5,r:.15,fill:false},{type:'circle',cx:.58,cy:.5,r:.085,fill:true},{type:'poly',p:P([[.25,.39],[.38,.39],[.34,.31],[.28,.31]]),fill:true},{type:'line',p:P([[.42,.74],[.35,.84],[.67,.84],[.6,.74]])}] },
  settings: { body: (()=>{const pts=[];for(let i=0;i<48;i++){const a=i*Math.PI*2/48;const r=(i%4<2?.34:.27);pts.push([.5+Math.cos(a)*r,.5+Math.sin(a)*r]);}return P(pts)})(), details:[{type:'circle',cx:.5,cy:.5,r:.135,fill:true},{type:'circle',cx:.5,cy:.5,r:.085,fill:false}] },
};
function inside(poly,x,y){let c=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const a=poly[i],b=poly[j];if(((a[1]>y)!==(b[1]>y))&&(x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0]))c=!c;}return c;}
function segDist(x,y,a,b){const dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy||1)));return Math.hypot(x-a[0]-t*dx,y-a[1]-t*dy);}
function inStroke(poly,x,y,w){for(let i=0;i<poly.length;i++)if(segDist(x,y,poly[i],poly[(i+1)%poly.length])<w)return true;return false;}
function lineHit(poly,x,y,w){for(let i=1;i<poly.length;i++)if(segDist(x,y,poly[i-1],poly[i])<w)return true;return false;}
function edgeDistance(poly,x,y){let best=Infinity;for(let i=0;i<poly.length;i++)best=Math.min(best,segDist(x,y,poly[i],poly[(i+1)%poly.length]));return best;}
function hex(h){const n=parseInt(h.slice(1),16);return [(n>>16)&255,(n>>8)&255,n&255];}
function mix(a,b,t){return a.map((v,i)=>v*(1-t)+b[i]*t);}
function crc32(buf){let c=0xffffffff;for(const b of buf){c^=b;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;}
function chunk(type,data){const t=Buffer.from(type),len=Buffer.alloc(4),crc=Buffer.alloc(4);len.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([t,data])));return Buffer.concat([len,t,data,crc]);}
function png(workRgba){
 const rgba=Buffer.alloc(SIZE*SIZE*4);
 for(let y=0;y<SIZE;y++)for(let x=0;x<SIZE;x++){
  let alpha=0,red=0,green=0,blue=0;
  for(let sy=0;sy<SCALE;sy++)for(let sx=0;sx<SCALE;sx++){
   const src=(((y*SCALE+sy)*WORK_SIZE)+(x*SCALE+sx))*4,a=workRgba[src+3];
   alpha+=a;red+=workRgba[src]*a;green+=workRgba[src+1]*a;blue+=workRgba[src+2]*a;
  }
  const dst=(y*SIZE+x)*4,a=alpha/(SCALE*SCALE);
  rgba[dst+3]=Math.round(a);
  if(alpha){rgba[dst]=Math.round(red/alpha);rgba[dst+1]=Math.round(green/alpha);rgba[dst+2]=Math.round(blue/alpha);}
 }
 const raw=Buffer.alloc((SIZE*4+1)*SIZE);
 for(let y=0;y<SIZE;y++){const row=y*(SIZE*4+1);raw[row]=0;rgba.copy(raw,row+1,y*SIZE*4,(y+1)*SIZE*4);}
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(SIZE,0);ihdr.writeUInt32BE(SIZE,4);ihdr[8]=8;ihdr[9]=6;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(raw,{level:9})),chunk('IEND',Buffer.alloc(0))]);
}
function render(pack,glyph){const [c0,c1,c2,accent]=pack[1].map(hex);const mode=pack[2],shape=shapes[glyph],body=shape.body;const out=Buffer.alloc(WORK_SIZE*WORK_SIZE*4);const minX=Math.min(...body.map(p=>p[0]))-70*SCALE,maxX=Math.max(...body.map(p=>p[0]))+70*SCALE,minY=Math.min(...body.map(p=>p[1]))-70*SCALE,maxY=Math.max(...body.map(p=>p[1]))+90*SCALE;
 const rainbow=(t)=>{const stops=[[0,hex('#19dce5')],[.25,hex('#3978ef')],[.5,hex('#8060e9')],[.75,hex('#c65bd8')],[1,hex('#43e8df')]];let i=1;while(i<stops.length&&t>stops[i][0])i++;const a=stops[i-1],b=stops[Math.min(i,stops.length-1)];return mix(a[1],b[1],(t-a[0])/(b[0]-a[0]||1));};
 for(let y=Math.max(0,minY);y<Math.min(WORK_SIZE,maxY);y++)for(let x=Math.max(0,minX);x<Math.min(WORK_SIZE,maxX);x++){
  const idx=(y*WORK_SIZE+x)*4,nx=x/WORK_SIZE,ny=y/WORK_SIZE,face=inside(body,x,y),side=inside(body,x-22*SCALE,y+28*SCALE),shadow=inside(body,x-38*SCALE,y+54*SCALE);let col=null,a=0;
  if(mode==='outline'){
    if(inStroke(body,x,y,10*SCALE)){col=mix(c2,accent,Math.max(0,1-ny));a=255;}
  } else if(face){
    const t=Math.max(0,Math.min(1,ny*1.1+nx*.12));
    const edge=edgeDistance(body,x,y);
    const rim=Math.max(0,1-edge/(24*SCALE));
    const bevel=Math.max(0,1-edge/(52*SCALE));
    const shadeT=Math.max(0,Math.min(1,ny*1.1+nx*.12));
    const light=Math.max(0,1-Math.hypot((nx-.34)*1.35,(ny-.22)*1.7)*2.4);
    const gloss=Math.max(0,1-Math.abs(ny-(.16+nx*.17+Math.sin(nx*8)*.012))*42);
    if(mode==='gold'){
      const band=(Math.sin(ny*82+nx*13)+1)/2;
      const stripe=Math.pow(Math.max(0,1-Math.abs(ny-(.2+nx*.09))/.05),2);
      col=mix(c2,c1,band*.72);
      col=mix(col,[255,248,210],stripe*.88+band*.12);
      col=mix(col,[255,224,138],rim*.58);
    } else if(mode==='dark'){
      col=mix(c0,c1,shadeT*.82);
      col=mix(col,[74,163,255],light*.22+gloss*.28);
      col=mix(col,[2,7,18],Math.max(0,ny-.58)*.48+bevel*.12);
      col=mix(col,accent,Math.max(0,1-Math.hypot(nx-.27,ny-.18)*5)*.2);
    } else if(mode==='gradient'){
      col=rainbow((nx*.52+ny*.48)%1);
      col=mix(col,[255,255,255],light*.24+gloss*.18+rim*.22);
    } else if(mode==='holo'){
      const band=(Math.sin((nx*.9+ny*.7)*34)+1)/2;
      col=mix(rainbow((nx*.63+ny*.37)%1),[255,255,255],band*.3);
      col=mix(col,[255,255,255],gloss*.38);
    } else if(mode==='iridescent'){
      const band=(Math.sin((nx*.45+ny*.9)*48)+1)/2;
      col=mix(mix(c0,c1,t*.72),rainbow((nx*.32+ny*.68+.12)%1),.42+band*.18);
      col=mix(col,[255,255,255],rim*.52+gloss*.22);
      col=mix(col,c2,Math.max(0,1-edge/(38*SCALE))*.18);
    } else if(mode==='chrome'){
      const band=(Math.sin(ny*78+nx*11)+1)/2;
      const stripe=Math.pow(Math.max(0,1-Math.abs(ny-(.2+nx*.09))/.055),2);
      col=mix(c2,c1,band*.62);
      col=mix(col,[250,253,255],stripe*.9+band*.12);
      col=mix(col,[255,255,255],rim*.62);
    } else if(mode==='realistic'){
      col=mix(c0,c1,shadeT);
      col=mix(col,c2,Math.max(0,ny-.62)*.28);
      col=mix(col,[255,255,255],light*.46+rim*.42);
      col=mix(col,[12,35,65],bevel*.16*(1-light));
      col=mix(col,accent,Math.max(0,1-Math.hypot(nx-.27,ny-.18)*5)*.12);
    } else if(mode==='glass'){
      col=mix(c0,c1,shadeT*.7);
      col=mix(col,[255,255,255],.16+light*.24+gloss*.42+rim*.5);
    } else if(mode==='liquid'){
      const swirl=Math.max(0,1-Math.hypot((nx-.35)*1.4,(ny-.28)*1.8)*2.2);
      col=mix(c0,c1,shadeT*.82);
      col=mix(col,[255,255,255],swirl*.34+gloss*.5+rim*.42);
      col=mix(col,c2,Math.max(0,ny-.72)*.22);
    } else if(mode==='ceramic'){
      col=mix(c0,c1,shadeT*.86);
      col=mix(col,[255,252,244],light*.3+rim*.2);
      col=mix(col,c2,Math.max(0,ny-.55)*.18+bevel*.1);
    } else if(mode==='clay'){
      col=mix(c0,c1,shadeT*.72);
      col=mix(col,[255,239,197],light*.4+rim*.24);
      col=mix(col,c2,Math.max(0,ny-.58)*.24);
    } else {
      col=mix(c0,c1,t);
      col=mix(col,[255,255,255],light*.3);
    }
    a=mode==='glass'?190:mode==='liquid'?218:255;
    if(edge<12*SCALE){col=mix(col,mode==='chrome'||mode==='holo'||mode==='iridescent'?[255,255,255]:c2,.42);a=255;}
  } else if(side && mode !== 'outline'){col=mix(c2,[15,28,52],.22);a=255;}
  else if(shadow && mode !== 'outline'){const d=Math.hypot((x-(WORK_SIZE*.5+38*SCALE))/SIZE,(y-(WORK_SIZE*.5+54*SCALE))/WORK_SIZE);a=Math.round(50*Math.max(0,1-d*3));col=[25,50,90];}
  {for(const d of shape.details){let hit=false;if(d.type==='poly')hit=d.fill?inside(d.p,x,y):inStroke(d.p,x,y,7*SCALE);else if(d.type==='line')hit=lineHit(d.p,x,y,8*SCALE);else if(d.type==='circle'){const dist=Math.hypot(x-WORK_SIZE*d.cx,y-WORK_SIZE*d.cy);hit=d.fill?dist<WORK_SIZE*d.r:Math.abs(dist-WORK_SIZE*d.r)<8*SCALE;}else if(d.type==='star'){const pts=[];for(let i=0;i<10;i++){const an=-Math.PI/2+i*Math.PI/5,r=SIZE*d.r*(i%2?.45:1);pts.push([SIZE*d.cx+Math.cos(an)*r,SIZE*d.cy+Math.sin(an)*r]);}hit=inside(pts,x,y);}
    if(hit){col=d.fill?[Math.max(0,c2[0]*.72),Math.max(0,c2[1]*.72),Math.max(0,c2[2]*.72)]:mix([255,255,255],c2,.42);a=255;}}
  }
  if(col&&a){out[idx]=Math.round(col[0]);out[idx+1]=Math.round(col[1]);out[idx+2]=Math.round(col[2]);out[idx+3]=a;}
 }
 return png(out);
}
mkdirSync(ROOT,{recursive:true});
let count=0;
for(const pack of packs){const dir=join(ROOT,pack[0]);mkdirSync(dir,{recursive:true});for(const glyph of ['chart','bus','ticket','camera','settings']){const bytes=render(pack,glyph);writeFileSync(join(dir,`${glyph}.png`),bytes);count++;}}
const manifest = {
  schemaVersion: 1,
  format: 'PNG',
  colorType: 'RGBA',
  width: SIZE,
  height: SIZE,
  background: 'transparent',
  artworkSource: 'independent vector geometry rasterized per glyph and material; no sprite-sheet crops',
  packs: packs.map(([id]) => id),
  glyphs: ['chart','bus','ticket','camera','settings'],
  expectedCount: packs.length * 5,
  assets: packs.flatMap(([packId]) => ['chart','bus','ticket','camera','settings'].map((glyph) => {
    const path = join(ROOT, packId, `${glyph}.png`);
    const bytes = readFileSync(path);
    return {
      pack: packId,
      glyph,
      path: path.slice('public/'.length),
      bytes: statSync(path).size,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      width: SIZE,
      height: SIZE,
      colorType: 'RGBA',
      alphaChannel: true,
      generatedFromGeometry: true,
    };
  })),
};
if (count !== manifest.expectedCount || manifest.assets.length !== 50) {
  throw new Error(`Expected exactly 50 standalone PNGs; generated ${count}`);
}
writeFileSync(join(ROOT, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`Generated ${count} independent 1024x1024 RGBA PNG icons and manifest in ${ROOT}`);
