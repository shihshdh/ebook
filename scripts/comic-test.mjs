// 漫画源沙箱回归测试。
//   node scripts/comic-test.mjs              用假源（fixtures/comic/fixture-source.js）把沙箱的宿主接口逐项过一遍，网络回固定内容
//   node scripts/comic-test.mjs --live       另外拉真实的 Venera 源，走一遍 搜索 → 详情 → 第一章 → 第一张图
//   node scripts/comic-test.mjs --live --all 白名单里的源全部测（默认只测拷贝、包子、MangaDex）
//   node scripts/comic-test.mjs --live --deep --repo=LX7kM9/venera-configs@<提交> --only=bilimanga
//                                            社区仓库的源；--deep 另外查封面、探索页、名作有没有章节（见 live() 上面的说明）
//
// 沙箱代码（src/comic/runtime/sandbox.js）照 vite.config.js 的 inline-script 一样用 esbuild 打包，放进 vm 里跑；
// DOMParser 用 linkedom。主页面那一侧（host.js 的 http）在这里照着写了一份：Node 里没有 iframe。
// 离线回归直接用随包运行时，不访问源站或下载脚本。
import assert from 'node:assert/strict';
import vm from 'node:vm';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readFile, writeFile } from 'node:fs/promises';
import defaults from '../src/comic/default-sources.js';
import { build } from 'esbuild';
import { DOMParser } from 'linkedom';
import { decodeBytes, declaredCharset } from '../src/lib/charset.js';
import { comicSkipReason, checkUrl, isPrivateHost } from '../src/comic/policy.js';
import { isForeign, isForeignSource, splitChapter, bestLanguage, localizeComics, localizeDetails } from '../src/comic/translate.js';
import { registerHooks } from 'node:module';

// nativeRequest 的 raw 模式要按三个平台测：只在测试里把原生插件换成假的（同 legado-test.mjs）
registerHooks({ resolve(specifier, context, next) {
  if (specifier === '@tauri-apps/plugin-http') return { url: 'data:text/javascript,export const fetch=(...a)=>globalThis.__comicNativeMock(...a)', shortCircuit: true };
  if (specifier === '@capacitor/core') return { url: 'data:text/javascript,export const CapacitorHttp={request:(...a)=>globalThis.__comicNativeMock(...a)}', shortCircuit: true };
  return next(specifier, context);
} });

const args = new Set(process.argv.slice(2));
const VENERA = { owner: 'venera-app', repo: 'venera-configs', commit: 'e28e134074308c0006408272639a53b9af9ce9da' };
const here = (p) => new URL(p, import.meta.url);

// ---------- 取文件：jsDelivr 优先，raw 兜底 ----------
async function download(owner, repo, ref, path) {
  const urls = [`https://fastly.jsdelivr.net/gh/${owner}/${repo}@${ref}/${path}`, `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${path}`];
  let last;
  for (const url of urls) {
    try { const r = await fetch(url, { signal: AbortSignal.timeout(20000) }); if (r.ok) return await r.text(); last = new Error(`HTTP ${r.status} ${url}`); }
    catch (e) { last = e; }
  }
  throw last;
}

// ---------- 沙箱：和 vite 插件一样打包，放进 vm ----------
const sandboxCode = (await build({ entryPoints: [fileURLToPath(here('../src/comic/runtime/sandbox.js'))], bundle: true, minify: true,
  format: 'iife', target: ['es2020', 'safari15'], legalComments: 'none', write: false })).outputFiles[0].text;

/**
 * 开一个沙箱。fetcher(req) → { status, url, headers, bytes }（相当于 nativeRequest raw）
 * 返回 { meta, call(fn, ...args), http(req), sent: 收到的请求, saved: 存档消息, logs }
 */
async function openSandbox({ code, runtime, data = {}, fetcher, globals = {}, env = {} }) {
  const className = /\bclass\s+([A-Za-z_$][\w$]*)\s+extends\s+ComicSource\b/.exec(code)[1];
  const sent = [], saved = [], logs = [], waiting = new Map();
  let deliver, seq = 0;
  const hostHttp = async (req) => {
    const url = checkUrl(req.url);
    sent.push({ ...req, url });
    const res = await fetcher({ ...req, url });
    if (req.bytes) return { status: res.status, headers: res.headers, body: res.bytes.buffer.slice(res.bytes.byteOffset, res.bytes.byteOffset + res.bytes.byteLength) };
    const type = /charset\s*=\s*["']?([^\s;"']+)/i.exec(res.headers['content-type'] || '')?.[1];
    return { status: res.status, headers: res.headers, body: decodeBytes(res.bytes, [type, declaredCharset(res.bytes)]) };
  };
  let ready;
  const readyP = new Promise((resolve, reject) => { ready = { resolve, reject }; });
  const onMessage = (m) => {
    switch (m.t) {
      case 'hello': deliver({ t: 'boot', runtime, code, className, data, env: { platform: 'windows', ...env } }); break;
      case 'ready': m.error ? ready.reject(new Error(m.error)) : ready.resolve(m.meta); break;
      case 'result': { const w = waiting.get(m.id); waiting.delete(m.id); m.error ? w.reject(new Error(m.error)) : w.resolve(m.value); break; }
      case 'http': hostHttp(m.req).then(value => deliver({ t: 'reply', id: m.id, value }), e => deliver({ t: 'reply', id: m.id, value: { status: null, headers: {}, body: null, error: e.message } })); break;
      case 'data': saved.push([m.key, m.value]); break;
      case 'log': logs.push(`${m.level} ${m.title}: ${m.content}`); break;
    }
  };
  const context = vm.createContext({
    DOMParser, TextEncoder, TextDecoder, URL, URLSearchParams, atob, btoa, structuredClone, crypto: globalThis.crypto, console,
    setTimeout, clearTimeout, ...globals,
    __comicPort: { post: (m) => queueMicrotask(() => onMessage(structuredClone(m))), listen: (fn) => { deliver = (m) => queueMicrotask(() => fn(structuredClone(m))); } },
  });
  vm.runInContext(sandboxCode, context, { filename: 'sandbox.js' });
  const meta = await readyP;
  const call = (fn, ...a) => new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, { resolve, reject });
    deliver({ t: 'call', id, fn, args: a });
  });
  return { meta, call, http: hostHttp, sent, saved, logs, evaluate: (code) => vm.runInContext(code, context) };
}

