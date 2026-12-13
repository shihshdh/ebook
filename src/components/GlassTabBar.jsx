// iPhone 底栏：照 iOS 26/27 的液态玻璃标签栏做。
//
// 静止：整条导航是一枚胶囊，选中项为内缩的同心短胶囊。
// 手指一碰：选中块轻轻浮起为透明玻璃透镜，图标轻微放大，边缘保留很淡的色散；
// 手指拖着它在格子之间走，每跨过一格轻轻一震（selection）。松手：透镜按弹簧落到最近那格，再沉回去。
// 点另一格也一样：透镜从当前格浮起、滑过去、落下。点当前格：回到页面顶部（iOS 惯例）。
// 搜索是最右侧标签，拖动可连续越过所有入口。
//
// 实现：
//   · 拖动时指尖决定位置，速度只影响玻璃的形变。手指停下来，透镜恢复原形后停止绘制。
//   · 光学层可用时只画一份。其余环境用下方的 DOM 透镜，松手时由 WAAPI 播放余下的弹簧轨迹；
//     播到一半又按下去，从轨迹上当时的位置和速度接着来。
//   · 透镜里「放大的图标」是同一排标签的一份拷贝（aria-hidden），平移到和底下对齐、绕透镜中心放大；
//   · 色散照真实透镜的横向色差来：红光折得少、像略大，蓝光折得多、像略小，越往边缘差得越多——
//     再叠两份拷贝，一份染红放大一点、一份染蓝缩小一点，只露出外圈（中心完全干净），只在图标的边上出现细细的红蓝边。
//   · 透镜不在的时候 visibility: hidden，不留背景模糊的开销。
import { useEffect, useLayoutEffect, useRef } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import Icon from './Icon.jsx';
import { haptic, prepareHaptic } from '../lib/native.js';
import { prefersReduced } from '../lib/motion.js';
import { DockLens, Refraction } from './GlassControls.jsx';
import { dockContact, dockPull, dockShape } from './liquid-glass/dock-shape';
import './GlassTabBar.css';

const SX_TAP = { k: 1200, c: 64 };
const SX_SETTLE = { k: 560, c: 40 };
const SL = { k: 640, c: 44 };
const DT = 1 / 240;                   // 积分步长
const SAMPLE = 1 / 60;                // 交给 WAAPI 的取样间隔
const MAG = 0.09;
const DISPERSE = 0.009;               // 红、蓝两色的像相对放大多少（横向色差）
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function step(s, dt, dragging = false, sampled = false, pressure = .22) {
  if (dragging) {
    const travel = s.tx - s.x;
    s.vx = travel ? clamp(travel / Math.max(dt, .008), -900, 900) : s.vx * Math.exp(-dt * 21);
    s.x = s.tx;
  }
  for (let t = 0; t < dt; t += DT) {
    const h = Math.min(DT, dt - t);
    // 手指松开、透镜快到了才开始往下沉（不然还在半路就落下去，看着像没拖到）
    if (s.release && s.tL > 0 && Math.abs(s.x - s.tx) < 5 && Math.abs(s.vx) < 260) s.tL = 0;
    if (!dragging) {
      const SX = s.release ? SX_SETTLE : SX_TAP;
      s.vx += (-SX.k * (s.x - s.tx) - SX.c * s.vx) * h; s.x += s.vx * h;
    }
    s.vL += (-SL.k * (s.L - s.tL) - SL.c * s.vL) * h; s.L += s.vL * h;
  }
  if (!sampled) s.pull = dockPull(s.pull, dragging ? 0 : s.vx, dt);
  s.force += (pressure - s.force) * (1 - Math.exp(-dt * 23));
  return Math.abs(pressure - s.force) > .002 || s.pull !== 0 || Math.abs(s.x - s.tx) > .3 || Math.abs(s.vx) > 4 || Math.abs(s.L - s.tL) > .004 || Math.abs(s.vL) > .02;
}

