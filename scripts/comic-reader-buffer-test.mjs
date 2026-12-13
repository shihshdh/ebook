import assert from 'node:assert/strict';
import { test } from 'node:test';
import { frameForTurn, readerBuffer } from '../src/comic/reader-buffer.js';
const tick = () => new Promise(r => setTimeout(r, 0));
function setup(options = {}) {
  const tasks = [], disposed = [], snapshots = [];
  const pool = readerBuffer({ length: 100, load: (i, {signal,front}) => new Promise((resolve,reject) => {
    tasks.push({i,signal,front,resolve,reject}); signal.addEventListener('abort', () => reject(new DOMException('cancelled','AbortError')), {once:true});
  }), change: pages => snapshots.push(pages), dispose: p => disposed.push(p), ...options });
  return {pool,tasks,disposed,snapshots};
}
test('current and two forward pages start together, with a four-page runway', async () => {
 const {pool,tasks,snapshots}=setup();pool.window(0);await tick();assert.deepEqual(tasks.map(t=>t.i),[0,1,2]);assert(tasks[0].front);
 for(let n=0;n<5;n++){const t=tasks[n];t.resolve({url:'page'+t.i});await tick();}
 assert.deepEqual(Object.keys(snapshots.at(-1)),['0','1','2','3','4']);pool.destroy();
});
test('jump cancels obsolete jobs and immediately starts the visible page',async()=>{
 const {pool,tasks}=setup();pool.window(0);await tick();pool.window(40);await tick();assert(tasks.slice(0,3).every(t=>t.signal.aborted));assert.deepEqual(tasks.slice(3,6).map(t=>t.i),[40,41,42]);pool.destroy();
});
test('new visible page preempts speculative work even inside the retained window',async()=>{
 const {pool,tasks}=setup();pool.window(0);await tick();pool.window(3);await tick();assert(tasks.some(t=>t.i===3&&t.front));assert(tasks.filter(t=>!t.signal.aborted).length<=3);pool.destroy();
});
test('previous painted page stays alive while far-away page waits, then is freed',async()=>{
 const {pool,tasks,disposed,snapshots}=setup();pool.window(0);await tick();tasks[0].resolve({url:'old'});await tick();pool.window(50,{pin:[0]});await tick();assert.equal(disposed.filter(p=>p.url==='old').length,0);assert.equal(snapshots.at(-1)[0].url,'old');pool.window(50,{pin:[50]});assert.equal(disposed.filter(p=>p.url==='old').length,1);pool.destroy();
});
test('reverse turns prioritize previous pages, failures retry once on request',async()=>{
 const {pool,tasks,snapshots}=setup();pool.window(10,{reverse:true});await tick();assert.deepEqual(tasks.map(t=>t.i),[10,9,8]);tasks[0].reject(Error('offline'));await tick();assert.equal(snapshots.at(-1)[10].error,'offline');pool.retry(10);await tick();assert.equal(tasks.filter(t=>t.i===10).length,2);pool.destroy();
});
test('late success after disposal releases its URL without changing the new chapter',async()=>{
 let complete;const snapshots=[],disposed=[];const pool=readerBuffer({length:1,load:()=>new Promise(r=>complete=r),change:p=>snapshots.push(p),dispose:p=>disposed.push(p.url)});pool.window(0);await tick();pool.destroy();complete({url:'late'});await tick();assert.deepEqual(disposed,['late']);assert.equal(snapshots.length,0);
});

test('chapter handoff transfers URL ownership without revoking the painted image',async()=>{
 const {pool,tasks,disposed}=setup();pool.window(0);await tick();tasks[0].resolve({url:'last-page'});await tick();const page=pool.detach(0);pool.destroy();assert.equal(page.url,'last-page');assert(!disposed.some(p=>p.url==='last-page'));
});

test('reverse spread loads the visible pair first, even when speculative slots were full',async()=>{
  const {pool,tasks}=setup({ahead:8});
  pool.window(0);
  await tick();
  pool.window(4,{spread:true,reverse:true});
  await tick();
  const live=tasks.filter(t=>!t.signal.aborted);
  assert.deepEqual(live.map(t=>t.i),[2,4,5]);
  assert.deepEqual(live.filter(t=>t.front).map(t=>t.i),[4,5]);
  live.find(t=>!t.front).resolve({url:'old'});
  await tick();
  assert.equal(tasks.at(-1).i,3);
  pool.destroy();
});

test('last unpaired page never schedules a nonexistent companion',async()=>{
  const {pool,tasks}=setup({length:5,ahead:8});
  pool.window(4,{spread:true,reverse:true});
  await tick();
  assert.deepEqual(tasks.map(t=>t.i),[4,3,2]);
  assert.deepEqual(tasks.filter(t=>t.front).map(t=>t.i),[4]);
  pool.destroy();
});

