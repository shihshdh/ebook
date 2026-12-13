// 探索页「漫画」标签的书单。不分源：所有打开的漫画源混在一起，界面上不出现源的名字（详情里才看得到）。
//
//   名作：最前面先放高分神作（血之辙、再见绘梨……）和大家都听过的那几十部（东京喰种、咒术回战……），见 famous.js；
//         按书名到打开的源里搜，哪个源有用哪个
//   全部：名作，然后是各源探索页（推荐、热门、最新……）的第一页，各源轮流交错排（不让一个源刷屏），同名的合成一条（同搜索池）
//   世界：这个世界的名作，然后奇幻 / 校园 / 科幻 / 恋爱 / 悬疑（和轻小说同一套 WORLDS）——在每个源的分类里找名字对得上的那个
//         （奇幻 ← 奇幻、魔幻、玄幻、异世界……），各取第一页，同样交错合并
//   这次运行里记着：切世界、来回切标签不重拉
import { useEffect, useSyncExternalStore } from 'react';
import { withSource } from './sources.js';
import { comicBook } from './book.js';
import { FAMOUS, TOP_RATED } from './famous.js';
import SEED from './famous-seed.js';
import { acctKey } from '../lib/accounts.js';
import { localizeComics, translateOn } from './translate.js';
import { chaptersOf, comicDetails, coversBlocked } from './library.js';
import { calm } from '../lib/calm.js';
import { mobileUI } from '../lib/native.js';
import { requestBudget, transientComicError } from './request-budget.js';
import { measureSource, sourcePriority } from './source-metrics.js';
import { idbGet, idbSet } from '../lib/idb.js';
import { normTitle } from '../lib/pool.js';

// 世界 → 分类名里出现这些就算（繁简、日文、英文的写法都有）
const WORLD_WORDS = {
  fantasy: /奇幻|魔幻|玄幻|异世界|異世界|魔法|仙侠|仙俠|fantasy/i,
  campus: /校园|校園|学园|學園|青春|school/i,
  scifi: /科幻|机战|機戰|机甲|機甲|sci-?fi|mecha/i,
  romance: /恋爱|戀愛|爱情|愛情|纯爱|純愛|romance/i,
  mystery: /悬疑|懸疑|推理|侦探|偵探|惊悚|驚悚|mystery|thriller/i,
};
const TIMEOUT = 15000;

function limiter(max) {
  let running = 0;
  const queue = [];
  const next = () => { while (running < max && queue.length) { const { job, resolve, reject } = queue.shift(); running++; job().then(resolve, reject).finally(() => { running--; next(); }); } };
  return (job) => new Promise((resolve, reject) => { queue.push({ job, resolve, reject }); next(); });
}
const pool4 = limiter(mobileUI ? 6 : 8);   // Concurrent independent sources; fast sources start first.
// 漫画那半看不见（切到轻小说、探索页不在前台）时，书单和名作查找先停着，显示出来再接着（ComicExplore 报给这里）。
// 不然切到轻小说滑书墙、去首页书架，漫画源还在后台拉书单、解析网页，挤的是同一个主线程
let paneShown = false;
const paneWaiters = [];
export function setComicPaneShown(v) { paneShown = v; if (v) paneWaiters.splice(0).forEach(fn => fn()); }
const whenShown = () => (paneShown ? Promise.resolve() : new Promise(r => paneWaiters.push(r)));
// 探索书单、分类：漫画那半看得见、用户的手停下来再开工（lib/calm.js）
const slot = (scope, job, timeout = TIMEOUT) => pool4(async () => {
  scope.signal.throwIfAborted();
  await whenShown();
  await calm();
  return requestBudget(job, { timeout, signal: scope.signal });
});

/** 各源的列表交错合并：第 1 个源的第 1 本、第 2 个源的第 1 本……同名的合成一条。
 *  封面取不到的源（包子漫画）排在后面一轮：书墙前几屏都是有封面的；它的书和前面同名的照样并进去（多一个可换的源） */
