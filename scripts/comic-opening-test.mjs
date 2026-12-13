// Exercise the detail → reader handoff with a deterministic transport and clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { firstPageCache } from '../src/comic/first-page-cache.js';
import { recentPages } from '../src/comic/recent-pages.js';
import { frameForTurn, readerBuffer } from '../src/comic/reader-buffer.js';
import { requestBudget } from '../src/comic/request-budget.js';
const file = readFileSync(new URL('../src/comic/library.js',import.meta.url),'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

async function replay({ delay=1200, interval=290, saveData=false, memory=8 }={}) {
  const jobs = new Set(), starts = [];
  let now=-1800, peak=0;
  const images = Array.from({length:40},(_,i)=>'page'+i);
  function fetchImage(_,url,{signal}) {
    return new Promise((resolve,reject)=>{
      const job = {end:now+delay, finish:()=>resolve(new Blob([url]))};
      starts.push(url);
      jobs.add(job);
      peak = Math.max(peak,jobs.size);
      signal.addEventListener('abort',()=>{jobs.delete(job); reject(signal.reason);},{once:true});
    });
  }
  const {prefetchChapter,chapterPageLoader} = vm.runInNewContext([
    file.slice(file.indexOf('function limiter('),file.indexOf('// ---------- 搜')),
    file.slice(file.indexOf('const firstPages ='),file.indexOf('export function chapterImages(')),
    file.slice(file.indexOf('export function chapterPageLoader'),file.indexOf('// 封面好不好取')),
    '({prefetchChapter,chapterPageLoader})',
  ].join('\n').replaceAll('export ',''), {
    firstPageCache, mobileUI:true, requestBudget, DOMException,
    document:{hidden:false}, navigator:{deviceMemory:memory,connection:{saveData}},
    fetchImage, withSource:(_,load)=>load({}), chapterImages: async()=>images,
    URL:{createObjectURL:blob=>blob},
  });
  let current=0, displayed=null, pages={}, turns=[], hits=0, last=1800, longest=0;
  const recent = saveData || memory<=2 ? null : recentPages({now:()=>now});
  const load = chapterPageLoader('s','c',1,images,undefined,recent);
  const pool = readerBuffer({
    length:images.length,ahead:8,maxAheadPixels:16*1024*1024,
    warm:load.warm,
    change:next=>{pages=next;},dispose(){},
    load: async (i,options)=>({
      url:await load(i,options),width:1600,height:2260,
    }),
  });
  async function paint() {
    await tick();
    const page = frameForTurn(pages,current,displayed,turns);
    if (!pages[page]?.url || displayed===page) return;
    assert.equal(await pages[page].url.text(),images[page]);
    if (page) { longest=Math.max(longest,now-last); last=now; }
    displayed=page;
    pool.window(current,{pin:[page]});
  }
  async function advance(to) {
    while (jobs.size) {
      const end=Math.min(...Array.from(jobs,j=>j.end));
      if (end>to) break;
      now=end;
      for (const job of jobs) if(job.end===end) { jobs.delete(job); job.finish(); }
      await paint();
    }
    now=to;
  }
  try {
    prefetchChapter('s','c',1);
    prefetchChapter('s','c',1);
    await tick();
    const preloaded=starts.length;
    await advance(0);
    pool.window(0);
    await paint();
    assert.equal(displayed,0);
    await advance(1800);
    for(let i=1;i<=16;i++){
      current=i;
      turns=[i,...turns.slice(0,2)];
      pool.window(i,{pin:[displayed]});
      await paint();
      await advance(1800+i*interval);
      if(displayed===i) hits++;
    }
    await advance(now+delay*4);
    assert.equal(displayed,16);
    assert(peak<=3);
    assert.equal(starts.filter(u=>u==='page0').length,1);
    assert.equal(starts.filter(u=>u==='page1').length,1);
    return {preloaded,hits,peak,longest,finish:last-1800,requests:starts.length};
  } finally {pool.destroy();await tick();}
}

test('opening pages share requests and keep mobile transport bounded during fast turns', async t=>{
  for(const delay of [900,1050,1200]) {
    const single=await replay({delay,saveData:true}), pair=await replay({delay});
    t.diagnostic(JSON.stringify({delay,single,pair}));
    assert.equal(single.preloaded,1);
    assert.equal(pair.preloaded,2);
    assert(pair.hits >= (delay === 1200 ? 14 : 16));
    assert(pair.hits>=single.hits && pair.finish<=single.finish);
    assert(pair.requests<=single.requests+2);
  }
  assert.equal((await replay({memory:2})).preloaded,1);
});

test('compressed lookahead promotes once, cancels on a jump and stops on long strips', async () => {
  const pending = new Map(), decoded = [], speculative = [];
  let ready;
  const pool = readerBuffer({
    length:40, ahead:8, maxAheadPixels:16*1024*1024,
    load(i) {
      decoded.push(i);
      return {url:String(i), width:1600, height:i >= 25 ? 8300 : 2260};
    },
    warm(i, signal) {
      speculative.push(i);
      return new Promise((resolve,reject) => {
        pending.set(i,{resolve,reject,signal});
        signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
      });
    },
    change:pages=>{ ready=pages; }, dispose(){},
  });
  try {
    pool.window(0);
    await tick();
    assert.deepEqual(decoded,[0,1,2,3,4]);
    assert.deepEqual(speculative,[5,6]);
    pool.window(1);
    await tick();
    assert(!decoded.includes(5));
    pending.get(5).resolve();
    pending.get(6).reject(new Error('speculative miss'));
    await tick();
    assert.equal(decoded.filter(i=>i===5).length,1);
    assert(!ready[6]);
    pool.window(2);
    await tick();
    assert.equal(ready[6].url,'6');
    assert.equal(speculative.filter(i=>i===6).length,1);
    pool.window(25);
    await tick();
    assert(pending.get(7).signal.aborted && pending.get(8).signal.aborted);
    assert.deepEqual(speculative,[5,6,7,8]);
    assert.equal(ready[25].url,'25');
    assert(!ready[28]);
  } finally { pool.destroy(); await tick(); }
});

test('a reversal demotes in-flight decodes without retaining their URLs or errors', async () => {
  const released=[], pending=new Map();
  let ready;
  const pool=readerBuffer({
    length:36, ahead:8, maxAheadPixels:16*1024*1024,
    load(i) {
      const page={url:String(i),width:1600,height:2260};
      if (i!==13 && i!==14) return page;
      return new Promise((resolve,reject)=>pending.set(i,{finish:()=>resolve(page),reject}));
    },
    warm(){}, change:pages=>{ ready=pages; }, dispose:page=>released.push(page.url),
  });
  try {
    pool.window(10);
    await tick();
    pool.window(8);
    pending.get(13).finish();
    pending.get(14).reject(new Error('late failure'));
    await tick();
    assert.equal(released.filter(url=>url==='13').length,1);
    assert(!ready[13] && !ready[14]);
    pool.window(8,{reverse:true});
    await tick();
    assert.equal(ready[4].url,'4');
    assert(!ready[3]);
  } finally {pool.destroy();await tick();}
});
