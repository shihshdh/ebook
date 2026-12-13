import assert from 'node:assert/strict';
import {test} from 'node:test';
import {coverLoader,firstCover} from '../src/comic/cover-loader.js';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
test('visible disc bypasses queued background artwork and a blocked host',async()=>{
 const jobs=[],gates=new Map();
 const get=coverLoader({max:3,perHost:1,timeout:1000,load:async()=>null,save:()=>{},fetch:async(s,u)=>{jobs.push(u);const g=deferred();gates.set(u,g);return g.promise;}});
 const bg=get('s','https://slow/1',()=>false);const queued=get('s','https://slow/2',()=>false);await pause(5);
 const disc=get('x','https://fast/disc',()=>true);await pause(5);
 assert.deepEqual(jobs,['https://slow/1','https://fast/disc']);gates.get('https://fast/disc').resolve(new Blob(['disc']));await disc;
 gates.get('https://slow/1').resolve(new Blob(['bg']));await bg;await pause(5);gates.get('https://slow/2').resolve(new Blob(['queued']));await queued;
});
test('cache hit bypasses saturated queue; duplicate requests share one download',async()=>{
 let downloads=0;const gate=deferred();const get=coverLoader({max:1,load:async k=>k.includes('saved')?new Blob(['cached']):null,save:()=>{},fetch:()=>{downloads++;return gate.promise;}});
 const first=get('a','https://site/1');const second=get('a','https://site/1');assert.equal(first,second);await pause(5);
 assert.equal(await (await get('b','https://site/saved')).text(),'cached');gate.resolve(new Blob(['fresh']));await first;assert.equal(downloads,1);
});
test('timed-out source releases slot and retry works',async()=>{
 let count=0;const get=coverLoader({timeout:25,failedFor:10,load:async()=>null,save:()=>{},fetch:async()=>++count===1?new Promise(()=>{}):new Blob(['ok'])});
 await assert.rejects(get('a','https://site/1'),/超时/);await pause(15);assert.equal(await (await get('a','https://site/1')).text(),'ok');
});
test('LRU eviction does not revoke an image URL still held by a mounted disc',async()=>{
 const get=coverLoader({keep:1,load:async()=>null,save:()=>{},fetch:async(s,u)=>new Blob([u])});const url=URL.createObjectURL(await get('a','https://site/1'));
 await get('b','https://site/2');assert.equal(await (await fetch(url)).text(),'https://site/1');URL.revokeObjectURL(url);
});
test('fast alternate cover wins without waiting for slow primary',async()=>{
 const t=Date.now();const out=await firstCover(['slow','fast'],async c=>{if(c==='slow')return new Promise(()=>{});return new Blob(['fast']);},{stagger:15});assert.equal(await out.text(),'fast');assert.ok(Date.now()-t<100);
});
test('alternate candidates remain bounded and all failures settle',async()=>{
 let running=0,peak=0;await assert.rejects(firstCover([1,2,3,4],async()=>{running++;peak=Math.max(peak,running);await pause(15);running--;throw Error('bad');},{stagger:2}));assert.ok(peak<=2);
});
test('scrolling a queued cover into view wakes free slots immediately',async()=>{
 const started=[],gates=new Map();let near=false;const get=coverLoader({max:3,load:async()=>null,save:()=>{},fetch:async(s,u)=>{started.push(u);const gate=deferred();gates.set(u,gate);return gate.promise;}});
 const bg=get('a','https://slow/1',()=>false);const front=get('b','https://fast/2',()=>near);await pause(5);assert.equal(started.length,1);near=true;get.refresh();await pause(5);assert.equal(started.length,2);for(const g of gates.values())g.resolve(new Blob(['ok']));await Promise.all([bg,front]);
});
test('off-screen covers use several slots, not one',async()=>{
 const started=[],gates=[];const get=coverLoader({max:8,perHost:4,low:3,load:async()=>null,save:()=>{},fetch:async(s,u)=>{started.push(u);const g=deferred();gates.push(g);return g.promise;}});
 const all=[1,2,3,4,5].map(i=>get('s',`https://site/${i}`,()=>false));await pause(5);assert.equal(started.length,3);
 for(const g of gates)g.resolve(new Blob(['ok']));await pause(5);for(const g of gates)g.resolve(new Blob(['ok']));await Promise.all(all);assert.equal(started.length,5);
});
test('alternate source waits until the queued primary actually starts',async()=>{
 const started=[],gates=new Map();const get=coverLoader({max:1,load:async()=>null,save:()=>{},fetch:async(s,u)=>{started.push(u);const g=deferred();gates.set(u,g);return g.promise;}});
 const busy=get('x','https://busy/1');await pause(5);
 const out=firstCover(['https://a/1','https://b/1'],(u,hooks)=>get('s',u,()=>true,hooks),{stagger:10});await pause(40);
 assert.deepEqual(started,['https://busy/1']);   // 首选还在排队：不该多塞一个备用源进来
 gates.get('https://busy/1').resolve(new Blob(['x']));await busy;await pause(5);assert.deepEqual(started,['https://busy/1','https://a/1']);
 gates.get('https://a/1').resolve(new Blob(['a']));assert.equal(await (await out).text(),'a');
});

