// node scripts/perf/comic-chapter-check.mjs — offline sheet → reader → retry.
// Add --webkit to run the iOS bridge scenarios with Playwright WebKit.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { createServer } from 'vite';
import bundled from '../../src/comic/default-sources.js';

const require = createRequire(import.meta.url);
const pw = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || (existsSync(pw) ? pw : 'playwright'));
const useWebKit = process.argv.includes('--webkit');
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const png = await sharp({ create: { width: 300, height: 480, channels: 3, background: '#673897' } }).png().toBuffer();
const source = `class ReaderFixture extends ComicSource {
  name = '章节测试';
  key = 'komga';
  version = '1';
  async json(path) { return JSON.parse((await Network.get('https://reader.fixture/' + path)).body); }
  comic = {
    loadInfo: async () => new ComicDetails({ title: '本地漫画', chapters: new Map([[(await this.json('info')).id, '第1话']]) }),
    loadEp: async (_, ep) => this.json('ep/' + ep),
  };
}`;

// Render the production components without booting the app or its catalogue.
const entry = `
  import React from 'react';
  import { createRoot } from 'react-dom/client';
  import { MemoryRouter, Routes, Route, useNavigate } from 'react-router-dom';
  import { idbSet } from '/src/lib/idb.js';
  import Reader from '/src/pages/ComicReader.jsx';
  import Sheet from '/src/components/ComicSheetBody.jsx';
  import '/src/styles/tokens.css';
  import '/src/styles/base.css';
  import '/src/styles/mobile.css';
  const { code, runtime, sheet } = window.fixture;
  const book = { title: '本地漫画', tags: [], comics: [{ sourceId: 'fixture', comicId: 'book', sourceName: '章节测试' }] };
  await idbSet('kv', 'comic:defaults', 999);
  await idbSet('kv', 'comic:sources', [{ id: 'fixture', repo: 'local', key: 'komga', name: '章节测试', className: 'ReaderFixture', enabled: true, code }]);
  await idbSet('kv', 'comic:runtime:local', { code: runtime });
  function Details() {
    const navigate = useNavigate();
    return <Sheet book={book} onRead={(path, state) => navigate(path, { state })} />;
  }
  createRoot(document.getElementById('root')).render(
    <MemoryRouter initialEntries={[sheet ? '/' : '/read/comic/fixture/book/0']}>
      <Routes>
        <Route path="/" element={<Details />} />
        <Route path="/read/comic/:sourceId/:comicId/:index" element={<Reader />} />
      </Routes>
    </MemoryRouter>
  );
`;

function installBridge({ os, code, runtime, sheet }) {
  if (self !== top) return;
  window.fixture = { code, runtime, sheet };
  localStorage.setItem('librarium.comic.reader', JSON.stringify({ mode: sheet ? 'scroll' : 'page' }));
  if (os === 'desktop') {
    // The Tauri HTTP plugin consumes each chunk followed by a one-byte EOF flag.
    const bodies = new Map();
    window.__TAURI_INTERNALS__ = { async invoke(cmd, { clientConfig, rid }) {
      if (cmd === 'plugin:http|fetch') return clientConfig.url;
      if (cmd === 'plugin:http|fetch_send') {
        const { status, headers, data } = await window.fixtureHTTP(rid);
        bodies.set(rid, [...atob(data)].map(c => c.charCodeAt(0)).concat(0));
        return { status, headers: Object.entries(headers), rid, url: rid };
      }
      if (cmd === 'plugin:http|fetch_read_body') {
        const chunk = bodies.get(rid);
        bodies.delete(rid);
        return chunk || [1];
      }
      throw Error('Unexpected Tauri call ' + cmd);
    } };
    return;
  }
  document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('ui-mobile'));
  window.__EBOOK_BRIDGE_GUARD__ = 'main-frame';
  const plugins = { CapacitorHttp: ['request'], EbookNative: ['setImmersive', 'haptic'], App: ['addListener'] };
  window.Capacitor = {
    isNativePlatform: () => true, getPlatform: () => os, platform: os,
    PluginHeaders: Object.entries(plugins).map(([name, methods]) => ({ name,
      methods: methods.map(name => ({ name, rtype: name === 'addListener' ? 'callback' : 'promise' })) })),
    nativePromise: async (name, _, options) => name === 'CapacitorHttp' ? window.fixtureHTTP(options.url) : {},
    nativeCallback: () => 'fixture'
  };
}

