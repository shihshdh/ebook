// Offline integration: real useCover → comicCover → coverLoader. No source or HTTP access.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';

const calls = [];
const failed = new Map();
const noop = () => '';
globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
globalThis.localStorage = { getItem: noop, setItem: noop };
let current;
globalThis.coverFixture = {
  useState: initial => current.state(initial),
  useEffect: (cb, deps) => current.effect(cb, deps),
  useRef: value => current.ref(value),
  useCatalogBook: noop, curatedCover: noop, jacketNow: noop,
  loadCover: async () => null, saveCover: noop, removeCover: noop,
  withSource: (source, run) => run(source),
  fetchImage: async (source, url) => {
    calls.push({ source, url, at: Date.now() });
    if (failed.has(source)) throw Error(failed.get(source));
    return new Blob(['cover']);
  },
};
const mocks = {
  react: 'useState useEffect useRef',
  'idb.js': 'idbGet idbSet idbDel',
  'native.js': 'isIOS mobileUI nativeRequest',
  'net.js': 'raceImage',
  'library.js': 'useCatalogBook',
  'curated-covers.js': 'curatedCover',
  'jacket-art.js': 'cleanTitle',
  'jacket.js': 'jacketNow jacketReady requestJacket',
  'sources.js': 'listComicSources withSource',
  'images.js': 'fetchImage fetchImageDirect',
  'source-metrics.js': 'measureSource sourcePriority',
  'translate.js': 'localizeComics localizeDetails bestLanguage',
  'cover-cache.js': 'loadCover saveCover removeCover loadDetails saveDetails',
};
registerHooks({ resolve(name, context, next) {
  if (/\/src\/(comic\/library|lib\/covers)\.js$/.test(context.parentURL) && name !== '../comic/library.js') {
    const keys = mocks[name.split('/').at(-1)];
    if (keys) return { shortCircuit: true, url: 'data:text/javascript,export const {' + keys.split(' ').join(',') + '} = globalThis.coverFixture' };
  }
  return next(name, context);
} });
const { useCover, prioritizeVisibleCovers } = await import('../src/lib/covers.js');
const { coverURL, coversBlocked, unblockCovers } = await import('../src/comic/library.js');

// Tiny hook host. Mount a persistent card, render queued state updates and run effect cleanups.
function mount(t, source) {
  const book = { id: source, source: 'comic', comics: [{ sourceId: source, cover: 'https://cover.fixture/' + source }] };
  const hooks = [];
  let cursor, effects, level = 2, mounted = true, dirty = true, card;
  const host = {
    ref(value) { return hooks[cursor++] ??= { current: value }; },
    state(initial) {
      const h = host.ref(null);
      if (!h.init) { h.init = true; h.current = typeof initial === 'function' ? initial() : initial; }
      return [h.current, value => {
        const next = typeof value === 'function' ? value(h.current) : value;
        if (!Object.is(h.current, next)) { h.current = next; dirty = true; }
      }];
    },
    effect(cb, deps) {
      const h = host.ref(null);
      if (!deps || !h.deps || deps.some((v,i) => !Object.is(h.deps[i],v))) {
        h.deps = deps;
        effects.push(() => { h.cleanup?.(); h.cleanup = cb(); });
      }
    },
  };
  function render() {
    if (!mounted || !dirty) return;
    current = host;
    dirty = false;
    cursor = 0;
    effects = [];
    card = useCover(book, true, () => level);
    for (const run of effects) run();
  }
  function unmount() {
    if (!mounted) return;
    mounted = false;
    for (const h of hooks) h.cleanup?.();
  }
  t.after(unmount);
  return {
    render, unmount,
    view(value) { level = value; prioritizeVisibleCovers(); },
    get real() { return card.real; },
    get count() { return calls.filter(call => call.source === source).length; },
  };
}
function clock(t, ...cards) {
  t.mock.timers.enable({ apis: ['Date','setTimeout'], now: 1_800_000_000_000 });
  return async ms => {
    for (let elapsed = 0; elapsed <= ms; elapsed += 100) {
      for (const card of cards) card.render();
      await new Promise(resolve => setImmediate(resolve));
      t.mock.timers.tick(elapsed ? 100 : 0);
    }
    await new Promise(resolve => setImmediate(resolve));
    for (const card of cards) card.render();
  };
}

