// 漫画阅读器。地址 /read/comic/:源/:漫画/:第几话（跟文字书的阅读器一样在 /read/ 下：全屏、藏导航）。
//
//   条漫：一话的图从上到下连着排，滚着看（国漫、韩漫、条漫）
//   翻页：一屏一张，点左右或按方向键翻，可以改成从右往左（日漫）；翻过最后一张进下一话
//   点屏幕中间呼出 / 收起上下两条；Esc 退出
//   取图：只取当前位置前后几张（条漫按离屏幕的远近、翻页按往后几张），离开缓冲窗口的放掉——一话一两百张全留着手机吃不消；
//         放掉的图记着宽高比，占位不塌，滚回来再取
//   进度：翻到哪记到哪（lib：comic:progress），从详情「继续看」、漫画页「最近在看」接着看
import { memo, PureComponent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useComicEnhancement } from '../comic/useComicEnhancement.js';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import FeedbackButton from '../components/FeedbackButton.jsx';
import Icon from '../components/Icon.jsx';
import { haptic, onBackButton, mobileUI, isIOS, setImmersive } from '../lib/native.js';
import { recentPages } from '../comic/recent-pages.js';
import { frameForTurn, readerBuffer } from '../comic/reader-buffer.js';
import { acctKey } from '../lib/accounts.js';
import { useComicSources } from '../comic/sources.js';
import { comicDetails, chaptersOf, chapterImages, prefetchChapter, chapterPageLoader, getProgress, saveProgress, readPath } from '../comic/library.js';
import { ensureComicShelf, comicShelfProgress, persistComicProgress } from '../comic/shelf.js';
import '../styles/comic.css';
import '../styles/reader.css';
import { LiquidTabs, Clock, swipeDir } from '../reader/chrome.jsx';
import { READER_THEMES } from '../lib/prefs.js';
import { isTouch } from '../lib/motion.js';
import { useReadingClock } from '../lib/readstats.js';
import { listBookmarks, addBookmark, removeBookmark } from '../lib/shelf.js';

const PREFS = acctKey('librarium.comic.reader');
// Keep compressed page URLs ahead of reading; only nearby page-mode images mount.
const compactBuffer = navigator.deviceMemory <= 2 || navigator.connection?.saveData;
const readPrefs = () => { try { return { mode: 'scroll', rtl: false, theme: 'night', spread: false, enhance: false, ...JSON.parse(localStorage.getItem(PREFS) || '{}') }; } catch { return { mode: 'scroll', rtl: false, theme: 'night', spread: false, enhance: false }; } };

// Decode before committing an image, and keep its geometry after eviction.
// WKWebView can reject decode() for an otherwise loaded image: load is the
// fallback, never a retry loop. No createImageBitmap/canvas copy on iOS 15.
async function preparedPage(url, signal, decode) {
  const image = new Image();
  image.decoding = 'async';
  let abort;
  try {
    await new Promise((resolve, reject) => {
      abort = () => { image.removeAttribute('src'); reject(new DOMException('已取消', 'AbortError')); };
      image.onload = resolve;
      image.onerror = () => reject(new Error('图片无法解码'));
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) return abort();
      image.src = url;
    });
    if (decode && image.decode) {
      if (isIOS) await image.decode().catch(() => {});
      else await image.decode();
    }
    if (signal.aborted) throw new DOMException('已取消', 'AbortError');
    return { url, width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    signal.removeEventListener('abort', abort);
    image.onload = image.onerror = null;
  }
}
// Each buffer notification changes only a few entries. Keep untouched image DOM
// and placeholders out of progress/chrome updates; no download scheduling changes.
const ComicScrollPage = memo(function ComicScrollPage({ index, entry, ratio, ratios, onRetry }) {
  return <div className={`cr-page ${entry?.url ? 'is-loaded' : ratio ? 'has-ratio' : ''}`} data-page={index} style={ratio ? { aspectRatio: `1 / ${ratio}` } : undefined}>
    {entry?.url ? <img src={entry.url} decoding="async" width={entry.width} height={entry.height} alt={`第 ${index + 1} 张`} draggable="false" onLoad={e => { const im = e.currentTarget; if (im.naturalWidth) ratios.current[index] = im.naturalHeight / im.naturalWidth; }} />
      : entry?.error ? <button className="cr-ph is-error" onClick={e => { e.stopPropagation(); onRetry(index, entry); }}>第 {index + 1} 张没取到（{entry.error}）· {entry.reopen ? '重新打开本话' : '点一下重试'}</button>
      : <span className="cr-ph num">{index + 1}</span>}
  </div>;
});
class ComicStrip extends PureComponent {
  getSnapshotBeforeUpdate(previous) {
    const { images, pages, scroller } = this.props;
    const root = scroller.current;
    if (!root || images !== previous.images) return null;
    let middle;
    // Numeric page keys follow document order. Hold the sibling after the last
    // changed row above the reading position, which can also be the chapter end.
    for (const [i, page] of Object.entries(pages).reverse()) {
      if (!page.width || previous.pages[i]?.width) continue;
      const row = root.children[i];
      const ratio = `1 / ${page.height / page.width}`;
      if (!row || (!previous.pages[i]?.error && row.style.aspectRatio === ratio)) continue;
      if (middle === undefined) {
        if (root.scrollTop <= 0) return null;
        const rect = root.getBoundingClientRect();
        middle = rect.top + rect.height / 2;
      }
      if (row.getBoundingClientRect().bottom > middle) continue;
      const anchor = row.nextElementSibling;
      return anchor ? { anchor, top: anchor.getBoundingClientRect().top } : null;
    }
    return null;
  }

