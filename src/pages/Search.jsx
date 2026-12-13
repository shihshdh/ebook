import { memo, startTransition, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { acctKey } from '../lib/accounts.js';
import Cover from '../components/Cover.jsx';
import SearchDiscovery from '../components/SearchDiscovery.jsx';
import Icon from '../components/Icon.jsx';
import { prepareSearch, searchBooks, useLibrary } from '../lib/library.js';
import { useUIActions } from '../lib/ui.jsx';
import { pressBook, warmIdle } from '../lib/glyph-warm.js';
import { GlassSegments, Refraction, SearchSurface } from '../components/GlassControls.jsx';
import { useSources, searchSources } from '../lib/legado.js';
import { usePageActive } from '../lib/pageActive.js';
import { createSearchCache, searchSourceKey } from '../lib/search-result-cache.js';
import { pool } from '../lib/pool.js';
import { enabledPlugins, pluginById } from '../plugins/registry.js';
import { comicSupported, useComicSources } from '../comic/sources.js';
import { translateOn } from '../comic/translate.js';
import { comicBook } from '../comic/book.js';
import pages from '../assets/search-pages.svg';
import '../styles/search.css';

const KINDS = [['all', '全部'], ['text', '文字'], ['comic', '漫画']];
const EMPTY = [];

const fromLine = (b) => {
  const s = b.poolSources || [pluginById[b.source]?.short || '书目'];
  return s.length > 1 ? `${s[0]} 等 ${s.length} 个来源` : s[0] ? `来自 ${s[0]}` : '';
};
// 结果分帧挂。以前一个词的结果一次挂 30 行：行是 content-visibility: auto，但离屏幕 1.5 屏以内的照样当帧全排——
// 手机上看得见的只有 3 行，当帧排的却有 10 行、近两百个冷字形（字形第一次以某个字重 × 字号出现要现算，见 lib/glyph-warm.js），
// 4 倍降速下打出第一个字那帧排版 95ms。现在新词的第一帧只挂看得见的几行（firstRows），之后每帧加一行，
// 挂满「附近」（nearRows）以后剩下的一次挂上（再往后的行本来就不排版）。
// 入场动画：晚挂的行一挂上，就把它的 reveal 动画的 startTime 对齐到这个词第一批行的动画开始时刻（CSS 里 i×30ms 的延迟照旧）——
// 第 i 行本来就要等 i×30ms 才开始淡入，晚挂一两帧都落在这段等待里，每行开始淡入的时刻和一次全挂时分毫不差。
// （试过按渲染时刻算「晚了多久」去扣延迟：第一批行真正开始动画还要晚一个渲染加排版，晚挂的行反而早了六十毫秒。）
// 书名使用系统字体。等打字停下来（SETTLE）再挂：打字当中挂屏幕外的行是白干（下一个字一来结果又换了），还和每个字的输入处理挤在一起，
// 两帧之间拉到四十毫秒上下。看得见的几行照旧第一帧就挂；晚挂的行入场动画照样对齐到这个词的第一帧（见上），看起来和原来一样。
// 只按「词」分代：书源结果陆续到、列表跟着变时不重新分帧（用户可能正往下看，重新分帧页面会塌下去）。
const SETTLE = 250;   // ms：这个词出来以后这么久没再打字，才开始挂屏幕外的行
let rowsFor = null;   // [firstRows, nearRows]，按窗口算；不在渲染里读 innerWidth（手机上可能逼浏览器当场排版），换尺寸时重算
const rowCounts = () => {
  if (!rowsFor) {
    const W = innerWidth - 2 * Math.min(56, Math.max(16, innerWidth * .04)), H = innerHeight;
    const cols = Math.max(1, Math.floor((W + 10) / 450));   // 和 .result-list 的 repeat(auto-fill, minmax(440px, 1fr)) 一致
    // 搜索栏和结果工具行的保守高度。多挂一行，避免窗口变化时露白。
    const top = W <= 600 ? 215 : 290;
    rowsFor = [(Math.ceil(Math.max(0, H - top) / 120) + 1) * cols, Math.ceil(H * 2.5 / 120) * cols];
  }
  return rowsFor;
};
if (typeof window !== 'undefined') addEventListener('resize', () => { rowsFor = null; }, { passive: true });

// 每一行单独 memo：分帧挂新行、书源结果陆续到时只渲染变了的行（以前每次 30 行全部重新生成比对，4 倍降速下十几毫秒）。
// 搜索池每次都生成新的书对象（lib/pool.js），按 id 比；书源合并进来一定会加下载入口，下载入口个数变了就重渲染（详情页要拿最新的下载列表）
const ResultRow = memo(function ResultRow({ b, i, onOpen }) {
  return (
    <li style={{ '--i': Math.min(i, 14) }}>
      <button className="result" onClick={(e) => onOpen(b, e.currentTarget.querySelector('.cover'))} {...pressBook(b)}>
        <Cover book={b} />
        <span className="result-body">
          <strong>{b.title}</strong>
          {b.alt && <small className="muted">{b.alt}</small>}
          <span className="result-meta">{[b.source === 'comic' ? '漫画' : '', b.author, b.source === 'legado' || b.source === 'comic' ? '' : b.publisher, b.status].filter(Boolean).join(' · ')}</span>
          {b.tags.length > 0
            ? <span className="result-tags">{b.illustrated && <span className="tag tag-gold">插图版</span>}{b.tags.slice(0, 4).map(t => <span key={t} className="tag">{t}</span>)}</span>
            : b.description && <small className="muted result-intro">{b.description.length > 60 ? b.description.slice(0, 60) + '…' : b.description}</small>}
          <small className="result-from">{fromLine(b)}</small>
        </span>
        <Icon name="arrow" size={18} className="result-go" />
      </button>
    </li>
  );
}, (a, z) => a.i === z.i && a.onOpen === z.onOpen && a.b.id === z.b.id
  && a.b.downloads.length === z.b.downloads.length && a.b.comics?.length === z.b.comics?.length
  && a.b.downloads.every((d, i) => d.shelfKey === z.b.downloads[i].shelfKey)
  && (!a.b.comics || a.b.comics.every((c, i) => c.sourceId === z.b.comics[i].sourceId && c.comicId === z.b.comics[i].comicId && c.cover === z.b.comics[i].cover)));

// 结果行里所有书共用的字：标签、出版社和状态、来源那一行。空闲时按结果行的样式先排一遍（lib/glyph-warm.js 的 warmIdle）——
// 打出第一个字那帧，看得见的几行里约四成的字就是它们（字形第一次以某个字重 × 字号出现要现算）。书名、作者每本不一样，排不过来。
// 槽位的标签、类名要和 ResultRow 一致（字号全靠类名）
const ROW_WORDS = [['span.result-tags>span', 'tag'], ['span', 'result-meta'], ['span.result-body>small', 'result-from']];
let rowWordsWarmed = false;
function warmRowWords(lib) {
  if (rowWordsWarmed) return;
  rowWordsWarmed = true;
  let meta = ' · ';
  const seen = new Set();
  for (const b of lib.books) for (const v of [b.publisher, b.status]) if (v && !seen.has(v)) { seen.add(v); meta += v; }
  const from = '来自等个来源' + ['书目', ...Object.values(pluginById).map(p => p.short || '')].join('') + '0123456789';
  warmIdle(ROW_WORDS, [lib.tags.map(([t]) => t).join('') + '插图版', meta, from]);
}

// 结果列表单独 memo：每敲一个字，输入框先跟着变（紧急更新），这时结果还是上一个词的，
// 不用把几十行重新生成、比对一遍（以前每个字都来一遍，手机上二三十毫秒，打字跟手那一帧就顿）
const ResultList = memo(function ResultList({ books, term, limit, onOpen, onMore }) {
  const [first, near] = rowCounts();
  const [stage, setStage] = useState({ term, n: 0 });
  const want = Math.min(limit, books.length);
  const count = Math.min(want, Math.max(first, stage.term === term ? stage.n : 0));
  // 换词时上一个词已经挂着的行原地留着（和原来一样不重挂、不重新淡入），只有新出现的行分帧挂；
  // 它们之间暂时空着的位置都在 first 之后，在屏幕外。已经挂着哪些行，提交以后才记（渲染可能被新打的一个字作废）
  const mounted = useRef(new Set());
  const rows = books.slice(0, want).map((b, i) => [b, i]).filter(([b, i]) => i < count || mounted.current.has(b.id));
  const ol = useRef(null), gen = useRef({ term: null, ready: null }), aligned = useRef(new WeakSet()), pending = useRef([]), pendingRaf = useRef(0);
  useLayoutEffect(() => {
    mounted.current = new Set(rows.map(([b]) => b.id));
    const fresh = gen.current.term !== term;
    // 这个词的基准：第一批新挂的行的动画开始时刻；这一批要是全是上个词留下的，就用下一帧的时刻（新挂的动画也从那一帧开始）
    if (fresh) gen.current = { term, ready: new Promise(r => requestAnimationFrame(r)), own: false, t0: performance.now() };
    const g = gen.current;
    for (const li of ol.current?.children || []) {
      if (aligned.current.has(li)) continue;
      aligned.current.add(li);
      pending.current.push([li, fresh, g]);
    }
    // getAnimations() 会逼浏览器当场把样式和排版都算一遍：不在提交里调（书源结果一个个回来，每次提交都多排一遍），
    // 攒到下一帧的 rAF 里一起处理——rAF 在这一帧排版之前，这一遍就是这一帧本来要做的排版
    if (pending.current.length && !pendingRaf.current) pendingRaf.current = requestAnimationFrame(() => {
      pendingRaf.current = 0;
      for (const [li, isFresh, gg] of pending.current.splice(0)) {
        if (!li.isConnected) continue;
        if (isFresh && gg.own) continue;   // 这一批第一行已经当了基准，其余的本来就一起开始
        const a = li.getAnimations().find(x => x.animationName);   // CSS 的 reveal（减弱动效时没有）
        if (!a) continue;
        if (isFresh) { gg.own = true; gg.ready = a.ready.then(x => x.startTime); }
        else gg.ready.then(s => { if (s != null && gen.current === gg) a.startTime = s; });
      }
    });
  });
  useEffect(() => () => cancelAnimationFrame(pendingRaf.current), []);

  useEffect(() => {
    if (count >= want) return;
    let raf = 0;
    const timer = setTimeout(() => {
      raf = requestAnimationFrame(() => setStage({ term, n: count >= near ? want : count + 1 }));
    }, Math.max(0, SETTLE - (performance.now() - gen.current.t0)));
    return () => { clearTimeout(timer); cancelAnimationFrame(raf); };
  }, [term, count, want, near]);

  // 「继续往下翻」：这一批挂完才放哨兵（列表还短的时候它就在附近，会提前多拉 30 行）
  const more = useRef(null), done = count >= want && books.length > limit;
  useEffect(() => {
    const el = more.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) onMore(); }, { rootMargin: '800px' });
    io.observe(el);
    return () => io.disconnect();
  }, [done, onMore]);

  return (<>
    <ol ref={ol} className="result-list">
      {rows.map(([b, i]) => <ResultRow key={b.id} b={b} i={i} onOpen={onOpen} />)}
    </ol>
    {done && <div ref={more} className="mw-more muted">继续往下翻…</div>}
  </>);
});

