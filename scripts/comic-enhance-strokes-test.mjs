// node scripts/comic-enhance-strokes-test.mjs <line-1440.png directory> <new output directory> [--baseline]
// Chromium, 402 CSS px @3 per side. Left: native image. Right: 2x worker pixels on canvas.
// The separate 1px stroke test models linear display sampling at 128 subpixel phases.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync, writeFileSync, existsSync} from 'node:fs';
import {join} from 'node:path';
import sharp from 'sharp';
import {enhanceTile, HALO, rowsPerTile, MAX_TILE} from '../src/comic/enhance.js';

const [input='release/comic-enhance', out='release/comic-strokes'] = process.argv.slice(2);
mkdirSync(out,{recursive:true});
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const source=join(input,'line-1440.png'), w=840, h=1120, width=1206, height=1608;
const truth=await sharp(source).resize(width,height).greyscale().raw().toBuffer();
const report={sampling:'Chromium 840→1206 px, img vs 2x canvas', images:{}, stroke:[]};
const rgba=gray=>Uint8ClampedArray.from({length:gray.length*4},(_,i)=>i%4===3 ? 255 : gray[i>>2]);
const round=x=>+x.toFixed(2);
function reconstruct(gray, rows) {
  const result=Buffer.alloc(w*h*4);
  for(let y=0;y<h;y+=rows) {
    const a=Math.max(0,y-HALO), b=Math.min(y+rows,h), c=Math.min(h,b+HALO);
    const tile=enhanceTile(rgba(gray.subarray(a*w,c*w)),w,c-a,2);
    assert(tile.length<=MAX_TILE*4);
    for(let i=(y-a)*w*4;i<(b-a)*w*4;i++) result[a*w*4+i]=tile[i*4];
  }
  return result;
}
function score(pixels, left, box) {
  const [x,y,dx,dy]=box.map(v=>Math.round(v*width/1440));
  let error=0, slope=0, count=0;
  for(let j=y;j<y+dy;j++) for(let i=x;i<x+dx;i++) {
    const t=j*width+i, k=j*width*2+i+left;
    error+=(truth[t]-pixels[k])**2;
    for(const step of [1,width]) if(Math.abs(truth[t]-truth[t+step])>80) {
      slope+=Math.abs(pixels[k]-pixels[k+(step===1?1:width*2)]);
      count++;
    }
  }
  return {rmse:round(Math.sqrt(error/(dx*dy))),edge:round(slope/count)};
}
const boxes={text:[156,180,696,168],curves:[72,840,552,318],dots:[960,126,360,282]};
const browser=await chromium.launch({channel:existsSync(chromium.executablePath()) ? undefined : 'chrome'});
try {
  const page=await browser.newPage({viewport:{width:804,height:536}, deviceScaleFactor:3});
  for(const kind of ['png','jpeg55']) {
    const raw=sharp(source).resize(w,h).greyscale();
    const low=await (kind==='png'?raw.png():raw.jpeg({quality:55})).toBuffer();
    const gray=await sharp(low).greyscale().raw().toBuffer();
    const rows=rowsPerTile(w,2), enhanced=reconstruct(gray,rows);
    assert(enhanced.equals(reconstruct(gray,rows-17)), 'tile seams');
    const png=await sharp(enhanced,{raw:{width:w*2,height:h*2,channels:1}}).png().toBuffer();
    await page.setContent('<style>body{margin:0;display:flex}img,canvas{width:402px;height:536px}</style>'+
      '<img src="data:image/'+(kind==='png'?'png':'jpeg')+';base64,'+low.toString('base64')+'"><canvas width="1680" height="2240"></canvas>');
    await page.evaluate(async url=>{
      const image=new Image(); image.src=url;
      await Promise.all([image.decode(),document.images[0].decode()]);
      document.querySelector('canvas').getContext('2d').drawImage(image,0,0);
    },'data:image/png;base64,'+png.toString('base64'));
    const pair=await page.screenshot({path:join(out,kind+'.png')});
    const pixels=await sharp(pair).greyscale().raw().toBuffer();
    assert.equal(pixels.length,width*height*2);
    const metrics=report.images[kind]={};
    for(const [name,box] of Object.entries(boxes)) metrics[name]=[0,width].map(x=>score(pixels,x,box));
    const parts=await Promise.all([0,width].map(async left=>({left:left?655:0,top:0,
      input:await sharp(pair).extract({left:left+95,top:118,width:654,height:190}).png().toBuffer()})));
    await sharp({create:{width:1309,height:190,channels:3,background:'#bbb'}}).composite(parts).png().toFile(join(out,kind+'-100.png'));
  }
} finally { await browser.close(); }

