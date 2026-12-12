import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import Icon from '../components/Icon.jsx';
import FeedbackButton from '../components/FeedbackButton.jsx';
import { AppearanceControl } from '../components/GlassControls.jsx';
import NetDiag from '../components/NetDiag.jsx';
import AccountPanel from '../components/AccountPanel.jsx';
import LegadoSources from '../components/LegadoSources.jsx';
import CatalogNotice from '../components/CatalogNotice.jsx';
import { usePageActive } from '../lib/pageActive.js';
import { prefersReduced } from '../lib/motion.js';
const ComicSources = lazy(() => import('../components/ComicSources.jsx'));   // 漫画源一节按需加载，不进首屏的包
import RssSources from '../components/RssSources.jsx';
import { useSources } from '../lib/legado.js';
import { PLUGINS, enabledPlugins, setPluginEnabled } from '../plugins/registry.js';
import { loadLibrary, useLibrary } from '../lib/library.js';
import { useShelf } from '../lib/useShelf.js';
import { platform, mobileOS } from '../lib/native.js';
import { releaseAlerts } from '../lib/releaseAlerts.js';
import { useUIActions } from '../lib/ui.jsx';
import { useThemePref } from '../lib/theme.js';

/** 手动检查更新：有新版就在当前页弹出更新卡片 */
function CheckUpdate() {
  const { toast } = useUIActions();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const { checkUpdate } = await import('../lib/update.js');
      const u = await checkUpdate({ force: true });
      if (u) window.dispatchEvent(new CustomEvent('librarium:update', { detail: u }));
      else toast('已经是最新版', { tone: 'ok' });
    } catch (e) { toast(e.message || '暂时无法检查新版', { tone: 'error' }); }
    setBusy(false);
  };
  return <button className="btn btn-ghost sm check-update" disabled={busy} onClick={run}>{busy ? '检查中…' : '检查更新'}</button>;
}

function AlertSetting() {
  const [enabled, setEnabled] = useState(false);
  const [pending, setPending] = useState(true);
  const { toast } = useUIActions();
  useEffect(() => {
    let gone = false;
    releaseAlerts().then(value => { if (!gone) setEnabled(value); })
      .catch(() => {}).finally(() => { if (!gone) setPending(false); });
    return () => { gone = true; };
  }, []);
  const toggle = async () => {
    setPending(true);
    try {
      const value = await releaseAlerts(!enabled);
      setEnabled(value);
      if (!enabled && !value) toast('请在系统设置中允许 EBOOK 发送通知');
    } catch (e) { toast(e?.message || String(e), { tone: 'error' }); }
    finally { setPending(false); }
  };
  return <div className="span-all upd-preference">
    <dt id="alerts-title">新版系统通知</dt>
    <dd>关闭应用后由系统定期检查，仅提醒，不自动下载。{mobileOS === 'ios' && '请开启后台 App 刷新。'}</dd>
    <dd><button role="switch" className={'switch' + (enabled ? ' on' : '')} aria-labelledby="alerts-title"
      aria-checked={enabled} disabled={pending} onClick={toggle}><i /></button></dd>
  </div>;
}

const fmtTime = (t) => t ? new Date(t).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

