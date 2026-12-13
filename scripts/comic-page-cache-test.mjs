import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recentPages } from '../src/comic/recent-pages.js';
import { nativePageSlots } from '../src/comic/native-page-slots.js';

test('reverse cache caps bytes, count and original lifetime even on hits', () => {
  let now = 0;
  const pages = recentPages({limit: 2, maxBytes: 4, ttl: 5, now: () => now});
  const small = new Blob(['a']), big = new Blob(['1234']);
  pages.put('a',small);
  pages.put('b',small);
  assert.equal(pages.get('a'),small);
  pages.put('c',small);
  assert.equal(pages.get('b'),undefined);
  now=4;
  assert.equal(pages.get('a'),small);
  now=5;
  assert.equal(pages.get('a'),undefined);
  pages.put('d',big);
  assert.equal(pages.get('c'),undefined);
  assert.equal(pages.get('d'),big);
  pages.put('d',new Blob(['12345']));
  assert.equal(pages.get('d'),undefined);
  pages.put('y',small);
  pages.clear();
  assert.equal(pages.get('y'),undefined);
});

test('native slots survive JS cancellation and skip queued requests which were abandoned', async () => {
  const run = nativePageSlots(1);
  const active = new AbortController(), queued = new AbortController();
  const events = [];
  const {promise,resolve} = Promise.withResolvers();
  const old = run(()=>{ events.push('old'); return promise; },active.signal);
  await Promise.resolve();
  active.abort();
  const skip = run(()=>events.push('never'),queued.signal);
  const ahead = run(()=>events.push('ahead'));
  const visible = run(()=>events.push('visible'),undefined,true);
  queued.abort();
  await assert.rejects(skip,{name:'AbortError'});
  assert.deepEqual(events,['old']);
  resolve();
  await Promise.all([old,ahead,visible]);
  assert.deepEqual(events,['old','visible','ahead']);
  await assert.rejects(run(()=>{throw Error('offline');}), /offline/);
  assert.equal(await run(()=>42),42);
});