const HISTORY = acctKey('librarium.search');   // 搜索记录跟着账户走
const readHistory = () => { try { return JSON.parse(localStorage.getItem(HISTORY) || '[]'); } catch { return []; } };

// 两组源独立启动和取消。源列表可能在关键词输入后才加载完成，不能用一个“已搜过”标记跳过另一组。
// 每组只有启用的源变化时才重查。后台页保留已有结果，回到搜索页再启动新查询。
function useRemoteGroup(term, sources, comic, immediate, active) {
  const translated = comic && translateOn();
  const [count, signature] = useMemo(() => {
    const enabled = sources.filter(s => s.enabled);
    return [enabled.length, searchSourceKey(enabled, HISTORY, translated)];
  }, [sources, translated]);
  const cache = useMemo(() => createSearchCache(), [signature, comic]);
  const key = term && count ? signature + term : '';
  const [state, setState] = useState(null);
  const work = useRef(null);
  const current = key && state?.key === key ? state : null;
  useEffect(() => {
    const hit = key && cache.get(term);
    if (hit) work.current = { busy: false };
    setState(hit || null);
    return () => { work.current?.ctl?.abort(); work.current = null; };
  }, [key]);

  const run = async (previous, refresh = false) => {
    if (!key || !active || work.current?.busy || (work.current && !previous && !refresh)) return;
    if (refresh) cache.forget(term);
    const ctl = new AbortController();
    const job = { ctl, busy: true };
    work.current = job;
    const cursors = previous?.cursors;
    const page = { done: 0, total: cursors?.size ?? count, errors: [], running: true };
    let next = previous ? { ...previous, page } : { key, items: EMPTY, cursors: new Map(), first: page };
    const field = previous ? 'page' : 'first';
    setState(next);
    // 结果分批发布，叠加后续漫画页时保留首查计数。没有新条目的回调沿用 items，避免反复重排书目。
    let timer = 0, completed = false;
    const publish = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = 0;
        if (!ctl.signal.aborted) startTransition(() => setState(next));
      }, 250);
    };
    const onResult = ({ entry, items = [], source, comics = [], cursor, error }) => {
      if (ctl.signal.aborted) return;
      const batch = comic
        ? comics.map(c => comicBook({ sourceId: source.id, sourceName: source.name, comic: c }))
        : items.map(item => ({ entry, item }));
      const errors = next[field].errors;
      const progress = { ...next[field], done: next[field].done + 1,
        errors: error ? [...errors, { name: comic ? source.name : entry.source.bookSourceName, error }] : errors };
      next = { ...next, [field]: progress, items: batch.length ? next.items.concat(batch) : next.items };
      if (comic && !error) {
        next.cursors = new Map(next.cursors);
        if (cursor) next.cursors.set(source.id, cursor);
        else next.cursors.delete(source.id);
      }
      publish();
    };
    try {
      if (comic) {
        const { searchComics } = await import('../comic/library.js');
        if (!ctl.signal.aborted) await searchComics(term, { signal: ctl.signal, onResult, cursors });
      } else await searchSources(term, { signal: ctl.signal, onResult });
      completed = true;
    } catch (error) {
      const status = next[field];
      next = { ...next, [field]: { ...status, errors: [...status.errors, { name: comic ? '漫画源' : '文字源', error: error?.message || '加载失败' }] } };
    } finally {
      job.busy = false;
      clearTimeout(timer);
      if (!ctl.signal.aborted) {
        const result = { ...next, [field]: { ...next[field], running: false } };
        if (completed) cache.put(term, result);
        setState(result);
      }
    }
  };
  useEffect(() => {
    if (!active || !key || work.current) return;
    if (immediate) { run(); return; }
    const timer = setTimeout(() => run(), 900);
    return () => clearTimeout(timer);
  }, [key, immediate, active]);
  return { count, refresh: () => run(null, true), forget: cache.forget, items: current?.items ?? EMPTY, first: current?.first, page: current?.page,
    more: current?.cursors.size && !current.first.running ? () => run(current) : null };
}