const tests = [];
const test = (name, run) => tests.push({ name, run });
const runtime = defaults.runtime;

// ---------- 假源 ----------
const enc = (s) => new TextEncoder().encode(s);
const AES_KEY = '0123456789abcdef', AES_IV = 'fedcba9876543210';
function aesPayload(obj) {
  const plain = enc(JSON.stringify(obj)), pad = 16 - (plain.length % 16);
  const padded = Buffer.concat([plain, Buffer.alloc(pad, pad)]);
  const c = crypto.createCipheriv('aes-128-cbc', AES_KEY, AES_IV); c.setAutoPadding(false);
  return Buffer.concat([c.update(padded), c.final()]).toString('base64');
}
const IMAGE = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 7)]);
function FIXTURE_HTTP(req) {
  const u = new URL(req.url), json = (o) => ({ status: 200, url: req.url, headers: { 'content-type': 'application/json' }, bytes: enc(JSON.stringify(o)) });
  if (u.pathname === '/search') {
    // GBK 编码的网页，响应头不写编码：靠 <meta charset> 和内容判断
    const page = `<html><head><meta charset="gbk"></head><body><ul>
      <li class="item" data-id="c1"><span class="title"> 葬送的芙莉莲 </span><span class="author">山田钟人</span><img src="/c1.jpg"><i class="tag">奇幻</i><i class="tag">冒险</i></li>
      <li class="item" data-id="c2"><span class="title">迷宫饭</span><img src="/c2.jpg"></li></ul></body></html>`;
    return { status: 200, url: req.url, headers: { 'content-type': 'text/html' }, bytes: iconvGbk(page) };
  }
  if (u.pathname === '/info') return json({ title: '葬送的芙莉莲', author: '山田钟人', cover: 'https://a.test/c1.jpg', intro: '勇者一行打倒魔王之后', tags: ['奇幻', '冒险'],
    groups: [{ name: '默认', chapters: [{ id: 'e1', title: '第1话' }, { id: 'e2', title: '第2话' }] }, { name: '番外', chapters: [{ id: 's1', title: '番外1' }] }] });
  if (u.pathname.startsWith('/ep/')) return json({ key: AES_KEY, iv: AES_IV, payload: aesPayload(['/p/1.jpg', '/p/2.jpg']) });
  if (u.pathname.startsWith('/p/')) return { status: 200, url: req.url, headers: { 'content-type': 'image/jpeg' }, bytes: new Uint8Array(IMAGE.map(b => b ^ 0x5a)) };
  return { status: 404, url: req.url, headers: {}, bytes: enc('not found') };
}
// GBK 编码（Node 的 TextDecoder 能解 GBK 但不能编：借浏览器同款的反查做法，测试里只用到少数几个字）
function iconvGbk(text) {
  const out = [];
  const decoder = new TextDecoder('gbk');
  const cache = new Map();
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code < 0x80) { out.push(code); continue; }
    if (!cache.size) for (let hi = 0x81; hi <= 0xfe; hi++) for (let lo = 0x40; lo <= 0xfe; lo++) { if (lo === 0x7f) continue; const s = decoder.decode(Uint8Array.of(hi, lo)); if (s.length === 1 && !cache.has(s)) cache.set(s, [hi, lo]); }
    out.push(...(cache.get(ch) || [0x3f]));
  }
  return Uint8Array.from(out);
}

const fixtureCode = await readFile(here('./fixtures/comic/fixture-source.js'), 'utf8');
const fixture = (data) => openSandbox({ code: fixtureCode, runtime, data, fetcher: FIXTURE_HTTP });

test('装载：元信息、搜索选项默认值、设置快照', async () => {
  const box = await fixture({ visits: 2 });
  assert.equal(box.meta.name, '测试源');
  assert.equal(box.meta.search, true);
  assert.deepEqual(box.meta.searchOptions.map(o => o.default), ['hot', '["b"]']);
  assert.deepEqual(box.meta.searchOptions[0].options, [{ value: 'hot', label: '最热' }, { value: 'new', label: '最新' }]);
  const quality = box.meta.settings.find(s => s.key === 'quality');
  assert.equal(quality.value, 'high', 'init 里改 this.settings 不影响设置值（同 Venera）');
  assert.deepEqual(box.saved.find(([k]) => k === 'visits'), ['visits', 3], 'save_data 回写给主页面');
});

test('搜索：HTML 解析（GBK 网页）、cookie、浏览器 UA（首字母大写）', async () => {
  const box = await fixture();
  const r = await box.call('search', '芙莉莲', ['new', '[]'], 2, null);
  assert.equal(r.maxPage, 3);
  assert.deepEqual(r.comics.map(c => [c.id, c.title, c.subtitle]), [['c1', '葬送的芙莉莲', '山田钟人'], ['c2', '迷宫饭', '']]);
  assert.deepEqual(r.comics[0].tags, ['奇幻', '冒险']);
  assert.match(r.comics[0].description, /^5 children; next=li$/);
  const req = box.sent[0];
  assert.equal(req.url, 'https://a.test/search?q=%E8%8A%99%E8%8E%89%E8%8E%B2&sort=new&page=2');
  assert.match(req.headers['User-Agent'], /Chrome/, '默认 UA 用首字母大写的 User-Agent');
  assert.equal(req.headers.Cookie, 'sid=abc');
});

test('详情：表单请求体、分组章节、标签', async () => {
  const box = await fixture();
  const d = await box.call('info', 'c1');
  assert.equal(box.sent[0].method, 'POST');
  assert.equal(box.sent[0].body, 'id=c1&n=1');
  assert.equal(d.title, '葬送的芙莉莲');
  assert.equal(d.subtitle, '山田钟人');
  assert.deepEqual(d.chapters, [{ id: 'e1', title: '第1话', group: '默认' }, { id: 'e2', title: '第2话', group: '默认' }, { id: 's1', title: '番外1', group: '番外' }]);
  assert.deepEqual(d.tags, [['作者', ['山田钟人']], ['题材', ['奇幻', '冒险']]]);
  assert.equal(d.single, false);
  assert.equal(d.recommend[0].title, '推荐');
});

