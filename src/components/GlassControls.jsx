// Liquid Glass UI, https://liquidglass.onemorethink.dev/r/liquid-glass.json
// See liquid-glass/LICENSE. React 18 keeps native button/link semantics and uses
// the upstream WebGL2 layer, card optics and segmented lens for presentation.
import { useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { GlassLayer } from './liquid-glass/glass-layer';
import { GlassCard } from './liquid-glass/glass-card';
import { GlassLens } from './liquid-glass/glass-lens';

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

export function SearchSurface() {
  const disabled = useStatic();
  return <GlassLayer disabled={disabled} backdrop=".search-page" tint={.67} blur={3} swell={false} />;
}

export function FeatureCard({ children }) {
  if (useStatic()) return <div className="pick glass">{children}</div>;
  return <GlassCard tint={.52} className="pick glass">{children}</GlassCard>;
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
