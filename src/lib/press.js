// 触屏按下反馈：手指按住书卡、搜索结果、榜单、推荐这些时轻轻收一点（和按钮的 :active 一样 0.97），抬手回弹。
//
// 以前触屏上按它们什么反应都没有（-webkit-tap-highlight-color 关了，悬停效果又只在电脑上有），点了不确定点没点上。
// 不用 CSS :active 做：这些元素各自已经有 transition（边框、背景、悬停上浮……），要加缩放得把每个的 transition 列表重抄一遍，
// 以后谁改了原来的就对不上。这里用 Web Animations 单独动 scale 属性：和 transform、原有 transition 都不打架，交给合成器。
//
// 节奏照着原生列表：按住 PRESS_DELAY 才压下去——一划就滚的手势不会先压一下再弹回（滚动时卡片闪一下）；
// 快速点一下（还没到 PRESS_DELAY 就抬手）补一个「压下—回弹」，照样有反馈；手指移动超过 SLOP、浏览器接管滚动（pointercancel）就松开。
// 手机用 CSS 接管触控反馈，鼠标和键盘只处理没有自带弹簧的控件。
import { prefersReduced } from './motion.js';
import { mobileUI, haptic, prepareHaptic } from './native.js';

// Feedback starts on contact; activation still belongs to the normal click.
// CSS transitions can reverse mid-flight without reading computed styles.
export function installIOSPress(root = window) {
  let current = null;
  const clear = () => {
    if (current) current.el.removeAttribute('data-touch-down');
    current = null;
  };
  const down = e => {
    if (e.pointerType !== 'touch') return;
    clear();
    if (!e.isPrimary) return;
    const el = e.target.closest?.('button, a[href], [role="button"], [role="tab"], .mw-tile, .pick-cover, .shelf-cover');
    if (el?.closest('.lg-tabbar')) return;   // 标签栏有自己的透镜
    if (!el || el.disabled || el.closest('[inert], [aria-disabled="true"]')) return;
    el.setAttribute('data-touch-feedback', '');
    el.setAttribute('data-touch-down', '');
    // 玻璃控件：手指落点亮起来（mobile.css 的 .lg-glass::before 用 --tx / --ty）
    if (el.classList.contains('lg-glass')) {
      const r = el.getBoundingClientRect();
      el.style.setProperty('--tx', `${e.clientX - r.left}px`);
      el.style.setProperty('--ty', `${e.clientY - r.top}px`);
    }
    current = { el, id: e.pointerId, x: e.clientX, y: e.clientY };
  };
  const move = e => {
    if (current && e.pointerId === current.id && Math.hypot(e.clientX - current.x, e.clientY - current.y) > 8) clear();
  };
  const up = e => { if (current?.id === e.pointerId) clear(); };
  // 切换类控件：手指落下先叫醒触感引擎，点下去那一刻 selection 一震（HIG：值在变）
  const SELECT = '.chip[aria-pressed], [role="tab"], [role="radio"], .switch, .ws-cap, .ws-all, .rd-papers button';
  const tick = e => {
    const el = e.target.closest?.(SELECT);
    if (!el || el.closest('.lg-tabbar') || el.disabled) return;
    if (e.type === 'pointerdown') prepareHaptic('selection'); else haptic('selection');
  };
  const events = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: clear, blur: clear, pagehide: clear };
  root.addEventListener('pointerdown', tick, { capture: true, passive: true });
  root.addEventListener('click', tick, { capture: true, passive: true });
  for (const [type, handler] of Object.entries(events)) root.addEventListener(type, handler, { capture: true, passive: true });
  return () => {
    clear();
    root.removeEventListener('pointerdown', tick, true);
    root.removeEventListener('click', tick, true);
    for (const [type, handler] of Object.entries(events)) root.removeEventListener(type, handler, true);
  };
}

const PRESSABLE = [
  '.mw-tile', '.result', '.rank li button', '.illus-card', '.fresh-card', '.starter-list button', '.pick-cover',
  '.sp-rec-list button', '.sp-note-list button', '.sp-cover', '.continue-card', '.shelf-cover', '.world-card',
  '.rss-card', '.rss-item', '.chip', '.ff-card', '.ws-cap', '.ws-all', '.cx-card', '.stat', '.pick-actions button',
  '.search-book', '.search-category', '.search-action', '.search-sources a', '.bs-fold-toggle', '.bs-badge',
  '.remote-errors summary',
].join(',');
const SCALE = .97;
const PRESS_DELAY = 80;   // ms
const SLOP = 8;           // px
const DOWN = 120, UP = 220;   // 压下 = --d-fb，回弹 = --d-state（tokens.css）
const EASE = 'cubic-bezier(.16,1,.3,1)';

let cur = null;   // { el, id, x, y, timer, anim }

function release(quick) {
  const c = cur; cur = null;
  if (!c) return;
  clearTimeout(c.timer);
  const { el } = c;
  if (c.anim) {
    // 从当前（可能还没压到底）回到 1
    const now = getComputedStyle(el).scale;
    c.anim.cancel();
    el.animate([{ scale: now === 'none' ? '1' : now }, { scale: '1' }], { duration: UP, easing: EASE });
  } else if (quick) {
    el.animate([{ scale: '1' }, { scale: String(SCALE), offset: DOWN / (DOWN + UP) }, { scale: '1' }], { duration: DOWN + UP, easing: EASE });
  }
}

function install() {
  const start = (e, key) => {
    release(false);
    if (prefersReduced()) return;
    const el = e.target.closest?.('button, a[href], summary, [role="button"], .mw-tile');
    if (!el?.matches(PRESSABLE) || el.disabled || el.closest('[inert], [aria-disabled="true"], .reader2, .lg-tabbar')) return;
    const c = cur = { el, key, id: e.pointerId, x: e.clientX, y: e.clientY, anim: null };
    const down = () => {
      if (cur !== c) return;
      c.anim = el.animate([{ scale: '1' }, { scale: String(SCALE) }], { duration: DOWN, easing: EASE, fill: 'forwards' });
    };
    if (e.pointerType === 'touch') c.timer = setTimeout(down, PRESS_DELAY);
    else down();
  };
  addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !e.isPrimary || (e.pointerType === 'touch' && mobileUI)) return;
    start(e);
  }, { capture: true, passive: true });
  addEventListener('keydown', e => {
    if (!e.repeat && !e.isComposing && (e.key === ' ' || e.key === 'Enter')) start(e, e.key);
  }, true);
  addEventListener('keyup', e => { if (cur?.key === e.key) release(true); }, true);
  addEventListener('focusout', e => { if (cur?.key && cur.el === e.target) release(false); }, true);
  for (const event of ['blur', 'pagehide']) addEventListener(event, () => release(false));
  addEventListener('pointermove', (e) => {
    if (!cur || e.pointerId !== cur.id) return;
    if (Math.abs(e.clientX - cur.x) > SLOP || Math.abs(e.clientY - cur.y) > SLOP) release(false);
  }, { capture: true, passive: true });
  addEventListener('pointerup', (e) => { if (cur && e.pointerId === cur.id) release(true); }, { capture: true, passive: true });
  addEventListener('pointercancel', () => release(false), { capture: true, passive: true });
}

if (typeof window !== 'undefined') {
  // Android WebView 接有鼠标时也会收到触摸事件，按实际 pointerType 分流。
  if (mobileUI) installIOSPress();
  install();
}