function Failures({ errors, label = '搜索' }) {
  if (!errors.length) return null;
  return <details className="remote-errors">
    <summary>{label}失败 · {errors.length}</summary>
    <ul>{errors.map(({ name, error }, i) => <li key={i}>{name} · {error}</li>)}</ul>
  </details>;
}

function SourceLink({ comic, list, count }) {
  const label = comic ? '漫画源' : '文字源';
  const detail = list ? `启用 ${count} 个，共 ${list.length} 个` : '正在加载';
  return <Link to={comic ? '/plugins#comicsources' : '/plugins#booksources'}
    title={detail} aria-label={`管理${label}，${detail}`}>
    <Icon name={comic ? 'grid' : 'book'} size={18} />
    {label} <b>{list ? `${count}/${list.length}` : '…'}</b>
    <Icon name="back" size={13} className="source-chevron" />
  </Link>;
}

// 空白时从搜索栏分出两颗筛选按钮。只改变结果类型，不发起请求。
function LibrarySearch({ visible, q, changeQuery, kind, setKind, submit, children }) {
  const input = useRef(null);
  const [focused, setFocused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [ready, setReady] = useState(false);
  const idle = comicSupported && visible && !q && kind === 'all' && (focused || hovered);
  const apart = idle && ready;

  useEffect(() => {
    if (!visible || q) return;
    const previous = document.activeElement;
    const t = setTimeout(() => {
      if (document.activeElement === previous || document.activeElement === document.body)
        input.current?.focus({ preventScroll: true });
    }, 400);
    return () => clearTimeout(t);
  }, [visible]);
  useEffect(() => {
    if (!idle) { setReady(false); return; }
    const t = setTimeout(() => setReady(true), 2000);
    return () => clearTimeout(t);
  }, [idle]);

  const choose = id => {
    setKind(id);
    input.current?.focus({ preventScroll: true });
  };
  const clear = () => {
    changeQuery('');
    input.current?.focus({ preventScroll: true });
  };
  return (
    <section className="search-hero">
      <img src={pages} className="search-pages" alt="" draggable="false" />
      <h1>搜索</h1>
      <form className="search-box" data-glass-host="" data-apart={apart} role="search"
        onSubmit={e => { e.preventDefault(); submit(); }}
        onPointerEnter={e => { if (e.pointerType === 'mouse') setHovered(true); }}
        onPointerLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false); }}
        onClick={e => { if (!e.target.closest('button')) input.current?.focus(); }}>
        <SearchSurface apart={apart} />
        <div className="search-field">
          <Refraction resizing />
          <Icon name="search" size={24} stroke={1.9} />
          {!q && kind !== 'all' &&
            <button type="button" className="search-scope" onClick={() => choose('all')} aria-label="取消类型筛选">
              {kind === 'comic' ? '漫画' : '文字'}<Icon name="close" size={14} stroke={2} />
            </button>}
          <input ref={input} value={q} onChange={e => changeQuery(e.target.value)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === 'Escape' && (q || kind !== 'all')) { e.preventDefault(); clear(); }
            }}
            placeholder={apart || (!q && kind !== 'all') ? '书名或作者' : '书名、作者、别名或编号'}
            aria-label="搜索" enterKeyHint="search" autoComplete="off" spellCheck="false" />
          {q && <button type="button" className="search-clear" onClick={clear} aria-label="清空">
            <Icon name="close" size={19} stroke={2.5} />
          </button>}
        </div>
        {comicSupported && KINDS.slice(1).map(([id, name]) =>
          <button key={id} type="button" className="search-drop" data-glass-drop=""
            aria-hidden={!apart} tabIndex={apart ? 0 : -1} title={`筛选${name}结果`} aria-label={`筛选${name}结果`}
            onMouseDown={e => e.preventDefault()} onClick={() => choose(id)}>
            <Icon name={id === 'comic' ? 'grid' : 'book'} size={24} stroke={1.75} />
            <Refraction />
          </button>)}
      </form>
      <div className="search-sources num">{children}</div>
    </section>
  );
}