test('ykmh：按脚本嵌套的 headers 发送章节请求', async () => {
  const { code } = defaults.sources.find(s => s.key === 'ykmh');
  const box = await openSandbox({ code, runtime, fetcher: async req => ({
    status: 200, url: req.url, headers: {},
    bytes: enc('var chapterImages = ["https://reader.fixture/p1.jpg"];'),
  }) });
  const result = await box.call('ep', 'book', 'https://reader.fixture/chapter');
  assert.deepEqual(result.images, ['https://reader.fixture/p1.jpg']);
  assert.match(box.sent[0].headers['User-Agent'], /iPhone/);
  assert.equal(box.sent[0].headers.headers, undefined);
});

test('章节：hmac 签名、AES-CBC 不去填充、源自己的 UA、设置改了立即生效', async () => {
  const box = await fixture();
  await box.call('setSetting', 'quality', 'low');
  const { images } = await box.call('ep', 'c1', 'e1');
  assert.deepEqual(images, ['https://a.test/p/1.jpg?q=low', 'https://a.test/p/2.jpg?q=low']);
  const sig = crypto.createHmac('sha256', 'secret').update('c1:e1:1700000000').digest('hex');
  assert.equal(new URL(box.sent[0].url).searchParams.get('sig'), sig);
  assert.equal(box.sent[0].headers['user-agent'], 'FixtureUA/1.0');
  assert.equal(box.sent[0].headers['User-Agent'], undefined, '源写了 UA 就不再加默认的');
  assert.deepEqual(box.saved.at(-1), ['settings', { quality: 'low' }]);
});

test('zerobyw：旧目录冷启动、跨书预取与并发章节使用各自的真实章号', async () => {
  const { code } = defaults.sources.find(s => s.key === 'zerobyw');
  const details = [], views = [];
  const box = await openSandbox({
    code, runtime, data: { resolved_domain: JSON.stringify({ domain: 'reader.fixture' }) },
    fetcher: async req => {
      const url = new URL(req.url);
      assert.equal(url.hostname, 'reader.fixture');
      let html = '';
      if (url.pathname === '/pc/details/') {
        const id = url.searchParams.get('kuid');
        details.push(id);
        if (id === '44' && details.filter(k => k === id).length === 1) {
          return { status: 503, url: req.url, headers: {}, bytes: enc('暂时不可用') };
        }
        html = `<a href="?zjid=${id}01">第一话</a>
          <div class="chapter-list-separator"></div>
          <a href="?zjid=${id}02">第二话</a>`;
      }
      if (url.pathname === '/pc/view/index.php') {
        const zjid = url.searchParams.get('zjid');
        views.push(zjid);
        html = `<img src="https://tupa.zerobyw33.com/${zjid}.jpg">`;
      }
      return { status: 200, url: req.url, headers: { 'content-type': 'text/html' }, bytes: enc(html) };
    },
  });
  const read = async (id, index) => {
    const { images } = await box.call('ep', id, index);
    assert.deepEqual(images, [`https://tupa.zerobyw33.com/${id}0${Number(index) + 1}.jpg`]);
  };
  // 磁盘上已有目录，重启后读两话，只需一次详情请求重建映射。
  await Promise.all([read('11', '0'), read('11', '1')]);
  assert.deepEqual(details, ['11']);
  await Promise.all([box.call('info', '22'), box.call('info', '33')]);
  await Promise.all([read('22', '0'), read('33', '0'), read('11', '1')]);
  assert.deepEqual(details.sort(), ['11', '22', '33']);
  assert.deepEqual(views.sort(), ['1101', '1102', '1102', '2201', '3301']);
  await assert.rejects(box.call('ep', '44', '0'), /不在当前目录/);
  await read('44', '0');
  assert.equal(views.at(-1), '4401');
  await assert.rejects(box.call('ep', '44', '2'), /不在当前目录/);
  assert.equal(views.at(-1), '4401', '缺少章号时不应发送未经转换的顺序号');
  await read('44', '1');
  assert.equal(details.filter(id => id === '44').length, 3, '目录不全时重试重新取详情');
});

test('图片：onImageLoad 的请求头、onResponse 解密', async () => {
  const box = await fixture();
  const req = await box.call('image', 'https://a.test/p/1.jpg', 'c1', 'e1');
  assert.equal(req.headers.Referer, 'https://a.test/ep/c1/e1');
  assert.equal(req.method, 'GET');
  assert.equal(typeof req.onResponse, 'number');
  const res = await box.http({ ...req, bytes: true });
  const plain = new Uint8Array(await box.call('imageResponse', req.onResponse, res.body));
  assert.deepEqual([...plain.slice(0, 4)], [0xff, 0xd8, 0xff, 0xe0]);
  const thumb = await box.call('thumb', 'https://a.test/c1.jpg');
  assert.equal(thumb.headers.Referer, 'https://a.test/');
  assert.equal(thumb.onResponse, null);
});

test('设置：换域名、回调按钮', async () => {
  const box = await fixture({ visits: 5 });
  await box.call('setSetting', 'domain', 'b.test');
  await box.call('search', 'x', ['hot', '[]'], 1, null);
  assert.equal(new URL(box.sent[0].url).host, 'b.test');
  await box.call('callback', 'reset');
  assert.deepEqual(box.saved.at(-1), ['visits', undefined]);
});

