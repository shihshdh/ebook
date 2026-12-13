// node scripts/comic-enhance-test.mjs <output-dir> [--baseline]
// Synthetic test target. System Chinese font Microsoft YaHei Bold.
import sharp from 'sharp';
import {join} from 'node:path';
import {mkdirSync, existsSync, writeFileSync, readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const dir=process.argv[2] || 'release/comic-enhance'; mkdirSync(dir,{recursive:true});
const repeatPaths=(n,f)=>Array.from({length:n},(_,i)=>f(i)).join('');
const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="1920" viewBox="0 0 1440 1920">
<defs>
<pattern id="sky" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="9" cy="9" r="2.3"/></pattern>
<pattern id="sea" width="12" height="12" patternUnits="userSpaceOnUse"><circle cx="6" cy="6" r="3.5"/></pattern>
<pattern id="shade" width="9" height="9" patternUnits="userSpaceOnUse"><path d="M0 9L9 0" stroke="black" stroke-width="3"/></pattern>
<clipPath id="frame"><rect x="48" y="48" width="1344" height="1824"/></clipPath>
</defs>
<rect width="1440" height="1920" fill="white"/>
<g clip-path="url(#frame)" stroke="black" fill="white" stroke-width="6" stroke-linejoin="round" stroke-linecap="round">
<rect x="48" y="48" width="1344" height="816" fill="url(#sky)"/>
<circle cx="1080" cy="608" r="159" stroke-width="3"/>
<path d="M10 646H1430V1660H10Z" fill="url(#sea)"/>
<path d="M0 700L180 678L285 594L414 607L484 658L680 708L0 722Z" fill="black"/>
<path d="M286 594L270 527H300L292 594M259 524L286 494L310 524Z"/>
<path d="M242 549H320M266 528V549M302 528V549" stroke-width="4"/>
${repeatPaths(22,i=>`<path d="M${856+(i*71)%143} ${660+i*17}h${410-(i*37)%186}" stroke="white" stroke-width="${3+i%8}"/>`)}
${repeatPaths(7,i=>`<path d="M${410+i*58} ${498+(i*31)%92}q26 -6 33 12q12 -23 44 -25q-33 9 -41 33Z" fill="black" stroke-width="1"/>`)}
<path d="M-80 960Q290 695 712 965T1540 864V1600H0Z" stroke-width="9"/>
${repeatPaths(11,i=>`<path d="M-80 ${980+i*24}Q290 ${715+i*24} 712 ${985+i*24}T1540 ${884+i*24}" fill="none" stroke-width="${1+i*.65}"/>`)}
<path d="M0 1500L1440 1170V1920H0Z" fill="url(#shade)" stroke-width="14"/>
<path d="M0 1540L1440 1208V1300L0 1630Z" stroke-width="10"/>
${repeatPaths(32,i=>`<path d="M${-330+i*61} 1920l640 -448" stroke="white" stroke-width="${2+i%9}"/>`)}
<path d="M-20 1400L1450 1150M-20 1380L1450 1130" stroke-width="4"/>
<path d="M68 1288L1440 1114M68 1300L1440 1120" stroke-width="2"/>
<path d="M0 1820L1440 1430V1920H0Z" fill="black"/>
${repeatPaths(16,i=>`<path d="M${780+i*42} 1900l${240-i*4} -320" stroke="white" stroke-width="${1+i*.75}"/>`)}
<path d="M398 96C812 90 906 115 914 251C924 377 836 415 542 419L373 483L427 419C171 422 104 384 104 251C104 115 196 96 398 96Z" stroke-width="8"/>
<path d="M1058 1050C1330 1050 1347 1126 1347 1217C1347 1348 1286 1399 990 1399L1070 1518L870 1395C677 1390 644 1323 644 1210C644 1080 738 1050 1058 1050Z" stroke-width="8"/>
<g stroke="none" fill="black" font-family="Microsoft YaHei" font-weight="bold" font-size="74" text-anchor="middle">
<text x="520" y="282">下一站，是海边吗？</text>
<text x="1005" y="1250">嗯，我们到了。</text></g>
</g>
<rect x="48" y="48" width="1344" height="1824" fill="none" stroke="black" stroke-width="14"/>
</svg>`;
const hi=join(dir,'line-1440.png'),lo=join(dir,'line-480.png');
await sharp(Buffer.from(svg)).removeAlpha().greyscale().png().toFile(hi);
await sharp(hi).resize(480,640,{kernel:'lanczos3'}).greyscale().png().toFile(lo);
for (const [p,width,height] of [[hi,1440,1920],[lo,480,640]]) {
  const info=await sharp(p).metadata();
  assert.equal(info.width,width);assert.equal(info.height,height);
}

import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser=await chromium.launch({channel:existsSync(chromium.executablePath()) ? undefined : 'chrome'});
const baseline=join(dir,'original.png');
try {
  const page=await browser.newPage({viewport:{width:1440,height:1920}, deviceScaleFactor:1});
  await page.setContent('<style>body{margin:0}</style><img width="1440" height="1920" src="data:image/png;base64,'+readFileSync(lo).toString('base64')+'">');
  await page.evaluate(()=>document.images[0].decode());
  await page.screenshot({path:baseline});
  console.log('原图基线',browser.version(),baseline);
} finally { await browser.close(); }
const gray = file => sharp(file).greyscale().raw().toBuffer();
const truth=await gray(hi);
function metrics(image, [x,y,width,height]) {
  let n=0,error=0,edges=0,slope=0;
  for(let row=y;row<y+height;row++) for(let col=x;col<x+width;col++) {
    const k=row*1440+col;
    error+=(truth[k]-image[k])**2;
    n++;
    for (const offset of [1,1440]) if(Math.abs(truth[k]-truth[k+offset])>80) {
      edges++;
      slope+=Math.abs(image[k]-image[k+offset]);
    }
  }
  return {rmse:+Math.sqrt(error/n).toFixed(2),edgeDelta:+(slope/edges).toFixed(2)};
}
const areas={text:[156,180,696,168],curves:[72,840,552,318],dots:[960,126,360,282],lines:[900,1590,474,264]};
const score=buf=>Object.fromEntries(Object.keys(areas).map(k=>[k,metrics(buf,areas[k])]));
const before=score(await gray(baseline));
console.log({before});
if (process.argv.includes('--baseline')) process.exit(0);

const {enhanceTile,HALO,rowsPerTile,MAX_TILE} = await import('../src/comic/enhance.js');
const input = new Uint8ClampedArray(await sharp(lo).ensureAlpha().raw().toBuffer());
function bands(w,h,scale,rows,buf) {
  const out=new Uint8ClampedArray(w*h*4*scale*scale);
  for (let y=0;y<h;y+=rows) {
    const start=Math.max(0,y-HALO),bottom=Math.min(h,y+rows),end=Math.min(h,bottom+HALO);
    const bytes=w*4*scale*scale;
    const block=enhanceTile(buf.slice(w*start*4,w*end*4),w,end-start,scale);
    assert(block.length<=4*MAX_TILE);
    out.set(block.subarray((y-start)*bytes,(bottom-start)*bytes),y*bytes);
  }
  return out;
}
const synthetic = Uint8ClampedArray.from({length:64*72*4},(_,i)=>i%4===3 ? 255 : (i*17+i*i)%256);
for(const scale of [2,3]) {
  const whole=enhanceTile(synthetic.slice(),64,72,scale);
  assert.deepEqual(bands(64,72,scale,13,synthetic),whole);
  const flat=synthetic.map((_,i)=>i%4===3?255:104);
  assert(enhanceTile(flat,64,72,scale).every((x,i)=>x===(i%4===3 ? 255 : 104)));
  flat[3]=0;
  assert.equal(enhanceTile(flat,64,72,scale),null);
  const ink=synthetic.map((_,i)=>i%4===3?255:i%256>120?210:30);
  assert(enhanceTile(ink,64,72,scale).every((x,i)=>i%4===3 || (x>=30 && x<=210)));
}
const rows=rowsPerTile(480,3);
const start=performance.now();
const result=bands(480,640,3,rows,input);
const first=performance.now()-start;
const times=[];
for (let i=0;i<24;i++) {
  const t=performance.now();
  enhanceTile(input.slice(0,4*480*(rows+2*HALO)),480,rows+2*HALO,3);
  times.push(performance.now()-t);
}
times.sort((a,b)=>a-b);
const enhanced=join(dir,'enhanced.png');
await sharp(Buffer.from(result),{raw:{width:1440,height:1920,channels:4}}).removeAlpha().png().toFile(enhanced);
const after=score(await gray(enhanced));
const report={before,after,scale:3,rows,firstPageMs:+first.toFixed(2),p50TileMs:+times[12].toFixed(2),p95TileMs:+times[22].toFixed(2)};
console.log(report);
writeFileSync(join(dir,'quality.json'),JSON.stringify(report,null,2));
for(const [file,boxes] of [['compare',[[0,0,1440,1920]]],['crop',[areas.text,areas.curves,areas.lines]]]) {
  const width=boxes[0][2];
  const parts=[];
  let top=0;
  for(const [left,y,w,height] of boxes) {
    for(const [i,path] of [baseline,enhanced].entries()) {
      parts.push({input:await sharp(path).extract({left,top:y,width:w,height}).png().toBuffer(),left:i*(width+2),top});
    }
    top+=height+2;
  }
  await sharp({create:{width:2*width+2,height:top-2,channels:3,background:'#a8b2c0'}})
    .composite(parts).png().toFile(join(dir,file+'.png'));
}
assert(after.text.rmse<before.text.rmse && after.curves.rmse<before.curves.rmse);
assert(after.text.edgeDelta>1.2*before.text.edgeDelta);
assert(after.dots.rmse<before.dots.rmse+0.75, '网点偏离参考图');
assert(after.lines.rmse<before.lines.rmse);
const alternate=bands(480,640,3,53,input);
assert.equal(result.reduce((n,v,i)=>n+(v!==alternate[i]),0),0,'改变分块高度后像素必须保持一致');