function blend(perSource) {
  const out = [], byTitle = new Map();
  const rounds = [perSource.filter(s => !coversBlocked(s.source.id)), perSource.filter(s => coversBlocked(s.source.id))];
  for (const group of rounds) {
    const max = Math.max(0, ...group.map(s => s.comics.length));
    for (let i = 0; i < max; i++) {
      for (const { source, comics } of group) {
        const comic = comics[i];
        if (!comic) continue;
        const b = comicBook({ sourceId: source.id, sourceName: source.name, comic }), k = normTitle(b.title);
        const same = k && byTitle.get(k);
        if (same) {
          if (!same.comics.some(c => c.sourceId === source.id)) { same.comics.push(b.comics[0]); same.poolSources.push(source.name); }
          if (!same.description && b.description) same.description = b.description;
          continue;
        }
        if (k) byTitle.set(k, b);
        out.push(b);
      }
    }
  }
  return out;
}

const categoriesOf = ({ categories }, id, signal, timeout) => {
  if (!categories.has(id)) {
    const p = withSource(id, box => { signal?.throwIfAborted(); return box.call('categories', [], { timeout, signal }); });
    const forget = () => { if (categories.get(id) === p) categories.delete(id); };
    categories.set(id, p);
    // 沙箱启动卡住时，外层截止时间到达也要丢掉悬挂的 Promise，才有机会重试。
    signal.addEventListener('abort', forget, { once: true });
    p.then(() => signal.removeEventListener('abort', forget), forget);
  }
  return categories.get(id);
};

// 一个源在这个书单里的下一页（'all' 或世界 id）。cur：翻到哪了（{ index, page }，第一次是 undefined）。
//   全部：先翻这个源的第一个探索页，翻完（没东西、到 maxPage、或者是不能翻页的「单页多分区」）换它的下一个探索页
//   世界：分类名对得上的那个分类，一页页往后翻
// null 才是翻完。出错交给上层保留原游标，手动重试时接着取这一页。
async function fromSource(scope, source, key, cur, timeout = TIMEOUT) {
  if (key === 'all') {
    return slot(scope, signal => measureSource(source, () => withSource(source.id, async box => {
      signal.throwIfAborted();
      const ex = box.meta.explore;
      let { index = 0, page = 1 } = cur || {};
      while (index < ex.length) {
        const { parts, maxPage } = await box.call('explore', [index, page], { timeout, signal });
        const seen = new Set(), comics = parts.flatMap(p => p.comics).filter(c => !seen.has(c.id) && seen.add(c.id));
        const single = ex[index].type === 'singlePageWithMultiPart' || (maxPage && page >= maxPage);
        const nextSection = index + 1 < ex.length ? { index: index + 1, page: 1 } : null;
        if (comics.length) return { comics, cur: single ? nextSection : { index, page: page + 1 }, nextSection, maxPage };
        index++; page = 1;
      }
      return { comics: [], cur: null };
    })), timeout);
  }
  const words = WORLD_WORDS[key];
  const cat = (await slot(scope, signal => measureSource(source,
    () => categoriesOf(scope, source.id, signal, timeout)), timeout)).find(c => words.test(c.label));
  if (!cat) return { comics: [], cur: null };
  const page = cur?.page || 1;
  const { comics, maxPage } = await slot(scope, signal => measureSource(source, () => withSource(source.id, box => {
    signal.throwIfAborted();
    return box.call('category', [cat.category, cat.param, page], { timeout, signal });
  })), timeout);
  return { comics, cur: comics.length && (!maxPage || page < maxPage) ? { page: page + 1 } : null, maxPage };
}