test('Convert 和 Node 的 crypto 对得上', async () => {
  // 直接调沙箱的 sendMessage（Venera 的 Convert.* 只是它外面薄薄一层）
  const box = await fixture();
  const hex = (b) => Buffer.from(b).toString('hex');
  const key = crypto.randomBytes(16), iv = crypto.randomBytes(16), block = crypto.randomBytes(32);
  const ecb = crypto.createCipheriv('aes-128-ecb', key, null).setAutoPadding(false);
  const cbc = crypto.createCipheriv('aes-128-cbc', key, iv).setAutoPadding(false);
  const expected = {
    md5: crypto.createHash('md5').update('漫画').digest('hex'),
    sha1: crypto.createHash('sha1').update('漫画').digest('hex'),
    sha256: crypto.createHash('sha256').update('漫画').digest('hex'),
    sha512: crypto.createHash('sha512').update('漫画').digest('hex'),
    hmac: crypto.createHmac('md5', 'k').update('v').digest('hex'),
    hmacBytes: crypto.createHmac('sha512', 'k').update('v').digest('hex'),
    b64: Buffer.from('漫画').toString('base64'),
    ecb: hex(Buffer.concat([ecb.update(block), ecb.final()])),
    cbc: hex(Buffer.concat([cbc.update(block), cbc.final()])),
    ecbBack: hex(block), cbcBack: hex(block),
    gbk: 'c2febbad61', gbkBack: '漫画a', b64url: '漫画', bad: 'null', rsa: 'null',
  };
  const out = box.evaluate(`((k, iv, block) => {
    const c = (m) => sendMessage({ method: 'convert', ...m });
    const hex = (b) => b == null ? 'null' : Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');
    const bytes = (h) => new Uint8Array(h.match(/../g).map(x => parseInt(x, 16))).buffer;
    const u = (s) => c({ type: 'utf8', value: s, isEncode: true });
    const ecb = c({ type: 'aes-ecb', value: bytes(block), key: bytes(k), isEncode: true });
    const cbc = c({ type: 'aes-cbc', value: bytes(block), key: bytes(k), iv: bytes(iv), isEncode: true });
    return {
      md5: hex(c({ type: 'md5', value: u('漫画') })), sha1: hex(c({ type: 'sha1', value: u('漫画') })),
      sha256: hex(c({ type: 'sha256', value: u('漫画') })), sha512: hex(c({ type: 'sha512', value: u('漫画') })),
      hmac: c({ type: 'hmac', value: u('v'), key: u('k'), hash: 'md5', isEncode: true, isString: true }),
      hmacBytes: hex(c({ type: 'hmac', value: u('v'), key: u('k'), hash: 'sha512', isEncode: true })),
      b64: c({ type: 'base64', value: u('漫画'), isEncode: true }),
      ecb: hex(ecb), cbc: hex(cbc),
      ecbBack: hex(c({ type: 'aes-ecb', value: ecb, key: bytes(k), isEncode: false })),
      cbcBack: hex(c({ type: 'aes-cbc', value: cbc, key: bytes(k), iv: bytes(iv), isEncode: false })),
      gbk: hex(c({ type: 'gbk', value: '漫画a', isEncode: true })),
      gbkBack: c({ type: 'gbk', value: c({ type: 'gbk', value: '漫画a', isEncode: true }), isEncode: false }),
      b64url: c({ type: 'utf8', value: c({ type: 'base64', value: '5ryr55S7', isEncode: false }), isEncode: false }),
      bad: hex(c({ type: 'aes-cbc', value: new Uint8Array(5).buffer, key: bytes(k), iv: bytes(iv), isEncode: false })),
      rsa: hex(c({ type: 'rsa', value: new Uint8Array(16).buffer, key: 'x', isEncode: false })),
    };
  })(${JSON.stringify(hex(key))}, ${JSON.stringify(hex(iv))}, ${JSON.stringify(hex(block))})`);
  assert.deepEqual({ ...out }, expected);
  await new Promise(resolve => setTimeout(resolve, 0));   // 日志消息是异步发出来的
  assert.ok(box.logs.some(l => /RSA/.test(l)), '不支持的转换记日志');
});

test('iPhone：仅主页面传来的 main-frame guard 放行，安卓仍拒绝', async () => {
  const globals = { webkit: { messageHandlers: { bridge: {} } } };
  await openSandbox({ code: fixtureCode, runtime, fetcher: FIXTURE_HTTP, globals, env: { bridgeGuard: 'main-frame' } });
  await assert.rejects(openSandbox({ code: fixtureCode, runtime, fetcher: FIXTURE_HTTP, globals }), /不能安全运行漫画源/);
  await assert.rejects(openSandbox({ code: fixtureCode, runtime, fetcher: FIXTURE_HTTP, globals: { ...globals, androidBridge: {} }, env: { bridgeGuard: 'main-frame' } }), /不能安全运行漫画源/);
});

test('原生桥：Tauri 的删掉，iOS / 旧安卓的拒绝运行', async () => {
  const box = await openSandbox({ code: fixtureCode, runtime, fetcher: FIXTURE_HTTP,
    globals: { __TAURI_INTERNALS__: { invoke() {} }, ipc: { postMessage() {} }, chrome: { webview: { postMessage() {} } } } });
  assert.equal(box.evaluate('typeof __TAURI_INTERNALS__ + typeof ipc + typeof chrome.webview'), 'undefinedundefinedundefined');
  for (const globals of [{ webkit: { messageHandlers: { bridge: {} } } }, { androidBridge: { postMessage() {} } }])
    await assert.rejects(openSandbox({ code: fixtureCode, runtime, fetcher: FIXTURE_HTTP, globals }), /不能安全运行漫画源/);
});