// 透镜、底片和三个折射层共用一条轨迹。
function frame(g, s) {
  const L = clamp(s.L, 0, 1.05), on = clamp(L, 0, 1);
  const { hx, hy, left, right } = dockShape(g.W, g.H, L, s.pull, s.x - g.centers[0],
    s.force, Math.max(0, s.pull), Math.max(0, -s.pull));
  const sx = hx * 2 / g.W1, sy = hy * 2 / g.H1;
  const radii = scale => [left, right, right, left].map(r => (r / scale).toFixed(2) + 'px').join(' ');
  const lx = s.x - g.W1 / 2, ly = (g.H - g.H1) / 2;
  const m = 1 + (MAG + (s.force - .22) * .055) * on, d = DISPERSE * on;
  // 只拉伸边界。拷贝的图标与文字反向抵消外层变形，始终等比放大。
  const mag = k => `translate3d(${(g.W1 / 2 - k * s.x / sx).toFixed(2)}px, ${(g.H1 / 2 - k * g.H / 2 / sy).toFixed(2)}px, 0) scale(${(k / sx).toFixed(4)}, ${(k / sy).toFixed(4)})`;
  return {
    lens: { transform: `translate3d(${lx.toFixed(2)}px, ${ly.toFixed(2)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`,
      borderRadius: radii(sx) + ' / ' + radii(sy), opacity: String(clamp(L * 2.2, 0, 1).toFixed(3)) },
    pill: { transform: `translate3d(${(s.x - g.W0 / 2).toFixed(2)}px, ${((g.H - g.H0) / 2).toFixed(2)}px, 0)`, opacity: String((1 - clamp(L * 1.8, 0, 1)).toFixed(3)) },
    mag: { transform: mag(m) },
    red: { transform: mag(m * (1 + d)) },
    blue: { transform: mag(m * (1 - d * .8)) },
  };
}

function TabItems({ tabs, activeIndex, clone }) {
  return tabs.map((t, i) => {
    const on = clone || i === activeIndex;
    const inner = (
      <>
        <Icon name={on && Icon.filled?.(t.icon) ? `${t.icon}-fill` : t.icon} size={25} stroke={on ? 2 : 1.7} />
        <span>{t.label}</span>
      </>
    );
    return clone
      ? <span key={t.to} className="lg-tab is-on">{inner}</span>
      : <NavLink key={t.to} to={t.to} end={t.to === '/'} data-tab={i} className="lg-tab" draggable={false}>{on && <i data-glass-highlight="" aria-hidden="true" />}{inner}</NavLink>;
  });
}