// ---------- 名作 ----------
// 先搜简体中文的源，这次运行里出过错、超时的源往后挪；一部最多试 6 个源。书名要对得上（famous.js 里写了繁体和别名），
// 不认「海贼王同人」这种沾边的。搜到的在本机记 7 天，没搜到的记 1 天（打开的源变了就重搜），第二次打开直接出来
// 包子漫画排到后面：书全，但封面图床把我们整个拦了（Cloudflare 403），名作要是从它那儿找的，书墙、光盘上全是没图的书衣
const PREFER = ['copy_manga', 'manhuaren', 'ManHuaGui', 'goda', 'mycomic', 'Komiic', 'baozi', 'ykmh', 'ccc', 'manga_dex'];
const FAMOUS_KEY = acctKey('comic:famous'), DAY = 864e5, HIT_DAYS = 7, MISS_DAYS = 1, TRIES = 6, SEARCH_TIMEOUT = 12000, SIG_V = 4, SEED_DAYS = 120;
const famousSlot = limiter(mobileUI ? 2 : 4);   // 和探索页、世界分类各排各的队：名作要先出来
// 同一个源同时最多搜两部、每次搜完歇 250 毫秒：几十部一起搜，拷贝漫画会限流（返回状态码 210），被拒的那几部就找不到了。
// 先按源排队、轮到了再占全局名额（反过来的话，排队等拷贝漫画的占着全局名额，别的源也动不了）
const perSource = new Map();
const sourceSlot = (id) => { if (!perSource.has(id)) perSource.set(id, limiter(2)); return perSource.get(id); };
const pause = (ms) => new Promise(r => setTimeout(r, ms));
const errors = new Map();        // 源 → 这次运行里连着出错几次；连错两次才往后挪（偶尔一次限流不算）
const shaky = { has: (id) => (errors.get(id) || 0) >= 2 };
let turn = 0;                    // 第几部：起点轮流换（见 findFamous）
const namesOf = (f) => new Set([f.title, ...(f.alias || [])].map(normTitle).filter(Boolean));
let famousCache;
const cacheOf = () => {
  if (!famousCache) { try { famousCache = JSON.parse(localStorage.getItem(FAMOUS_KEY)) || {}; } catch { famousCache = {}; } }
  return famousCache;
};
const remember = (title, value) => { cacheOf()[title] = value; try { localStorage.setItem(FAMOUS_KEY, JSON.stringify(famousCache)); } catch { /* 存不下就下次再搜 */ } };
// PREFER 里写的是源的 key（id 是「venera:copy_manga」这样带仓库前缀的）。
// 要核作者的（byRe）先找搜索结果里带作者的源（拷贝漫画、Komiic、MangaDex），包子这些不写作者的找了也不收
const WITH_AUTHOR = ['copy_manga', 'Komiic', 'manga_dex'];
const rank = (s, f) => (shaky.has(s.id) ? 100 : 0) + (coversBlocked(s.id) ? 70 : 0) + (f?.byRe && !WITH_AUTHOR.includes(s.key) ? 50 : 0)
  + (PREFER.includes(s.key) ? PREFER.indexOf(s.key) : PREFER.length);

// 随包推荐或本机命中的首选源可能已关。能用的备选先顶上，详情里也只保留开着的源。
function activePick(hit, sourceIds) {
  const choices = [hit, ...(hit.alts || [])].filter(c => c.comic && sourceIds.has(c.sourceId));
  const best = choices.find(c => !coversBlocked(c.sourceId));
  if (best) return { ...best, alts: choices.filter(c => c !== best) };
}