export default function Search() {
  const lib = useLibrary();
  const visible = usePageActive();
  const { openBook } = useUIActions();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') || '');
  const [history, setHistory] = useState(readHistory);
  // 标签入口按完整标签匹配。独立的地址参数让返回、分享时保留筛选，手动编辑则回到普通关键词搜索。
  const urlQ = params.get('q') || '';
  const urlTag = params.get('tag') === '1' && !!urlQ;
  const [byTag, setByTag] = useState(urlTag);
  const [kind, setKind] = useState('all');
  const [submitted, setSubmitted] = useState('');
  const urlBy = params.get('by') || '';
  const written = useRef({ q: urlQ, tag: urlTag, by: urlBy });
  const changeQuery = (value, tag = false) => {
    setQ(value);
    setByTag(tag);
    setSubmitted('');
    if (!value.trim() || tag) setKind('all');
  };
  // 从主导航返回时裸 /search 不代表用户点了清空。复用已保活列表，让 App 恢复原滚动位置。
  const wasVisible = useRef(visible);
  useEffect(() => {
    const returning = visible && !wasVisible.current;
    wasVisible.current = visible;
    if (returning && !params.has('q') && q) {
      const by = q === written.current.q && byTag === written.current.tag ? written.current.by : '';
      written.current = { q, tag: byTag, by };
      setParams({ q, ...(byTag && { tag: '1' }), ...(by && { by }) }, { replace: true });
      return;
    }
    if (urlQ !== written.current.q || urlTag !== written.current.tag) {
      written.current = { q: urlQ, tag: urlTag, by: urlBy };
      changeQuery(urlQ, urlTag);
    } else written.current.by = urlBy;
  }, [urlQ, urlTag, urlBy, visible]);
  useEffect(() => {
    if (!visible || q === written.current.q && byTag === written.current.tag) return;
    const t = setTimeout(() => {
      written.current = { q, tag: byTag };
      setParams(byTag ? { q, tag: '1' } : q ? { q } : {}, { replace: true });
    }, 250);
    return () => clearTimeout(t);
  }, [q, byTag, visible]);

  useEffect(() => prepareSearch(lib.books), [lib.books]);
  useEffect(() => { if (lib.books.length) warmRowWords(lib); }, [lib.books]);
  const term = q.trim();
  const dq = useDeferredValue(term);
  const results = useMemo(() => {
    if (!dq) return EMPTY;
    return byTag ? searchBooks(lib.books, '', { tags: [dq] }) : searchBooks(lib.books, dq);
  }, [lib.books, dq, byTag]);
  const historyNow = useRef(history); historyNow.current = history;
  const saveHistory = (next) => {
    setHistory(next);
    try {
      if (next.length) localStorage.setItem(HISTORY, JSON.stringify(next));
      else localStorage.removeItem(HISTORY);
    } catch {}
  };
  const remember = term => saveHistory([term, ...historyNow.current.filter(h => h !== term)].slice(0, 10));
  const forget = term => {
    text.forget(term);
    manga.forget(term);
    saveHistory(term == null ? [] : history.filter(h => h !== term));
  };
  const qNow = useRef(q); qNow.current = q;
  const open = useCallback((b, el) => { const term = qNow.current.trim(); if (term) remember(term); openBook(b, el); }, [openBook]);   // 不变的函数，结果列表才 memo 得住

  // 插件总开关与单个源分开存。切换总开关会刷新书库，sources 数组本身可能仍是同一份。
  const sources = useSources();
  const comicList = useComicSources();
  const textOn = enabledPlugins().some(p => p.id === 'legado');
  const immediate = !!term && submitted === term;
  const remoteTerm = !byTag && (immediate || [...term].length >= 2) ? term : '';
  const text = useRemoteGroup(remoteTerm, textOn && sources ? sources : EMPTY, false, immediate, visible);
  const manga = useRemoteGroup(remoteTerm, comicSupported && comicList ? comicList : EMPTY, true, immediate, visible);
  const loading = (textOn && !sources) || (comicSupported && !comicList);
  // 筛选不发请求。切到漫画时按漫画源计算进度和失败数，不必等文字源也结束。
  const groups = kind === 'all' ? [text, manga] : [kind === 'comic' ? manga : text];
  const total = groups.reduce((n, g) => n + g.count, 0);
  const done = groups.reduce((n, g) => n + (g.first?.done || 0), 0);
  const errors = groups.flatMap(g => g.first?.errors || EMPTY);
  const waiting = kind === 'all' ? loading : kind === 'comic' ? !comicList : textOn && !sources;
  const pending = !!remoteTerm && (waiting || groups.some(g => g.count && (!g.first || g.first.running)));

  const by = dq === urlQ ? params.get('by') || '' : '';
  const pooled = useMemo(() => {
    if (!dq) return EMPTY;
    // 纯本地命中沿用书库已有的排序；尚未收到远程结果时，大标签也不必复制整份书目再排序。
    if (!text.items.length && !manga.items.length && !by) return results;
    return pool(results, text.items, dq, b => pluginById[b.source]?.short || '书目', by, manga.items);
  }, [results, text.items, manga.items, dq, by]);
  const countComic = useMemo(() => manga.items.length ? pooled.filter(b => b.source === 'comic').length : 0, [pooled, manga.items]);
  const filtered = useMemo(() => kind === 'all' ? pooled : pooled.filter(b => (b.source === 'comic') === (kind === 'comic')), [pooled, kind]);
  // 只限制一次挂载的结果行数。切筛选和切关键词一样，都从前 30 条开始分帧挂。
  const listKey = JSON.stringify([kind, dq, byTag]);
  const [limit, setLimit] = useState(30);
  useEffect(() => { setLimit(30); }, [listKey]);
  const loadMore = useCallback(() => setLimit(n => n + 30), []);
  const submit = () => {
    if (!term) return;
    if (byTag) { setByTag(false); setSubmitted(term); return; }
    if (waiting || (total && (!remoteTerm || done === 0))) setSubmitted(term);
    else if (dq === term && filtered[0]) open(filtered[0]);
  };

  return (
    <div className="page search-page">
      <LibrarySearch visible={visible} q={q} changeQuery={changeQuery} kind={kind} setKind={setKind} submit={submit}>
        <span><Icon name="shelf" size={18} />书目 <b>{lib.books.length.toLocaleString()}</b></span>
        <SourceLink list={sources} count={text.count} />
        {comicSupported && <SourceLink comic list={comicList} count={manga.count} />}
      </LibrarySearch>

      <SearchDiscovery library={lib} history={history} forget={forget} choose={changeQuery} active={visible} hidden={!!term} />

      {term && (
        <section className="results">
          <div className="search-result-tools">
            {!byTag && comicSupported && <GlassSegments className="search-segments" label="筛选结果" options={KINDS} value={kind} choose={setKind} />}
            <p className="muted results-count num" role="status">
              {byTag ? <>标签 · {filtered.length} 本</> : <>
                {filtered.length ? kind === 'comic' ? `漫画 ${filtered.length} 部` : <>
                  找到 {filtered.length} 本{kind === 'all' && countComic > 0 && ` · 漫画 ${countComic} 部`}
                </> : pending ? '正在搜索…' : kind === 'comic' && !manga.count ? '没有启用漫画源' : '暂无匹配结果'}
                {remoteTerm && total > 0 && <> · {pending ? '搜索中' : '已搜索'} {done}/{total} 个源{!pending && errors.length > 0 && errors.length < total && ' · 部分失败'}</>}
              </>}
            </p>
            {remoteTerm && total > 0 && <button type="button" className="btn btn-ghost sm"
              disabled={pending || groups.some(g => g.page?.running)}
              onClick={() => groups.forEach(g => g.refresh())}>刷新结果</button>}
            {byTag
              ? <button className="btn btn-ghost sm" onClick={() => { setByTag(false); setSubmitted(term); }}>按关键词搜索</button>
              : !remoteTerm && total > 0 && <button className="btn btn-ghost sm" onClick={() => setSubmitted(term)}>也在 {text.count + manga.count} 个源里搜</button>}
          </div>
          <Failures errors={errors} />
          <ResultList books={filtered} term={listKey} limit={limit} onOpen={open} onMore={loadMore} />
          {kind !== 'text' && (manga.more || manga.page?.errors.length > 0) && <div className="search-next">
            <button type="button" className="btn" disabled={manga.page?.running || !manga.more} onClick={manga.more}>
              {manga.page?.running ? `加载漫画 ${manga.page.done}/${manga.page.total}` : '加载更多漫画'}
            </button>
            <Failures label="漫画翻页" errors={manga.page?.errors || EMPTY} />
          </div>}
        </section>
      )}
    </div>
  );
}
