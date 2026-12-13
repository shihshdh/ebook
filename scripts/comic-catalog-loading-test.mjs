// node --experimental-vm-modules --test scripts/comic-catalog-loading-test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { requestBudget, transientComicError } from '../src/comic/request-budget.js';
import { measureSource, sourcePriority } from '../src/comic/source-metrics.js';
import { comicBook } from '../src/comic/book.js';
import bundle from '../src/comic/default-sources.js';
import { TOP_RATED, FAMOUS } from '../src/comic/famous.js';
import seed from '../src/comic/famous-seed.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
const source = (id, updatedAt = 1) => ({ id, key: id, name: id, version: '1', enabled: true, updatedAt });
const comic = (id, title = id) => ({ id, title });
const result = (comics, maxPage = 1) => ({ parts: [{ comics }], maxPage });
const seeded = (id, title) => ({ sourceId: id, sourceName: id, comic: comic(id + '-pick', title) });

async function setup({ cached, count = 2, call, famous = [], hits = {}, age = 0, sections = 1, enabled } = {}) {
  const sources = enabled || Array.from({ length: count }, (_, i) => source(['fast', 'slow'][i] || 'source' + i));
  let release;
  const gate = new Promise(r => { release = r; });
  const writes = [], timers = new Map(), calls = [];
  const context = vm.createContext({
    console, URL, Date, Map, Set, Promise, AbortController, queueMicrotask,
    // 只截获书单落盘的定时器，便于断言旧任务不能覆盖新缓存。
    setTimeout(fn, ms) {
      if (ms !== 700) return setTimeout(fn, ms);
      timers.set(fn, fn); return fn;
    },
    clearTimeout(handle) { if (!timers.delete(handle)) clearTimeout(handle); },
    localStorage: { getItem: () => null, setItem: () => {} }, window: { addEventListener: () => {} },
  });
  const stub = {
    './request-budget.js': { requestBudget, transientComicError }, './source-metrics.js': { measureSource, sourcePriority },
    react: { useSyncExternalStore: () => {}, useEffect: () => {} },
    './sources.js': {
      withSource: async (id, fn) => fn({
        meta: { explore: Array.from({ length: sections }, () => ({ type: 'multiPageComicList' })), search: false, searchOptions: [] },
        call: async (type, args, { signal, timeout }) => {
          calls.push({ id, type, args, signal, timeout });
          const data = await call?.({ id, type, args, gate, signal });
          return data || result([comic(id + '-' + args[1])], 3);
        },
      }),
    },
    './book.js': { comicBook }, './famous.js': { FAMOUS: [], TOP_RATED: famous },
    './famous-seed.js': { default: { at: Date.now() - age, hits } },
    '../lib/accounts.js': { acctKey: k => k },
    './translate.js': { localizeComics: async x => x, translateOn: () => true },
    './library.js': { chaptersOf: () => [], comicDetails: async () => ({}), coversBlocked: () => false },
    '../lib/calm.js': { calm: async () => {} }, '../lib/native.js': { mobileUI: true },
    '../lib/pool.js': { normTitle: s => s.trim().toLowerCase() },
    '../lib/idb.js': {
      idbGet: async (_, key) => typeof cached === 'function' ? cached(key) : cached ? { at: Date.now(), signature: 'fast:1:1|slow:1:1', books: [comic('cached')] } : null,
      idbSet: async (store, key, value) => writes.push({ store, key, ...value }),
    },
  };
  const module = new vm.SourceTextModule(readFileSync(new URL('../src/comic/catalog.js', import.meta.url), 'utf8'), { context });
  await module.link(async spec => {
    const values = stub[spec];
    assert(values, 'unexpected ' + spec);
    return new vm.SyntheticModule(Object.keys(values), function () {
      for (const [k, v] of Object.entries(values)) this.setExport(k, v);
    }, { context });
  });
  await module.evaluate();
  const api = module.namespace;
  api.setComicPaneShown(true);
  const entry = api.getComicList(sources, 'all');
  await tick();
  return { api, sources, entry, release, calls, writes, flush: () => timers.forEach(fn => fn()) };
}