function findFamous(f, scope) {
  const { finding, sources, sourceIds, signal, signature } = scope;
  if (finding.has(f.title)) return finding.get(f.title);
  const job = (async () => {
    // sig：名单里这一条的写法（搜的词、别名、作者核对）。改了名单，本机记着的旧结果就作废（不然认错的那本要用满 7 天）
    const was = cacheOf()[f.title], now = Date.now(), sig = [SIG_V, f.q || '', ...(f.alias || []), String(f.byRe || '')].join('|');
    const same = was?.sig === sig;
    if (same && was.sourceId && now - was.at < HIT_DAYS * DAY) {
      const cached = activePick(was, sourceIds);
      if (cached) return cached;
    }
    // 随包附带的那份（scripts/comic-famous-seed.mjs 生成）：新装的人第一次打开不用等现找
    const seeded = SEED.hits[f.title];
    if (seeded?.sig === sig && now - SEED.at < SEED_DAYS * DAY) {
      const cached = activePick(seeded, sourceIds);
      if (cached) return cached;
    }
    if (same && was.miss && was.sources === signature && now - was.at < MISS_DAYS * DAY) return null;
    const names = namesOf(f);
    let failed = false;
    // 开沙箱和搜索共用截止时间。更换启用源后，旧队列不再启动新的请求。
    const once = (source) => famousSlot(async () => {
      signal.throwIfAborted();
      await whenShown();
      await calm();
      return requestBudget(bounded => withSource(source.id, async box => {
        bounded.throwIfAborted();
        if (!box.meta.search) return [];
        const options = box.meta.searchOptions.map(o => o.default);
        return (await box.call('search', [f.q || f.title, options, 1, null], { timeout: SEARCH_TIMEOUT, signal: bounded })).comics;
      }), { timeout: SEARCH_TIMEOUT + 6000, signal });
    });
    // 名作匹配只补发瞬时网络错误。遇到证书、拒绝访问、限流或超时，直接换下一个源。
    // 排到了再看一眼：排队这会儿这个源已经连着出错了，就别再试（不然排在它后面的几十部一个个慢慢失败）
    const search = (source) => sourceSlot(source.id)(async () => {
      signal.throwIfAborted();
      if (shaky.has(source.id)) throw new Error('这个源这次连着出错');
      try { return await once(source); }
      catch (err) {
        if (signal.aborted || shaky.has(source.id) || !transientComicError(err)) throw err;
        await pause(3000);
        return await once(source);
      }
      finally { if (!signal.aborted) await pause(250); }
    });
    const order = [...sources].sort((a, b) => rank(a, f) - rank(b, f));
    // 起点轮流从前几个（封面好、没出错的）源里换：几十部一起找时别全挤在拷贝漫画上（它会限流）。要核作者的不轮，先找带作者的源
    const healthy = order.filter(s => !shaky.has(s.id) && !coversBlocked(s.id)).length, k = Math.min(4, healthy);
    if (!f.byRe && k > 1) order.unshift(...order.splice(turn++ % k, 1));
    let tried = 0;
    const found = [];
    for (const source of order) {
      if (tried >= TRIES) break;
      // 这次运行里连着出错的源不再去找：坏掉的源一次要等十几秒才报错，排着队的几十部全被它拖住
      if (shaky.has(source.id)) { failed = true; continue; }
      tried++;
      try {
        const comics = await search(source);
        signal.throwIfAborted();
        errors.set(source.id, 0);
        // 名单写了 byRe 的（书名太常见）还要作者对得上，源里没写作者的也不收（包子漫画有同名的国漫「冥王」「乒乓」）
        const comic = comics.find(c => names.has(normTitle(c.title)) && (!f.byRe || f.byRe.test(c.subtitle || '')));
        // 还得真有章节：版权作品在漫画人、GoDa 常被下架（详情页还在、章节空了），选了它点开就是「没有章节」。
        // 顺带详情存进了本机（library.js），点开这部名作时章节马上就有
        if (!comic) continue;
        const n = chaptersOf(await comicDetails(source.id, comic.id)).length;
        if (!n) continue;
        // 有章节也不一定全（GoDa 的东京喰种只有 5 话）：找到两个就比一比，用章节多的，另一个留作可换的源
        found.push({ n, sourceId: source.id, sourceName: source.name, comic: { id: comic.id, title: comic.title, subtitle: comic.subtitle || '', cover: comic.cover || '', tags: (comic.tags || []).slice(0, 4), description: String(comic.description || '').slice(0, 300) } });
        if (found.length >= 2) break;
      } catch { if (signal.aborted) return null; failed = true; errors.set(source.id, (errors.get(source.id) || 0) + 1); }
    }
    if (signal.aborted) return null;
    if (found.length) {
      found.sort((a, b) => b.n - a.n);
      const [best, ...rest] = found;
      const hit = { at: now, sig, sourceId: best.sourceId, sourceName: best.sourceName, comic: best.comic, alts: rest.map(({ sourceId, sourceName, comic }) => ({ sourceId, sourceName, comic })) };
      remember(f.title, hit);
      return hit;
    }
    // 中途有源出错（限流、超时）的不记「没找到」：下次打开再搜
    if (!failed) remember(f.title, { at: now, sig, miss: true, sources: signature });
    return null;
  })();
  finding.set(f.title, job);
  return job;
}

