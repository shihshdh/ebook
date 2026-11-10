// Summarize only valid protocols. Archive raw rAF/LoAF data losslessly for review.
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const tags=['baseline-r13','memo-ab','publication-ab','final-ab'];
const root='scripts/perf/results-r13',local='release/verification/reader-r13';
mkdirSync(root,{recursive:true});
const median=a=>[...a].sort((a,b)=>a-b)[Math.floor(a.length/2)];
const number=n=>+n.toFixed(1);
const summaries={};let markdown='';
for(const tag of tags){
 const rawPath=[`${local}/${tag}.json`,`${root}/${tag}.json`].find(existsSync);
 const raw=rawPath?readFileSync(rawPath):gunzipSync(readFileSync(`${root}/${tag}.json.gz`));
 const data=JSON.parse(raw);summaries[tag]={baseline:data.baseline,candidateSHA:data.candidateSHA,rows:[]};
 if(process.argv.includes('--archive')){
  const zipped=gzipSync(raw,{level:9});if(!gunzipSync(zipped).equals(raw))throw Error('Archive mismatch');writeFileSync(`${root}/${tag}.json.gz`,zipped);
 }
 markdown+=`\n### ${tag}（A=${data.baseline}）\n\n| 版本 | 夹具 | 场景 | 帧数 | p95 ms | p99 ms | 最长 ms | >33.4ms 帧 | LongTask 阻塞 ms | LoAF 阻塞 ms | style/layout 尾段 ms |\n|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|\n`;
 for(const variant of [...new Set(data.runs.map(r=>r.variant))])for(const kind of ['strip','page'])for(const scene of ['entry',kind==='strip'?'scroll':'turns','chrome']){
  const runs=data.runs.filter(r=>r.variant===variant&&r.kind===kind);if(runs.length!==3)throw Error(`${tag}/${variant}/${kind} incomplete`);
  const row={variant,kind,scene};for(const key of ['frames','p95','p99','max','over33','longBlocking','loafBlocking','styleAndLayout'])row[key]=number(median(runs.map(r=>r.scenes[scene][key])));
  summaries[tag].rows.push(row);markdown+=`| ${variant} | ${kind} | ${scene} | ${row.frames} | ${row.p95} | ${row.p99} | ${row.max} | ${row.over33} | ${row.longBlocking} | ${row.loafBlocking} | ${row.styleAndLayout} |\n`;
 }
 if(tag==='final-ab'||tag==='publication-ab'){
  for(const r of data.runs){if(r.styleIDs.some(s=>s.includes('reader-main.')))throw Error('Snapshot CSS contamination');for(const name of ['comic','reader'])if(r.styleIDs.filter(id=>id.endsWith('/src/styles/'+name+'.css')).length!==1)throw Error('Duplicate stylesheet');}
 }
}
writeFileSync(`${root}/summary.json`,JSON.stringify(summaries,null,2));writeFileSync(`${root}/summary.md`,markdown);console.log(markdown);