test('cached book list appears before slow sources; pagination works before final source', async () => {
  const { entry, release } = await setup({ cached: true, call: async ({ id, gate }) => { if (id === 'slow') await gate; } });
  assert(entry.books.some(b => b.id === 'cached'));
  assert(entry.books.some(b => b.title === 'fast-1'));
  assert.equal(entry.done, false);
  await entry.more();
  assert(entry.books.some(b => b.title === 'fast-2'));
  release(); await tick();
  assert.equal(entry.done, true);
  assert(!entry.books.some(b => b.id === 'cached'));
});

test('pagination publishes a fast source without waiting for a slower one', async () => {
  const { entry, release } = await setup({ call: async ({ id, args, gate }) => { if (id === 'slow' && args[1] > 1) await gate; } });
  assert.equal(entry.done, true);
  const pending = entry.more();
  await tick();
  assert(entry.books.some(b => b.title === 'fast-2'));
  assert(!entry.books.some(b => b.title === 'slow-2'));
  release(); await pending;
  assert(entry.books.some(b => b.title === 'slow-2'));
});

test('six independent source requests start concurrently instead of waiting behind a slow source', async () => {
  const { entry, release, calls } = await setup({ count: 8, call: async ({ gate }) => gate });
  assert.equal(calls.length, 6);
  assert.equal(entry.books.length, 0);
  release(); await tick();
  assert.equal(calls.length, 8);
  assert.equal(entry.done, true);
});

test('source switch, reinstall and deletion invalidate lists, requests and delayed writes', async () => {
  const { api, sources, entry, release, calls, flush, writes } = await setup({
    call: async ({ id, gate }) => { if (id === 'slow') await gate; },
  });
  assert.equal(entry, api.getComicList([...sources].reverse(), 'all'));
  const next = api.getComicList([source('added')], 'all');
  assert(calls.find(c => c.id === 'slow').signal.aborted);
  release(); await tick();
  assert.equal(next.books.length, 1);
  assert.equal(next.books[0].title, 'added-1');
  const upgraded = api.getComicList([source('added', 2)], 'all');
  assert.notEqual(upgraded, next);
  await tick(); flush();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].signature, 'added:1:2');
  assert.equal(api.getComicList([], 'all').books.length, 0);
  assert.equal(calls.length, 4);
});

test('an enabled alternate supersedes a disabled primary everywhere; disabled alternatives are omitted', async () => {
  const title = '推荐';
  const { api, entry, sources, calls } = await setup({
    famous: [{ title, world: 'fantasy' }],
    hits: { [title]: { sig: '4||', ...seeded('deleted', title), alts: [seeded('slow', title), seeded('disabled', title), seeded('fast', title)] } },
  });
  const view = api.useComicCatalog(sources, 'all', [{ id: 'fantasy' }]);
  assert.equal(view.top[0], entry.books[0]);
  assert.equal(view.collage.fantasy[0], entry.books[0]);
  assert.deepEqual(Array.from(entry.books[0].comics, c => c.sourceId), ['slow', 'fast']);
  const enabled = [sources[0]];
  const next = api.getComicList(enabled, 'all');
  await tick();
  assert.deepEqual(Array.from(next.books[0].comics, c => c.sourceId), ['fast']);
  assert.equal(calls.length, 3);
});

test('later pages retain additional sources and do not duplicate earlier cards', async () => {
  const { entry } = await setup({ call: ({ id, args: [, page] }) => {
    const title = id === 'fast' ? ['A', 'B', 'C'][page - 1] : ['D', 'a', 'B'][page - 1];
    return result([comic(id + page, title)], 3);
  } });
  const original = entry.books.find(b => b.title === 'A');
  await entry.more();
  await entry.more();
  assert.deepEqual(Array.from(entry.books, b => b.title).sort(), ['A', 'B', 'C', 'D']);
  for (const title of ['A', 'B']) assert.deepEqual(Array.from(entry.books.find(b => b.title === title).comics, c => c.sourceId), ['fast', 'slow']);
  assert.equal(original.comics.length, 1);
  assert(entry.exhausted);
});

test('failed page preserves cursor; manual retry does not refetch successful sources', async () => {
  let fail = true;
  const { entry, calls } = await setup({ call: ({ id, args: [, page] }) => {
    if (id === 'slow' && page === 2 && fail) throw new Error('offline');
    return result([comic(id + page)], 2);
  } });
  await entry.more();
  assert.equal(entry.failed, 1);
  assert.equal(entry.loadingMore, false);
  assert.equal(entry.exhausted, false);
  assert.equal(entry.books.length, 3);
  await entry.more();
  assert.equal(calls.length, 4);
  fail = false;
  await entry.retry();
  assert.equal(entry.books.length, 4);
  assert.equal(entry.failed, 0);
  assert.equal(calls.at(-1).args[1], 2);
  assert.equal(calls.length, 5);
  assert(entry.exhausted);
});

