import { useMemo, useState } from 'react';
import { PICKS, WORLDS, pickList } from '../lib/library.js';
import { pressBook } from '../lib/glyph-warm.js';
import { curatedCover } from '../lib/curated-covers.js';
import { prefersReduced } from '../lib/motion.js';
import { useUIActions } from '../lib/ui.jsx';
import Cover from './Cover.jsx';
import Icon from './Icon.jsx';
import { Refraction } from './GlassControls.jsx';

const BATCH = 8;
const genres = [...WORLDS, { id: 'adventure', tag: '冒险' }];

// 使用已启用书库中有下载入口、有随包封面的精选。公版书用本地生成的书衣补位。
function recommendations(books) {
  const picks = pickList(books, PICKS);
  if (picks.length < BATCH) {
    for (const b of books) {
      if (b.source === 'public' && b.downloads.length) picks.push(b);
      if (picks.length >= BATCH * 3) break;
    }
  }
  return picks;
}

function BookStrip({ books, offset, next }) {
  const { openBook } = useUIActions();
  const batch = Array.from({ length: Math.min(books.length, BATCH) }, (_, i) => books[(offset + i) % books.length]);
  return (
    <section className="search-books" aria-label="书库精选">
      <div className="section-head">
        <h3>书库精选</h3>
        {books.length > BATCH && <button type="button" className="search-action" onClick={e => {
          if (!prefersReduced())
            e.currentTarget.querySelector('svg')?.animate([{ rotate: '0deg' }, { rotate: '360deg' }], { duration: 580, easing: 'cubic-bezier(.22,.8,.3,1)' });
          next();
        }}>
          <Icon name="refresh" size={17} stroke={1.9} />换一批
        </button>}
      </div>
      <div className="search-strip" key={offset} role="group" aria-label="精选书籍" onKeyDown={e => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const button = e.target.closest('button');
        const nextBook = e.key === 'ArrowLeft' ? button?.previousElementSibling : button?.nextElementSibling;
        nextBook?.focus();
      }}>
        {batch.map((b, i) => (
          <button type="button" key={b.id} className="search-book" title={b.title} style={{ '--i': i }}
            {...pressBook(b)} onClick={e => openBook(b, e.currentTarget.querySelector('.cover'))}>
            <Cover book={b} alt="" eager={!!curatedCover(b)} />
            <strong>{b.title}</strong>
            <small>{b.author}</small>
          </button>
        ))}
      </div>
    </section>
  );
}

function RecentSearches({ history, forget, choose }) {
  const [editing, setEditing] = useState(false);
  return (
    <section className="search-history" aria-label="最近搜过">
      <div className="section-head">
        <h3>最近搜过</h3>
        <div className="history-actions">
          {editing && <button type="button" className="search-action" onClick={() => forget()}>清空</button>}
          <button type="button" className="search-action" aria-label={editing ? '完成编辑' : '编辑记录'}
            onClick={() => setEditing(v => !v)}>{editing ? '完成' : '编辑'}</button>
        </div>
      </div>
      <div className="history-terms" data-editing={editing}>
        {history.map(h => <button type="button" className="chip" key={h} title={h}
          aria-label={editing ? `删除记录：${h}` : h} onClick={() => editing ? forget(h) : choose(h)}>
          <Icon name={editing ? 'close' : 'clock'} size={16} />
          <span>{h}</span>
        </button>)}
      </div>
    </section>
  );
}

// 让常见题材有各自的插图。书库缺某个标签时，拿实际存在的热门标签补位。
function topics(tags) {
  const counts = new Map(tags);
  const featured = genres.filter(g => counts.has(g.tag)).map(g => ({ ...g, count: counts.get(g.tag) }));
  const rest = tags.filter(([tag]) => !featured.some(g => g.tag === tag));
  for (const [tag, count] of rest.splice(0, genres.length - featured.length)) {
    featured.push({ tag, count, id: 'pages' });
  }
  return { featured, rest };
}

