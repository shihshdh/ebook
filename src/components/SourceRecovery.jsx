import { useEffect, useState } from 'react';
import { useUIActions } from '../lib/ui.jsx';
import { usePageActive } from '../lib/pageActive.js';
import Icon from './Icon.jsx';

// 只在打开插件页时检查随包清单。删除、禁用和测不通过分开处理。
export default function SourceRecovery({ list, missing, restore, retry, waiting, busy }) {
  const active = usePageActive();
  const { toast } = useUIActions();
  const [count, setCount] = useState(0);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    if (!active || !list) return;
    let live = true;
    missing(list).then(n => { if (live) setCount(n); }, () => { if (live) setCount(null); });
    return () => { live = false; };
  }, [active, list, missing]);

  const add = async () => {
    setAdding(true);
    try {
      const n = await restore();
      setCount(0);
      toast(n ? `已补齐 ${n} 个内置源，原有开关保持不变` : '内置源已齐全', { tone: 'ok' });
    } catch (e) { toast(e.message || '补齐失败，请重试', { tone: 'error' }); }
    finally { setAdding(false); }
  };
  if (!count && count !== null && !waiting) return null;
  return <div className="source-recovery">
    {count !== 0 && <div>
      <span>{count === null ? '未能核对内置源' : `缺少 ${count} 个内置源`}<small>按默认设置添加，保留已有开关</small></span>
      <button className="btn sm" disabled={busy || adding} onClick={add}>
        <Icon name="plus" size={15} />{adding ? '补齐中…' : '补齐内置源'}
      </button>
    </div>}
    {waiting > 0 && <div>
      <span>{waiting} 个源待复测<small>通过后自动启用，手动关闭的源保持关闭</small></span>
      <button className="btn sm" disabled={busy || adding} onClick={retry}><Icon name="refresh" size={15} />仅复测</button>
    </div>}
  </div>;
}