test('large strips shrink the chapter window without dropping the near pages',async()=>{
  const {pool,tasks,snapshots,disposed}=setup({ahead:8,maxAheadPixels:16*1024*1024});
  pool.window(0);
  await tick();
  tasks[1].resolve({url:'near',width:960,height:1200});
  await tick();
  assert.equal(tasks[3].i,3);
  tasks[0].resolve({url:'tall',width:1000,height:12000});
  await tick();
  assert(tasks[3].signal.aborted);
  assert(!tasks[2].signal.aborted);
  assert.deepEqual(Object.keys(snapshots.at(-1)),['0','1']);
  assert.deepEqual(disposed,[]);
  pool.window(10,{pin:[0]});
  await tick();
  assert.deepEqual(tasks.slice(-3).map(t=>t.i),[10,11,12]);
  assert.deepEqual(disposed.map(t=>t.url),['near']);
  for (const task of tasks.slice(-3)) task.resolve({url:'page'+task.i,width:400,height:500});
  await tick();
  assert.deepEqual(tasks.slice(-2).map(t=>t.i),[9,8]);
  assert(!tasks.some(t=>t.i===13));
  pool.destroy();
});

test('single turns only advance through explicit requests in the current direction', () => {
  const pages = { 4: { url: 'four' }, 5: { url: 'five' } };
  assert.equal(frameForTurn(pages, 6, 3, [6, 5, 4]), 5);
  assert.equal(frameForTurn(pages, 3, 6, [3, 4, 5]), 4);
  assert.equal(frameForTurn(pages, 7, 3, [7, 6, 5]), 5);
  assert.equal(frameForTurn(pages, 7, 5, [7, 6, 5]), 7, 'no replay of the painted page');
  assert.equal(frameForTurn(pages, 6, 3, [6, 7, 6]), 6, 'direction changed');
  assert.equal(frameForTurn(pages, 6, 3, []), 6, 'jump');
  assert.equal(frameForTurn(pages, 6, null, [6, 5, 4]), 6, 'new chapter');
  for (const target of [{ url: 'six' }, { error: 'offline' }]) {
    assert.equal(frameForTurn({ ...pages, 6: target }, 6, 3, [6, 5, 4]), 6);
  }
});

// Same network clock for both policies. A late intermediate frame counts as
// visible movement, never as an on-time hit for the requested page.
async function replayTurns(interval, delay, select) {
  const jobs = new Set();
  let now = -1800, pages = {}, target = 0, displayed = null, turns = [];
  let lastChange = 0, longestStill = 0, hits = 0, starts = 0, peak = 0;
  const pool = readerBuffer({
    length: 48, ahead: 8, maxAheadPixels: 16 * 1024 * 1024,
    change: next => { pages = next; }, dispose() {},
    load: (i, { signal }) => new Promise((resolve, reject) => {
      const job = { end: now + delay, finish: () => resolve({ url: 'p' + i, width: 1600, height: 2260 }) };
      jobs.add(job);
      starts++;
      peak = Math.max(peak, jobs.size);
      signal.addEventListener('abort', () => { jobs.delete(job); reject(signal.reason); }, { once: true });
    }),
  });
  async function paint() {
    await new Promise(resolve => setImmediate(resolve));
    const frame = select(pages, target, displayed, turns);
    if (!pages[frame]?.url || frame === displayed) return;
    assert(frame <= target && (displayed == null || frame > displayed));
    if (frame > 0) {
      longestStill = Math.max(longestStill, now - lastChange);
      lastChange = now;
    }
    displayed = frame;
    pool.window(target, { pin: [displayed] });
  }
  async function advance(to) {
    while (jobs.size) {
      const end = Math.min(...Array.from(jobs, job => job.end));
      if (end > to) break;
      now = end;
      for (const job of jobs) if (job.end === now) { jobs.delete(job); job.finish(); }
      await paint();
    }
    now = to;
  }
  try {
    pool.window(0);
    await paint();
    await advance(0);
    assert.equal(displayed, 0);
    for (let i = 1; i <= 16; i++) {
      target = i;
      turns = [i, ...turns.slice(0, 2)];
      pool.window(target, { pin: [displayed] });
      await paint();
      await advance(interval * i);
      if (displayed === target) hits++;
    }
    await advance(now + 4 * delay);
    assert.equal(displayed, 16);
    assert(peak <= 3);
    return { hits, starts, peak, lastChange, longestStill };
  } finally { pool.destroy(); }
}

test('slow pages keep moving during 16 rapid turns without extra requests or a later finish', async t => {
  for (const [interval, delay] of [[670, 1200], [290, 900], [290, 1050], [290, 1200]]) {
    const before = await replayTurns(interval, delay, (_, target) => target);
    const after = await replayTurns(interval, delay, frameForTurn);
    t.diagnostic(`${interval}ms / ${delay}ms: ${after.hits}/16 exact, longest still ${before.longestStill} -> ${after.longestStill}ms`);
    assert.equal(after.hits, before.hits);
    assert.equal(after.starts, before.starts);
    assert.equal(after.lastChange, before.lastChange);
    assert(after.longestStill <= before.longestStill);
    if (interval === 290) assert(after.longestStill <= 600);
    else assert.equal(after.hits, 16);
  }
});