const candidate = id => ({ sourceId: id, cover: 'https://covers.fixture/' + id });
const keyOf = c => c.sourceId + '|' + c.cover;

test('get.first reuses a warm alternate before any disk read or download', async () => {
  const reads = [], downloads = [];
  const get = coverLoader({
    load: key => { reads.push(key); return null; }, save: () => {},
    fetch: async id => { downloads.push(id); return new Blob([id]); },
  });
  const warm = candidate('warm');
  const blob = await get.first([warm]);
  reads.length = downloads.length = 0;
  const result = await get.first([candidate('a'), candidate('b'), candidate('c'), warm]);
  assert.equal(result, blob);
  assert.deepEqual(reads, []);
  assert.deepEqual(downloads, []);
});

test('get.first shares bounded disk probes and finds an alternate without network', async () => {
  const choices = ['missing', 'saved', 'third', 'fourth'].map(candidate);
  const saved = new Blob(['on disk']), reads = [], downloads = [];
  const get = coverLoader({
    load: key => { reads.push(key); return key === keyOf(choices[1]) ? saved : null; },
    save: () => {}, fetch: async id => { downloads.push(id); return new Blob([id]); },
  });
  const [a, b] = await Promise.all([get.first(choices), get.first(choices)]);
  assert.equal(a, saved);
  assert.equal(b, saved);
  assert.deepEqual(reads, choices.slice(0, 3).map(keyOf));
  assert.deepEqual(downloads, []);
});

test('one render batch starts focused art first, then visible books in catalog order', async () => {
  const starts = [];
  const get = coverLoader({
    max: 1, load: () => null, save: () => {},
    fetch: async id => { starts.push(id); return new Blob([id]); },
  });
  const enqueue = (id, level, order) => get.first([candidate(id)], () => level, { order });
  await Promise.all([
    enqueue('offscreen', 0, 0), enqueue('column-1-row-2', 1, 4),
    enqueue('column-2-row-1', 1, 1), enqueue('focused', 2, 10),
  ]);
  assert.deepEqual(starts, ['focused', 'column-2-row-1', 'column-1-row-2', 'offscreen']);
});

test('leaving one shared subscriber removes its priority but preserves the other download', async () => {
  const starts = [], queued = deferred();
  const get = coverLoader({
    max: 1, load: () => null, save: () => {},
    fetch: async id => { starts.push(id); return new Blob([id]); },
  });
  let focused = true;
  const a = get('shared', 'https://covers.fixture/shared', () => 2, { wanted: () => focused, queued: queued.resolve });
  const b = get('shared', 'https://covers.fixture/shared', () => 0);
  const visible = get('visible', 'https://covers.fixture/visible');
  await queued.promise;
  focused = false;
  await Promise.all([a, b, visible]);
  assert.deepEqual(starts, ['visible', 'shared']);
  assert.equal(await (await b).text(), 'shared');
});

test('all subscribers leaving the queue skips network and permits immediate retry', async () => {
  const queued = deferred(), starts = [];
  const get = coverLoader({
    load: () => null, save: () => {}, failedFor: 60000,
    fetch: async id => { starts.push(id); return new Blob([id]); },
  });
  let mounted = true;
  const request = onQueued => get('book', 'https://covers.fixture/book', () => true,
    { wanted: () => mounted, queued: onQueued });
  const a = request(queued.resolve), b = request();
  await queued.promise;
  mounted = false;
  await Promise.all([a, b].map(p => assert.rejects(p, { name: 'AbortError' })));
  assert.deepEqual(starts, []);
  mounted = true;
  assert.equal(await (await request()).text(), 'book');
  assert.deepEqual(starts, ['book']);
});