// 书名用名单里的简体写法（繁体源里是「東京喰種」「BLUE LOCK (藍色監獄)」），源里的原名留作别名；
// 高分神作再带上中文作者名和推荐语（blurb，光盘架上那句）
function pickBook(f, p) {
  const b = comicBook({ sourceId: p.sourceId, sourceName: p.sourceName, comic: p.comic });
  if (b.title !== f.title) { b.alt = b.title; b.title = f.title; }
  for (const a of p.alts || []) if (!b.comics.some(x => x.sourceId === a.sourceId)) { b.comics.push(comicBook({ sourceId: a.sourceId, sourceName: a.sourceName, comic: a.comic }).comics[0]); b.poolSources.push(a.sourceName); }
  if (f.by) b.author = f.by;
  if (f.note) b.blurb = f.note;
  return b;
}

/** 高分神作 + 名作，去掉重名的（「钢之炼金术师」这种两边都有的只留高分那条）。key：'all' 或世界 id */
function frontList(key) {
  const seen = new Set();
  return [...TOP_RATED, ...FAMOUS].filter(f => (key === 'all' || f.world === key) && !seen.has(f.title) && seen.add(f.title));
}

const blank = { books: [], recommended: new Map(), done: false, failed: 0 };
const topTitles = new Set(TOP_RATED.map(f => f.title));

// 书墙、光盘和题材拼贴共享同一批推荐。第一轮在前，后续按翻页顺序追加。
// 新页遇到同名书时把可切换源并入原来的卡片，不改变之前发布的快照。
function compose(famous, picks, first, tail, carry) {
  const books = [], byName = new Map(), recommended = new Map();
  famous.forEach((f, i) => {
    if (!picks[i]) return;
    const book = pickBook(f, picks[i]);
    books.push(book);
    recommended.set(f.title, book);
    for (const n of namesOf(f)) byName.set(n, books.length - 1);
  });
  for (const b of [...blend(first), ...tail]) {
    const key = normTitle(b.title) || b.id;
    const index = byName.get(key);
    if (index != null) {
      let same = books[index];
      for (const c of b.comics) {
        if (same.comics.some(x => x.sourceId === c.sourceId)) continue;
        // 翻页缓存中的卡片可能已挂在书墙上，只有新增备选时才复制。
        if (index >= recommended.size) {
          same = { ...same, comics: [...same.comics], poolSources: [...same.poolSources] };
          books[index] = same;
        }
        same.comics.push(c);
        same.poolSources.push(c.sourceName);
      }
      continue;
    }
    byName.set(key, books.length);
    books.push(b);
  }
  for (const b of carry) {
    const key = normTitle(b.title) || b.id;
    if (byName.has(key)) continue;
    byName.set(key, books.length);
    books.push(b);
  }
  return { books, recommended };
}

// 同一组启用源共享分类、名作和各题材的翻页位置。切换源时同步换掉整组缓存，
// 旧任务即使更迟返回也不能发布结果、写磁盘或拿到新任务的分类 Promise。
let current, revision = 0, epoch = 0;
const subs = new Set();
const subscribe = fn => { subs.add(fn); return () => subs.delete(fn); };
const snapshot = () => revision;
const emit = () => { revision++; subs.forEach(fn => fn()); };
const signatureOf = sources => sources.map(s => `${s.id}:${s.version}:${s.updatedAt || 0}`).sort().join('|');

function reset() {
  current?.controller.abort();
  current = null;
  errors.clear();
}

export function forgetComicLists() {
  reset();
  epoch++;
  emit();
}
// 封面可用性由 comicCover 逐张选择备选源。不要因一个图床失败而重拉全部分类。
const FRESH = 15 * 60_000;
const MAX_BOOKS = 800;  // 每个账户的全部、五个分类各保留一份。上限只影响落盘，当前书墙不截断。