test('nativeRequest raw：三个平台都给原始字节和小写的响应头', async () => {
  const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0x80, 0xfe]);
  for (const platform of ['web', 'tauri', 'capacitor']) {
    globalThis.window = platform === 'tauri' ? { __TAURI_INTERNALS__: {} } : platform === 'capacitor' ? { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' } } : {};
    const { nativeRequest } = await import(`../src/lib/native.js?comic=${platform}`);
    delete globalThis.window;
    // Capacitor 回大小写不定的普通对象、二进制给 base64；Tauri / 浏览器回 Headers 和 arrayBuffer
    const reply = platform === 'capacitor'
      ? { status: 200, url: 'https://img.test/1.jpg', headers: { 'Content-Type': 'image/jpeg', 'CF-Mitigated': 'challenge' }, data: Buffer.from(bytes).toString('base64') }
      : { status: 200, url: 'https://img.test/1.jpg', headers: new Headers({ 'Content-Type': 'image/jpeg', 'CF-Mitigated': 'challenge' }), arrayBuffer: async () => bytes.buffer.slice(0) };
    let seen;
    const mock = async (...a) => { seen = a; return reply; };
    const realFetch = globalThis.fetch;
    globalThis.__comicNativeMock = mock;
    if (platform === 'web') globalThis.fetch = mock;
    try {
      const r = await nativeRequest({ url: 'https://img.test/1.jpg', headers: { Referer: 'https://a.test/' }, raw: true });
      assert.deepEqual([...r.bytes], [...bytes], platform);
      assert.equal(r.status, 200);
      assert.equal(r.headers['content-type'], 'image/jpeg', platform);
      assert.equal(r.headers['cf-mitigated'], 'challenge', platform);
      assert.equal((platform === 'capacitor' ? seen[0] : seen[1]).headers.Referer, 'https://a.test/', platform);
    } finally { globalThis.fetch = realFetch; }
  }
});

test('Capacitor 漫画章节：区分原始字节与桥接已解析的 JSON', async () => {
  const chapter = { images: ['https://reader.fixture/第一张.jpg'] };
  const json = JSON.stringify(chapter);
  const encoded = Buffer.from(json).toString('base64');
  for (const os of ['android', 'ios']) {
    globalThis.window = { Capacitor: { isNativePlatform: () => true, getPlatform: () => os } };
    const { nativeRequest } = await import(`../src/lib/native.js?comic-bridge=${os}`);
    delete globalThis.window;
    const cases = [
      ['application/vnd.api+json; charset=utf-8', 200, encoded, json],
      ['application/problem+json', 200, encoded, json],
      ['application/json; charset=utf-8', 200, chapter, json],
      ['application/json', 200, 'hello', '"hello"'],
      ['application/vnd.api+json', 403, os === 'android' ? chapter : encoded, json],
      ['text/html', 503, os === 'android' ? 'busy' : btoa('busy'), 'busy'],
    ];
    for (const [type, status, data, expected] of cases) {
      globalThis.__comicNativeMock = async () => ({
        headers: { 'Content-Type': type }, status, data,
        ...(os === 'android' && status >= 400 ? { error: true } : {}),
      });
      const result = await nativeRequest({ url: 'https://reader.fixture/chapter', raw: true });
      assert.equal(result.status, status);
      assert.equal(new TextDecoder().decode(result.bytes), expected, os + ' ' + type);
    }
  }
});

test('网址检查：本机和局域网不许', () => {
  for (const host of ['localhost', 'a.localhost', 'nas.local', '127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.1.1', '[::1]', '[fd00::1]', '0.0.0.0'])
    assert.ok(isPrivateHost(new URL(`http://${host}/`).hostname), host);
  for (const host of ['example.com', '8.8.8.8', '172.32.0.1', '[2001:db8::1]']) assert.ok(!isPrivateHost(new URL(`http://${host}/`).hostname), host);
  assert.throws(() => checkUrl('http://2130706433/'), /局域网/);
  assert.throws(() => checkUrl('file:///etc/passwd'), /http/);
  assert.equal(checkUrl('http://192.168.1.2:25600/api', { allowPrivate: true }), 'http://192.168.1.2:25600/api');
});

test('白名单：成人站、没审过的不收', () => {
  for (const key of ['copy_manga', 'baozi', 'manga_dex', 'ManHuaGui', 'komga']) assert.equal(comicSkipReason({ key, name: key }), '', key);
  for (const [key, name] of [['jm', '禁漫天堂'], ['wnacg', '紳士漫畫'], ['hitomi', 'hitomi.la'], ['picacg', 'Picacg'], ['mh18', '18漫画'], ['hcomic', 'H-Comic'], ['mxs', '漫小肆'], ['new_site', '新站']])
    assert.notEqual(comicSkipReason({ key, name }), '', key);
});

test('翻译：外文才翻、章节号本地改、MangaDex 挑语言、认不准的语言留原文', async () => {
  assert.equal(isForeign('推しの子'), true); assert.equal(isForeign('Chainsaw Man'), true); assert.equal(isForeign('나 혼자만 레벨업'), true);
  assert.equal(isForeign('咒術迴戰'), false); assert.equal(isForeign('BLUE LOCK (藍色監獄)'), false); assert.equal(isForeign('2024'), false);
  assert.equal(isForeignSource('venera:manga_dex'), true); assert.equal(isForeignSource('copy_manga'), false);
  assert.deepEqual(splitChapter('Vol.2 Ch.5 - Fight'), { head: '第2卷 第5话', rest: 'Fight' });
  assert.deepEqual(splitChapter('第3話 はじまり'), { head: '第3话', rest: 'はじまり' });
  assert.deepEqual(splitChapter('1: Ryomen Sukuna'), { head: '第1话', rest: 'Ryomen Sukuna' });
  const d = bestLanguage({ chapters: [
    { id: 'a', title: '1: A Dog', group: 'Volume 1 - EN' }, { id: 'b', title: '2: Pochita', group: 'Volume 1 - EN' },
    { id: 'c', title: '1: 狗与电锯', group: 'Volume 1 - CN' }, { id: 'd', title: '1: 狗與電鋸', group: 'Volume 1 - TW' }, { id: 'e', title: '3: Tokyo', group: 'No Volume - EN' }] });
  assert.deepEqual(d.chapters.map(c => [c.id, c.group, c.title]), [['c', '第1卷', '第1话 狗与电锯'], ['b', '第1卷', '第2话 Pochita'], ['e', '未分卷', '第3话 Tokyo']]);
  // 假的翻译接口：英文日文照表翻，罗马字报成印尼语
  const sent = [];
  const fake = { 'Chainsaw Man': ['en', '电锯人'], 'Pochita': ['en', '波奇塔'], 'Tokyo': ['en', '东京'], 'Kaguya-sama wa Kokurasetai': ['id', '辉夜大人和小藏队'], 'A devil hunter.': ['en', '一个恶魔猎人。'] };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { const texts = JSON.parse(init.body); sent.push(...texts); return { ok: true, json: async () => texts.map(t => ({ detectedLanguage: { language: fake[t]?.[0] || 'en' }, translations: [{ text: fake[t]?.[1] || t }] })) }; };
  try {
    const list = [{ id: 1, title: 'Chainsaw Man', description: 'A devil hunter.', tags: ['Gore', 'Action'] }, { id: 2, title: 'Kaguya-sama wa Kokurasetai', tags: [] }, { id: 3, title: '咒术回战', tags: [] }];
    const md = await localizeComics(list, 'manga_dex');
    assert.deepEqual(md.map(c => [c.title, c.titleOrig || '']), [['电锯人', 'Chainsaw Man'], ['Kaguya-sama wa Kokurasetai', ''], ['咒术回战', '']]);
    assert.equal(md[0].description, '一个恶魔猎人。');
    assert.deepEqual(md[0].tags, ['血腥', '动作']);   // 标签走对照表，不送去机翻
    assert.ok(!sent.includes('Gore') && !sent.includes('咒术回战'));
    assert.strictEqual(await localizeComics(list, 'copy_manga'), list);   // 中文源原样
    const det = await localizeDetails({ title: 'Chainsaw Man', description: '', tags: [['Status', ['completed']]], chapters: [{ id: 'b', title: '2: Pochita', group: 'Volume 1 - EN' }, { id: 'e', title: '3: Tokyo', group: 'No Volume - EN' }] }, 'venera:manga_dex');
    assert.deepEqual([det.title, det.tags, det.chapters.map(c => c.title)], ['电锯人', [['状态', ['已完结']]], ['第2话 波奇塔', '第3话 东京']]);
  } finally { globalThis.fetch = realFetch; }
});

