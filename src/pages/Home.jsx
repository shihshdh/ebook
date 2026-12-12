import { Suspense, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import DiscShelf from '../effects/DiscShelf.jsx';
import FolderFan from '../effects/FolderFan.jsx';
import HomeFeature from '../components/HomeFeature.jsx';
import CatalogNotice from '../components/CatalogNotice.jsx';
import Cover from '../components/Cover.jsx';
import Icon from '../components/Icon.jsx';
import { classics, useLibrary, WORLDS, hasArt, TOP_RECENT, pickList } from '../lib/library.js';
import { useShelf } from '../lib/useShelf.js';
import { useUIActions } from '../lib/ui.jsx';
import { pressBook, warmBook } from '../lib/glyph-warm.js';
import { lazyOptional } from '../lib/optional.jsx';
import { prefersReduced } from '../lib/motion.js';
import { useTheme } from '../lib/theme.js';
import { useSources } from '../lib/legado.js';
import { enabledPlugins } from '../plugins/registry.js';
import { comicSupported, useComicSources } from '../comic/sources.js';
import { SOURCE_PICKS } from '../lib/picks.js';
import { comicWhere } from '../comic/book.js';

// 书页之河加载前显示静态背景
function RiverFallback() { return <div className="river-fallback" aria-hidden="true" />; }
const PageRiver = lazyOptional(import.meta.glob('../effects/PageRiver.jsx'), RiverFallback);

/** 数字从 0 滚到目标值（开场计数器，A24 的 "1 0 0"） */
function CountUp({ value, ms = 1400 }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!value) { setV(0); return; }
    if (prefersReduced()) { setV(value); return; }
    let raf, t0;
    const tick = (now) => {
      t0 ??= now;
      const t = Math.min(1, (now - t0) / ms);
      setV(Math.round(value * (1 - Math.pow(1 - t, 4))));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <span className="num">{v.toLocaleString()}</span>;
}

const pad2 = (n) => String(n).padStart(2, '0');
// 精选书单：五本近年的细腻之作，各配一句不剧透的推荐
const STARTERS = ['1779', '3027', '2353', '3111', '2032'];
const STARTER_NOTES = {
  1779: '把剩下的寿命卖掉之后，最后几个月反而过得最像人生。',
  3027: '传说走进隧道就能找回失去的东西，代价是外面的时间。',
  2353: '代笔写信的少女，想弄懂那句「我爱你」是什么意思。',
  3111: '她每晚入睡，就会把这一天忘得干干净净。',
  2032: '捡到一本写着「共病文库」的日记，告别从那天开始。',
};
const shortTitle = (t = '') => t.replace(/\(.*?\)$/, '');

function Stat({ label, icon, value, to }) {
  return <Link className="stat" to={to}>
    <small><Icon name={icon} size={16} />{label}</small>
    <strong>{value == null ? '—' : <CountUp value={value} />}</strong>
  </Link>;
}

function ComicSourceStat() {
  const list = useComicSources();
  return <Stat label="漫画源" icon="grid" value={list?.filter(e => e.enabled).length} to="/plugins#comicsources" />;
}

export default function Home() {
  const lib = useLibrary();
  const { items } = useShelf();
  const { openBook, openReader } = useUIActions();
  const recent = items.slice(0, 8);
  const last = recent[0];
  const [theme] = useTheme();
  const text = useSources();
  const sources = enabledPlugins().some(p => p.id === 'legado') ? text?.filter(e => e.enabled).length : 0;

  // 光盘架：公认经典前 24 本；文件夹里再插 5 本"入坑必读"
  // 光盘「细腻之选」、今日一本：近年文笔细腻唯美的佳作（名单见 library.js 的 PICKS）
  const top = useMemo(() => classics(lib.books, 40), [lib.books]);
  const discs = top.slice(0, 24);
  const starters = useMemo(() => pickList(lib.books, STARTERS), [lib.books]);
  const recentTop = useMemo(() => pickList(lib.books, TOP_RECENT), [lib.books]);
  const stats = useMemo(() => ({
    total: lib.books.length,
    public: lib.books.filter(b => b.source === 'public').length,
    ill: lib.books.filter(hasArt).length,
  }), [lib.books]);
  const ranking = recentTop.slice(0, 10);
  // 插图重制版：按经典程度排，取 6 本
  const illustrated = useMemo(() => classics(lib.books.filter(b => b.illustrated), 6), [lib.books]);
  // 最近更新：有简介的书（只有书名的条目做推荐太单薄）
  const fresh = useMemo(() => lib.books.filter(b => b.updated && b.description).slice(0, 14), [lib.books]);
  const volumesOf = (b) => b.downloads.find(d => d.kind === 'illustrated')?.volumes.length || 0;
  // 书源推荐：只有书名，封面按书名去 Bangumi 找（找不到用生成的书衣），点开进搜索池
  const picks = useMemo(() => SOURCE_PICKS.map(p => ({ ...p, book: { ...p, id: `pick:${p.title}`, source: 'pick', alt: '', tags: [], downloads: [] } })), []);

  return (
    <div className="home">
      <section className="hero">
        <Suspense fallback={<RiverFallback />}><PageRiver key={theme} className="hero-river" /></Suspense>
        <HomeFeature last={last} pool={top} status={lib.status} message={lib.message} />
      </section>

      <div className="page home-body">
        <CatalogNotice lib={lib} />
        {lib.status === 'ready' && (
          <section className="stats glass reveal" aria-label="书库概况">
            <Stat value={stats.total} label="总书目" icon="book" to="/explore?kind=novel" />
            {stats.public > 0 && <Stat value={stats.public} label="公版" icon="shelf" to="/explore?kind=public" />}
            <Stat value={stats.ill} label="有插图" icon="image" to="/explore?art=1" />
            <Stat value={sources} label="文字源" icon="plugin" to="/plugins#booksources" />
            {comicSupported && <ComicSourceStat />}
          </section>
        )}

        {recent.length > 0 && (
          <section className="home-section">
            <div className="section-head"><h2>接着读</h2><Link to="/shelf" className="btn btn-ghost sm">书架 <Icon name="arrow" size={14} /></Link></div>
            <div className="continue-row">
              {recent.map(it => (
                <button key={it.id} className="continue-card" onClick={(e) => openReader(it, e.currentTarget.querySelector('.cover'), it.cover)}>
                  <Cover book={it} eager />
                  <span className="continue-meta">
                    <strong>{it.title}</strong>
                    <span className="bar"><i style={{ width: `${Math.round((it.progress?.percent || 0) * 100)}%` }} /></span>
                    <small className="num">{it.ext === 'comic' ? (comicWhere(it) || '还没开始') : <>{Math.round((it.progress?.percent || 0) * 100)}%{it.progress?.chapter ? ` · ${it.progress.chapter}` : ''}</>}</small>
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        {(discs.length > 0 || lib.status === 'loading') && <section className="home-section">
          {discs.length > 0
            ? <DiscShelf books={discs} eyebrow="本周精选" onOpen={(b, el) => openBook(b, el)} />
            : <div className="skeleton-disc" aria-hidden="true" />}
        </section>}

        {ranking.length > 0 && (
          <section className="home-section home-lazy editorial">
            <div className="rank glass">
              <div className="section-head"><h2>近年佳作</h2><span className="eyebrow">TOP 10</span></div>
              <ol>
                {ranking.map((b, i) => (
                  <li key={b.id} style={{ '--i': i }}>
                    <button onClick={(e) => openBook(b, e.currentTarget.querySelector('.cover'))} {...pressBook(b)}>
                      <span className={`rank-no display ${i < 3 ? 'top' : ''}`}>{pad2(i + 1)}</span>
                      <Cover book={b} />
                      <span className="rank-text">
                        <strong className="serif">{shortTitle(b.title)}</strong>
                        <small>{b.author}{b.animated ? ' · 已动画化' : ''}</small>
                      </span>
                      <span className="rank-tags">{b.tags.slice(0, 2).map(t => <span key={t} className="tag">{t}</span>)}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </div>
            <div className="illus glass">
              <div className="section-head"><h2>插图重制版</h2><Link to="/explore?art=1" className="btn btn-ghost sm">全部有插图的 <Icon name="arrow" size={14} /></Link></div>
              <div className="illus-grid">
                {illustrated.map((b, i) => (
                  <button key={b.id} className="illus-card" style={{ '--i': i }} onClick={(e) => openBook(b, e.currentTarget)} {...pressBook(b)}>
                    <Cover book={b} />
                    <span className="illus-badge num">{volumesOf(b)} 卷</span>
                    <span className="illus-title serif">{shortTitle(b.title)}</span>
                  </button>
                ))}
              </div>
            </div>
          </section>
        )}

        {sources > 0 && (
          <section className="home-section home-lazy">
            <div className="section-head"><h2>书源推荐</h2><Link to="/search" className="btn btn-ghost sm">搜索 <Icon name="arrow" size={14} /></Link></div>
            <div className="fresh-row">
              {picks.map(p => (
                <Link key={p.title} className="fresh-card" to={`/search?${new URLSearchParams({ q: p.title, by: p.author })}`}>
                  <Cover book={p.book} />
                  <strong className="serif">{p.title}</strong>
                  <small>{p.author} · {p.note}</small>
                </Link>
              ))}
            </div>
          </section>
        )}

        {fresh.length > 0 && (
          <section className="home-section home-lazy">
            <div className="section-head"><h2>最近更新</h2><Link to="/explore" className="btn btn-ghost sm">探索 <Icon name="arrow" size={14} /></Link></div>
            <div className="fresh-row">
              {fresh.map(b => (
                <button key={b.id} className="fresh-card" onClick={(e) => openBook(b, e.currentTarget.querySelector('.cover'))} {...pressBook(b)}>
                  <Cover book={b} />
                  <strong className="serif">{shortTitle(b.title)}</strong>
                  <small className="num">{b.updated.slice(5).replace('-', '.')} 更新{b.status === '连载中' ? ' · 连载' : ''}</small>
                </button>
              ))}
            </div>
          </section>
        )}

        {starters.length === 5 && (
          <section className="home-section home-lazy home-folder">
            <div className="section-head"><h2>精选书单</h2><Link to="/explore" className="btn btn-ghost sm">更多佳作 <Icon name="arrow" size={14} /></Link></div>
            <div className="starter">
              <FolderFan label="精选书单" note="" word="" sticker="05"
                cards={starters.map((b, i) => ({ key: b.id, title: b.title, tag: i === 0 ? '从这本开始' : i === 4 ? shortTitle(b.title) : undefined, thumb: <Cover book={b} eager alt="" /> }))}
                onOpenCard={(k, el) => { const b = lib.books.find(x => x.id === k); if (b) openBook(b, el); }}
                onPressCard={(k) => warmBook(lib.books.find(x => x.id === k))}
                onOpen={() => openBook(starters[0])} />
              <ol className="starter-list glass">
                {starters.map((b, i) => (
                  <li key={b.id}>
                    <button onClick={(e) => openBook(b, e.currentTarget)} {...pressBook(b)}>
                      <span className="starter-no">{i + 1}</span>
                      <span><strong>{shortTitle(b.title)}</strong><small>{STARTER_NOTES[b.aid] || b.author}</small></span>
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          </section>
        )}

        <section className="home-section home-lazy">
          <div className="section-head"><h2>题材</h2><Link to="/explore" className="btn btn-ghost sm">全部 <Icon name="arrow" size={14} /></Link></div>
          <div className="world-row">
            {WORLDS.map((w, i) => (
              <Link key={w.id} to={`/explore/${w.id}`} className="world-card" style={{ '--c': w.color, '--g': w.glow, '--d': `${i * 60}ms` }}>
                <span className="world-glyph serif">{w.glyph}</span>
                <span className="world-name">{w.tag}</span>
              </Link>
            ))}
          </div>
        </section>

        <footer className="home-foot muted">
          <p>书目与 EPUB 来自 <a href="https://github.com/mojimoon/wenku8" target="_blank" rel="noreferrer">mojimoon/wenku8</a>（MIT），由 GitHub Actions 每日从轻小说文库整理。封面来自轻小说文库（经 wsrv.nl 图片代理）与 Bangumi。</p>
        </footer>
      </div>
    </div>
  );
}
