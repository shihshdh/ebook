// node --test scripts/comic-cover-cache-test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

// Simulate only the requests and transaction completion events used by the cache.
// This reproduces Blob write failures offline, without claiming to run WebKit.
async function fixture(t, failure) {
  const records = new Map(), reads = [], writes = [];
  const db = {
    transaction(_name, mode) {
      const keys = [], pending = [];
      if (mode === 'readonly') reads.push(keys);
      const store = {
        get(key) {
          keys.push(key);
          const request = {};
          pending.push(() => { request.result = structuredClone(records.get(key)); });
          return request;
        },
        delete(key) { pending.push(() => records.delete(key)); },
        put(value, key) {
          writes.push({ key, isBlob: value.v instanceof Blob });
          if (failure && value.v instanceof Blob) {
            tx.error = new DOMException('Blob write rejected', failure);
          } else {
            pending.push(() => records.set(key, structuredClone(value)));
          }
        },
      };
      const tx = { objectStore: () => store };
      queueMicrotask(() => {
        if (tx.error) return tx.onabort();
        pending.forEach(run => run());
        tx.oncomplete();
      });
      return tx;
    },
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'indexedDB', previous);
    else delete globalThis.indexedDB;
  });
  globalThis.indexedDB = {
    open() {
      const request = { result: db };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
  // A fresh module per test resets both the database handle and the Blob support flag.
  const api = await import('../src/comic/cover-cache.js?' + encodeURIComponent(t.name));
  return { ...api, records, reads, writes };
}

const bytes = Uint8Array.of(0, 1, 127, 128, 254, 255);
const image = new Blob([bytes], { type: 'image/webp' });

test('Blob write rejection falls back to exact bytes and MIME for this and later covers', async t => {
  const { saveCover, loadCover, writes } = await fixture(t, 'DataCloneError');
  await saveCover('a', image);
  await saveCover('b', image);
  assert.deepEqual(writes, [
    { key: 'a', isBlob: true }, { key: 'a', isBlob: false }, { key: 'b', isBlob: false },
  ]);
  for (const key of ['a', 'b']) {
    const hit = await loadCover(key);
    assert.ok(hit instanceof Blob);
    assert.equal(hit.type, image.type);
    assert.deepEqual(new Uint8Array(await hit.arrayBuffer()), bytes);
  }
});

test('one transaction reads distinct keys, including legacy Blob records and misses', async t => {
  const { saveCover, loadCover, records, reads } = await fixture(t);
  records.set('legacy', { blob: new Blob(['old']), at: Date.now() });
  await saveCover('current', new Blob(['new']));
  const [old, current, miss, repeated] = await Promise.all(
    ['legacy', 'current', 'missing', 'legacy'].map(loadCover),
  );
  assert.deepEqual(reads, [['legacy', 'current', 'missing']]);
  assert.equal(await old.text(), 'old');
  assert.equal(await current.text(), 'new');
  assert.equal(miss, null);
  assert.equal(await repeated.text(), 'old');
});

test('covers over 600 KiB are skipped while the boundary is accepted', async t => {
  const { saveCover, writes } = await fixture(t);
  const full = new Blob([new Uint8Array(600 * 1024)]);
  await saveCover('oversize', new Blob([full, 'x']));
  await saveCover('limit', full);
  assert.deepEqual(writes, [{ key: 'limit', isBlob: true }]);
});

test('a full disk does not trigger a second write with the same bytes', async t => {
  const { saveCover, loadCover, writes } = await fixture(t, 'QuotaExceededError');
  await saveCover('quota', image);
  assert.deepEqual(writes, [{ key: 'quota', isBlob: true }]);
  assert.equal(await loadCover('quota'), null);
});

test('removing a corrupt cover keeps unrelated fallback byte records intact', async t => {
  const { saveCover, removeCover, loadCover } = await fixture(t, 'DataCloneError');
  await saveCover('bad', image);
  await saveCover('good', image);
  await removeCover('bad');
  assert.equal(await loadCover('bad'), null);
  assert.deepEqual(new Uint8Array(await (await loadCover('good')).arrayBuffer()), bytes);
});