test('initial failures keep the last usable cache; retry replaces the recovered list', async () => {
  let offline = true;
  const { entry, flush, writes } = await setup({ cached: true, call: () => { if (offline) throw new Error('offline'); } });
  assert(entry.done && entry.cached && !entry.exhausted);
  assert.equal(entry.failed, 2);
  flush();
  assert.equal(writes.length, 0);
  offline = false;
  await entry.retry();
  assert.equal(entry.books.length, 2);
  assert.equal(entry.failed, 0);
  assert.equal(entry.cached, false);
});

test('a source repeating the first page does not loop or hide its next section', async () => {
  const { entry, calls } = await setup({ count: 1, sections: 2, call: ({ args: [index] }) => result([comic('section' + index)], 0) });
  await entry.more();
  assert(entry.paused && entry.canLoadMore);
  await entry.more();
  assert.equal(entry.books.length, 2);
  await entry.more();
  assert(entry.exhausted);
  assert.equal(calls.length, 4);
});

test('finite duplicate page pauses automated scrolling and leaves later pages reachable', async () => {
  const { entry } = await setup({ count: 1, call: ({ args: [, page] }) => result([comic(page === 3 ? 'new' : 'old')], 3) });
  await entry.more();
  assert(entry.paused && !entry.exhausted);
  await entry.more();
  assert.equal(entry.books.length, 2);
  assert(entry.exhausted);
});

test('bundled picks use enabled alternatives, within the 120-day seed lifetime only', async () => {
  const enabled = bundle.sources.filter(s => s.enabled).map(s => source(bundle.repo + ':' + s.fileName.replace(/\.js$/, '')));
  const ids = new Set(enabled.map(s => s.id));
  const hits = Object.values(seed.hits);
  const primary = hits.filter(h => ids.has(h.sourceId));
  const usable = hits.filter(h => [h, ...h.alts].some(c => ids.has(c.sourceId)));
  assert(usable.length > primary.length);
  const famous = [...TOP_RATED, ...FAMOUS].filter(f => usable.includes(seed.hits[f.title]));
  const { entry } = await setup({ enabled, famous, hits: seed.hits, age: 119 * 864e5 });
  assert.equal(entry.recommended.size, usable.length);
  for (const book of entry.recommended.values()) {
    assert(book.comics.length && book.comics.every(c => ids.has(c.sourceId)));
  }
  const expired = await setup({ count: 1, famous: [{ title: 'old' }], hits: { old: { sig: '4||', ...seeded('fast', 'old') } }, age: 121 * 864e5 });
  assert.equal(expired.entry.recommended.size, 0);
  expired.api.forgetComicLists();
});

test('a failed category lookup can be retried; absent categories count as empty, not failed', async () => {
  let offline = true;
  const { api, sources } = await setup({ call: ({ id, type, args }) => {
    if (type === 'categories') {
      if (id === 'slow') return [];
      if (offline) throw new Error('offline');
      return [{ label: '奇幻', category: 'fantasy' }];
    }
    if (type === 'category') return { comics: [comic(args[0])], maxPage: 1 };
  } });
  const list = api.getComicList(sources, 'fantasy');
  await tick();
  assert.equal(list.failed, 1);
  assert.equal(list.exhausted, false);
  offline = false;
  await list.retry();
  assert.equal(list.books[0].title, 'fantasy');
  assert.equal(list.failed, 0);
  assert.equal(list.exhausted, true);
});

test('cold restore reuses complete lists, recommendation order and cursors without a network request', async () => {
  const title = '推荐';
  const options = { famous: [{ title, world: 'fantasy' }], hits: { [title]: { sig: '4||', ...seeded('fast', title) } } };
  const first = await setup(options);
  await first.entry.more();
  first.flush();
  const snapshot = first.writes.at(-1);
  const second = await setup({ ...options, enabled: [...first.sources].reverse(), cached: () => snapshot });
  assert(second.entry.done && second.entry.canLoadMore);
  assert.equal(second.entry.recommended.get(title), second.entry.books[0]);
  assert.deepEqual(Array.from(second.entry.books, b => b.id), Array.from(first.entry.books, b => b.id));
  assert.equal(second.api.getComicList(first.sources, 'all'), second.entry);
  assert.equal(second.calls.length, 0);
  second.flush();
  assert.equal(second.writes.length, 0);
  await second.entry.more();
  assert.deepEqual(second.calls.map(c => c.args[1]), [3, 3]);
  assert(second.entry.exhausted);
  second.flush();
  assert.equal(second.writes.at(-1).at, snapshot.at);
});

