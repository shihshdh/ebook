import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { checkUpdate, current, installUpdate, skipUpdate, newer } from '../lib/update.js';
import { onReleaseAlert } from '../lib/releaseAlerts.js';
import { isNative, mobileOS, onBackButton } from '../lib/native.js';
import { useUIActions } from '../lib/ui.jsx';
import { prefersReduced } from '../lib/motion.js';

const interval = 15 * 60 * 1000;

// 检查和展现分开。阅读、开屏时暂缓提醒，恢复后重新检查。手动检查不受「稍后」限制。
export default function UpdateCard({ hidden }) {
  const { toast } = useUIActions();
  const [offer, setOffer] = useState(null);
  const [open, setOpen] = useState(false);
  const last = useRef(0);
  const manual = useCallback(u => {
    if (!u || !newer(u.version, current)) return;
    setOffer(u);
    setOpen(true);
  }, []);
  useEffect(() => {
    if (!isNative || open) return;
    const show = e => manual(e.detail);
    window.addEventListener('librarium:update', show);
    let gone = false;
    const off = onReleaseAlert(async () => {
      try {
        const u = await checkUpdate({ force: true });
        if (gone) return;
        if (u) manual(u);
        else toast('已经是最新版');
      } catch { if (!gone) toast('暂时无法检查新版，请稍后重试', { tone: 'error' }); }
    });
    return () => { gone = true; off?.(); window.removeEventListener('librarium:update', show); };
  }, [manual, open, toast]);

  useEffect(() => {
    if (!isNative || hidden || open) return;
    let gone = false, busy = false;
    const check = async () => {
      if (busy || document.hidden || navigator.onLine === false || Date.now() - last.current < 60000) return;
      busy = true;
      try {
        const u = await checkUpdate();
        if (gone) return;
        last.current = Date.now();
        setOffer(u);
      } catch { /* 离线不打断用户，下次联网、唤醒或轮询时重试。 */ }
      finally { busy = false; }
    };
    const online = () => { last.current = 0; check(); };
    const first = setTimeout(check, 1200);
    const repeat = setInterval(check, interval);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    window.addEventListener('online', online);
    return () => {
      gone = true;
      clearTimeout(first); clearInterval(repeat);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
      window.removeEventListener('online', online);
    };
  }, [hidden, open]);

  const later = useCallback(() => {
    skipUpdate(offer.version);
    setOffer(null); setOpen(false);
  }, [offer]);
  if (!offer || hidden) return null;
  if (open) return <UpdateDialog update={offer} dismiss={later} />;
  return <aside className="upd-notice glass-dense" aria-label="新版提醒" key={offer.version}>
    <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog">
      <span className="upd-badge"><Icon name="download" size={18} /></span>
      <span role="status">EBOOK {offer.version} 可更新</span>
      <span className="upd-view">查看</span>
    </button>
    <button className="upd-dismiss" type="button" aria-label="稍后提醒" onClick={later}><Icon name="close" size={16} /></button>
  </aside>;
}

function UpdateDialog({ update, dismiss }) {
  const modal = useRef(null), run = useRef(null);
  const [state, setState] = useState('idle');
  const [error, setError] = useState('');
  const [p, setP] = useState(0);
  const [phase, setPhase] = useState('download');
  const ios = mobileOS === 'ios';
  const busy = state === 'loading';
  const done = state === 'install' || state === 'saved';
  const close = useCallback(() => {
    const dialog = modal.current;
    if (run.current || !dialog || dialog.hasAttribute('data-closing')) return;
    if (prefersReduced() || !dialog.animate) return dismiss();
    dialog.setAttribute('data-closing', '');
    dialog.animate({ opacity: [1, 0] }, { duration: 240, easing: 'ease-in', fill: 'forwards' }).onfinish = dismiss;
  }, [dismiss]);

  useEffect(() => {
    const el = modal.current, opener = document.activeElement;
    if (el.showModal) el.showModal();
    else { el.setAttribute('open', ''); el.querySelector('button').focus(); }
    document.documentElement.classList.add('upd-visible');
    const off = onBackButton(() => { close(); return true; });
    return () => {
      run.current?.abort();
      off();
      document.documentElement.classList.remove('upd-visible');
      el.close?.(); opener?.focus?.({ preventScroll: true });
    };
  }, [close]);

  const go = async () => {
    if (run.current || modal.current.hasAttribute('data-closing')) return;
    const ctl = run.current = new AbortController();
    setState('loading'); setP(0); setPhase('download'); setError('');
    try {
      const status = await installUpdate(update, setP, { onPhase: setPhase, signal: ctl.signal });
      setState(status);
    } catch (e) {
      setState('idle');
      if (!ctl.signal.aborted) setError((e?.message || String(e) || '下载失败，请稍后重试').slice(0, 160));
    } finally { run.current = null; }
  };
  const label = phase === 'install' ? '正在打开安装器' : phase === 'save' ? '正在保存 IPA' :
    phase === 'verify' ? '正在核对安装包' : p ? '下载中 ' + Math.min(99, Math.floor(p * 100)) + '%' : '正在连接';
  const hint = state === 'settings' ? '请在系统设置中允许 EBOOK 安装应用，返回后点「继续安装」。' :
    state === 'saved' ? '已保存 IPA。打开 SideStore，在「My Apps」中点 + 导入，覆盖安装即可。' :
    state === 'install' ? (mobileOS ? '已打开系统安装器，请按提示确认更新。' : '已打开安装向导，请按提示确认关闭 EBOOK 并完成更新。') :
    ios ? '下载并校验后保存到「文件」，再用 SideStore 签名安装。' : '应用内下载并校验，安装前请确认。';
  return <dialog className="upd-layer" ref={modal} aria-labelledby="upd-title" aria-modal="true"
    onCancel={e => { e.preventDefault(); close(); }}
    onKeyDown={e => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key === 'Tab' && !modal.current.showModal) {
        const items = modal.current.querySelectorAll('button');
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && e.target === first) { e.preventDefault(); last.focus(); }
        if (!e.shiftKey && e.target === last) { e.preventDefault(); first.focus(); }
      }
    }}
    onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <section className="upd-card glass-dense">
      <header><span className="upd-badge"><Icon name="download" size={22} /></span>
        <div><h2 id="upd-title">EBOOK {update.version}</h2>
          <p className="upd-ver muted num">当前版本 {current}</p></div>
      </header>
      {update.notes && <p className="upd-notes">{update.notes}</p>}
      <p className="upd-foot" role="status" key={state}>{hint}</p>
      {error && <p className="upd-error" role="alert">{error}</p>}
      <div className="upd-actions" key={busy ? 'progress' : 'actions'}>
        {busy ? <div className="upd-bar">
          <span className="upd-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100}
            aria-valuenow={p && phase === 'download' ? Math.min(99, Math.floor(p * 100)) : undefined}
            style={{ '--p': p }}><i /></span>
          <span className="num" role="status">{label}</span>
          {phase === 'download' && <button className="btn btn-ghost upd-cancel" onClick={() => run.current?.abort()}>取消</button>}
        </div> : done ? <button className="btn btn-gold" onClick={close}>知道了</button> : <>
          <button className="btn btn-gold" onClick={go}>{state === 'settings' ? '继续安装' : error ? '重试' : ios ? '下载 IPA' : '立即更新'}</button>
          <button className="btn btn-ghost" onClick={close}>稍后</button>
        </>}
      </div>
    </section>
  </dialog>;
}