// ---------- 真实源（--live）----------
// Node 的 https：请求头大小写原样发出（undici 的 fetch 会全转小写，被 Cloudflare 当机器人），自己跟跳转、解压
// --proxy=http://127.0.0.1:7890 走 HTTP 代理（https 用 CONNECT 隧道）；不写就是直连（Node 的 https 不看 HTTPS_PROXY 环境变量）
const PROXY = process.argv.find(a => a.startsWith('--proxy='))?.slice(8);
function tunnel(u) {
  return new Promise((resolve, reject) => {
    const p = new URL(PROXY);
    const r = http.request({ host: p.hostname, port: p.port || 80, method: 'CONNECT', path: `${u.hostname}:${u.port || 443}`, timeout: 15000 });
    r.on('connect', (res, socket) => (res.statusCode === 200 ? resolve(socket) : (socket.destroy(), reject(new Error(`代理 CONNECT ${res.statusCode}`)))));
    r.on('timeout', () => r.destroy(new Error('代理超时')));
    r.on('error', reject);
    r.end();
  });
}
async function nodeRequest({ url, method = 'GET', headers = {}, body }, hops = 0) {
  const u = new URL(url), viaProxy = PROXY && u.protocol === 'https:' ? await tunnel(u) : null;
  return new Promise((resolve, reject) => {
    const lib = u.protocol === 'http:' ? http : https;
    const h = { ...headers };
    if (!Object.keys(h).some(k => k.toLowerCase() === 'accept-encoding')) h['Accept-Encoding'] = 'gzip, deflate, br';
    const opts = { method, headers: h, timeout: 25000 };
    if (viaProxy) Object.assign(opts, { agent: false, createConnection: () => tls.connect({ socket: viaProxy, servername: u.hostname }) });
    // http 网址走代理：连代理，路径写完整网址
    const viaHttpProxy = PROXY && u.protocol === 'http:' && new URL(PROXY);
    if (viaHttpProxy) { Object.assign(opts, { host: viaHttpProxy.hostname, port: viaHttpProxy.port || 80, path: u.href }); h.Host ??= u.host; }
    const req = viaHttpProxy ? http.request(opts, onRes) : lib.request(u, opts, onRes);
    function onRes(res) {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && hops < 6) {
        res.resume();
        const next = new URL(res.headers.location, u).href;
        return resolve(nodeRequest({ url: next, method: res.statusCode === 303 ? 'GET' : method, headers, body: res.statusCode === 303 ? undefined : body }, hops + 1));
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        let buf = Buffer.concat(chunks);
        try {
          const ce = res.headers['content-encoding'];
          if (ce === 'gzip') buf = zlib.gunzipSync(buf); else if (ce === 'br') buf = zlib.brotliDecompressSync(buf); else if (ce === 'deflate') buf = zlib.inflateSync(buf);
        } catch {}
        const headers = Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : String(v)]));
        resolve({ status: res.statusCode, url, headers, bytes: new Uint8Array(buf) });
      });
    }
    req.on('timeout', () => req.destroy(new Error('超时')));
    req.on('error', reject);
    if (body != null) req.write(typeof body === 'string' ? body : Buffer.from(body));
    req.end();
  });
}
const KEYWORDS = { manga_dex: ['Frieren', 'Dungeon Meshi'], comick: ['One Piece'], comic_walker: ['異世界'], shonen_jump_plus: ['怪獣'], Komiic: ['航海王', '鬼滅之刃'], mycomic: ['航海王', '鬼滅之刃'], ccc: ['愛', '王'] };
const IMAGE_MAGIC = (b) => (b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && b[1] === 0x50) || String.fromCharCode(...b.subarray(8, 12)) === 'WEBP' || String.fromCharCode(...b.subarray(0, 3)) === 'GIF' || String.fromCharCode(...b.subarray(4, 8)) === 'ftyp';