test('world and all keep separate snapshots, explicit refresh only replaces the selected list', async () => {
  const call = ({ id, type, args }) => {
    if (type === 'categories') return [{ label: '奇幻', category: 'fantasy' }];
    if (type === 'category') return { comics: [comic(id + '-fantasy-' + args[2])], maxPage: 2 };
  };
  const first = await setup({ call });
  first.api.getComicList(first.sources, 'fantasy');
  await tick(); first.flush();
  const second = await setup({ call, cached: key => first.writes.find(w => w.key === key) });
  const world = second.api.getComicList(second.sources, 'fantasy');
  await tick();
  assert(world.books.every(b => b.title.includes('fantasy')));
  assert.equal(second.calls.length, 0);
  await world.more();
  assert.deepEqual(second.calls.filter(c => c.type === 'category').map(c => c.args[2]), [2, 2]);
  world.refresh();
  world.refresh();
  const replacement = second.api.getComicList(second.sources, 'fantasy');
  assert.equal(replacement.books.length, 4);
  await tick();
  assert.equal(replacement.books.length, 2);
  assert.equal(second.api.getComicList(second.sources, 'all'), second.entry);
  assert.deepEqual(second.calls.filter(c => c.type === 'category').map(c => c.args[2]), [2, 2, 1, 1]);
});

test('stale disk entries stay visible while refreshing; changes to sources or translation invalidate them', async () => {
  const first = await setup();
  first.flush();
  const saved = first.writes.at(-1);
  const delayed = cached => setup({ cached: () => cached, call: ({ gate }) => gate });
  for (const [patch, visible] of [
    [{ at: Date.now() - 16 * 60000 }, true], [{ at: Date.now() - 864e5 }, false],
    [{ signature: 'changed' }, false], [{ translated: false }, false],
  ]) {
    const next = await delayed({ ...saved, ...patch });
    assert.equal(next.calls.length, 2);
    assert.equal(next.entry.books.length, visible ? 2 : 0);
    next.release(); await tick();
    assert.equal(next.entry.done, true);
  }
});

test('a restored list retries only the failed source, and oversized lists never skip omitted books', async () => {
  const first = await setup({ call: ({ id }) => { if (id === 'slow') throw Error('offline'); } });
  first.flush();
  const second = await setup({ cached: () => first.writes[0] });
  assert.equal(second.entry.failed, 1);
  assert.deepEqual([...second.entry.failedNames], ['slow']);
  assert.equal(first.calls[0].timeout, 15000);
  await second.entry.retry();
  assert.equal(second.calls[0].timeout, 22000);
  assert.equal(second.entry.failedNames.length, 0);
  assert.deepEqual(second.calls.map(c => c.id), ['slow']);
  assert.equal(second.entry.books.length, 2);
  const large = { count: 1, call: () => result(Array.from({ length: 810 }, (_, i) => comic(String(i)))) };
  const full = await setup(large);
  full.flush();
  const resumed = await setup({ ...large, cached: () => full.writes[0] });
  assert.equal(resumed.entry.books.length, 800);
  assert(resumed.entry.paused && resumed.entry.canLoadMore);
  assert.equal(resumed.calls.length, 0);
  await resumed.entry.more();
  assert.equal(resumed.entry.books.length, 810);
  assert.equal(resumed.entry.exhausted, true);
});

test('returning to an expired first page refreshes once, without collapsing a paged wall', async () => {
  const { api, sources, entry, calls } = await setup();
  entry.fetchedAt -= 16 * 60000;
  const next = api.getComicList(sources, 'all');
  assert.notEqual(entry, next);
  assert.equal(next.books.length, 2);
  assert.equal(api.getComicList(sources, 'all'), next);
  await tick();
  assert.equal(calls.length, 4);
  await next.more();
  next.fetchedAt -= 16 * 60000;
  assert.equal(api.getComicList(sources, 'all'), next);
  assert.equal(next.books.length, 4);
  assert.equal(calls.length, 6);
});