export function getComicList(enabled, key) {
  const signature = signatureOf(enabled);
  if (current?.signature !== signature) {
    reset();
    const controller = new AbortController();
    current = {
      signature, controller, signal: controller.signal, lists: new Map(), categories: new Map(), finding: new Map(),
      sources: [...enabled].sort((a, b) => sourcePriority(a) - sourcePriority(b)),
      sourceIds: new Set(enabled.map(s => s.id)),
    };
  }
  if (!enabled.length) return blank;
  const list = current.lists.get(key);
  // 用户已经往下翻时，保留当前书墙和滚动位置，由用户决定何时回到第一页。
  if (list?.done && !list.paged && !list.loadingMore && Date.now() - list.fetchedAt >= FRESH) {
    list.refresh();
    return current.lists.get(key);
  }
  return list || load(current, key);
}

function load(scope, key, previous) {
  const { sources, signature, signal } = scope;
  const entry = { ...blank, loadingMore: false, exhausted: false, canLoadMore: false, paused: false };
  scope.lists.set(key, entry);
  const cacheKey = `comic:catalog:v2:${key}`;
  const got = sources.map(source => ({ source, comics: [], cur: undefined, ids: new Set(), failed: false }));
  const famous = frontList(key), picks = famous.map(() => null);
  entry.pending = famous.length;
  const translated = translateOn();
  let saveTimer, carry = previous?.books || [], tail = [];
  const active = () => !signal.aborted && scope.lists.get(key) === entry;
  // 定时器写入前检查 active()，无需给长寿命的 scope 累积每次刷新对应的监听器。

  const show = (save = true) => {
    if (!active()) return;
    Object.assign(entry, compose(famous, picks, got, tail, carry));
    entry.failedNames = got.filter(g => g.failed).map(g => g.source.name);
    entry.failed = entry.failedNames.length;
    entry.canLoadMore = got.some(g => !g.failed && g.cur);
    entry.exhausted = entry.done && !entry.canLoadMore && !entry.failed;
    entry.cached = carry.length > 0;
    emit();
    // 只在整轮结束后保存可续翻的游标。翻页、命中及迟到的推荐不延长首次拉取的有效期。
    if (!save || !entry.done || entry.loadingMore || carry.length || !entry.books.length) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (!active() || entry.loadingMore) return;
      const truncated = entry.books.length > MAX_BOOKS;
      const books = entry.books.slice(0, MAX_BOOKS);
      // 截断时不能沿用末页游标，否则中间未落盘的书就跳过了。按需从头补齐并去重。
      const cursors = got.map(g => [g.source.id, truncated ? {} : g.cur, g.failed]);
      idbSet('kv', cacheKey, { signature, translated, at: entry.fetchedAt, books, cursors, picks,
        truncated, paged: entry.paged, paused: entry.paused || truncated }).catch(() => {});
    }, 700);
  };
  // 同一轮本地命中的几十条推荐一次发布，避免每条都重排书墙、重建光盘的动画。
  let queued = false;
  const scheduleShow = () => {
    if (queued || signal.aborted) return;
    queued = true;
    queueMicrotask(() => { queued = false; show(); });
  };

  // 每个源只在成功后推进自己的游标。失败时保留已展示的书和可重试的页码。
  const take = async (g, round, retry = false) => {
    try {
      const { comics, cur, nextSection, maxPage } = await fromSource(scope, g.source, key, g.cur, retry ? 22000 : TIMEOUT);
      if (signal.aborted) return;
      const ids = new Set();
      const fresh = comics.filter(c => !g.ids.has(c.id) && !ids.has(c.id) && ids.add(c.id));
      const page = fresh.length ? await localizeComics(fresh, g.source.key) : [];
      if (signal.aborted) return;
      // 有的源忽略页码，永远返回第一页。重复时保留下一栏入口，避免哨兵无限请求。
      g.cur = !maxPage && !fresh.length && cur?.page > 2 ? nextSection || null : cur;
      for (const id of ids) g.ids.add(id);
      if (g.started) round.push({ source: g.source, comics: page });
      else g.comics = page;
      g.started = true;
      g.failed = false;
    } catch {
      if (!signal.aborted) g.failed = true;
    }
  };

  const fetchRound = async retry => {
    if (!active() || entry.loadingMore) return;
    const open = got.filter(g => retry ? g.failed : g.cur && !g.failed);
    if (!open.length) return;
    const before = entry.books.length, base = tail, round = [];
    if (!retry) entry.paged = true;
    entry.loadingMore = true;
    emit();
    try {
      await Promise.all(open.map(async g => {
        await take(g, round, retry);
        if (signal.aborted) return;
        tail = [...base, ...blend(round)];
        show();
      }));
    } finally {
      entry.loadingMore = false;
      // 一整轮只有重复书或失败，等用户按「继续加载」，不让可见哨兵不停翻页。
      entry.paused = entry.books.length <= before && entry.canLoadMore;
      if (entry.done && got.some(g => g.comics.length)) carry = [];
      show();
    }
  };
  entry.more = () => fetchRound(false);
  entry.retry = () => fetchRound(true);
  entry.refresh = () => {
    if (!active() || !entry.done || entry.loadingMore) return;
    scope.categories.clear();
    load(scope, key, entry);
  };

  (async () => {
    const saved = previous ? null : await idbGet('kv', cacheKey).catch(() => null);
    if (!active()) return;
    const age = Date.now() - saved?.at;
    if (saved?.signature === signature && age >= 0 && age < DAY && Array.isArray(saved.books)
        && (saved.translated == null || saved.translated === translated)) {
      carry = saved.books;
      if (age < FRESH && saved.translated === translated && Array.isArray(saved.cursors)
          && saved.cursors.every(row => Array.isArray(row) && row.length === 3)
          && Array.isArray(saved.picks) && saved.picks.length === famous.length
          && carry.length && carry.length <= MAX_BOOKS && carry.every(b => Array.isArray(b?.comics))) {
        const cursors = new Map(saved.cursors.map(([id, cur, failed]) => [id, { cur, failed }]));
        if (got.every(g => cursors.has(g.source.id))) {
          // 以来源 id 恢复，测速导致排序改变也不会把页码串到另一个源。
          const ids = new Map(got.map(g => [g.source.id, g.ids]));
          // 需要重放超限页时，由 compose 按书名去重。否则整页 ID 重复会误判为源不支持分页。
          if (!saved.truncated) for (const b of carry) for (const c of b.comics) ids.get(c.sourceId)?.add(c.comicId);
          for (const g of got) Object.assign(g, cursors.get(g.source.id), { started: true });
          picks.splice(0, picks.length, ...saved.picks);
          tail = carry;
          carry = [];
          entry.fetchedAt = saved.at;
          Object.assign(entry, { done: true, restored: true, paged: saved.paged, paused: saved.paused, pending: 0 });
          show(false);
          return;
        }
      }
    }
    if (carry.length || previous) show();
    // 名作查找可能比普通书单慢得多。分页只等需要的源，谁先回来就先显示。
    famous.forEach(async (f, i) => {
      picks[i] = await findFamous(f, scope).catch(() => null);
      entry.pending--;
      if (picks[i] || !entry.pending) scheduleShow();
    });
    await Promise.all(got.map(async g => { await take(g); scheduleShow(); }));
    if (got.some(g => g.comics.length)) carry = [];
    entry.fetchedAt = Date.now();
    entry.done = true;
    show();
  })();
  return entry;
}

export function useComicCatalog(enabled, key, worlds, visible = true) {
  useSyncExternalStore(subscribe, snapshot);
  const signature = signatureOf(enabled);
  const generation = epoch;
  useEffect(() => {
    if (!visible && enabled.length && current?.signature === signature) return;
    getComicList(enabled, 'all');
    if (key !== 'all') getComicList(enabled, key);
  }, [signature, key, generation, visible]);

  const lists = current?.signature === signature ? current.lists : null;
  const all = lists?.get('all') || blank;
  const list = lists?.get(key) || blank;
  const top = [...all.recommended].filter(([title]) => topTitles.has(title)).map(([, b]) => b);
  const collage = Object.fromEntries(worlds.map(w => {
    const picked = frontList(w.id).map(f => all.recommended.get(f.title)).filter(Boolean);
    const seen = new Set();
    for (const book of picked) seen.add(book.id);
    for (const book of lists?.get(w.id)?.books || []) {
      if (picked.length >= 14) break;
      if (!seen.has(book.id)) { seen.add(book.id); picked.push(book); }
    }
    return [w.id, picked.slice(0, 14)];
  }));
  return { list, all, top, collage };
}
