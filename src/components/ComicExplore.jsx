// 探索页的「漫画」标签：和轻小说同一套界面——题材世界（WorldSwitch）+ 瀑布流书墙（MasonryWall）。
// 书单不分源，所有打开的漫画源混在一起（comic/catalog.js），界面上不写源的名字。
// 点开和搜索结果一样进详情面板（BookSheet → ComicSheetBody）。探索页按需加载这一块，只看小说的人不背。
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import WorldSwitch from '../effects/WorldSwitch.jsx';
import MasonryWall from '../effects/MasonryWall.jsx';
import DiscShelf from '../effects/DiscShelf.jsx';
import Cover from './Cover.jsx';
import Icon from './Icon.jsx';
import { useUIActions } from '../lib/ui.jsx';
import { usePageActive } from '../lib/pageActive.js';
import { WORLDS } from '../lib/library.js';
import { comicSupported, comicUnsupportedWhy, useComicSources } from '../comic/sources.js';
import { prefetchComic, useComicProgress } from '../comic/library.js';
import { calm } from '../lib/calm.js';
import { setComicPaneShown, useComicCatalog } from '../comic/catalog.js';
import { comicBook } from '../comic/book.js';
import '../styles/comic.css';

const prefetched = new Set();   // 这次运行里提前取过详情的书

export default function ComicExplore({ active, onChange, tabs, shown = true }) {
  const { openBook } = useUIActions();
  const sources = useComicSources();
  // 真被看到过才开工：App 空闲时会预渲染后台页（探索页上次停在漫画就挂上这里），以前一挂上书单、名作、封面就全开工，
  // 用户还在首页、书架，主线程却被漫画源的沙箱占着。看到过一次以后就一直开着（书单留着，切走再回来不重拉）
  const pageActive = usePageActive();
  const [seenOnce, setSeenOnce] = useState(pageActive);
  useEffect(() => { if (pageActive) setSeenOnce(true); }, [pageActive]);
  // 漫画那半看不见时，后台书单、名作查找先停着（comic/catalog.js）
  useEffect(() => { setComicPaneShown(pageActive && shown); }, [pageActive, shown]);
  useEffect(() => () => setComicPaneShown(false), []);
  const enabled = (sources || []).filter(e => e.enabled);
  const on = comicSupported && enabled.length > 0 && seenOnce;
  const { list, all, collage, top } = useComicCatalog(on ? enabled : [], active || 'all', WORLDS, pageActive && shown);
  const recent = useComicProgress();
  // 趁空闲先把光盘上的高分神作、书墙前面十几部的详情取好（存进本机）：点开时章节马上就有，不用等源（拷贝漫画一次 3.9 秒）。
  // 一部一部来，手在动就停（lib/calm.js）；这次运行里取过的不再取
  const visibleBooks = on && pageActive && shown && list.done && !list.restored && !list.cached ? [...(active ? [] : top), ...list.books.slice(0, 16)] : [];
  useEffect(() => {
    if (!visibleBooks.length) return;
    let alive = true;
    (async () => {
      for (const b of visibleBooks) {
        if (!alive) return;
        if (prefetched.has(b.id)) continue;
        await calm();
        await new Promise(r => setTimeout(r, 120));
        if (!alive) return;
        prefetched.add(b.id);
        await prefetchComic(b);
      }
    })();
    return () => { alive = false; };
  }, [visibleBooks.length > 0, active]);
  const world = WORLDS.find(w => w.id === active);
  const failed = list.failed > 0;
  const paused = list.paused && list.canLoadMore && !list.loadingMore;
  const settle = useCallback(() => {}, []);

  return (
    <>
      <WorldSwitch worlds={WORLDS} active={active} total={all.books.length} unit="部漫画" collage={collage} onSettle={settle} onChange={onChange} />

      <div className="filters">
        <div className="filters-row">
          {tabs}
          <span className="filters-spacer" />
          {comicSupported && sources && <Link className="cx-sources" to="/plugins#comicsources"
            aria-label={`管理漫画源，已启用 ${enabled.length} 个，共 ${sources.length} 个`}>
            <Icon name="plugin" size={16} />漫画源 <span className="num">{enabled.length}/{sources.length}</span>
            <Icon name="arrow" size={14} />
          </Link>}
        </div>
        {on && <div className="filters-count cx-count">
          <span>{world && `${world.tag} · `}已加载 <span className="num">{list.books.length.toLocaleString()}</span> 部
            {!list.done ? ' · 加载中' : list.cached ? ' · 含本地缓存' : list.pending ? ' · 正在匹配推荐' : ''}</span>
          {list.done && <button className="cx-retry" disabled={list.loadingMore} onClick={list.refresh}>
            <Icon name="refresh" size={14} />刷新书单
          </button>}
          {failed && <button className="cx-retry" disabled={list.loadingMore} onClick={list.retry}>
            <Icon name="refresh" size={14} />重试 {list.failed} 个失败的源
          </button>}
        </div>}
        {on && failed && list.failedNames?.length > 0 && <details className="cx-failed muted">
          <summary>查看失败的漫画源</summary>
          {list.failedNames.join('、')}
        </details>}
      </div>

      {!comicSupported && <p className="cx-status muted">{comicUnsupportedWhy}</p>}
      {comicSupported && sources && !enabled.length && (
        <div className="cx-empty glass">
          <p className="muted">{sources.length ? '启用漫画源后即可浏览推荐。' : '添加漫画源后即可浏览推荐。'}</p>
        </div>
      )}

      {/* 高分神作：漫画页最显眼的位置，和首页「细腻之选」同一种光盘架（名单见 comic/famous.js 的 TOP_RATED） */}
      {on && !active && top.length > 0 && (
        <section className="cx-top">
          <DiscShelf books={top} eyebrow="高分漫画" onOpen={(b, el) => openBook(b, el)} />
        </section>
      )}

      {on && !active && recent?.length > 0 && (
        <section className="cx-recent">
          <h2 className="serif">最近在看</h2>
          <ol>
            {recent.slice(0, 10).map(p => {
              const book = comicBook({ sourceId: p.sourceId, sourceName: p.sourceName, comic: { id: p.comicId, title: p.title, cover: p.cover } });
              return (
                <li key={`${p.sourceId}|${p.comicId}`}>
                  <button className="cx-card" onClick={(e) => openBook(book, e.currentTarget.querySelector('.cover'))}>
                    <Cover book={book} />
                    <strong>{p.title}</strong>
                    <small className="muted">看到 {p.chapter || `第 ${p.index + 1} 话`}</small>
                  </button>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {on && !list.books.length && list.done && <p className="cx-status muted" role="status">
        {list.loadingMore ? '正在重新加载…' : failed ? '部分漫画源加载失败，请重试或检查漫画源设置。'
          : list.pending ? '正在查找推荐漫画…' : world ? '当前漫画源没有这个分类的作品。' : '暂无推荐，可按书名搜索。'}
      </p>}
      {on && list.books.length > 0 && <MasonryWall key={active || 'all'} books={list.books} onOpen={openBook} grow
        onEnd={list.canLoadMore && !paused && !list.loadingMore ? list.more : undefined} />}
      {on && list.books.length > 0 && (paused || (failed && !list.canLoadMore) || list.loadingMore) && (
        <div className="cx-more">
          {list.loadingMore ? <span role="status">正在加载…</span> : paused
            ? <button className="btn sm" onClick={list.more}>继续加载</button>
            : <button className="btn sm" onClick={list.retry}><Icon name="refresh" size={15} />重试 {list.failed} 个失败的源</button>}
        </div>
      )}
    </>
  );
}
