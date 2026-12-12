import { useState } from 'react';
import { loadLibrary } from '../lib/library.js';
import Icon from './Icon.jsx';

export default function CatalogNotice({ lib }) {
  const [busy, setBusy] = useState(false);
  const notice = lib.warning || (lib.status === 'error' && lib.message);
  if (!notice) return null;
  const retry = async () => {
    setBusy(true);
    try { await loadLibrary({ force: true }); }
    finally { setBusy(false); }
  };
  return <div className="catalog-notice" role="status">
    <span>{notice}</span>
    <button className="btn sm" disabled={busy} onClick={retry}><Icon name="refresh" size={15} />{busy ? '刷新中…' : '重试'}</button>
  </div>;
}
