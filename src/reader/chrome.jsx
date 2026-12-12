import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LiquidSpring, prefersReduced } from '../lib/motion';
import { haptic } from '../lib/native';
import Icon from '../components/Icon.jsx';
import { DockLens } from '../components/GlassControls.jsx';
import './chrome.css';
const FLING = .2, DIST = 40;
export function swipeDir(dx, track, x, t) {
  const from = track.find(([, tt]) => t - tt <= 100);   // 松手前 100ms 内最早的点；手指停住不动再松手就没有，速度算 0
  const v = from && t - from[1] >= 8 ? (x - from[0]) / (t - from[1]) : 0;
  if (Math.abs(v) >= FLING) return Math.sign(v) === Math.sign(dx) ? -Math.sign(dx) : 0;
  return Math.abs(dx) >= DIST ? -Math.sign(dx) : 0;
}
// 按下时量一次。抓着透镜直接跟指，松开后才让左右两侧的弹簧接手。
const bounds = el => ({ left: el.offsetLeft, right: el.offsetLeft + el.offsetWidth });
function paintLens(thumb, s) {
  const base = s.target.right - s.target.left;
  if (!base) return;
  thumb.style.opacity = '1';
  thumb.style.width = `${base}px`;
  thumb.style.transform = `translate3d(${s.left}px,0,0) scale(${(s.right - s.left) / base},${s.squash})`;
}

export function LiquidTabs({ items, value, onChange, className = '' }) {
  const track = useRef(null), thumb = useRef(null), spring = useRef(null), raf = useRef(0);
  const drag = useRef(null), skipClick = useRef(false);
  const index = items.findIndex(i => i.id === value);
  const settle = (at, snap = false) => {
    cancelAnimationFrame(raf.current);
    const el = track.current.querySelectorAll('[data-seg]')[at];
    if (!el) { thumb.current.style.opacity = '0'; spring.current = null; return; }
    const target = bounds(el);
    if (!spring.current || snap || prefersReduced()) {
      spring.current = new LiquidSpring(target);
      paintLens(thumb.current, spring.current);
      return;
    }
    const s = spring.current;
    s.setTarget(target);
    let last = performance.now();
    const tick = now => {
      const moving = s.step(Math.max(0, Math.min(.05, (now - last) / 1000)));
      last = now;
      paintLens(thumb.current, s);
      if (moving) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  };
  useLayoutEffect(() => {
    if (!drag.current) settle(index);
  }, [index, items.length]);
  useLayoutEffect(() => {
    const el = track.current;
    const observer = new ResizeObserver(() => {
      if (!drag.current) settle([...el.querySelectorAll('[data-seg]')].findIndex(b => b.getAttribute('aria-selected') === 'true'), true);
    });
    observer.observe(el);
    return () => { observer.disconnect(); cancelAnimationFrame(raf.current); };
  }, []);

  const start = e => {
    const button = e.target.closest('[data-seg]');
    if (!button || !e.isPrimary || e.button !== 0) return;
    skipClick.current = false;
    const el = track.current, rect = el.getBoundingClientRect();
    const buttons = [...el.querySelectorAll('[data-seg]')], at = buttons.indexOf(button);
    const cells = buttons.map(bounds);
    try { button.setPointerCapture(e.pointerId); } catch { return; }
    drag.current = { id: e.pointerId, buttons, cells, at, x: e.clientX, scale: el.offsetWidth / rect.width,
      left: rect.left, moved: false, reduced: prefersReduced() };
    button.dataset.preview = '';
    el.dataset.held = '';
    settle(at);
  };
  const move = e => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = (e.clientX - d.x) * d.scale;
    if (!d.moved && Math.abs(dx) < 4) return;
    d.moved = true;
    const x = (e.clientX - d.left) * d.scale;
    let at = d.cells.findIndex(c => x <= c.right);
    if (at < 0) at = d.cells.length - 1;
    if (d.at !== at) {
      delete d.buttons[d.at].dataset.preview;
      d.buttons[at].dataset.preview = '';
      d.at = at;
      haptic('selection');
    }
    cancelAnimationFrame(raf.current);
    const cell = d.cells[at], width = cell.right - cell.left;
    const left = Math.max(d.cells[0].left, Math.min(x - width / 2, d.cells[d.cells.length - 1].right - width));
    spring.current.setTarget(d.reduced ? cell : { left, right: left + width }, true);
    paintLens(thumb.current, spring.current);
    thumb.current.style.setProperty('--spot', `${Math.max(0, Math.min(100, (x - cell.left) / width * 100))}%`);
  };
  const finish = (e, cancel) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (!cancel && d.moved) move(e);
    drag.current = null;
    delete d.buttons[d.at].dataset.preview;
    delete track.current.dataset.held;
    thumb.current.style.removeProperty('--spot');
    // 快速翻页紧接着轻点工具栏时 WebView 可能丢掉合成的 click。
    // 触屏在释放时响应，键盘和读屏仍由原生 click 激活。
    const tap = e.pointerType === 'touch' && !d.moved;
    skipClick.current = cancel || d.moved || tap;
    if (cancel || (d.moved && d.at === index)) settle(index);
    else if (d.moved) onChange(items[d.at].id);
    else if (tap) onChange(d.at === index ? '' : items[d.at].id);
  };
  const key = e => {
    if (e.key === ' ' || e.key === 'Enter') { e.stopPropagation(); return; }
    const buttons = [...track.current.querySelectorAll('[data-seg]')];
    const i = buttons.indexOf(e.target), n = buttons.length;
    const at = { ArrowLeft: (i + n - 1) % n, ArrowRight: (i + 1) % n, Home: 0, End: n - 1 }[e.key];
    if (at == null || e.altKey || e.ctrlKey || e.metaKey) return;
    e.stopPropagation(); e.preventDefault();
    buttons[at].focus({ preventScroll: true });
    if (at !== index) onChange(items[at].id);
  };
  return (
    <div ref={track} data-glass-host="" className={`liquid-tabs ${className}`} role="tablist" onKeyDown={key}
      onPointerDown={start} onPointerMove={move} onPointerUp={e => finish(e, false)}
      onPointerCancel={e => finish(e, true)} onLostPointerCapture={e => finish(e, true)}>
      <DockLens value={value || null} />
      <span ref={thumb} data-glass-skip="" className="liquid-tabs-thumb" aria-hidden="true" />
      {items.map((it, i) => (
        <button key={it.id} type="button" data-seg role="tab" tabIndex={i === Math.max(0, index) ? 0 : -1}
          aria-selected={it.id === value} className={it.id === value ? 'on' : ''}
          onClick={e => { if (!skipClick.current || !e.detail) onChange(it.id === value ? '' : it.id); }}>
          {it.id === value && <i data-glass-highlight="" aria-hidden="true" />}
          {it.icon && <Icon name={it.icon} size={20} />}<span>{it.label}</span>
        </button>
      ))}
    </div>
  );
}

export function Clock() {
  const [t, setT] = useState(() => new Date());
  useEffect(() => { const i = setInterval(() => setT(new Date()), 30000); return () => clearInterval(i); }, []);
  return <span className="num">{t.toTimeString().slice(0, 5)}</span>;
}