test('a queued hedge never downloads after the primary wins', { timeout: 3000 }, async () => {
  const primary = deferred(), backupQueued = deferred(), starts = [];
  const get = coverLoader({
    max: 1, load: () => null, save: () => {},
    fetch: async id => { starts.push(id); return id === 'primary' ? primary.promise : new Blob([id]); },
  });
  let backup;
  const winner = firstCover(['primary', 'backup'], (id, hooks) => {
    const task = get(id, candidate(id).cover, () => true, {
      ...hooks,
      queued() { hooks.queued(); if (id === 'backup') backupQueued.resolve(); },
    });
    if (id === 'backup') backup = task;
    return task;
  }, { stagger: 1 });
  await backupQueued.promise;
  primary.resolve(new Blob(['first']));
  assert.equal(await (await winner).text(), 'first');
  await assert.rejects(backup, { name: 'AbortError' });
  assert.deepEqual(starts, ['primary']);
});

test('only visible images can use the extra host slots, while another host stays responsive', async () => {
  const gate = deferred(), ready = deferred(), started = [];
  const get = coverLoader({
    max: 4, perHost: 1, visiblePerHost: 2, low: 2, load: () => null, save() {},
    fetch: async id => {
      started.push(id);
      if (started.length === 3) ready.resolve();
      return gate.promise;
    },
  });
  const requests = [
    get('bg', 'https://a.fixture/1', () => 0),
    get('near', 'https://a.fixture/2', () => 1),
    get('screen', 'https://a.fixture/3', () => 2),
    get('focused', 'https://a.fixture/4', () => 3),
    get('third', 'https://a.fixture/5', () => 2),
    get('other', 'https://b.fixture/6', () => 0),
  ];
  await ready.promise;
  assert.deepEqual(started, ['focused', 'screen', 'other']);
  gate.resolve(new Blob(['ok']));
  await Promise.all(requests);
  assert.equal(started.length, 6);
});

test('failed persistence does not strand a downloaded image or its queued sibling', async () => {
  const get = coverLoader({
    max: 1, load: () => null, save: () => { throw Error('disk'); }, fetch: async id => new Blob([id]),
  });
  const images = await Promise.all(['a', 'b'].map(id => get.first([candidate(id)])));
  assert.deepEqual(await Promise.all(images.map(blob => blob.text())), ['a', 'b']);
});

test('bad cached alternate is dropped and the preferred source recovers immediately', async () => {
  const a = candidate('a'), b = candidate('b'), c = candidate('c');
  const corrupt = new Blob(['truncated']), good = new Blob(['good']);
  const disk = new Map([[keyOf(b), corrupt], [keyOf(c), good]]);
  const downloads = [], deleted = [];
  const get = coverLoader({
    load: key => disk.get(key), save: (key, blob) => disk.set(key, blob),
    remove: key => { deleted.push(key); disk.delete(key); },
    fetch: async id => { downloads.push(id); return good; },
  });
  let discard;
  assert.equal(await get.first([a, b], undefined, { onSelected: fn => { discard = fn; } }), corrupt);
  assert.deepEqual(downloads, []);
  discard();
  assert.equal(await get.first([a, b]), good);
  assert.deepEqual(deleted, [keyOf(b)]);
  assert.equal(disk.get(keyOf(c)), good);
  assert.deepEqual(downloads, ['a']);
});

test('a broken primary yields to a valid alternative, even when storage cannot delete the bad entry', async () => {
  const a = candidate('a'), b = candidate('b');
  const bad = new Blob(['invalid']), good = new Blob(['ok']), downloads = [];
  const get = coverLoader({
    load: key => key === keyOf(a) ? bad : null, save: () => {}, remove: () => { throw Error('read-only'); },
    fetch: async id => { downloads.push(id); return id === 'b' ? good : bad; },
  });
  let discard;
  assert.equal(await get.first([a, b], undefined, { onSelected: fn => { discard = fn; } }), bad);
  discard();
  assert.equal(await get.first([a, b]), good);
  assert.deepEqual(downloads, ['b']);
});

test('single-source retry orders delayed writes and ignores a late second error for the old Blob', async () => {
  const bad = new Blob(['truncated']), good = new Blob(['correct']), gate = deferred(), done = deferred();
  const ops = [], errors = [];
  let downloads = 0;
  const get = coverLoader({
    load: () => null, save: async (_, blob) => {
      if (blob === bad) await gate.promise;
      ops.push(await blob.text());
      if (blob === good) done.resolve();
    },
    remove: () => ops.push('discard'),
    fetch: async () => ++downloads === 1 ? bad : good,
  });
  const image = () => get.first([candidate('one')], undefined, { onSelected: fn => errors.push(fn) });
  assert.equal(await image(), bad);
  assert.equal(await image(), bad);
  errors[0]();
  assert.equal(await image(), good);
  errors[1]();
  assert.equal(await image(), good);
  assert.equal(downloads, 2);
  gate.resolve();
  await done.promise;
  assert.deepEqual(ops, ['truncated', 'discard', 'correct']);
});
