// 只替换原生网络和 iframe 的消息通道，保留随包的 MangaDex、Venera 和宿主响应处理。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from 'esbuild';
import defaults from '../src/comic/default-sources.js';
import { transientComicError } from '../src/comic/request-budget.js';

const sent = [];
let reply;
globalThis.mangaDexRequest = async req => {
  sent.push(req);
  return reply;
};
registerHooks({ resolve(name, context, next) {
  if (context.parentURL?.endsWith('/comic/runtime/host.js')) {
    if (name === './sandbox.js?inline-script')
      return { shortCircuit: true, url: 'data:text/javascript,export default ""' };
    if (name === '../../lib/native.js')
      return { shortCircuit: true, url: "data:text/javascript,export const nativeRequest=globalThis.mangaDexRequest,mobileOS='ios'" };
  }
  return next(name, context);
} });
const { Sandbox } = await import('../src/comic/runtime/host.js');
delete globalThis.mangaDexRequest;

const { code, className } = defaults.sources.find(s => s.key === 'manga_dex');
const box = Object.assign(Object.create(Sandbox.prototype), {
  win: {}, seq: 0, pending: new Map(), logs: [],
  boot: { t: 'boot', code, className, runtime: defaults.runtime, data: {}, env: { platform: 'ios' } },
});
box.ready = new Promise((resolve, reject) => { box.settle = { resolve, reject }; });
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../src/comic/runtime/sandbox.js', import.meta.url))],
  bundle: true, write: false, format: 'iife', target: ['es2020', 'safari15'],
});
vm.runInNewContext(bundle.outputFiles[0].text, {
  TextEncoder, TextDecoder, URL, URLSearchParams, atob, btoa, console, setTimeout, clearTimeout,
  __comicPort: {
    post: m => queueMicrotask(() => box.onMessage(structuredClone(m))),
    listen: fn => { box.post = m => queueMicrotask(() => fn(structuredClone(m))); },
  },
});
await box.ready;
function respond(body, status = 200, headers = {}) {
  sent.length = 0;
  reply = { status, headers, bytes: new TextEncoder().encode(body) };
}
const search = () => box.call('search', ['漫画', box.meta.searchOptions.map(o => o.default), 1], { timeout: 1000 });
const url = 'https://api.mangadex.org/manga';

test('随包搜索 GET 缺省请求 JSON，响应即使错标 text/html 仍能正常读取 JSON', async () => {
  respond('{"total":0,"data":[]}', 200, { 'content-type': 'text/html; charset=utf-8' });
  assert.deepEqual((await search()).comics, []);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].headers.Accept, 'application/json');
});

test('随包脚本能收到具体中文错误，HTML、403 和 429 不回显响应或触发重试', async () => {
  for (const [status, body, expected] of [
    [200, '\uFEFF  <!DOCTYPE html><html>private</html>', /返回了网页/],
    [502, '<HTML lang="en">private</HTML>', /返回了网页/],
    [403, '<html>private</html>', /拒绝访问.*403/],
    [429, '{"error":"private"}', /请求过于频繁.*429/],
  ]) {
    respond(body, status);
    await assert.rejects(search(), err => {
      assert.match(err.message, expected);
      assert.doesNotMatch(err.message, /private/);
      assert.equal(transientComicError(err), false);
      return true;
    });
    assert.equal(sent.length, 1);
  }
});

test('尊重源已声明的 Accept，其他域名、协议和 POST 保持原样', async () => {
  respond('{"result":"ok"}');
  const headers = { aCcEpT: 'application/vnd.api+json' };
  await box.http({ url, headers, bytes: true });
  assert.deepEqual(sent[0].headers, headers);
  for (const req of [{ url, method: 'POST' }, { url: 'http://api.mangadex.org/manga' },
    { url: 'https://api.mangadex.org.other.test/' }, { url: 'https://uploads.mangadex.org/covers/' }]) {
    respond('<html>unchanged</html>', 403);
    const result = await box.http({ ...req, bytes: true });
    assert.equal(result.status, 403);
    assert.deepEqual(sent[0].headers, {});
  }
});