  componentDidUpdate(previousProps, previousState, snapshot) {
    if (!snapshot) return;
    const delta = snapshot.anchor.getBoundingClientRect().top - snapshot.top;
    if (delta) this.props.scroller.current.scrollTop += delta;
  }

  render() {
    const { images, pages, ratios, onRetry } = this.props;
    return images.map((_, i) => <ComicScrollPage key={i} index={i} entry={pages[i]} ratio={ratios.current[i]} ratios={ratios} onRetry={onRetry} />);
  }
}

export default function ComicReader() {
  const { sourceId = '', comicId = '', index = '0' } = useParams();
  const { state } = useLocation();
  const nav = useNavigate();
  const sources = useComicSources();
  const sourceName = sources?.find(e => e.id === sourceId)?.name || '';
  const at = Math.max(0, Number(index) || 0);

  const [prefs, setPrefsState] = useState(readPrefs);
  const setPrefs = (patch) => setPrefsState(p => { const n = { ...p, ...patch }; try { localStorage.setItem(PREFS, JSON.stringify(n)); } catch {} return n; });
  const stripMode = useRef(prefs.mode === 'scroll');
  stripMode.current = prefs.mode === 'scroll';
  const [chrome, setChrome] = useState(true);
  const [panel, setPanel] = useState('');
  const [pinned, setPinned] = useState(false);
  const [marks, setMarks] = useState([]);
  const [toast, setToast] = useState('');
  const [scrub, setScrub] = useState(null);
  const [wide, setWide] = useState(() => innerWidth >= 1000);
  const touchUI = useMemo(() => mobileUI || isTouch(), []);
  const stamp = useReadingClock();
  const id = `comic:${sourceId}:${comicId}`;
  const theme = READER_THEMES[prefs.theme] || READER_THEMES.night;
  const sidebar = panel === 'toc' && !touchUI;
  const spread = prefs.mode === 'page' && prefs.spread && wide;
  const spreadRef = useRef(spread);
  spreadRef.current = spread;

  const [details, setDetails] = useState(null);
  const [images, setImages] = useState(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const lastRetry = useRef(0);
  const [pages, setPages] = useState({});     // 第几张 → { url } | { error }
  const ratios = useRef({});                    // 第几张 → 高 / 宽（放掉的图占位用）
  const [cur, setCur] = useState(0);
  // 只记单页翻动实际请求的目标和前两张，与缓冲区保留的后两张对应。
  const [turns, setTurns] = useState([]);
  useEffect(() => { setTurns(last => last.length ? [] : last); }, [images, prefs.mode, prefs.rtl, spread]);
  const [displayed, setDisplayed] = useState(null);
  const [displayedURL, setDisplayedURL] = useState('');
  const paintedCurrent = displayedURL && pages[displayed]?.url === displayedURL;
  const scroller = useRef(null);
  const enhance = prefs.enhance === true;
  const unavailable = useComicEnhancement(scroller, enhance);
  const bookmarkPage = prefs.mode === 'page' && paintedCurrent ? displayed : cur;
  const bookmarkRef = `${at}:${bookmarkPage}`;
  const bookmarked = marks.some(m => m.ref === bookmarkRef);
  useEffect(() => { let alive = true; listBookmarks(id).then(m => alive && setMarks(m)); return () => { alive = false; }; }, [id]);
  useEffect(() => { const resize = () => setWide(innerWidth >= 1000); addEventListener('resize', resize); return () => removeEventListener('resize', resize); }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 1800); return () => clearTimeout(t); }, [toast]);
  useEffect(() => { if (panel === 'toc') document.querySelector('.rd-toc .is-current')?.scrollIntoView({ block: 'center' }); }, [panel, at]);

  const pendingProgress = useRef(null), progressTimer = useRef(0), loadedKey = useRef('');
  const flushProgress = () => {
    clearTimeout(progressTimer.current);
    const entry = pendingProgress.current; pendingProgress.current = null;
    if (entry) persistComicProgress(entry.id, entry.progress).catch(() => {});
  };
  useEffect(() => {
    const flushHidden = () => { if (document.visibilityState === 'hidden') flushProgress(); };
    document.addEventListener('visibilitychange', flushHidden);
    return () => { document.removeEventListener('visibilitychange', flushHidden); flushProgress(); };
  }, [id]);
  const buffer = useRef(null);
  const stage = useRef(null);
  const recent = useMemo(() => compactBuffer ? null : recentPages(), [id]);
  useEffect(() => {
    if (!recent) return;
    const clear = () => recent.clear();
    const hidden = () => { if (document.hidden) clear(); };
    window.addEventListener('memorywarning', clear);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('memorywarning', clear);
      document.removeEventListener('visibilitychange', hidden);
      clear();
    };
  }, [recent]);
  const [carry, setCarry] = useState([]);
  const carryRef = useRef([]);
  const carryTarget = useRef('');
  const releaseCarry = () => { carryRef.current.forEach(p => URL.revokeObjectURL(p.url)); carryRef.current = []; };
  useEffect(() => () => releaseCarry(), []);
  useEffect(() => {
    if (prefs.mode === 'scroll') {
      if (carryRef.current.length) { releaseCarry(); setCarry([]); }
      setDisplayed(null); setDisplayedURL('');
      return;
    }
    // 预热命中时，新话的数据可能先于旧画面的卸载到达。等新图真正可见再交接。
    if (paintedCurrent && carryRef.current.length && carryTarget.current === `${id}:${at}` &&
        loadedKey.current === carryTarget.current && !carryRef.current.some(p => p.url === displayedURL)) {
      releaseCarry(); setCarry([]);
    }
  }, [displayed, displayedURL, images, id, at, prefs.mode]);
  const direction = useRef(1);
  const previousCur = useRef(0);
  const startAt = useRef(null);                 // 进这一话时要停在第几张


  const chapters = useMemo(() => (details ? chaptersOf(details) : []), [details]);
  const chapter = chapters[at];
  const title = state?.title || details?.title || '';   // 打开时带来的书名优先（名作用名单里的简体写法），源里的原名只是兜底
  const cover = details?.cover || state?.cover || '';

  useEffect(() => { setImmersive(true); return () => setImmersive(false); }, []);

  // 详情（章节表）→ 这一话的图片地址
  useEffect(() => {
    let alive = true;
    const refresh = lastRetry.current !== retry;
    lastRetry.current = retry;
    if (refresh) recent?.clear();
    flushProgress(); loadedKey.current = '';
    // 上一话的图：没取完的中止，取到的放掉
    buffer.current?.destroy(); buffer.current = null;
    setError(''); setImages(null); setPages({}); setDisplayed(null); setDisplayedURL(''); ratios.current = {}; direction.current = 1;
    (async () => {
      const d = await comicDetails(sourceId, comicId, { refresh });
      if (!alive) return;
      setDetails(d);
      const list = chaptersOf(d), c = list[at];
      // 旧目录里的章号可能已经失效。目录重新排序时仍然打开用户原来选的那话。
      if (refresh && chapter && chapter.id !== c?.id) {
        const moved = list.findIndex(item => item.id === chapter.id);
        if (moved >= 0) {
          nav(readPath(sourceId, comicId, moved), { replace: true, state });
          return;
        }
      }
      if (!c) throw new Error('没有这一话');
      ensureComicShelf({ sourceId, sourceName, comicId, title: state?.title || d.title || '', cover: d.cover || state?.cover || '' })
        .catch(() => { if (alive) setToast('未能加入书架，仍可继续阅读'); });
      const [urls, saved] = await Promise.all([
        chapterImages(sourceId, comicId, c.id, { refresh }),
        getProgress(sourceId, comicId),
      ]);
      if (!alive) return;
      // 导航带来的页码只在比记下的进度新时才算（刷新页面时 history 里还留着当初的 page: 0，不能盖掉后来看到的地方）
      const asked = state?.page != null && !(saved?.index === at && saved.at > (state.at || 0));
      const fromEnd = asked && state.page === -1;
      // 倒翻从最后一组开始。奇数长度的末张独占一组，书签和进度仍指向用户选的那张。
      const last = urls.length - 1;
      const want = fromEnd ? (spreadRef.current ? last - last % 2 : last)
        : asked ? state.page : saved?.index === at ? saved.page : 0;
      direction.current = fromEnd ? -1 : 1;
      startAt.current = Math.min(Math.max(0, want || 0), urls.length - 1);
      previousCur.current = startAt.current; curRef.current = startAt.current;
      setCur(startAt.current);
      loadedKey.current = `${id}:${at}`;
      setImages(urls);
    })().catch(e => { if (alive) setError(e?.message || '打不开'); });
    return () => { alive = false; };
    // state 只在进这一话时读一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId, comicId, at, retry]);

  const epId = chapter?.id ?? null;
  const curRef = useRef(cur);
  curRef.current = cur;
  useEffect(() => {
    if (!images || loadedKey.current !== `${id}:${at}`) return;
    // Coalesce ready-image publications at the paint boundary. The buffer still
    // completes/pumps each download immediately; only strip mounting is batched.
    // Page mode has few nodes and keeps its original immediate publication.
    let publishFrame = 0, latestPages, lastTarget;
    const publish = () => {
      publishFrame = 0;
      if (loadedKey.current === `${id}:${at}`) setPages(latestPages);
    };
    const loadPage = chapterPageLoader(sourceId, comicId, epId, images, indices => pool.forgetErrors(indices), recent);
    const pool = readerBuffer({ length: images.length, ahead: compactBuffer ? 4 : 8,
      maxAheadPixels: (compactBuffer ? 8 : 16) * 1024 * 1024,
      warm: loadPage.warm,
      load: async (i, { signal, front }) => {
        const url = await loadPage(i, { signal, front });
        try { return await preparedPage(url, signal, front || Math.abs(i - curRef.current) <= 1); }
        catch (error) {
          URL.revokeObjectURL(url);
          if (!signal.aborted) recent?.clear(); // Retry corrupt image data from the source.
          throw error;
        }
      },
      change: next => {
        for (const [i, page] of Object.entries(next)) if (page.width) ratios.current[i] = page.height / page.width;
        // Do not hold the first visible strip tile for the batch of speculative pages.
        const target = next[curRef.current]?.url;
        const immediate = !stripMode.current || (target && target !== lastTarget);
        lastTarget = target;
        latestPages = next;
        if (immediate) { cancelAnimationFrame(publishFrame); publish(); return; }
        if (!publishFrame) publishFrame = requestAnimationFrame(publish);
      },
    });
    buffer.current = pool;
    return () => { cancelAnimationFrame(publishFrame); pool.destroy(); if (buffer.current === pool) buffer.current = null; };
  }, [images, sourceId, comicId, epId, id, at, recent]);

  const currentReady = !!pages[cur]?.url;
  useEffect(() => {
    if (cur !== previousCur.current) direction.current = cur < previousCur.current ? -1 : 1;
    previousCur.current = cur;
    const pin = prefs.mode !== 'page' || !paintedCurrent ? [] : [displayed, ...(spread ? [displayed + 1] : [])];
    if (loadedKey.current === `${id}:${at}`) buffer.current?.window(cur, { pin, reverse: direction.current < 0, spread });
  }, [cur, images, displayed, displayedURL, spread, id, at, prefs.mode]);
  const again = useCallback((i, entry) => {
    if (entry?.reopen) setRetry(n => n + 1);
    else buffer.current?.retry(i);
  }, []);
  const secondMissing = spread && cur + 1 < images?.length && !pages[cur + 1]?.url;
  const waiting = !paintedCurrent || displayed !== cur || !images || secondMissing;
  const pendingPage = !currentReady || !secondMissing ? cur : cur + 1;
  const failedPage = pages[cur]?.error ? cur : secondMissing && pages[cur + 1]?.error ? cur + 1 : null;

  // 连翻时让迟到的图片跟上手势。cur 仍是最终目标，进度和书签始终跟随已上屏的图片。
  const framePage = prefs.mode === 'page' && !spread && paintedCurrent
    ? frameForTurn(pages, cur, displayed, turns) : cur;
  // Keep the last painted page until all images of the next spread have loaded.
  // Stable image nodes prevent a decoded page being replaced by a blank <img>.
  const showPrepared = () => {
    if (prefs.mode !== 'page' || !stage.current || loadedKey.current !== `${id}:${at}`) return;
    const wanted = [framePage, ...(spread && cur + 1 < (images?.length || 0) ? [cur + 1] : [])];
    if (wanted.every(i => {
      const im = stage.current.querySelector(`[data-image="${i}"]`);
      return im?.complete && im.naturalWidth > 0 && im.src === pages[i]?.url;
    })) {
      setDisplayedURL(pages[framePage].url);
      setDisplayed(framePage);
    }
  };
  useEffect(showPrepared, [cur, framePage, pages, spread, prefs.mode]);

  // Warm the next chapter's opening pages when reading forward.
  useEffect(() => {
    const next = chapters[at + 1];
    if (loadedKey.current === `${id}:${at}` && images && currentReady && next && direction.current > 0 && cur >= Math.max(0, images.length - 5)) {
      prefetchChapter(sourceId, comicId, next.id, 0, { recent });
    }
  }, [images, currentReady, cur, at, chapters, sourceId, comicId, id, recent]);

  // 进度
  useEffect(() => {
    if (!images || !chapter || loadedKey.current !== `${id}:${at}`) return;
    const page = prefs.mode === 'page' ? (paintedCurrent ? displayed : null) : cur;
    if (page == null) return;
    saveProgress({ sourceId, sourceName, comicId, title, cover, index: at, chapter: chapter.title, page, pages: images.length });
    const progress = comicShelfProgress({ index: at, page, pages: images.length, chapters: chapters.length, chapter: chapter.title });
    pendingProgress.current = { id, progress };
    clearTimeout(progressTimer.current);
    progressTimer.current = setTimeout(flushProgress, 500);
    return () => clearTimeout(progressTimer.current);
  }, [cur, displayed, displayedURL, prefs.mode, images, chapter, at, sourceId, comicId, sourceName, title, cover]);

  // ---------- 条漫：滚动 ----------
  const scrollMode = prefs.mode === 'scroll';
  useEffect(() => {
    if (!scrollMode || !images || !scroller.current) return;
    const root = scroller.current;
    const els = [...root.querySelectorAll('[data-page]')];
    // 跳到要停的那张（只在刚进这一话时）
    if (startAt.current != null) { els[startAt.current]?.scrollIntoView({ block: 'start' }); startAt.current = null; }
    // 屏幕中线压着的那张就是「当前页」
    const middle = new IntersectionObserver((es) => es.forEach(e => e.isIntersecting && setCur(Number(e.target.dataset.page))), { root, rootMargin: '-49% 0px -49% 0px' });
    els.forEach(el => middle.observe(el));
    return () => middle.disconnect();
  }, [scrollMode, images]);

  // ---------- 翻章 ----------
  const go = useCallback((i, page = 0) => {
    if (i < 0 || i >= chapters.length || i === at) return;
    if (!scrollMode && paintedCurrent) {
      const outgoing = [displayed, ...(spread ? [displayed + 1] : [])].map(n => buffer.current?.detach(n) || pages[n]).filter(page => page?.url);
      if (outgoing.length) { releaseCarry(); carryRef.current = outgoing; setCarry(outgoing); }
    }
    if (carryRef.current.length) carryTarget.current = `${id}:${i}`;
    nav(readPath(sourceId, comicId, i), { replace: true, state: { title, cover, page, at: Date.now() } });
  }, [at, chapters.length, nav, sourceId, comicId, title, cover, scrollMode, displayed, displayedURL, spread, id, pages]);
  const leave = useCallback(() => (window.history.state?.idx > 0 ? nav(-1) : nav('/explore?kind=comic', { replace: true })), [nav]);

  // ---------- 翻页 ----------
  const flip = useCallback((d) => {
    if (!images) return;
    // 从第二张的书签或单页位置切换双页，向前翻时仍要能读到第一张。
    const page = curRef.current;
    const n = spread && d < 0 && page === 1 ? 0 : page + d * (spread ? 2 : 1);
    if (n >= images.length) go(at + 1);
    else if (n < 0) go(at - 1, -1);
    else {
      if (!scrollMode && !spread) setTurns(last => [n, ...last.slice(0, 2)]);
      curRef.current = n; setCur(n);
      if (scrollMode) scroller.current?.querySelector(`[data-page="${n}"]`)?.scrollIntoView({ block: 'start' });
    }
  }, [images, go, at, spread, scrollMode]);

  const toggleBookmark = useCallback(async () => {
    if (prefs.mode === 'page' && !paintedCurrent) return;
    try {
      setMarks(bookmarked ? await removeBookmark(id, bookmarkRef) : await addBookmark(id, { ref: bookmarkRef, label: `${chapter?.title || title} · 第 ${bookmarkPage + 1} 张` }));
      setToast(bookmarked ? '已移除书签' : '已添加书签');
      haptic('light');
    } catch { setToast('书签没存上，请重试'); }
  }, [id, bookmarkRef, bookmarked, chapter, title, bookmarkPage, prefs.mode, paintedCurrent]);
  const escape = useCallback(() => {
    if (panel) { setPanel(''); setPinned(false); }
    else if (chrome) setChrome(false);
    else leave();
  }, [panel, chrome, leave]);
  useEffect(() => onBackButton(() => { if (document.documentElement.classList.contains('feedback-open')) return false; escape(); return true; }), [escape]);
  useEffect(() => {
    const onKey = e => {
      if (document.documentElement.classList.contains('feedback-open') || e.target?.closest?.('input, select, textarea')) return;
      stamp();
      if (e.key === 'Escape') { e.preventDefault(); escape(); }
      else if (e.target?.closest?.('button, a, [role="tab"]') && e.key === ' ') return;
      else if (e.key.toLowerCase() === 't') { setChrome(true); setPanel(p => p === 'toc' ? '' : 'toc'); }
      else if (e.key.toLowerCase() === 'b') toggleBookmark();
      else if (e.key === '[') go(at - 1);
      else if (e.key === ']') go(at + 1);
      else if ([prefs.rtl ? 'ArrowLeft' : 'ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); flip(1); }
      else if ([prefs.rtl ? 'ArrowRight' : 'ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); flip(-1); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [prefs.rtl, flip, go, at, escape, toggleBookmark]);
  const gesture = useRef(null), suppressTap = useRef(0);
  const onTap = e => {
    if (Date.now() < suppressTap.current || e.target.closest('button')) return;
    const r = scroller.current.getBoundingClientRect(), x = (e.clientX - r.left) / r.width;
    if (x > .33 && x < .67) { setPanel(''); setChrome(c => !c); return; }
    flip((x < .33) === prefs.rtl ? 1 : -1);
  };
  // 拖动只移动已上屏的这一张和已就绪的相邻节点。松手仍由 flip / showPrepared 负责换页与进度。
  const slide = useRef(null);
  const clearSlide = () => {
    const pair = slide.current;
    if (!pair) return;
    slide.current = null;
    clearTimeout(pair.timer);
    pair.anims?.forEach(a => a.cancel());
    for (const frame of pair.frames) {
      delete frame.dataset.sliding;
      frame.style.transform = '';
      frame.style.visibility = '';
    }
  };
  useEffect(() => () => { gesture.current = null; clearSlide(); }, [images, scrollMode, spread, prefs.rtl]);
  const settleSlide = direction => {
    const pair = slide.current;
    if (!pair || pair.anims) return;
    if ((direction && pair.direction !== direction) || !pair.frames[0].animate ||
        matchMedia('(prefers-reduced-motion: reduce)').matches) { clearSlide(); return; }
    // 与文字阅读器一致，过页 300ms，未翻过时回弹 350ms。新手势可随时接管。
    const duration = direction ? 300 : 350;
    const target = direction ? -pair.offset : 0;
    pair.anims = pair.frames.map((frame, i) => frame.animate([
      { transform: frame.style.transform },
      { transform: `translate3d(${target + i * pair.offset}px,0,0)` },
    ], { duration, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'forwards' }));
    const done = () => { if (slide.current === pair) clearSlide(); };
    pair.anims[0].onfinish = done;
    pair.timer = setTimeout(done, duration + 100);
  };
  const onTouchCancel = () => {
    gesture.current = null; suppressTap.current = Date.now() + 700;
    settleSlide(0);
  };
  const onTouchStart = e => {
    if (e.touches.length !== 1) { onTouchCancel(); return; }
    clearSlide();
    if (e.target.closest('button')) { onTouchCancel(); return; }
    const quickTap = suppressTap.current > Date.now();
    suppressTap.current = 0;
    const { clientX: x, clientY: y } = e.touches[0];
    const follow = !scrollMode && !spread && paintedCurrent && displayed === cur &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches;
    gesture.current = { x, y, quickTap, start: e.timeStamp, track: [[x, e.timeStamp]], width: follow ? stage.current?.clientWidth : 0, page: cur };
  };
  const onTouchMove = e => {
    const g = gesture.current;
    if (!g) return;
    if (e.touches.length !== 1) { onTouchCancel(); return; }
    const { clientX: x, clientY: y } = e.touches[0], dx = x - g.x;
    if (Math.max(Math.abs(dx), Math.abs(y - g.y)) > 8) g.moved = true;
    g.track.push([x, e.timeStamp]);
    g.track = g.track.filter(([, t]) => e.timeStamp - t <= 150);
    if (!g.width || !stage.current || g.page !== cur || displayed !== cur) return;
    if (!g.horizontal && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(y - g.y) * 1.3) g.horizontal = true;
    if (!g.horizontal) return;
    const direction = -Math.sign(dx);
    if (slide.current?.direction !== direction) clearSlide();
    if (!direction) return;
    if (!slide.current) {
      const neighbor = cur + (prefs.rtl ? -direction : direction);
      const im = stage.current.querySelector(`[data-image="${neighbor}"]`);
      const current = stage.current.querySelector('.cr-frame.is-visible');
      if (!current || !im?.complete || !im.naturalWidth || im.src !== pages[neighbor]?.url) return;
      if (enhance) im.parentElement.dataset.sliding = '';
      slide.current = { direction, offset: direction * g.width, frames: [current, im.parentElement] };
    }
    const pair = slide.current;
    const shift = Math.max(-g.width, Math.min(g.width, dx));
    pair.frames.forEach((frame, i) => {
      frame.style.visibility = 'visible';
      frame.style.transform = `translate3d(${shift + i * pair.offset}px,0,0)`;
    });
  };
  const onTouchEnd = e => {
    const g = gesture.current; gesture.current = null;
    if (!g) return;
    const { clientX: x, clientY: y } = e.changedTouches[0], dx = x - g.x, dy = y - g.y;
    const moved = g.moved || Math.max(Math.abs(dx), Math.abs(dy)) > 8;
    // 连翻时浏览器可能吞掉紧接滑动的 click。短点按在松手时处理，过滤随后合成的重复 click。
    if (g.quickTap && !moved && !scrollMode && !spread && e.timeStamp - g.start < 400) {
      onTap({ clientX: x, target: e.target });
      suppressTap.current = Date.now() + 500;
      return;
    }
    if (moved) suppressTap.current = Date.now() + 500;
    const horizontal = Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.3;
    const d = horizontal ? swipeDir(dx, g.track, x, e.timeStamp) : 0;
    settleSlide(d);
    if (d) flip(prefs.rtl ? -d : d);
    else if (!horizontal && !g.horizontal && dy >= 72 && g.y < 100 && (!scrollMode || scroller.current?.scrollTop === 0)) toggleBookmark();
  };

  // 翻页模式：滚轮也翻（一下一页，连着滚不连翻）
  const wheelAt = useRef(0);
  const onWheel = (e) => {
    if (e.ctrlKey || scrollMode || Math.abs(e.deltaY) < 20 || performance.now() - wheelAt.current < 350) return;
    wheelAt.current = performance.now();
    flip(e.deltaY > 0 ? 1 : -1);
  };

  const jump = (i) => {
    setTurns([]);
    curRef.current = i; setCur(i);
    if (scrollMode) scroller.current?.querySelector(`[data-page="${i}"]`)?.scrollIntoView({ block: 'start' });
  };

  const next = chapters[at + 1];
  const staged = new Map(carry.map((p, i) => [p.url, { ...p, i: null, visible: !paintedCurrent, second: carry.length > 1 && i === 1 }]));
  const stagedIndices = new Set([displayed, ...(spread && displayed != null ? [displayed + 1] : []), framePage, cur + 1, ...(spread ? [cur + 2, cur + 3] : [])]);
  if (touchUI && !scrollMode && !spread) stagedIndices.add(cur - 1);
  for (const i of stagedIndices) {
    if (i == null || i < 0 || i >= (images?.length || 0) || !pages[i]?.url) continue;
    if (staged.has(pages[i].url) && !paintedCurrent) continue;
    const visible = paintedCurrent && (i === displayed || (spread && i === displayed + 1));
    staged.set(pages[i].url, { ...pages[i], i, visible, second: spread && i === (visible ? displayed : cur) + 1 });
  }

  const tabs = [{ id: 'toc', label: '目录', icon: 'grid' }, { id: 'progress', label: '进度', icon: 'explore' }, { id: 'marks', label: '书签', icon: 'copy' }, { id: 'mode', label: '阅读方式', icon: 'book' }, { id: 'theme', label: '纸张', icon: 'sparkle' }];
  const progressBar = <div className="rd-progress"><span className="num">{images ? `${cur + 1} / ${images.length}` : '—'}</span><div className="rd-slider"><div className="rd-track"><i style={{ width: `${(scrub ?? cur) / Math.max(1, (images?.length || 1) - 1) * 100}%` }} /></div>
    {scrub != null && <span className="rd-bubble glass" style={{ left: `${scrub / Math.max(1, (images?.length || 1) - 1) * 100}%` }}><b>第 {scrub + 1} 张</b><span>{chapter?.title}</span></span>}
    <input type="range" min="0" max={Math.max(0, (images?.length || 1) - 1)} value={scrub ?? cur} aria-label="本话进度" disabled={!images}
      onChange={e => { const n = +e.target.value; setScrub(n); jump(n); }} onPointerUp={() => setScrub(null)} onPointerCancel={() => setScrub(null)} onBlur={() => setScrub(null)} onKeyUp={() => setScrub(null)} />
  </div></div>;
  return (
    <main className={`reader2 comic-reader2 ${touchUI ? 'is-touch' : 'is-desk'} ${chrome ? 'is-open' : ''} ${sidebar ? 'toc-open' : ''} ${sidebar && pinned ? 'has-sidebar' : ''} mode-${scrollMode ? 'scrolled' : 'paginated'}`}
      data-paper={prefs.theme} data-theme={['paper', 'sepia'].includes(prefs.theme) ? 'light' : 'dark'} style={{ background: theme.chrome, '--rd-page': theme.page, '--rd-text': theme.text, '--rd-link': theme.link }}
      onPointerDown={stamp} onWheel={stamp} onPointerMove={e => { if (!touchUI && (e.clientY < 45 || e.clientY > innerHeight - 55)) setChrome(true); }}>
      <div className="rd-stage">
        <div className="rd-ambient rd-ambient-top">{chapter?.title || title}</div>
        <div className="cr-scroll" ref={scroller} onClick={onTap} onWheel={onWheel} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={onTouchCancel}>
        {error && (
          <div className="cr-message is-error">
            <p>{error}</p>
            <div className="cr-message-actions">
              <button className="btn sm" onClick={(e) => { e.stopPropagation(); setRetry(n => n + 1); }}><Icon name="refresh" size={15} />再试一次</button>
              <FeedbackButton category="漫画源" label="反馈问题" className="btn btn-ghost sm" />
              {next && <button className="btn btn-ghost sm" onClick={(e) => { e.stopPropagation(); go(at + 1); }}>下一话</button>}
            </div>
          </div>
        )}
        {!error && !images && !carry.length && <div className="cr-message"><p>正在打开{chapter ? `「${chapter.title}」` : ''}…</p></div>}
        {images && scrollMode && (
          <>
            <ComicStrip images={images} pages={pages} ratios={ratios} onRetry={again} scroller={scroller} />
            <div className="cr-end">
              <p>{chapter?.title} 完</p>
              {next ? <button className="btn btn-gold" onClick={(e) => { e.stopPropagation(); go(at + 1); }}>下一话：{next.title}</button> : <p className="muted">已经是最后一话</p>}
            </div>
          </>
        )}
        {(images || carry.length > 0) && !scrollMode && <div ref={stage} className={`cr-stage cr-buffered ${spread ? 'is-spread' : ''}`} aria-busy={waiting && failedPage == null && !error}>
          {[...staged.values()].map(p => {
            const right = spread && p.second !== prefs.rtl;
            return <div key={p.url} className={`cr-frame${p.visible ? ' is-visible' : ''}${right ? ' is-right' : ''}`} aria-hidden={!p.visible} style={{ width: spread ? '50%' : '100%', left: right ? '50%' : 0 }}>
              <img data-image={p.i ?? undefined} src={p.url} decoding="async" width={p.width} height={p.height} alt={p.i == null ? '上一话末页' : `第 ${p.i + 1} 张`} draggable="false" onLoad={showPrepared} />
            </div>;
          })}
          {waiting && !error && <div className={`cr-page-status ${paintedCurrent || carry.length ? 'over-page' : ''}`} role="status">
            {failedPage != null ? <button className="cr-ph is-error" onClick={e => { e.stopPropagation(); again(failedPage, pages[failedPage]); }}>
              {pages[failedPage].reopen ? pages[failedPage].error + ' · 重新打开本话' : '第 ' + (failedPage + 1) + ' 张加载失败 · 点一下重试'}
            </button> : <span>{images ? `正在准备第 ${pendingPage + 1} 张…` : '正在准备章节…'}</span>}
          </div>}
        </div>}
      </div>

        <div className="rd-ambient rd-ambient-bottom"><span>本话 第 {cur + 1} / {images?.length || '—'} 张 · 还剩 {Math.max(0, (images?.length || 1) - cur - 1)} 张</span><Clock /></div>
      </div>
      {touchUI && !chrome && <button className="rd-menu-trigger" aria-label="打开阅读菜单" onClick={() => setChrome(true)}><Icon name="grid" size={18} /></button>}
      <button className={`rd-ribbon ${bookmarked ? 'on' : ''}`} aria-label={bookmarked ? '移除本页书签' : '为本页加书签'} aria-pressed={bookmarked} onClick={toggleBookmark}><svg viewBox="0 0 22 40"><path d="M1 0h20v38l-10-8-10 8z" /></svg></button>
      {!touchUI && !scrollMode && <><button className="rd-edge l glass" aria-label="上一页" onClick={() => flip(prefs.rtl ? 1 : -1)}><Icon name="back" /></button><button className="rd-edge r glass" aria-label="下一页" onClick={() => flip(prefs.rtl ? -1 : 1)}><Icon name="arrow" /></button></>}
      <header className={`rd-top glass ${chrome ? 'show' : ''}`}>
        <button className="rd-btn" onClick={leave} aria-label="退出阅读"><Icon name="back" size={20} /><span className="hide-sm">书架</span></button>
        <div className="rd-title"><strong>{title || 'EBOOK'}</strong><small>{chapter?.title}</small></div>
        <div className="rd-group">{!touchUI && <button className="rd-btn" onClick={() => setPanel(p => p === 'toc' ? '' : 'toc')}><Icon name="grid" size={18} />目录</button>}<button className={`rd-btn ${bookmarked ? 'on' : ''}`} aria-label="书签" onClick={toggleBookmark}><Icon name="book" size={18} /></button></div>
      </header>
      <footer className={`rd-bottom ${chrome ? 'show' : ''}`}>
        {touchUI ? <div className="rd-dock glass"><LiquidTabs value={panel} onChange={setPanel} className="dock" items={tabs} /></div> : <div className="rd-deskbar glass"><button className="rd-btn" aria-label="上一话" disabled={at <= 0} onClick={() => go(at - 1)}>«</button>{progressBar}<button className="rd-btn" aria-label="下一话" disabled={!next} onClick={() => go(at + 1)}>»</button><span className="rd-sep" /><LiquidTabs value={panel} onChange={setPanel} items={tabs.slice(2)} /></div>}
      </footer>
      {panel && !(sidebar && pinned) && <div className={`rd-scrim ${sidebar ? 'light' : ''}`} onClick={() => setPanel('')} />}
      {panel && <section className={`rd-panel glass ${sidebar ? 'as-sidebar' : 'as-pop'} panel-${panel}`} role="dialog" aria-label={tabs.find(t => t.id === panel)?.label}>
        <div className="rd-panel-head"><h2 className="serif">{tabs.find(t => t.id === panel)?.label}</h2>{sidebar && <button className={`rd-btn sm ${pinned ? 'on' : ''}`} onClick={() => setPinned(v => !v)}>{pinned ? '已固定' : '固定'}</button>}<button className="rd-btn sm" aria-label="关闭面板" onClick={() => setPanel('')}><Icon name="close" size={16} /></button></div>
        {panel === 'toc' && <><div className="rd-panel-sub">共 {chapters.length} 话</div><ol className="rd-toc">{chapters.map((c, i) => <li key={i} className={`${i === at ? 'is-current' : ''} ${i < at ? 'is-read' : ''}`}><button onClick={() => { go(i); if (!pinned || touchUI) setPanel(''); }}>{c.title}</button></li>)}</ol></>}
        {panel === 'progress' && <div className="rd-progress-panel"><p className="rd-now serif">{chapter?.title}</p>{progressBar}<div className="rd-row"><button className="rd-btn" disabled={at <= 0} onClick={() => go(at - 1)}>上一话</button><button className="rd-btn" onClick={() => flip(-1)}>上一张</button><button className="rd-btn" onClick={() => flip(1)}>下一张</button><button className="rd-btn" disabled={!next} onClick={() => go(at + 1)}>下一话</button></div></div>}
        {panel === 'marks' && <><button className="rd-btn" onClick={toggleBookmark}>{bookmarked ? '移除本页书签' : '＋ 本页书签'}</button><ol className="rd-toc rd-notes">{marks.map(m => <li key={m.ref} className="rd-mark"><button onClick={() => { const [i, p] = m.ref.split(':').map(Number); if (i === at) jump(p); else go(i, p); setPanel(''); }}>{m.label}<small>{new Date(m.createdAt).toLocaleDateString()}</small></button><button className="rd-btn" aria-label="删除书签" onClick={async () => setMarks(await removeBookmark(id, m.ref))}><Icon name="close" size={16} /></button></li>)}</ol>{!marks.length && <p className="rd-empty">点右上角丝带，记下这一张。</p>}</>}
        {panel === 'mode' && <div className="rd-settings">
          <div className="cr-enhance-row">
            <div><strong id="cr-enhance-title">画质增强</strong>
              <small id="cr-enhance-detail" aria-live="polite">{unavailable || '放大低清漫画时，增强线条和文字'}</small>
            </div>
            <button className="cr-enhance-toggle" type="button" role="switch" aria-checked={enhance}
              aria-labelledby="cr-enhance-title" aria-describedby="cr-enhance-detail"
              onClick={() => setPrefs({ enhance: !enhance })}><span /></button>
          </div>
          <label>页面布局</label><LiquidTabs value={prefs.mode} onChange={v => { if (v) { startAt.current = cur; setPrefs({ mode: v }); } }} items={[{ id: 'scroll', label: '上下条漫' }, { id: 'page', label: '左右翻页' }]} /><label>阅读方向</label><LiquidTabs value={prefs.rtl ? 'rtl' : 'ltr'} onChange={v => v && setPrefs({ rtl: v === 'rtl' })} items={[{ id: 'ltr', label: '从左往右' }, { id: 'rtl', label: '从右往左' }]} /><label>宽屏翻页</label><LiquidTabs value={prefs.spread ? 'double' : 'single'} onChange={v => v && setPrefs({ spread: v === 'double' })} items={[{ id: 'single', label: '单页' }, { id: 'double', label: '双页' }]} /></div>}
        {panel === 'theme' && <div className="rd-settings"><label>纸张</label><div className="rd-papers">{Object.entries(READER_THEMES).map(([key, t]) => <button key={key} className={prefs.theme === key ? 'on' : ''} aria-pressed={prefs.theme === key} style={{ background: t.page, color: t.text }} onClick={() => setPrefs({ theme: key })}><span className="rd-paper-lines" /><b>{t.label}</b></button>)}</div></div>}
      </section>}
      {toast && <div className="rd-toast glass" role="status">{toast}</div>}
    </main>
  );
}