export default function Plugins() {
  const lib = useLibrary();
  const { items } = useShelf();
  const { toast } = useUIActions();
  const [on, setOn] = useState(() => new Set(enabledPlugins().map(p => p.id)));
  const [refreshing, setRefreshing] = useState(false);
  const [theme, setTheme] = useThemePref();
  const sources = useSources();
  // 书源入口可能比按需加载的漫画区先到。只在前台定位，不能把其他页面滚走。
  const active = usePageActive();
  const { hash } = useLocation();
  useEffect(() => {
    if (!active || !['#account', '#booksources', '#comicsources'].includes(hash)) return;
    let frame, observer;
    const locate = () => {
      const el = document.getElementById(hash.slice(1));
      if (!el) return false;
      observer?.disconnect();
      frame = requestAnimationFrame(() => el.scrollIntoView({
        behavior: prefersReduced() ? 'auto' : 'smooth', block: hash === '#account' ? 'center' : 'start',
      }));
      return true;
    };
    if (!locate()) {
      observer = new MutationObserver(locate);
      observer.observe(document.querySelector('.plugins-page'), { childList: true, subtree: true });
    }
    return () => { observer?.disconnect(); cancelAnimationFrame(frame); };
  }, [active, hash]);

  const toggle = (id) => {
    const next = !on.has(id);
    setPluginEnabled(id, next);
    setOn(new Set(enabledPlugins().map(p => p.id)));
    loadLibrary({ force: false });
  };
  const refresh = async () => {
    setRefreshing(true);
    try {
      const result = await loadLibrary({ force: true });
      const problem = result.warning || (result.status === 'error' && result.message);
      toast(problem || '书目已更新', { tone: problem ? 'error' : 'ok' });
    }
    catch { toast('刷新失败', { tone: 'error' }); }
    setRefreshing(false);
  };
  const count = (id) => id === 'local' ? items.filter(i => i.source === 'local').length : lib.books.filter(b => b.source === id).length;

  return (
    <div className="page plugins-page">
      <header>
        <div className="plugins-title-row">
          <h1 className="serif page-title">插件</h1>
          <FeedbackButton />
        </div>
      </header>

      <CatalogNotice lib={lib} />
      <section className="plugin-list">
        {PLUGINS.map((p, i) => (
          <article key={p.id} className={`plugin glass ${on.has(p.id) ? '' : 'is-off'}`} style={{ '--d': `${i * 80}ms` }}>
            <div className="plugin-top">
              <span className="plugin-icon serif" aria-hidden="true">{{ catalog: '文', remote: '规' }[p.kind] || '本'}</span>
              <div className="plugin-title">
                <h2>{p.name}</h2>
                <p className="muted num">v{p.version} · {p.kind === 'import' ? '导入' : '书源'}{p.license ? ` · ${p.license}` : ''}</p>
              </div>
              <button className={`switch ${on.has(p.id) ? 'on' : ''}`} role="switch" aria-checked={on.has(p.id)} onClick={() => toggle(p.id)} aria-label={`启用 ${p.name}`}><i /></button>
            </div>
            <p className="plugin-desc">{p.description}</p>
            <dl className="plugin-facts">
              {p.kind === 'remote' ? <>
                <div><dt>已导入</dt><dd className="num">{sources?.length || 0} 个书源</dd></div>
                <div><dt>启用</dt><dd className="num">{sources?.filter(e => e.enabled).length || 0} 个</dd></div>
              </> : <div><dt>{p.kind === 'catalog' ? '收录' : '已导入'}</dt><dd className="num">{count(p.id).toLocaleString()} 本</dd></div>}
              {p.kind === 'catalog' && <div><dt>更新于</dt><dd className="num">{fmtTime(lib.fetchedAt)}</dd></div>}
              {p.kind === 'catalog' && lib.books.some(b => b.source === p.id && b.illustrated) && <div><dt>插图版</dt><dd className="num">{lib.books.filter(b => b.source === p.id && b.illustrated).length} 本</dd></div>}
            </dl>
            <div className="plugin-actions">
              {p.kind === 'catalog' && <button className="btn sm" onClick={refresh} disabled={refreshing}><Icon name="refresh" size={16} />{refreshing ? '刷新中…' : '立即刷新'}</button>}
              {p.kind === 'import' && <Link className="btn sm" to="/shelf"><Icon name="upload" size={16} />去书架导入</Link>}
              {p.kind === 'remote' && <button className="btn sm" onClick={() => document.getElementById('booksources')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}><Icon name="plugin" size={16} />管理书源</button>}
              {p.homepage && <a className="btn btn-ghost sm" href={p.homepage} target="_blank" rel="noreferrer"><Icon name="external" size={16} />网站</a>}
              {p.repo && <a className="btn btn-ghost sm" href={p.repo} target="_blank" rel="noreferrer">GitHub</a>}
            </div>
          </article>
        ))}
      </section>

      <LegadoSources pluginOn={on.has('legado')} enable={() => toggle('legado')} />
      <Suspense fallback={null}><ComicSources /></Suspense>
      <RssSources />

      <section className="settings glass">
        <h2 className="serif">账户</h2>
        <AccountPanel />
        <h2 className="serif">外观</h2>
        <p className="muted">阅读纸张可在书内单独设置。</p>
        <AppearanceControl value={theme} choose={setTheme} />
        <h2 className="serif">网络</h2>
        <NetDiag books={lib.books} />
        <dl className="plugin-facts about">
          <div><dt>运行环境</dt><dd>{{ web: '网页', tauri: 'Windows 客户端', capacitor: mobileOS === 'ios' ? 'iOS 客户端' : 'Android 客户端' }[platform]}</dd></div>
          <div><dt>书架</dt><dd className="num">{items.length} 本（存在本机）</dd></div>
          <div className="upd-version"><dt>版本</dt><dd className="num">EBOOK {__APP_VERSION__}{platform !== 'web' && <CheckUpdate />}</dd></div>
          {platform !== 'web' && <AlertSetting />}
        </dl>
      </section>
    </div>
  );
}