const scenes = {
  fantasy: <><path d="M45 79V43h14v36m-17-36 10-23 10 23m-3 13h21V32H69v18m-3-18 9-19 8 19m-6 14h12v27H77m0-27 6-13 8 13" /><path d="M50 51v5m21 20V66a4 4 0 0 0-8 0v10m11-37v4M32 35h6m-3-3v6"/></>,
  campus: <><path d="M27 75V46h19v27m32 0V46h16v31M46 74V35l16-12 16 12v37M43 34l19-15 19 15M62 19V9l12 3-12 3M56 71V59h12v12M34 53v4m6-4v4m45-4v4m5-4v4" /><circle cx="62" cy="40" r="8"/><path d="M62 36v4l3 2"/></>,
  scifi: <><circle cx="62" cy="46" r="24" /><path d="M38 45C11 65 14 76 49 62S125 14 84 31M48 32q6-6 14-6" /><circle cx="89" cy="16" r="3" /><path d="M30 25h8m-4-4v8"/></>,
  romance: <><path d="M63 69C49 61 28 45 36 32q9-15 27 1 17-16 26-1c8 13-12 29-26 37ZM43 39q-1-8 8-8M77 9v11m-5-5h10M27 44v6m-3-3h6"/></>,
  mystery: <><circle cx="58" cy="38" r="20"/><circle cx="58" cy="38" r="15"/><path d="m72 53 17 19 5-5-19-17M48 36q2-7 9-8m-24 2h-6m3-3v6" /></>,
  adventure: <><path d="M17 74 51 21l32 52M60 36l11-15 32 50M38 41l10-3 4 6 5-5 6 3M51 21V8l13 4-13 5M35 73l17-18 14 16"/><circle cx="86" cy="17" r="7"/></>,
  pages: <><path d="M60 71Q49 58 27 60V22q20-2 33 11 12-13 33-11v38Q73 58 60 71Zm0 0V33M34 34q9 0 18 5m-18 5q9 0 18 5m33-15q-8 0-17 5m17 5q-8 0-17 5"/></>,
};

function Categories({ tags, expanded, toggle, choose }) {
  const { featured, rest } = useMemo(() => topics(tags), [tags]);
  const [visited, setVisited] = useState(false);
  return (
    <section className="search-tags" aria-label="分类浏览">
      <div className="section-head">
        <h3>分类浏览</h3>
        {rest.length > 0 && <button type="button" className="search-action" aria-expanded={expanded} onClick={() => { setVisited(true); toggle(); }}>
          {expanded ? '收起' : `全部 ${tags.length} 个`}<Icon name="back" size={15} stroke={2} />
        </button>}
      </div>
      <div className="search-categories">
        {featured.map(({ tag, count, id }, i) =>
          <button type="button" className="search-category" key={tag} style={{ '--i': i }} onClick={() => choose(tag, true)}>
            <Refraction />
            <svg width="104" height="90" viewBox="0 0 104 90" aria-hidden="true" fill="none" stroke="currentColor"
              strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              {scenes[id]}
            </svg>
            <strong>{tag}</strong>
            <small className="num">{count.toLocaleString()} 本</small>
          </button>)}
      </div>
      {(expanded || visited) && rest.length > 0 && <div className="search-more-tags" hidden={!expanded}><div className="chips-wrap">{rest.map(([tag, count]) =>
        <button type="button" className="chip" key={tag} onClick={() => choose(tag, true)}>
          {tag}<span className="chip-count num">{count}</span>
        </button>)}</div></div>}
    </section>
  );
}

export default function SearchDiscovery({ library, history, forget, choose, active, hidden }) {
  const [offset, setOffset] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const books = useMemo(() => recommendations(library.books), [library.books]);
  if (hidden) return null;
  return (
    <div className="search-idle">
      {history.length > 0 && <RecentSearches history={history} forget={forget} choose={choose} />}
      {active && books.length > 0 && <BookStrip books={books} offset={offset} next={() => setOffset(n => (n + BATCH) % books.length)} />}
      {library.tags.length > 0 && <Categories tags={library.tags} expanded={expanded} toggle={() => setExpanded(v => !v)} choose={choose} />}
    </div>
  );
}
