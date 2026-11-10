import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {gunzipSync} from 'node:zlib';
const digest=s=>createHash('sha256').update(s.replaceAll('\r\n','\n')).digest('hex');
const rawPath=['release/verification/reader-r13/final-ab.json','scripts/perf/results-r13/final-ab.json'].find(existsSync);
const data=JSON.parse(rawPath?readFileSync(rawPath):gunzipSync(readFileSync('scripts/perf/results-r13/final-ab.json.gz')));
const tested=digest(readFileSync('src/pages/ComicReader.jsx','utf8'));assert.equal(tested,data.candidateSHA,'Tested candidate changed');
const protectedFiles=['src/comic/images.js','src/comic/library.js','src/comic/cover-loader.js','src/comic/reader-buffer.js','src/comic/runtime','src/comic/sources.js','src/comic/default-sources.js','src/lib/net.js','src/lib/native.js','src/lib/motion.js','src/styles/comic.css','src/styles/reader.css','src/reader/chrome.jsx'];
execFileSync('git',['diff','--exit-code','3781fae','--',...protectedFiles]);
const before=execFileSync('git',['show','3781fae:src/pages/ComicReader.jsx'],{encoding:'utf8'}).replaceAll('\r\n','\n');
const after=readFileSync('src/pages/ComicReader.jsx','utf8').replaceAll('\r\n','\n');
for(const pattern of [/const AHEAD[^\n]+/,/      load: async[\s\S]*?(?=      change:)/,/  \/\/ Near the end[\s\S]*?(?=  \/\/ 进度)/]){const reference=before.match(pattern)?.[0];assert.ok(reference,'Missing protected scope');assert.equal(after.match(pattern)?.[0],reference);}
const result={candidateSHA:tested,protectedDiffEmpty:true,loadAndPrefetchBlocksUnchanged:true,pixels:[],motion:[]};
for(const kind of ['strip','page'])for(let round=1;round<=3;round++){
 const pair=['baseline','candidate'].map(v=>data.runs.find(r=>r.variant===v&&r.kind===kind&&r.round===round));assert.deepEqual(pair[0].motion,pair[1].motion,'Animation/filter changed');result.motion.push({kind,round,equal:true});
 const [a,b]=await Promise.all(['baseline','candidate'].map(v=>sharp(`release/verification/reader-r13/final-ab-${v}-${kind}-${round}.png`).ensureAlpha().raw().toBuffer({resolveWithObject:true})));
 assert.equal(a.info.width,b.info.width);assert.equal(a.info.height,b.info.height);let pixels=0,maxDelta=0;
 for(let i=0;i<a.data.length;i+=4){let diff=false;for(let j=0;j<4;j++){const d=Math.abs(a.data[i+j]-b.data[i+j]);if(d)diff=true;maxDelta=Math.max(maxDelta,d)}if(diff)pixels++}
 assert.ok(pixels<=10&&maxDelta<=1,'Visible rendering differs beyond quantization tolerance');
 result.pixels.push({kind,round,width:a.info.width,height:a.info.height,differentPixels:pixels,maxChannelDelta:maxDelta});
}
writeFileSync('scripts/perf/results-r13/verification.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