async function expectCount(read, expected) {
  for (let i = 0; i < 100 && read() < expected; i++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(read(), expected);
}

async function check(browser, origin, os, sheet, scenario = '') {
  const mobile = os !== 'desktop';
  const ctx = await browser.newContext({ isMobile: mobile, hasTouch: mobile,
    viewport: mobile ? { width: 402, height: 874 } : { width: 1366, height: 900 } });
  const page = await ctx.newPage();
  const trace = [], errors = [], start = Promise.withResolvers();
  page.setDefaultTimeout(useWebKit ? 55000 : 12000);
  page.setDefaultNavigationTimeout(useWebKit ? 75000 : 30000);
  page.on('pageerror', error => errors.push(error.message));
  await ctx.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      if (url.hostname === 'fonts.loli.net') return route.fulfill({ contentType: 'text/css', body: '' });
      errors.push(url.href);
      return route.abort();
    }
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/chapter.fixture.jsx"></script>' });
    return route.continue();
  });
  let info = 0, ep = 0;
  await page.exposeFunction('fixtureHTTP', async url => {
    const { origin, pathname } = new URL(url);
    if (origin !== 'https://reader.fixture') {
      errors.push(url);
      throw new Error('Unexpected native request ' + url);
    }
    trace.push(pathname);
    const json = obj => ({ status: 200, headers: { 'Content-Type': 'application/vnd.api+json' },
      data: Buffer.from(JSON.stringify(obj)).toString('base64') });
    if (pathname === '/info') return json({ id: ++info === 1 ? 'old' : 'new' });
    if (pathname.startsWith('/ep/')) {
      if (sheet) await start.promise; // prefetch and reader should share the pending request
      const n = ++ep;
      if (sheet && n <= 2) return json({ images: [] });
      if (scenario === 'multiple' || scenario === 'resized') {
        const count = scenario === 'resized' && n === 1 ? 1 : 3;
        return json({ images: Array.from({length: count}, (_, i) => origin + (n === 1 ? '/expired' : '/valid') + i) });
      }
      if (scenario === 'spread') return json({ images: [origin + '/valid0', origin + (n === 1 ? '/expired1' : '/valid1')] });
      const path = !sheet && n === 1 ? '/expired' : '/valid';
      return json({ images: [origin + path] });
    }
    if (pathname.startsWith('/expired')) return { status: 403, headers: {}, data: '' };
    assert.match(pathname, /^\/valid\d?$/);
    return { status: 200, headers: { 'Content-Type': 'image/png' }, data: png.toString('base64') };
  });
  await page.addInitScript(installBridge, { os, code: source, runtime: bundled.runtime, sheet });
  try {
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    if (sheet) {
      await page.getByRole('button', { name: /从第1话开始看/ }).click();
      await page.locator('.comic-reader2').waitFor();
      start.resolve();
    }
    if (scenario) {
      if (scenario === 'spread') {
        await page.locator('.cr-frame.is-visible img').first().waitFor();
        await page.getByRole('tab', { name: '阅读方式' }).click();
        await page.getByRole('tab', { name: '双页' }).click();
        await page.getByRole('button', { name: '关闭面板' }).click();
      }
      const retryPage = page.getByRole('button', {name: scenario === 'spread' ? /第 2 张加载失败/ : /第 1 张加载失败/});
      await retryPage.waitFor();
      if (scenario === 'multiple') {
        await expectCount(() => trace.filter(x => x.startsWith('/expired')).length, 3);
      }
      await retryPage.focus();
      await page.keyboard.press('Space');
      if (scenario === 'resized') await page.getByRole('button', {name:/重新打开本话/}).click();
      const count = scenario === 'spread' ? 2 : 3;
      await expectCount(() => trace.filter(x => x.startsWith('/valid')).length, count);
      await page.locator('.cr-frame.is-visible img[data-image="0"]').waitFor();
      if (scenario === 'spread') await page.locator('.cr-frame.is-visible img[data-image="1"]').waitFor();
      else {
        await page.keyboard.press('ArrowRight');
        await page.locator('.cr-frame.is-visible img[data-image="1"]').waitFor();
        await page.keyboard.press('ArrowRight');
        await page.locator('.cr-frame.is-visible img[data-image="2"]').waitFor();
      }
      assert.equal(trace.filter(x => x.startsWith('/ep/')).length, scenario === 'resized' ? 3 : 2);
      assert.equal(trace.filter(x => x === '/info').length, scenario === 'resized' ? 2 : 1);
      assert.deepEqual(errors, []);
      console.log(os, scenario, trace.join(' → '));
      return;
    }
    const retry = page.getByRole('button', { name: sheet ? '再试一次' : /点一下重试/ });
    await retry.waitFor();
    const before = sheet ? ['/info', '/ep/old', '/ep/old'] : ['/info', '/ep/old', '/expired'];
    assert.deepEqual(trace, before);
    if (sheet) {
      await page.getByRole('button', { name: '反馈问题' }).click();
      await page.getByRole('dialog', { name: '意见反馈' }).waitFor();
      await page.keyboard.press('Escape');
      await retry.waitFor();
      assert.deepEqual(trace, before);
    }
    await retry.click();
    const img = page.locator(sheet ? '.cr-page img' : '.cr-frame.is-visible img');
    await img.waitFor();
    assert.equal(await img.evaluate(async i => { await i.decode(); return i.naturalWidth; }), 300);
    assert.deepEqual(trace, before.concat(sheet ? ['/info', '/ep/new', '/valid'] : ['/ep/old', '/valid']));
    assert.deepEqual(errors, []);
    console.log(os, trace.join(' → '));
  } catch (error) {
    console.error(os, trace, errors, await page.locator('body').innerText());
    throw error;
  } finally { start.resolve(); await ctx.close(); }
}

const server = await createServer({
  cacheDir: 'node_modules/.vite-chapter-check',
  server: { host: '127.0.0.1', port: 0, hmr: false },
  plugins: [{ name: 'chapter-fixture', resolveId(id) { if (id === '/chapter.fixture.jsx') return id; },
    load(id) { if (id === '/chapter.fixture.jsx') return entry; } }]
});
let browser;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = useWebKit
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined) });
  for (const os of useWebKit ? ['ios'] : ['android', 'ios', 'desktop']) {
    await check(browser, origin, os, true);
    await check(browser, origin, os, false);
    await check(browser, origin, os, false, { android: 'multiple', ios: 'resized', desktop: 'spread' }[os]);
  }
} finally {
  try { await browser?.close(); } finally { await server.close(); }
}
