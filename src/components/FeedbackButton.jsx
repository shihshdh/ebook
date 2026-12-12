import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { prefersReduced } from '../lib/motion.js';
import { createPortal } from 'react-dom';
import { browser, mobileOS, onBackButton, platform } from '../lib/native.js';
import { feedbackDraft } from '../lib/feedback.js';
import Icon from './Icon.jsx';
import '../styles/feedback.css';

const topics = {
  漫画源: '哪个源打不开？请写下操作步骤和看到的提示。',
  阅读器: '翻页、滚动或打开章节时，遇到了什么问题？',
  界面: '哪个页面不够清晰，或哪一步操作不够顺手？',
  建议: '你希望 EBOOK 增加什么功能，或改进哪一步？',
};
const environment = `EBOOK ${__APP_VERSION__} · ${{ android: 'Android', ios: 'iOS', tauri: 'Windows', web: '网页版' }[mobileOS || platform]}`;

export default function FeedbackButton({ category = '建议', label = '意见反馈', className = 'btn lg-glass feedback-entry' }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef(null);
  return <>
    <button type="button" ref={trigger} aria-haspopup="dialog" className={className}
      onClick={e => { e.stopPropagation(); setOpen(true); }}><Icon name="edit" size={17} />{label}</button>
    {open && createPortal(<FeedbackForm initial={category} trigger={trigger} setOpen={setOpen} />, document.body)}
  </>;
}

function FeedbackForm({ initial, trigger, setOpen }) {
  const [topic, setTopic] = useState(initial);
  const [message, setMessage] = useState('');
  const [include, setInclude] = useState(false);
  const [status, setStatus] = useState('');
  const [manual, setManual] = useState(false);
  const modal = useRef(null), title = useId();
  const dismiss = useCallback(() => {
    const dialog = modal.current;
    if (!dialog || dialog.hasAttribute('data-closing')) return;
    if (prefersReduced() || !dialog.animate) { setOpen(false); return; }
    dialog.setAttribute('data-closing', '');
    const fade = dialog.animate({ opacity: [1, 0] }, { duration: 240, easing: 'ease-in', fill: 'forwards' });
    fade.onfinish = () => setOpen(false);
  }, [setOpen]);
  const draft = feedbackDraft(topic, message, include ? environment : '');
  const empty = !message.trim();
  useEffect(() => {
    const dialog = modal.current, opener = trigger.current;
    // iOS 15.0–15.3 还没有 showModal。阅读器的键盘、后退和触摸手势留在弹层内。
    const app = document.getElementById('root');
    if (dialog.showModal) dialog.showModal();
    else {
      dialog.setAttribute('open', '');
      dialog.querySelector('button').focus();
      app?.setAttribute('aria-hidden', 'true');
    }
    const root = document.documentElement;
    root.classList.add('feedback-open');
    const off = onBackButton(() => { dismiss(); return true; });
    return () => {
      off();
      root.classList.remove('feedback-open');
      if (!dialog.showModal) app?.removeAttribute('aria-hidden');
      dialog.close?.();
      opener?.focus({ preventScroll: true });
    };
  }, [dismiss, trigger]);

  const reset = () => { setStatus(''); setManual(false); };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft.needsPaste ? draft.body : draft.text);
      setManual(false);
      setStatus(draft.needsPaste ? '正文已复制，请在 GitHub 粘贴到正文栏。' : '已复制反馈内容。');
    } catch {
      setManual(true);
      setStatus('请长按或选中下方文字，手动复制。');
    }
  };
  const submit = async e => {
    e.preventDefault();
    if (empty || modal.current?.hasAttribute('data-closing')) return;
    try {
      await browser.openExternal({ url: draft.url });
      setStatus(draft.needsPaste ? '请在 GitHub 粘贴正文，再确认发布。' : '请在 GitHub 核对内容，再确认发布。');
    } catch { setStatus('未能打开 GitHub，请先复制反馈，稍后再试。'); }
  };
  const stop = e => e.stopPropagation();
  return <dialog ref={modal} className="feedback-dialog" aria-labelledby={title} aria-modal="true"
    onCancel={e => { e.preventDefault(); dismiss(); }}
    onKeyDown={e => {
      stop(e);
      if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); dismiss(); }
      if (e.key === 'Tab' && !modal.current.showModal) {
        const items = modal.current.querySelectorAll('button:enabled, input:checked, textarea');
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && e.target === first) { e.preventDefault(); last.focus(); }
        if (!e.shiftKey && e.target === last) { e.preventDefault(); first.focus(); }
      }
    }}
    onClick={e => { stop(e); if (e.target === e.currentTarget) dismiss(); }}
    onTouchStart={stop} onTouchMove={stop} onTouchEnd={stop} onWheel={stop} onPointerDown={stop}>
    <form className="feedback-form" onSubmit={submit} onChange={reset}>
      <header>
        <h2 id={title}>意见反馈</h2>
        <button type="button" className="btn btn-icon lg-glass" aria-label="关闭反馈" onClick={dismiss}><Icon name="close" /></button>
      </header>
      <div className="feedback-topics" role="radiogroup" aria-label="反馈类型" style={{ '--topic': Object.keys(topics).indexOf(topic) }}>
        {Object.keys(topics).map(key => <label key={key}>
          <input type="radio" name="topic" checked={key === topic} onChange={() => setTopic(key)} />
          <span>{key}</span>
        </label>)}
      </div>
      <label className="feedback-message">
        <span>反馈内容</span>
        <textarea required rows={5} maxLength={1200} value={message} onChange={e => setMessage(e.target.value)} placeholder={topics[topic]} />
      </label>
      <button type="button" role="switch" aria-checked={include} className="feedback-environment" onClick={() => { reset(); setInclude(!include); }}>
        <span>附上版本和平台<small>{environment}</small></span>
        <i aria-hidden="true" />
      </button>
      <p className="feedback-note">前往 GitHub 会带上反馈内容，登录并确认发布后才会公开。请勿填写密码、联系方式或私人链接。</p>
      {draft.needsPaste && <p className="feedback-note">内容较长，只能预填标题。请先复制正文，再去 GitHub 粘贴。</p>}
      <div className="feedback-actions">
        <button type="button" className="btn lg-glass" disabled={empty} onClick={copy}><Icon name="copy" size={16} />{draft.needsPaste ? '复制正文' : '复制'}</button>
        <button type="submit" className="btn feedback-submit" disabled={empty}>前往 GitHub<Icon name="external" size={16} /></button>
      </div>
      <p role="status" className="feedback-status">{status}</p>
      {manual && <textarea aria-label="手动复制" readOnly value={draft.needsPaste ? draft.body : draft.text} onFocus={e => e.target.select()} />}
    </form>
  </dialog>;
}
