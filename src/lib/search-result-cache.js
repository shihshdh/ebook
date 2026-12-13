// 只在保活的搜索页内存里保留最近几次已收齐回调的结果。文字源重新导入可沿用原 id、addedAt，
// 用规则对象身份识别替换，避免把规则或请求头序列化进缓存键。
const rules = new WeakMap();
let sequence = 0;
export function searchSourceKey(sources, account, translated) {
  return JSON.stringify([account, translated, sources.filter(s => s.enabled).map(s => {
    if (s.source && !rules.has(s.source)) rules.set(s.source, ++sequence);
    return [s.id, s.version, s.updatedAt, rules.get(s.source)];
  })]);
}

export function createSearchCache(now = Date.now) {
  const rows = new Map();
  return {
    get(term) {
      const row = rows.get(term);
      if (!row) return;
      rows.delete(term);
      if (now() >= row.expires) return;
      rows.set(term, row);
      return row.result;
    },
    put(term, result) {
      // 只复用已收齐回调的首查。保留逐源错误和可用游标，翻页失败不能覆盖上次成功的快照。
      const { first, page, items } = result;
      const settled = p => p.total > 0 && !p.running && p.done === p.total;
      if (!page) rows.delete(term);
      if (!settled(first) || first.errors.length >= first.total || !items.length || items.length > 1500
          || (page && (!settled(page) || page.errors.length))) return;
      const expires = now() + (first.errors.length ? 30000 : 120000);
      rows.delete(term);
      rows.set(term, { result, expires });
      if (rows.size > 4) rows.delete(rows.keys().next().value);
    },
    forget(term) {
      if (term == null) rows.clear();
      else rows.delete(term);
    },
  };
}
