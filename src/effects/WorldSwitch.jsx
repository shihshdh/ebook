// 探索页题材选择器：保留推拉镜头与拼贴层次，采用蓝白黑灰液态玻璃卡片与跟手分段标签。
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DockLens } from '../components/GlassControls.jsx';
import Cover from '../components/Cover.jsx';
import Icon from '../components/Icon.jsx';
import { LiquidSpring, Spring, prefersReduced } from '../lib/motion.js';
import { haptic } from '../lib/native.js';
import './WorldSwitch.css';

const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const bounds = (el) => ({ left: el.offsetLeft, right: el.offsetLeft + el.offsetWidth });

function paintThumb(thumb, s) {
  const base = s.target.right - s.target.left;
  if (!thumb || !base) return;
  thumb.style.opacity = '1';
  thumb.style.width = `${base}px`;
  thumb.style.transform = `translate3d(${s.left}px,0,0) scale(${(s.right - s.left) / base},${s.squash})`;
}

export default function WorldSwitch(props) {
  return <AnimatedWorldSwitch {...props} />;
}

// unit：数量单位（轻小说页默认「本轻小说」，漫画页传「部漫画」）
function AnimatedWorldSwitch({ worlds, active, onChange, collage, total, onSettle, unit = '本轻小说' }) {
  const hero = useRef(null), scene = useRef(null), veil = useRef(null), back = useRef(null), headline = useRef(null);
  const dockRef = useRef(null), trackRef = useRef(null), thumbRef = useRef(null);
  const capsRef = useRef({});

  const items = useMemo(
    () => [{ id: null, label: '全部' }, ...worlds.map(w => ({ id: w.id, label: w.tag }))],
    [worlds],
  );
  const activeIndex = Math.max(0, items.findIndex(it => it.id === (active ?? null)));
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;

  const [shown, setShown] = useState(active || worlds[0]?.id || '');
  const [zoomed, setZoomed] = useState(!!active);
  // 收起开始时 zoomed 就会变成 false，拼贴要等镜头完全收回后再卸载。
  const [showComicArt, setShowComicArt] = useState(!!active);
  const spring = useRef(new Spring(active ? 1 : 0, .62, .82));
  const desired = useRef(active);
  const settleRef = useRef(onSettle);
  settleRef.current = onSettle;
  const animating = useRef(false);
  const raf = useRef(0);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const geo = useRef({});

  const lensSpring = useRef(null);
  const lensRaf = useRef(0);
  const dragRef = useRef(null);
  const skipUntil = useRef(0);

  const world = worlds.find(w => w.id === shown) || worlds[0];
  const comic = unit === '部漫画';
  const categoryLabel = comic ? '漫画' : unit === '本书' ? '书目' : '轻小说';

  // 从各题材拼贴中挑出不重复的现有封面，用于未选中时的视觉层次
  const previewBooks = useMemo(() => {
    const out = [], seen = new Set();
    for (const w of worlds) {
      const book = (collage?.[w.id] || []).find(b => b && !seen.has(b.id));
      if (book) {
        seen.add(book.id);
        out.push({ id: w.id, book });
      }
      if (out.length >= 5) break;
    }
    return out;
  }, [worlds, collage]);

  const frame = () => {
    const h = hero.current, s = scene.current;
    if (!h || !s) return;
    const p = spring.current.value;
    const c = geo.current[shownRef.current] || (() => {
      const W = innerWidth, Ht = Math.min(660, Math.max(440, innerHeight * .64));
      return { l: W / 2 - 30, t: Ht - 90, r: W / 2 - 30, b: 30, rad: 30 };
    })();
    const px = smooth(0, .7, p), py = smooth(.2, 1, p);
    const l = lerp(c.l, 0, px), r = lerp(c.r, 0, px), t = lerp(c.t, 0, py), b = lerp(c.b, 0, py);
    const rad = lerp(c.rad, 28, py);
    s.style.clipPath = `inset(${t}px ${r}px ${b}px ${l}px round ${rad}px)`;
    if (veil.current) veil.current.style.opacity = String(1 - smooth(.62, .96, p));
    if (back.current) back.current.style.opacity = String(1 - p);
    if (headline.current) headline.current.style.opacity = String(smooth(.8, 1, p));
  };

  const run = () => {
    cancelAnimationFrame(raf.current);
    animating.current = true;
    let last = 0;
    const tick = (now) => {
      const dt = Math.min(.05, last ? (now - last) / 1000 : .016); last = now;
      const moving = spring.current.step(dt);
      frame();
      if (moving) raf.current = requestAnimationFrame(tick);
      else { animating.current = false; advance(); }
    };
    raf.current = requestAnimationFrame(tick);
  };

  const zoomTo = (target) => {
    const s = spring.current;
    if (s.target === target && (animating.current || s.value === target)) return !animating.current;
    if (prefersReduced()) { s.set(target); frame(); advance(); return false; }
    s.target = target;
    run();
    return false;
  };

  const advance = () => {
    const want = desired.current;
    if (!want) {
      setZoomed(false);
      if (zoomTo(0)) {
        if (comic) setShowComicArt(false);
        settleRef.current?.();
      }
      return;
    }
    if (want === shownRef.current) {
      if (comic) setShowComicArt(true);
      setZoomed(true);
      if (zoomTo(1)) settleRef.current?.();
      return;
    }
    setZoomed(false);
    if (spring.current.value < .05) setShown(want);
    else zoomTo(0);
  };

  const settleThumb = (at, snap = false) => {
    cancelAnimationFrame(lensRaf.current);
    lensRaf.current = 0;
    const track = trackRef.current, thumb = thumbRef.current;
    if (!track || !thumb) return;
    const el = track.querySelectorAll('[data-ws-tab]')[at];
    if (!el || !el.offsetWidth) { thumb.style.opacity = '0'; lensSpring.current = null; return; }
    const target = bounds(el);
    if (!lensSpring.current || snap || prefersReduced()) {
      lensSpring.current = new LiquidSpring(target);
      paintThumb(thumb, lensSpring.current);
      return;
    }
    const s = lensSpring.current;
    s.setTarget(target);
    let last = performance.now();
    const tick = (now) => {
      const moving = s.step(Math.max(0, Math.min(.05, (now - last) / 1000)));
      last = now;
      paintThumb(thumb, s);
      if (moving) lensRaf.current = requestAnimationFrame(tick);
      else lensRaf.current = 0;
    };
    lensRaf.current = requestAnimationFrame(tick);
  };

  useEffect(() => { desired.current = active; advance(); }, [active]);
  useEffect(() => { frame(); advance(); }, [shown]);
  useLayoutEffect(() => {
    if (!dragRef.current) settleThumb(activeIndex);
  }, [activeIndex, items.length]);

  useEffect(() => {
    const h = hero.current, dock = dockRef.current;
    const measure = () => {
      if (!h) return;
      const H = h.getBoundingClientRect();
      if (!H.width || !H.height) return;
      const next = {};
      for (const [id, el] of Object.entries(capsRef.current)) {
        if (!el) continue;
        const r = el.getBoundingClientRect();
        next[id] = { l: r.left - H.left, t: r.top - H.top, r: H.right - r.right, b: H.bottom - r.bottom, rad: r.height / 2 };
      }
      geo.current = next;
      frame();
      if (!dragRef.current) settleThumb(activeIndexRef.current, true);
    };
    const ro = new ResizeObserver(measure);
    if (h) ro.observe(h);
    if (dock) ro.observe(dock);
    Object.values(capsRef.current).forEach(el => el && ro.observe(el));
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf.current);
      cancelAnimationFrame(lensRaf.current);
    };
  }, []);

  const commitTab = (item, toggled) => {
    const nextId = toggled && item.id === active ? null : item.id;
    if (nextId === (active ?? null)) settleThumb(activeIndexRef.current);
    else onChange(nextId);
  };

  const onDockDown = (e) => {
    const button = e.target.closest('[data-ws-tab]');
    if (!button || !e.isPrimary || e.button !== 0) return;
    const track = trackRef.current, dock = dockRef.current, thumb = thumbRef.current;
    if (!track || !dock || !thumb) return;
    const rect = track.getBoundingClientRect();
    const buttons = [...track.querySelectorAll('[data-ws-tab]')];
    const at = buttons.indexOf(button);
    if (!rect.width || at < 0) return;
    const cells = buttons.map(bounds);
    const scale = track.offsetWidth / rect.width;
    const localX = (e.clientX - rect.left) * scale;
    try { dock.setPointerCapture(e.pointerId); } catch { /* 合成事件无真实指针 */ }
    dragRef.current = {
      id: e.pointerId,
      buttons,
      cells,
      at,
      x: e.clientX,
      y: e.clientY,
      scale,
      start: localX,
      moved: false,
      reduced: prefersReduced(),
    };
    button.dataset.preview = '';
    dock.dataset.held = '';
    const cell = cells[at], width = Math.max(1, cell.right - cell.left);
    thumb.style.setProperty('--spot', `${Math.max(0, Math.min(100, ((localX - cell.left) / width) * 100))}%`);
    settleThumb(at);
  };

  const onDockMove = (e) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    const thumb = thumbRef.current;
    const dx = (e.clientX - d.x) * d.scale;
    if (!d.moved && Math.abs(dx) < 4) return;
    d.moved = true;
    const x = d.start + dx;
    let at = d.cells.findIndex(c => x <= c.right);
    if (at < 0) at = d.cells.length - 1;
    if (d.at !== at) {
      delete d.buttons[d.at].dataset.preview;
      d.buttons[at].dataset.preview = '';
      d.at = at;
      haptic('selection');
    }
    cancelAnimationFrame(lensRaf.current);
    lensRaf.current = 0;
    const cell = d.cells[at], width = cell.right - cell.left;
    const minL = d.cells[0].left, maxL = d.cells[d.cells.length - 1].right - width;
    const rawL = x - width / 2;
    const left = rawL < minL
      ? minL - (1 - 1 / ((minL - rawL) / 24 + 1)) * 6
      : rawL > maxL
        ? maxL + (1 - 1 / ((rawL - maxL) / 24 + 1)) * 6
        : rawL;
    if (!lensSpring.current) lensSpring.current = new LiquidSpring(cell);
    lensSpring.current.setTarget(d.reduced ? cell : { left, right: left + width }, true);
    paintThumb(thumb, lensSpring.current);
    thumb?.style.setProperty('--spot', `${Math.max(0, Math.min(100, ((x - cell.left) / Math.max(1, width)) * 100))}%`);
  };

  const onDockEnd = (e, cancelled) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    if (!cancelled && d.moved) onDockMove(e);
    dragRef.current = null;
    delete d.buttons[d.at].dataset.preview;
    delete dockRef.current?.dataset.held;
    thumbRef.current?.style.removeProperty('--spot');
    skipUntil.current = performance.now() + 400;
    const driftedAway = !d.moved && Math.abs(e.clientY - d.y) > 48;
    if (cancelled || driftedAway) {
      settleThumb(activeIndexRef.current);
      return;
    }
    const item = items[d.at];
    if (!item) {
      settleThumb(activeIndexRef.current);
      return;
    }
    commitTab(item, !d.moved);
  };

  const onDockKeyDown = (e) => {
    const track = trackRef.current;
    if (!track || e.altKey || e.ctrlKey || e.metaKey) return;
    const buttons = [...track.querySelectorAll('[data-ws-tab]')];
    const i = buttons.indexOf(e.target), n = buttons.length;
    if (i < 0) return;
    const next = { ArrowLeft: (i + n - 1) % n, ArrowRight: (i + 1) % n, Home: 0, End: n - 1 }[e.key];
    if (next == null) return;
    e.preventDefault();
    buttons[next].focus({ preventScroll: true });
    if (next !== activeIndexRef.current) onChange(items[next].id);
  };

  const books = world && (!comic || showComicArt) ? (collage?.[shown] || []) : [];

  return (
    <section ref={hero} className="ws" aria-label="题材筛选">
      <div ref={back} className="ws-overview" aria-hidden={zoomed}>
        <div className="ws-back">
          <span className="ws-kicker">
            <Icon name="explore" size={14} />
            <span>{categoryLabel}</span>
          </span>
          <h2 className="ws-back-title serif">题材分类</h2>
          <p className="ws-back-sub">{total != null ? `${total.toLocaleString()} ${unit}` : '正在加载'}</p>
        </div>

        {previewBooks.length > 0 && (
          <div className="ws-preview" aria-hidden="true">
            {previewBooks.map(({ id, book }, i) => (
              <span key={id} className={`ws-preview-card ws-p${i}`}>
                {/* 窄屏隐藏最后两张预览，交给 Cover 在它们可见时再取漫画封面。 */}
                <Cover book={book} eager={!comic || i < 3} priority="auto" alt="" />
              </span>
            ))}
          </div>
        )}
      </div>

      <div ref={scene} className="ws-scene" aria-hidden={!zoomed}>
        <div className="ws-collage">
          {books.slice(0, 14).map((b, i) => (
            <Cover key={b.id} book={b} eager priority={zoomed ? 'auto' : 'low'} alt="" className={`ws-c ws-c${i}`} />
          ))}
        </div>
        <div className="ws-shade" />
        <div ref={veil} className="ws-veil" />
        {world && (
          <div ref={headline} className="ws-headline">
            <span className="ws-kicker">
              <Icon name="grid" size={13} />
              <span>{categoryLabel} · 题材</span>
            </span>
            <h2 className="serif">{world.tag}</h2>
          </div>
        )}
      </div>

      <div
        ref={dockRef}
        className="ws-dock"
        role="tablist"
        aria-label="题材"
        onKeyDown={onDockKeyDown}
        onPointerDown={onDockDown}
        onPointerMove={onDockMove}
        onPointerUp={e => onDockEnd(e, false)}
        onPointerCancel={e => onDockEnd(e, true)}
        onLostPointerCapture={e => onDockEnd(e, true)}
        onContextMenu={e => e.preventDefault()}
      >
        <div ref={trackRef} className="ws-track" data-glass-host="">
          <DockLens value={activeIndex} />
          <span ref={thumbRef} data-glass-skip="" className="ws-thumb" aria-hidden="true" />
          {items.map((item, i) => {
            const on = i === activeIndex;
            return (
              <button
                key={item.id ?? 'all'}
                type="button"
                role="tab"
                data-ws-tab=""
                tabIndex={on ? 0 : -1}
                aria-selected={on}
                ref={item.id ? (el) => { capsRef.current[item.id] = el; } : undefined}
                className={`ws-tab ${on ? 'on' : ''}`}
                onClick={(e) => {
                  if (e.detail > 0 && performance.now() < skipUntil.current) return;
                  commitTab(item, true);
                }}
              >
                {on && <i data-glass-highlight="" aria-hidden="true" />}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
