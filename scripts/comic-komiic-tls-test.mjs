// 离线模拟 iOS 桥返回给沙箱的错误，走真实的结果分发、搜索、章节和超时控制。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { sourceError, transientComicError } from '../src/comic/request-budget.js';

const source = { id: 'venera:komiic', name: 'Komiic', key: 'Komiic', enabled: true };
const tls = 'A TLS error caused the secure connection to fail.';
const cert = 'Network error: The certificate for this server is invalid.';
registerHooks({ resolve(name, context, next) {
  if (name === './sandbox.js?inline-script')
    return { shortCircuit: true, url: 'data:text/javascript,export default ""' };
  if (context.parentURL?.endsWith('/comic/library.js') && name === './sources.js')
    return { shortCircuit: true, url: 'data:text/javascript,export const { withSource, listComicSources } = globalThis.komiicFixture' };
  return next(name, context);
} });
globalThis.window = { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' } };
const { Sandbox } = await import('../src/comic/runtime/host.js');
delete globalThis.window;
const box = Object.assign(Object.create(Sandbox.prototype), {
  win: {}, ready: Promise.resolve(), seq: 0, pending: new Map(), meta: { ...source, searchOptions: [] },
});
globalThis.komiicFixture = { listComicSources: async () => [source], withSource: (_, fn) => fn(box) };
const { searchComics, chapterImages } = await import('../src/comic/library.js');
delete globalThis.komiicFixture;

function simulate(...responses) {
  const calls = [];
  box.post = ({ id, fn, args }) => {
    calls.push([fn, ...args]);
    box.onMessage({ t: 'result', id, ...responses.shift() });
  };
  return calls;
}
async function search(options) {
  const results = [];
  await searchComics('冥王', { ...options, onResult: r => results.push(r) });
  return results;
}

test('只识别 iOS Komiic 的明确 TLS 错误，证书、限流和其他平台不补发', () => {
  for (const message of [tls, 'TLS 错误导致安全连接失败。']) {
    assert.equal(transientComicError(sourceError(message, 'Komiic', 'ios')), true);
    assert.equal(transientComicError(sourceError(message, 'Komiic', 'android')), false);
    assert.equal(transientComicError(sourceError(message, 'other', 'ios')), false);
  }
  for (const message of [cert, 'Network: NSURLErrorDomain Code=-1203', '请求证书失效', 'HTTP 429 ' + tls]) {
    assert.equal(transientComicError(sourceError(message, 'Komiic', 'ios')), false);
    assert.equal(transientComicError(new Error(message)), false);
  }
});

test('搜索遇到早期 TLS 故障只补一次，参数不变，只回调最终结果', async () => {
  const comic = { id: '4675', title: '冥王' };
  const calls = simulate({ error: tls }, { value: { comics: [comic] } });
  const results = await search();
  assert.equal(results.length, 1);
  assert.deepEqual(results[0].comics, [comic]);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], calls[1]);
});

test('预加载和阅读共享同一次补发，两次 TLS 故障后显示换源提示', async () => {
  const calls = simulate({ error: tls }, { error: tls });
  const read = () => chapterImages(source.id, '4675', '01');
  await Promise.all([assert.rejects(read(), /TLS.*切换漫画源/), assert.rejects(read(), /TLS.*切换漫画源/)]);
  assert.equal(calls.length, 2);
});

test('证书出错立即停止搜索和章节请求，其他搜索错误也不额外补发', async () => {
  const calls = simulate({ error: cert }, { error: cert }, { error: 'HTTP 503' });
  assert.match((await search())[0].error, /证书验证失败/);
  await assert.rejects(chapterImages(source.id, '4675', '02'), /证书验证失败/);
  assert.equal((await search())[0].error, 'HTTP 503');
  assert.deepEqual(calls.map(c => c[0]), ['search', 'ep', 'search']);
});

test('搜索补发沿用第一次的截止时间，超时后不再发起请求', async () => {
  const calls = simulate({ error: tls });
  assert.equal((await search({ timeout: 30 }))[0].error, '超时');
  await new Promise(resolve => setTimeout(resolve, 430));
  assert.equal(calls.length, 1);
});
