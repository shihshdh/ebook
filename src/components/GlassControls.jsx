// Liquid Glass UI, https://liquidglass.onemorethink.dev/r/liquid-glass.json
// See liquid-glass/LICENSE. React 18 keeps native button/link semantics and uses
// the upstream WebGL2 layer, card optics and segmented lens for presentation.
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { GlassLayer } from './liquid-glass/glass-layer';
import { GlassCard } from './liquid-glass/glass-card';
import { GlassLens } from './liquid-glass/glass-lens';
import { lensMap, supportsRefraction } from '../lib/glass-lens.ts';

const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const opaque = window.matchMedia('(prefers-reduced-transparency: reduce)');
function subscribe(change) {
  const observer = new MutationObserver(change);
  observer.observe(document.documentElement, { attributeFilter: ['class'] });
  motion.addEventListener('change', change);
  opaque.addEventListener('change', change);
  return () => {
    observer.disconnect();
    motion.removeEventListener('change', change);
    opaque.removeEventListener('change', change);
  };
}
const useStatic = () => useSyncExternalStore(subscribe, () =>
  motion.matches || opaque.matches || document.documentElement.matches('.a11y-solid, .a11y-contrast'));

// Pixel Reconstruction · GlassSurface。把折射层放在文字后面，保留原生按钮和手势。
// 只给数量固定的导航、搜索框和分类入口做贴图，滚动长列表不用逐项生成贴图。
export function Refraction({ resizing = false, dock = false }) {
  const element = useRef(null);
  const id = 'lens-' + useId().replace(/[^a-zA-Z0-9]/g, '');
  const disabled = useStatic();
  const [map, setMap] = useState(null);
  useEffect(() => {
    if (disabled || !supportsRefraction()) return;
    const host = element.current.parentElement;
    let timer, measured = false;
    const measure = () => {
      const w = host.offsetWidth, h = host.offsetHeight;
      if (!w || !h) return;
      const r = Math.min(h / 2, parseFloat(getComputedStyle(host).borderTopLeftRadius) || h / 2);
      const lens = lensMap(w, h, 'bar', { radius: r, bezel: Math.min(h * .42, r * 1.2 + 4) });
      if (lens) setMap({ ...lens, w, h });
      measured = true;
    };
    const observer = new ResizeObserver(() => {
      // 水滴分合时输入框的宽度逐帧变化。过渡期间让系统合成磨砂，停稳后再生成精确贴图。
      if (!resizing || !measured) { measure(); return; }
      clearTimeout(timer);
      setMap(null);
      timer = setTimeout(measure, 90);
    });
    observer.observe(host);
    return () => { observer.disconnect(); clearTimeout(timer); };
  }, [disabled, resizing]);
  if (disabled) return null;
  const filter = map && `url(#${id}) blur(${dock ? 14 : 2.5}px) saturate(1.75) brightness(1.04)`;
  return <span ref={element} className="surface-glass" aria-hidden="true" data-glass-skip=""
    style={filter ? { WebkitBackdropFilter: filter, backdropFilter: filter } : undefined}>
    {map && <svg width="0" height="0" focusable="false">
      <filter id={id} x="0" y="0" width={map.w} height={map.h} filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
        <feImage href={map.url} width={map.w} height={map.h} preserveAspectRatio="none" result="map" />
        <feDisplacementMap in="SourceGraphic" in2="map" scale={map.scale} xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>}
  </span>;
}

// The docks own activation (including a tap on the already open tab). The
// upstream lens handles only the optical layer, leaving native links intact.
export function DockLens({ value }) {
  const disabled = useStatic();
  return <GlassLens value={value} orientation="horizontal" disabled={disabled || value == null} managed />;
}

export function GlassAction({ to, primary, children, className = '', ...props }) {
  const staticMode = useStatic();
  const Tag = to ? Link : 'button';
  return <Tag {...(to ? { to } : { type: 'button' })} data-glass-host=""
    className={`btn ${primary ? 'btn-gold' : ''} ${className}`} {...props}>
    <GlassLayer disabled={staticMode} material={primary ? 'tinted' : 'clear'} backdrop=".hero" />
    {children}
  </Tag>;
}

const searchOptics = {
  outlineColor: '#294568', outlineAlpha: .15, outlineWidth: .85,
  inner: .8, reflection: 1, caustic: .9, rim: 1.2, mirror: 1, saturation: 1.75,
  shadow: .67, shadowSoftness: 2.1, shadowOffset: .66, shadowFlush: true,
  dark: { tint: .45, tintColor: '#1a2739', outlineColor: '#ffffff', outlineAlpha: .28 },
};

export function SearchSurface({ apart }) {
  const disabled = useStatic();
  return <GlassLayer disabled={disabled} backdrop=".search-hero" tint={.44} blur={2.5} swell={false}
    optics={searchOptics} droplet={apart ? 'apart' : 'merged'} />;
}

const featureOptics = { dispersion: .9, light: 1, cursorLight: true, rim: 1.15, refraction: 1.2, mirror: 1 };
export function FeatureCard({ children }) {
  if (useStatic()) return <div className="pick glass">{children}</div>;
  return <GlassCard tint={.38} optics={featureOptics} className="pick glass">{children}</GlassCard>;
}

export function AppearanceControl({ value, choose }) {
  const options = [['light', '浅色'], ['dark', '深色'], ['system', '跟随系统']];
  return <GlassSegments label="外观" className="appearance-control seg seg-wide" options={options} value={value} choose={choose} />;
}

export function GlassSegments({ label, className, options, value, choose }) {
  const staticMode = useStatic();
  return <div className={className} data-glass-host="" role="radiogroup" aria-label={label}>
    <GlassLens value={value} disabled={staticMode} />
    {options.map(([id, text], index) =>
      <button key={id} type="button" role="radio" aria-checked={value === id} tabIndex={value === id ? 0 : -1}
        onClick={() => choose(id)} onKeyDown={e => {
          const i = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: options.length - 1 }[e.key];
          if (i == null) return;
          e.preventDefault();
          const next = (i + options.length) % options.length;
          e.currentTarget.parentNode.querySelectorAll('[role="radio"]')[next].focus();
          choose(options[next][0]);
        }}>
        {value === id && <span data-glass-highlight="" aria-hidden="true" />}
        {text}
      </button>)}
  </div>;
}
