// node scripts/search-result-cache-test.mjs — in-memory fixtures, no network or saved accounts.
import assert from 'node:assert/strict';
import { createSearchCache, searchSourceKey } from '../src/lib/search-result-cache.js';

let clock = 1000;
const cache = createSearchCache(() => clock);
const first = { done: 2, total: 2, running: false, errors: [] };
const good = { first, items: [{ id: '1' }], cursors: new Map([['a', { page: 2, seen: new Set(['1']) }]]) };
cache.put('星海', good);
assert.equal(cache.get('星海'), good);
assert.equal(cache.get('新词'), undefined);
assert.equal(createSearchCache().get('星海'), undefined); // 独立挂载 / 账户 / 来源组
clock += 119999;
assert.equal(cache.get('星海').cursors.get('a').page, 2);
clock++;
assert.equal(cache.get('星海'), undefined); // 命中不续期
const partial = { ...good, first: { ...first, errors: [{ name: '慢源', error: '超时' }] } };
cache.put('星海', partial);
assert.deepEqual(cache.get('星海').first.errors, partial.first.errors);
assert.equal(cache.get('星海').cursors.get('a').page, 2);
clock += 30000;
assert.equal(cache.get('星海'), undefined);
cache.put('星海', good);
for (const page of [{ ...first, done: 1 }, { ...first, errors: ['失败'] }]) {
  cache.put('星海', { ...good, page, items: [{ id: '2' }] });
  assert.equal(cache.get('星海'), good); // 未完成、部分失败的翻页不写回
}
for (const bad of [
  { first: { ...first, done: 1 } }, { first: { ...first, running: true } },
  { first: { ...first, errors: ['超时','失败'] } }, { first: { ...first, done: 1, errors: ['超时'] } },
  { items: [] }, { items: Array(1501).fill({}) },
]) {
  cache.put('星海', good);
  cache.put('星海', { ...good, ...bad });
  assert.equal(cache.get('星海'), undefined);
}
for (const key of ['甲','乙','丙','丁']) cache.put(key, good);
cache.get('甲');
cache.put('戊', good);
assert.equal(cache.get('乙'), undefined);
assert.equal(cache.get('甲'), good);
cache.forget('甲');
assert.equal(cache.get('甲'), undefined);
assert.equal(cache.get('戊'), good);
cache.forget();
assert.equal(cache.get('戊'), undefined);
const source = { id: 'text', source: { bookSourceName: '示例' }, enabled: true };
const sig = searchSourceKey([source]);
assert.equal(sig, searchSourceKey([{ ...source, test: true }]));
assert.notEqual(sig, searchSourceKey([{ ...source, enabled: false }]));
assert.notEqual(sig, searchSourceKey([{ ...source, source: {} }]));
assert.notEqual(sig, searchSourceKey([{ ...source, updatedAt: 2 }]));
assert.ok(!sig.includes('示例'));
const a = searchSourceKey([source], 'a', true);
assert.notEqual(a, searchSourceKey([source], 'b', true));
assert.notEqual(a, searchSourceKey([source], 'a', false));
console.log('Search cache: TTL, LRU, account, translation, partial/error preservation, incomplete/failed results, cursor, history and source changes passed');

// 换账户时不能让上一位的 URL 在新账户下自动触发搜索。
const registry = JSON.stringify({ current: 'default', list: [{ id: 'default' }, { id: 'other' }] });
globalThis.localStorage = { getItem: () => registry, setItem() {} };
globalThis.window = new EventTarget();
globalThis.document = { documentElement: { classList: { add() {} } } };
const { switchAccount } = await import('../src/lib/accounts.js');
let route = '#/search?q=private';
const reloaded = new Promise(resolve => {
  globalThis.history = { replaceState: (_, __, url) => { route = url; } };
  globalThis.location = { reload: () => resolve(route) };
});
switchAccount('other');
assert.equal(await reloaded, '#/');
