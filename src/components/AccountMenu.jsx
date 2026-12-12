// 顶栏头像（电脑）：点开是账户列表，一键切换；底下去设置页管理。手机上顶栏不显示，入口在「插件 · 账户」。
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import Avatar from './Avatar.jsx';
import Icon from './Icon.jsx';
import { DEFAULT_ID, switchAccount, useAccounts } from '../lib/accounts.js';

function MenuAvatar({ account }) {
  return account.id === DEFAULT_ID && account.name === '我' && !account.avatar
    ? <Icon name="profile" size={24} />
    : <Avatar account={account} size={27} />;
}

export default function AccountMenu() {
  const { list, current } = useAccounts();
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const trigger = useRef(null);
  const menuId = useId();

  const dismiss = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (!open) return;
    const off = (e) => { if (!root.current?.contains(e.target)) setOpen(false); };
    const key = (e) => { if (e.key === 'Escape') dismiss(); };
    root.current?.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
    document.addEventListener('pointerdown', off);
    window.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', off); window.removeEventListener('keydown', key); };
  }, [open]);

  return (
    <div className="acct-menu" ref={root} onBlur={e => {
      if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
    }}>
      <button className="acct-trigger" type="button" ref={trigger} onClick={() => setOpen(v => !v)}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); }
        }}
        aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
        aria-label={`账户：${current.name}`} title={`账户：${current.name}`}>
        <MenuAvatar account={current} />
      </button>
      <div className="acct-pop glass-dense" role="menu" id={menuId} aria-label="账户"
        inert={open ? undefined : ''} onKeyDown={e => {
          const items = [...e.currentTarget.querySelectorAll('[role^="menuitem"]')];
          const i = items.indexOf(e.target);
          const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
          if (next == null) return;
          e.preventDefault();
          items[(next + items.length) % items.length].focus();
        }}>
        <p className="acct-pop-title">账户</p>
        <ul role="presentation">
          {list.map(a => (
            <li key={a.id} role="presentation">
              <button role="menuitemradio" tabIndex={-1} aria-checked={a.id === current.id} className={a.id === current.id ? 'on' : ''}
                onClick={() => { if (a.id !== current.id) switchAccount(a.id); else dismiss(); }}>
                <MenuAvatar account={a} />
                <span>{a.name}</span>
                {a.pin && <Icon name="lock" size={13} />}
                {a.id === current.id && <Icon name="check" size={16} className="acct-checkmark" />}
              </button>
            </li>
          ))}
        </ul>
        <Link to="/plugins#account" role="menuitem" tabIndex={-1} className="acct-pop-link" onClick={() => setOpen(false)}><Icon name="user" size={18} />管理账户、导出备份<Icon name="back" size={16} /></Link>
      </div>
    </div>
  );
}