// High-frequency gray noise, fine one-pixel ink on paper and its inverse.
const noise=Uint8Array.from({length:64*39},(_,i)=>116+(i*41+i*i)%25);
const enlarged=enhanceTile(rgba(noise),64,39,2);
const mixed=Uint8Array.from(noise,(_,i)=>(i*i*23+3*i)%256);
const detail=enhanceTile(rgba(mixed),64,39,2);
const color=rgba(mixed);
for(let k=0;k<mixed.length;k++) {
  color[4*k+1]=(37*k)%256;
  color[4*k+2]=255-mixed[k];
}
const colorDetail=enhanceTile(color,64,39,2);
color[3]=0;
assert.equal(enhanceTile(color,64,39,2),null,'transparent artwork keeps the original');
for(let y=0;y<78;y++) for(let x=0;x<128;x++) {
  const index=(i,j)=>Math.min(38,Math.max(0,j))*64+Math.min(63,Math.max(0,i));
  const at=(i,j)=>noise[index(i,j)];
  const u=(x+.5)/2-.5,v=(y+.5)/2-.5,i=Math.floor(u),j=Math.floor(v);
  const expected=(at(i,j)*(1-u+i)+at(i+1,j)*(u-i))*(1-v+j)+(at(i,j+1)*(1-u+i)+at(i+1,j+1)*(u-i))*(v-j);
  assert(Math.abs(enlarged[(y*128+x)*4]-expected)<=.51,'flat noise amplified');
  const neighbors=[index(i,j),index(i+1,j),index(i,j+1),index(i+1,j+1)].map(k=>mixed[k]);
  const value=detail[(y*128+x)*4];
  assert(value>=Math.min(...neighbors) && value<=Math.max(...neighbors), 'outside local 2x2 range');
  for(let channel=0;channel<3;channel++) {
    const samples=[index(i,j),index(i+1,j),index(i,j+1),index(i+1,j+1)].map(k=>color[k*4+channel]);
    const result=colorDetail[(y*128+x)*4+channel];
    assert(result>=Math.min(...samples) && result<=Math.max(...samples),'colour channel overshoot');
  }
}
for(const ink of [0,96,128,150]) for(const paper of [255,0]) {
  const line=Uint8Array.from({length:13*9},(_,i)=>Math.abs(255-paper-(i%13===6?ink:255)));
  const tile=enhanceTile(rgba(line),13,9,2);
  assert(tile.every((v,i)=>i%4===3 || (paper?v>=ink:v<=255-ink)), 'overshoot');
  const samples=[1,2].map(scale=>{
    const at=x=>scale===1?line[x]:tile[(8*26+x)*4];
    let total=0;
    for(let n=0;n<128;n++) {
      const x=(6.5+(n-63.5)/128*w/width)*scale-.5, i=Math.floor(x);
      total+=Math.abs(paper-(at(i)*(1-x+i)+at(i+1)*(x-i)));
    }
    return round(total/128);
  });
  report.stroke.push({paper,ink:paper?ink:255-ink,contrast:samples});
}
writeFileSync(join(out,'strokes.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify(report));
if(!process.argv.includes('--baseline')) {
  for(const {text,curves,dots} of Object.values(report.images)) {
    assert(text[1].rmse<text[0].rmse && text[1].edge>text[0].edge, 'letter quality');
    assert(curves[1].rmse<curves[0].rmse && dots[1].rmse<dots[0].rmse+.75, 'line / dot quality');
  }
  for(const {contrast:[original,processed]} of report.stroke) assert(processed>=original-3,'soft 1px stroke');
}