// --only=baozi,copy_manga 只测这几个；--set=baozi.domains=webmota.com 改某个源的设置；--verbose 失败时打印请求和源的日志
// --bundled 测随包附带的那份（src/comic/default-sources.js：脚本去过空白、带默认设置），不从 GitHub 拉
// --repo=owner/repo@提交 测社区仓库里的源（按那个仓库的 index.json，文件名可以带目录）；_venera_.js 仍用官方的（随包只带官方那份）
// --deep 另外查三样（书墙要用的）：
//   封面：搜索结果、探索页各取前 3 张封面（走源的 onThumbnailLoad），Cloudflare 403、超时都算取不到
//   探索：探索页第一个标签第一页去重后多少部（同 catalog.js 的「全部」书单），能不能翻到第二页（第二页多出多少部新的）
//   名作：搜咒术回战、间谍过家家，书名对得上的打开详情，看是不是真有章节、最后一话有没有图（漫画人、GoDa 的版权作品详情只剩空列表）
// --json=文件 把逐源结果（含探索页书名）写成 JSON；--gap=毫秒 同一个源两次请求至少隔开多久（默认 300，别压测源网站）
const option = (name) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const within = (p, ms, what) => Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new Error(`${what}超时`)), ms).unref())]);
const FAMOUS_CHECK = [
  { name: '咒术回战', q: ['咒术回战', '咒術迴戰', 'Jujutsu Kaisen'], re: /咒[术術][回迴][战戰]|jujutsu\s*kaisen/i },
  { name: '间谍过家家', q: ['间谍过家家', '間諜家家酒', 'SPY×FAMILY'], re: /间谍过家家|間諜過家家|間諜家家酒|spy\s*[x×]\s*family/i },
];
const unique = (comics) => { const seen = new Set(); return comics.filter(c => c.id && !seen.has(c.id) && seen.add(c.id)); };
async function coverCheck(box, comics) {
  const list = comics.filter(c => c.cover).slice(0, 3);
  let ok = 0, why = '';
  for (const c of list) {
    try {
      const req = await within(box.call('thumb', c.cover), 30000, '封面');
      if (req.modifyImage) throw new Error('要重排图片');
      const res = await within(box.http({ ...req, bytes: true }), 30000, '封面');
      let bytes = new Uint8Array(res.body);
      if (req.onResponse) bytes = new Uint8Array(await box.call('imageResponse', req.onResponse, res.body));
      if (res.status >= 200 && res.status < 300 && IMAGE_MAGIC(bytes)) ok++;
      else why ||= `HTTP ${res.status}${res.headers['cf-mitigated'] ? ' Cloudflare' : ''}${IMAGE_MAGIC(bytes) ? '' : ' 不是图片'}`;
    } catch (err) { why ||= String(err?.message || err).slice(0, 50); }
  }
  return { ok, of: list.length, why };
}
async function famousCheck(box, options) {
  const out = [];
  for (const f of FAMOUS_CHECK) {
    let found, said = '没搜到';
    for (const q of f.q) {
      try { found = (await within(box.call('search', q, options, 1, null), 60000, '搜索')).comics.find(c => f.re.test(c.title)); }
      catch (err) { said = `搜索出错 ${String(err?.message || err).slice(0, 30)}`; }
      if (found) break;
    }
    if (found) {
      try {
        const d = await within(box.call('info', found.id), 60000, '详情');
        said = d.chapters.length ? `${d.chapters.length} 话` : d.single ? '单本' : '下架（0 话）';
        // 有章节列表还要看最新一话打不打得开（有的站只留目录，图删了）
        if (d.chapters.length || d.single) {
          const last = d.chapters.at(-1)?.id ?? null;
          try { const n = (await within(box.call('ep', found.id, last), 60000, '章节')).images.length; said += n ? `，最后一话 ${n} 张` : '，最后一话没有图'; }
          catch (err) { said += `，最后一话打不开（${String(err?.message || err).slice(0, 24)}）`; }
        }
      }
      catch (err) { said = `详情出错 ${String(err?.message || err).slice(0, 30)}`; }
    }
    out.push({ name: f.name, title: found?.title || '', said });
  }
  return out;
}

