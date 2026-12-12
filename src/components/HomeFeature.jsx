import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useUIActions } from '../lib/ui.jsx';
import { prefersReduced } from '../lib/motion.js';
import { warmBook } from '../lib/glyph-warm.js';
import { comicWhere } from '../comic/book.js';
import Icon from './Icon.jsx';
import Cover from './Cover.jsx';
import { FeatureCard, GlassAction } from './GlassControls.jsx';

// 保留上次读到的书。其余封面按天轮换，左右滑动时只更新拖动中的那张。
export default function HomeFeature({ pool, last, status, message }) {
  const { openBook, openReader } = useUIActions();
  const [position, setPosition] = useState(0);
  const drag = useRef(null), cover = useRef(null), blockClick = useRef(false);
  const today = new Date();
  const offset = Math.floor(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / 864e5) * 7 % (pool.length || 1);
  const books = pool.slice(offset).concat(pool.slice(0, offset)).filter(b => b.id !== last?.id);
  if (last) books.unshift(last);
  const n = books.length, index = n ? position % n : 0, book = books[index];
  const reading = book && book === last;
  const turn = step => setPosition(i => (i + step + n) % n);
  const open = () => reading ? openReader(last, cover.current, last.cover) : openBook(book, cover.current);
  const progress = Math.round((last?.progress?.percent || 0) * 100);
  const meta = reading
    ? last.ext === 'comic' ? comicWhere(last) : last.progress?.chapter
    : [book?.author, book?.publisher].filter(Boolean).join(' · ');

  const begin = e => {
    if (!e.isPrimary || e.button !== 0) return;
    blockClick.current = false;
    if (!reading) warmBook(book);
    if (n < 2) return;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, width: el.offsetWidth, still: prefersReduced() };
  };
  const move = e => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (Math.abs(dx) < 6 && !d.moved) return;
    if (!d.moved && Math.abs(dx) < Math.abs(dy)) return;
    d.moved = blockClick.current = true;
    if (d.still) return;
    const amount = Math.max(-1, Math.min(1, dx / d.width));
    const el = e.currentTarget;
    el.dataset.dragging = '';
    el.style.setProperty('--slide', amount * d.width + 'px');
    el.style.setProperty('--turn', amount * 9 + 'deg');
    el.style.setProperty('--shine', 40 + amount * 48 + '%');
  };
  const end = e => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    const el = e.currentTarget;
    delete el.dataset.dragging;
    for (const key of ['--slide', '--turn', '--shine']) el.style.removeProperty(key);
    const dx = e.clientX - d.x;
    if (e.type === 'pointerup' && d.moved && Math.abs(dx) >= Math.min(50, d.width * .25)) turn(-Math.sign(dx));
  };
  if (!book) return <div className="hero-grid">
    <div><h1 className="hero-title serif">书库</h1>
      <p role="status">{message || (status === 'ready' ? '暂无推荐' : '正在打开书库…')}</p>
      <Link className="btn" to="/search"><Icon name="search" />搜索</Link></div>
    {status !== 'error' && status !== 'ready' && <div className="pick pick-skeleton glass" aria-hidden="true" />}
  </div>;
  return <div className="hero-grid" role="region" aria-label="首页书目" aria-roledescription="轮播">
    <div className="feature-light" aria-hidden="true" />
    <div className="hero-copy">
      <div className="feature-label">
        <Icon name={reading ? 'book' : 'sparkle'} size={17} />
        {reading ? '继续阅读' : '今日推荐'}
        <span className="num">{today.getMonth() + 1} 月 {today.getDate()} 日</span>
      </div>
      <div aria-live="polite" aria-atomic="true">
        <h1 className="hero-title serif" title={book.title}>{book.title}</h1>
        {meta && <p className="hero-sub">{meta}</p>}
      </div>
      {reading ? <div className="feature-progress">
        <progress value={progress} max="100" aria-label="阅读进度" /><span className="num">{progress}%</span>
      </div> : book.description && <p className="feature-summary">{book.description.slice(0, 116)}</p>}
      <div className="hero-cta">
        <GlassAction primary onClick={open}><Icon name="book" size={18} />{reading ? '继续读' : '查看详情'}</GlassAction>
        <GlassAction to="/search"><Icon name="search" size={18} />搜索</GlassAction>
        <GlassAction className="btn-icon" to="/explore" aria-label="探索"><Icon name="explore" size={20} /></GlassAction>
      </div>
    </div>
    <FeatureCard>
      <div className="pick-body">
        {n > 1 && <Cover className="pick-behind prev" book={books[(index + n - 1) % n]} alt="" />}
        {n > 2 && <Cover className="pick-behind next" book={books[(index + 1) % n]} alt="" />}
        <button className="pick-cover" aria-label={'打开 ' + book.title} onPointerDown={begin}
          onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
          onKeyDown={e => {
            if (n > 1 && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
              e.preventDefault(); turn(e.key === 'ArrowLeft' ? -1 : 1);
            }
          }}
          onClick={e => { if (e.detail === 0 || !blockClick.current) open(); blockClick.current = false; }}>
          <Cover key={book.id} ref={cover} book={book} eager priority="high" alt="" />
        </button>
      </div>
      {n > 1 && <div className="pick-actions">
        <button aria-label="上一本" onClick={() => turn(-1)}><Icon name="back" size={19} /></button>
        <span className="num">{String(index + 1).padStart(2, '0')} <i style={{ '--pct': (index + 1) / n * 100 + '%' }} /> {n}</span>
        <button aria-label="下一本" onClick={() => turn(1)}><Icon name="back" size={19} /></button>
      </div>}
    </FeatureCard>
  </div>;
}