export default function GlassTabBar({ tabs: items, hidden, searchTab }) {
  const tabs = searchTab ? [...items, { ...searchTab, icon: 'search' }] : items;
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const active = tabs.findIndex(t => t.to === '/' ? pathname === '/' : pathname.startsWith(t.to));
  const bar = useRef(null), lens = useRef(null), pill = useRef(null), mag = useRef(null), red = useRef(null), blue = useRef(null);
  const g = useRef(null);          // 量好的尺寸
  const s = useRef(null);
  const raf = useRef(0), baked = useRef(null), touch = useRef(null), skipUntil = useRef(0);
  const activeRef = useRef(active); activeRef.current = active;

  const measure = () => {
    const el = bar.current;
    if (!el) return null;
    const items = [...el.querySelectorAll(':scope > .lg-tabs > [data-tab]')];
    if (!items.length) return null;
    const W = items[0].getBoundingClientRect().width, H = el.clientHeight, width = el.clientWidth;
    const W0 = W + 8, H0 = H - 8;
    const H1 = H + 12, W1 = W + 22;
    const barLeft = el.getBoundingClientRect().left;
    const centers = items.map(it => { const rect = it.getBoundingClientRect(); return rect.left - barLeft + rect.width / 2; });
    g.current = { W, H, W0, H0, W1, H1, centers, width };
    const st = el.style;
    st.setProperty('--lg-w0', `${W0}px`); st.setProperty('--lg-h0', `${H0}px`); st.setProperty('--lg-w1', `${W1}px`); st.setProperty('--lg-h1', `${H1}px`);
    st.setProperty('--lg-bar-w', `${width}px`);
    return g.current;
  };
  const els = () => ({ lens: lens.current, pill: pill.current, mag: mag.current, red: red.current, blue: blue.current });
  const apply = (f) => { const e = els(); for (const k in f) Object.assign(e[k].style, f[k]); };
  const setOn = (on) => bar.current?.toggleAttribute('data-lifted', on);

  // 合成线程上正在播的那段：停下来，换回它此刻在轨迹上的状态（含速度），好接着推
  const stopBaked = () => {
    const b = baked.current;
    if (!b) return;
    baked.current = null;
    clearTimeout(b.timer);
    const t = clamp((b.anims[0].currentTime || 0) / 1000 / SAMPLE, 0, b.path.length - 1);
    const i = Math.floor(t), k = t - i, a = b.path[i], c = b.path[Math.min(b.path.length - 1, i + 1)];
    const mix = (p) => a[p] + (c[p] - a[p]) * k;
    Object.assign(s.current, { x: mix('x'), vx: mix('vx'), L: mix('L'), vL: mix('vL'), pull: mix('pull'), force: mix('force') });
    b.anims.forEach(an => an.cancel());
    apply(frame(g.current, s.current));
  };

  // 从当前状态一路推到静止，整段轨迹交给 WAAPI
  const bake = () => {
    cancelAnimationFrame(raf.current); raf.current = 0;
    stopBaked();
    const st = s.current, geo = g.current;
    // 光学层已接管，底片只需对齐落点。避免松手时生成五套不可见动画。
    if (bar.current.hasAttribute('data-glass-moving') || prefersReduced()) {
      Object.assign(st, { x: st.tx, vx: 0, L: 0, vL: 0, tL: 0, pull: 0, force: .22 });
      apply(frame(geo, st));
      setOn(false);
      return;
    }
    const path = [{ ...st }];
    for (let i = 0; i < 180 && step(st, SAMPLE); i++) path.push({ ...st });
    path.push({ ...st, x: st.tx, vx: 0, L: st.tL, vL: 0, pull: 0 });
    Object.assign(st, path[path.length - 1]);
    const frames = path.map(p => frame(geo, p));
    const end = frames[frames.length - 1];
    if (path.length < 3) { apply(end); setOn(st.L > .01); return; }
    setOn(true);
    const duration = (path.length - 1) * SAMPLE * 1000;
    const e = els();
    const anims = Object.keys(e).map(key => e[key].animate(frames.map(f => f[key]), { duration, easing: 'linear', fill: 'forwards' }));
    const mine = { path, anims, timer: 0 };
    baked.current = mine;
    const settled = () => {
      if (baked.current !== mine) return;
      baked.current = null; clearTimeout(mine.timer);
      apply(end);
      anims.forEach(an => an.cancel());
      setOn(st.L > .01);
    };
    // WKWebView can defer Animation.finished across route commits even after
    // the final frame is painted. Release the glass layer on the same deadline.
    mine.timer = setTimeout(settled, duration + 80);
    anims[0].finished.then(settled, () => {});
  };

  // 手指按着时逐帧推
  const live = () => {
    if (raf.current) return;
    let last = performance.now();
    setOn(true);
    const tick = (now) => {
      const t = touch.current;
      if (!t) { raf.current = 0; return; }
      if (bar.current.hasAttribute('data-glass-moving')) { raf.current = 0; return; }
      const dt = clamp((now - last) / 1000, .001, 1 / 30); last = now;
      const moving = step(s.current, dt, t.moved, t.sampled, t.contact.sample(now));
      t.sampled = false;
      apply(frame(g.current, s.current));
      raf.current = moving ? requestAnimationFrame(tick) : 0;
    };
    raf.current = requestAnimationFrame(tick);
  };
  const nearest = (x) => {
    const c = g.current.centers;
    let best = 0;
    for (let i = 1; i < c.length; i++) if (Math.abs(c[i] - x) < Math.abs(c[best] - x)) best = i;
    return best;
  };
  // 拖到最边上也要让玻璃片和标签中心对齐。
  const trackX = (x) => {
    const c = g.current.centers, lo = c[0], hi = c[c.length - 1];
    return clamp(x, lo, hi);
  };

  // 选中格变了（点了别处的链接、浏览器返回）：滑过去。由手势发起的切换，透镜已经在路上了
  useLayoutEffect(() => {
    // 首次尺寸由 ResizeObserver 在浏览器排版后提供，避免 React 提交时强制整页排版。
    const geo = g.current;
    if (!geo || geo.centers.length !== tabs.length) return;
    const target = geo.centers[active];
    pill.current.style.visibility = active < 0 ? 'hidden' : '';
    if (active < 0) return;
    if (!s.current) {
      s.current = { x: target, vx: 0, tx: target, L: 0, vL: 0, tL: 0, pull: 0, force: .22, release: true };
      apply(frame(geo, s.current));
      return;
    }
    if (touch.current || s.current.tx === target) return;
    if (prefersReduced()) { stopBaked(); Object.assign(s.current, { x: target, tx: target, vx: 0, L: 0, vL: 0, tL: 0 }); apply(frame(geo, s.current)); setOn(false); return; }
    stopBaked();
    Object.assign(s.current, { tx: target, release: true });
    bake();
  }, [active, tabs.length]);

  // 尺寸变了（转屏、字号、订阅那格出现）：重新量，直接落位
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (touch.current) {
        skipUntil.current = performance.now() + 400;
        const id = touch.current.id;
        touch.current = null;
        if (el.hasPointerCapture(id)) el.releasePointerCapture(id);
      }
      cancelAnimationFrame(raf.current); raf.current = 0;
      const geo = measure();
      if (!geo) return;
      pill.current.style.visibility = activeRef.current < 0 ? 'hidden' : '';
      const x = geo.centers[Math.max(0, activeRef.current)];
      if (!s.current) s.current = {};
      else stopBaked();
      Object.assign(s.current, { x, tx: x, vx: 0, L: 0, vL: 0, tL: 0, pull: 0, force: .22, release: true });
      apply(frame(geo, s.current));
      setOn(false);
    });
    ro.observe(el);
    return () => { ro.disconnect(); cancelAnimationFrame(raf.current); clearTimeout(baked.current?.timer); baked.current?.anims.forEach(a => a.cancel()); };
  }, [tabs.length]);

  // 仅按下时测一次。拖动过程中只更新光源与透镜，不读布局。
  const shine = (x, y) => {
    const geo = g.current;
    const st = lens.current.style;
    st.setProperty('--light-x', `${20 + 60 * clamp(x / geo.width, 0, 1)}%`);
    st.setProperty('--light-y', `${clamp(y / geo.H, 0, 1) * 30}%`);
  };
  const onDown = (e) => {
    if (e.button > 0 || !e.isPrimary || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const geo = g.current || measure();
    if (!geo || !s.current) return;
    prepareHaptic('selection');
    stopBaked();
    const { left, top } = bar.current.getBoundingClientRect();
    const x = e.clientX - left;
    touch.current = { id: e.pointerId, left, top, x0: x, y0: e.clientY, moved: false, over: nearest(x),
      contact: dockContact(e), reduced: prefersReduced() };
    try { bar.current.setPointerCapture(e.pointerId); } catch { /* 合成事件没有真实指针 */ }
    if (touch.current.reduced) return;
    shine(x, e.clientY - top);
    // 透镜从当前选中的地方浮起，往手指那儿去
    Object.assign(s.current, { tx: geo.centers[touch.current.over], tL: 1, release: false });
    if (activeRef.current < 0) Object.assign(s.current, { x: trackX(x) });
    live();
  };
  const onMove = (e) => {
    const t = touch.current;
    if (!t || e.pointerId !== t.id) return;
    const x = e.clientX - t.left;
    const dx = Math.abs(x - t.x0), dy = Math.abs(e.clientY - t.y0);
    if (!t.moved && dy > 8 && dy > dx) {
      finish(e, true);
      if (bar.current?.hasPointerCapture(e.pointerId)) bar.current.releasePointerCapture(e.pointerId);
      return;
    }
    t.contact.update(e);
    if (!t.moved && dx < 6) { if (!t.reduced) live(); return; }
    t.moved = true;
    const i = nearest(x);
    if (i !== t.over) { t.over = i; haptic('selection'); }
    if (t.reduced) return;
    const st = s.current;
    st.tx = trackX(x);
    if (bar.current.hasAttribute('data-glass-moving')) {
      // 保留后备层的定位，WebGL 丢失时不会跳回上一格。
      st.x = st.tx;
      const geo = g.current;
      lens.current.style.transform = `translate3d(${st.x - geo.W1 / 2}px,${(geo.H - geo.H1) / 2}px,0)`;
      return;
    }
    // WebView 忙于首屏合成时，下一帧可能很晚才到。位置随事件更新，弹簧仍按原节奏绘制形变。
    const now = e.timeStamp;
    const dt = Math.max((now - (t.lastMove ?? now - 16)) / 1000, .006);
    t.lastMove = now;
    st.vx = clamp((st.tx - (t.lastX ?? trackX(t.x0))) / dt, -1200, 1200);
    t.lastX = st.tx;
    st.pull = dockPull(st.pull, st.vx, Math.min(dt, 1 / 30));
    t.sampled = true;
    st.x = st.tx;
    apply(frame(g.current, st));
    shine(x, e.clientY - t.top);
    live();
  };
  const finish = (e, cancelled) => {
    const t = touch.current;
    if (!t || e.pointerId !== t.id) return;
    touch.current = null;
    const geo = g.current;
    // 反向、快速抬手时，以释放坐标选中，不用上一帧的速度推算要去的页面。
    const x = e.clientX - t.left;
    const y = e.clientY - t.top;
    cancelled ||= y < -20 || y > geo.H + 20 || (!t.moved && Math.abs(e.clientY - t.y0) > 8);
    const i = cancelled ? activeRef.current : nearest(x);
    const to = tabs[i]?.to;
    skipUntil.current = performance.now() + 400;
    if (i < 0) {
      Object.assign(s.current, { tL: 0, L: 0, vL: 0, vx: 0, pull: 0 });
      cancelAnimationFrame(raf.current); raf.current = 0; apply(frame(geo, s.current)); setOn(false);
    }
    if (i >= 0 && geo) {
      if (t.moved && !cancelled) s.current.x = trackX(x);
      Object.assign(s.current, { tx: geo.centers[i], release: true });
      if (t.reduced || prefersReduced()) Object.assign(s.current, { x: geo.centers[i], vx: 0, L: 0, vL: 0, tL: 0, pull: 0 });
      bake();
    }
    if (cancelled || !to) return;
    if (i === activeRef.current) {
      // 点当前这格：回到顶部
      if (!t.moved) window.scrollTo({ top: 0, behavior: prefersReduced() ? 'auto' : 'smooth' });
      return;
    }
    if (!t.moved || t.over !== i) haptic(t.moved ? 'selection' : 'soft', .7);
    navigate(to);
  };

  // 链接自己的点击：手势已经处理过就拦下（键盘回车、读屏的点击照常走链接）
  const onClickCapture = (e) => {
    if (e.detail > 0 && performance.now() < skipUntil.current && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) e.preventDefault();
  };

  return (
    <div className={`lg-dock ${hidden ? 'is-hidden' : ''}`}>
      <nav ref={bar} data-glass-host="" className="lg-tabbar lg-glass" aria-label="主导航"
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={e => finish(e, false)} onPointerCancel={e => finish(e, true)} onLostPointerCapture={e => finish(e, true)}
        onClickCapture={onClickCapture} onContextMenu={e => e.preventDefault()}>
        <DockLens value={active} />
        <Refraction dock />
        <span ref={pill} data-glass-skip="" className="lg-pill" aria-hidden="true" />
        <div className="lg-tabs"><TabItems tabs={tabs} activeIndex={active} /></div>
        <span ref={lens} data-glass-skip="" className="lg-lens" aria-hidden="true">
          <span ref={mag} className="lg-tabs lg-mag"><TabItems tabs={tabs} clone /></span>
          <span ref={red} className="lg-tabs lg-ca lg-ca-r"><TabItems tabs={tabs} clone /></span>
          <span ref={blue} className="lg-tabs lg-ca lg-ca-b"><TabItems tabs={tabs} clone /></span>
        </span>
      </nav>
    </div>
  );
}