async function live() {
  // 源脚本自己没接住的请求失败（比如 TLS 被断）别把整轮测试带崩：记下来，最后打印
  const stray = [];
  process.on('unhandledRejection', (err) => stray.push(String(err?.message || err).slice(0, 80)));
  const bundled = args.has('--bundled') ? (await import('../src/comic/default-sources.js')).default : null;
  const [, owner = VENERA.owner, repo = VENERA.repo, ref = 'main'] = /^([^/@]+)\/([^/@]+)(?:@(.+))?$/.exec(option('repo') || '') || [];
  const official = owner === VENERA.owner && repo === VENERA.repo;
  // --index=all_index.json：有的仓库把实验源列在另一个索引里
  const index = bundled ? bundled.sources : JSON.parse(await download(owner, repo, ref, option('index') || 'index.json'));
  const liveRuntime = bundled ? bundled.runtime : await download(VENERA.owner, VENERA.repo, 'main', '_venera_.js');
  const only = option('only')?.split(','), gap = Number(option('gap') ?? 300), deep = args.has('--deep');
  const sets = {};
  for (const s of bundled?.sources || []) if (s.settings) sets[s.key] = { ...s.settings };
  for (const a of process.argv.filter(x => x.startsWith('--set='))) { const [, key, setting, value] = /^--set=([^.]+)\.([^=]+)=(.*)$/.exec(a) || []; if (key) (sets[key] ||= {})[setting] = value; }
  const selfHosted = ['komga', 'kavita', 'lanraragi'];
  // 官方仓库只认和 key 同名的文件（拷贝漫画的多账号版不测）；社区仓库的文件名五花八门，同一个 key 取第一个。成人站一律不跑
  const fileOk = (e) => bundled || (official ? e.fileName === `${e.key}.js` : /^[\w-]+(\/[\w-]+)*\.js$/.test(e.fileName || ''));
  const wanted = index.filter((e, i) => fileOk(e) && index.findIndex(o => o.key === e.key && fileOk(o)) === i && comicSkipReason(e) !== '成人内容' && (only ? only.includes(e.key)
    : args.has('--all') ? !comicSkipReason(e) && !selfHosted.includes(e.key) : bundled ? e.enabled : ['copy_manga', 'baozi', 'manga_dex'].includes(e.key)));
  console.log(`\n真实源（${bundled ? `随包附带 @${bundled.commit.slice(0, 8)}` : `${owner}/${repo}@${ref.slice(0, 8)}`}，${wanted.length} 个，${PROXY ? `代理 ${PROXY}` : '直连'}）：`);
  const rows = [];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let e; (e = wanted.shift());) {
      const t0 = Date.now(), row = { name: e.name, key: e.key, version: String(e.version || ''), fileName: e.fileName, repo: bundled ? 'bundled' : `${owner}/${repo}`, net: PROXY ? '代理' : '直连' };
      let stage = '装载', box, options = [], comics = [];
      // 同一个源的请求排开：两次请求之间至少隔 gap 毫秒
      let next = 0;
      const fetcher = async (req) => { const at = Math.max(Date.now(), next); next = at + gap; if (at > Date.now()) await sleep(at - Date.now()); return nodeRequest(req); };
      try {
        const code = e.code ?? await download(owner, repo, ref, e.fileName);
        box = await within(openSandbox({ code, runtime: liveRuntime, fetcher, data: sets[e.key] ? { settings: sets[e.key] } : {} }), 60000, '装载');
        options = box.meta.searchOptions.map(o => o.default);
        stage = '搜索';
        for (const k of KEYWORDS[e.key] || ['海贼王', '航海王', '鬼灭之刃']) { comics = (await within(box.call('search', k, options, 1, null), 60000, '搜索')).comics; if (comics.length) break; }
        if (!comics.length) throw new Error('搜不到');
        row.search = comics.length;
        stage = '详情';
        // 第一本打不开（下架了）就换下一本，最多试三本
        let comic, d;
        for (const c of comics.slice(0, 3)) {
          try { d = await within(box.call('info', c.id), 60000, '详情'); comic = c; if (d.chapters.length || d.single) break; } catch (err) { if (c === comics[Math.min(2, comics.length - 1)]) throw err; }
        }
        row.chapters = d.chapters.length || 1;
        stage = '章节';
        const ep = await within(box.call('ep', comic.id, d.chapters[0]?.id ?? null), 60000, '章节');
        row.images = ep.images.length;
        if (!ep.images.length) throw new Error('没有图片');
        stage = '图片';
        const req = await box.call('image', ep.images[0], comic.id, d.chapters[0]?.id ?? null);
        if (req.modifyImage) throw new Error('要重排图片');
        const img = await within(box.http({ ...req, bytes: true }), 60000, '图片');
        let bytes = new Uint8Array(img.body);
        if (req.onResponse) bytes = new Uint8Array(await box.call('imageResponse', req.onResponse, img.body));
        if (img.status !== 200 || !IMAGE_MAGIC(bytes)) throw new Error(`HTTP ${img.status}，${IMAGE_MAGIC(bytes) ? '' : '不是图片'}`);
        row.image = `${(bytes.length / 1024).toFixed(0)}KB`;
        row.ok = true;
      } catch (err) {
        row.ok = false; row.why = `${stage}：${String(err?.message || err).slice(0, 70)}`;
        if (args.has('--verbose') && box) row.detail = [...box.sent.slice(-4).map(r => `    → ${r.method} ${r.url.slice(0, 140)}`), ...box.logs.slice(-6).map(l => `    · ${l.slice(0, 200)}`)].join('\n');
      }
      if (deep && box) {
        if (comics.length) row.searchCovers = await coverCheck(box, comics);
        try {
          if (!box.meta.explore.length) { row.explore = 0; row.page2 = '没有探索页'; }
          else {
            const type = box.meta.explore[0].type;
            const first = unique((await within(box.call('explore', 0, 1), 60000, '探索')).parts.flatMap(p => p.comics));
            row.explore = first.length; row.titles = first.map(c => c.title);
            if (type === 'singlePageWithMultiPart') row.page2 = '不分页';
            else {
              try {
                const ids = new Set(first.map(c => c.id));
                row.page2 = unique((await within(box.call('explore', 0, 2), 60000, '探索')).parts.flatMap(p => p.comics)).filter(c => !ids.has(c.id)).length;
              } catch (err) { row.page2 = `出错 ${String(err?.message || err).slice(0, 30)}`; }
            }
            row.exploreCovers = await coverCheck(box, first);
          }
        } catch (err) { row.explore = 0; row.page2 = `探索出错 ${String(err?.message || err).slice(0, 50)}`; }
        row.famous = await famousCheck(box, options);
      }
      row.s = ((Date.now() - t0) / 1000).toFixed(1);
      rows.push(row);
    }
  }));
  const cov = (c) => (c ? `${c.ok}/${c.of}${c.why ? `（${c.why}）` : ''}` : '—');
  for (const r of rows.sort((a, b) => a.key.localeCompare(b.key))) {
    console.log(`  ${r.ok ? '✓' : '✗'} ${r.name.padEnd(12)} ${r.ok ? `搜到 ${r.search}，${r.chapters} 话，第一话 ${r.images} 张，图 ${r.image}` : r.why}  (${r.s}s)${r.detail ? `\n${r.detail}` : ''}`);
    if (deep) console.log(`      封面 搜索 ${cov(r.searchCovers)} 探索 ${cov(r.exploreCovers)}｜探索 ${r.explore ?? '—'} 部（第二页 ${typeof r.page2 === 'number' ? `+${r.page2}` : r.page2 ?? '—'}）｜${(r.famous || []).map(f => `${f.name} ${f.said}`).join('，')}`);
  }
  console.log(`  能用 ${rows.filter(r => r.ok).length} / ${rows.length}`);
  if (stray.length) console.log(`  源脚本里没接住的错误 ${stray.length} 个：${[...new Set(stray)].join('；')}`);
  if (option('json')) await writeFile(option('json'), JSON.stringify(rows, null, 1));
}

// ---------- 跑 ----------
let failed = 0;
for (const t of tests) {
  try { await t.run(); console.log(`✓ ${t.name}`); }
  catch (error) { failed++; console.error(`✗ ${t.name}\n  ${error?.stack || error}`); }
}
console.log(`\n${tests.length - failed}/${tests.length} 通过`);
if (args.has('--live')) await live();
process.exitCode = failed ? 1 : 0;