test('a scrolled-away card pauses retry until visible again', async t => {
  failed.set('scroll','timeout');
  const card = mount(t,'scroll'), advance = clock(t,card);
  await advance(500);
  assert.equal(card.count,1);
  card.view(0);
  await advance(70000);
  assert.equal(card.count,1);
  failed.delete('scroll');
  card.view(2);
  await advance(1000);
  assert.equal(card.count,2);
  assert(card.real);
});

test('after retries run out, re-entry recovers the cover without refreshing the list', async t => {
  failed.set('retry','timeout');
  const card = mount(t,'retry'), advance = clock(t,card);
  await advance(70000);
  assert.equal(card.count,6);
  failed.delete('retry');
  card.view(0);
  card.view(2);
  await advance(1000);
  assert.equal(card.count,7);
  assert(card.real);
});

test('missing files cannot block an entire source', async () => {
  for (const code of [404,410]) {
    const source = 'http'+code;
    failed.set(source,'图片 HTTP '+code);
    for(let i=0;i<4;i++) await assert.rejects(coverURL(source,'https://cover.fixture/missing'+i));
    failed.delete(source);
    assert.equal(coversBlocked(source),false);
    URL.revokeObjectURL(await coverURL(source,'https://cover.fixture/valid'));
  }
});

test('manual retry clears only that source’s cooldown', async t => {
  failed.set('manual','timeout');
  failed.set('other','timeout');
  const card = mount(t,'manual'), other = mount(t,'other'), advance = clock(t,card,other);
  await advance(500);
  failed.delete('manual');
  failed.delete('other');
  unblockCovers('manual');
  await advance(500);
  assert.equal(other.count,1);
  assert.equal(card.count,2);
  assert(card.real);
});

test('going online wakes only failed visible cards, not successes or unmounted cards', async t => {
  const names = ['online','outside','unmounted'];
  for (const name of names) failed.set(name,'timeout');
  const [visible, outside, unmounted, loaded] = [...names,'loaded'].map(name => mount(t,name));
  const advance = clock(t,visible,outside,unmounted,loaded);
  await advance(500);
  unmounted.unmount();
  outside.view(1);
  await advance(70000);
  assert(loaded.real);
  assert.equal(visible.count,6);
  assert.equal(outside.count,1);
  for (const name of names) failed.delete(name);
  window.dispatchEvent(new Event('online'));
  window.dispatchEvent(new Event('online'));
  await advance(1000);
  assert(visible.real);
  assert.equal(visible.count,7);
  assert.equal(loaded.count,1);
  assert.equal(outside.count,1);
  assert.equal(unmounted.count,1);
});

test('source-wide access denial still triggers protection', async () => {
  const source = 'forbidden';
  failed.set(source,'图片 HTTP 403');
  for (let i=0;i<3;i++) await assert.rejects(coverURL(source,'https://cover.fixture/denied'+i));
  assert.equal(coversBlocked(source),true);
});

test('a dropped connection gets one early visible retry, without hammering a denied host', async t => {
  const names=['drop','reset','lost','busy','gone','denied','offline-card'];
  ['network','ECONNRESET','The network connection was lost.','图片 HTTP 429','图片 HTTP 404','图片 HTTP 403','socket hang up']
    .forEach((error,i)=>failed.set(names[i],error));
  const cards=names.map(s=>mount(t,s)), advance=clock(t,...cards);
  const [drop,reset,lost,busy,gone,denied,outside]=cards;
  outside.view(0);
  await advance(500);
  assert(cards.every(c=>c.count===1));
  failed.delete('drop');
  await advance(1000);
  assert(drop.real);
  assert.deepEqual([drop.count,reset.count,lost.count],[2,2,2]);
  assert.deepEqual([busy.count,gone.count,denied.count,outside.count],[1,1,1,1]);
  await advance(1600);
  assert.equal(reset.count,2);
  assert.equal(lost.count,2);
});

test('a quick scroll out and back respects the cooldown and does not strand the cover', async t => {
  failed.set('bounce','timeout');
  const card = mount(t,'bounce'), advance = clock(t,card);
  await advance(500);
  failed.delete('bounce');
  for (let i=0;i<3;i++) { card.view(0); card.view(2); }
  await advance(4000);
  const attempts = calls.filter(call => call.source === 'bounce');
  assert.equal(attempts.length,2);
  assert(attempts[1].at - attempts[0].at >= 3000);
  assert(card.real);
});
