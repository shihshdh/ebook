// Local-only native bridge fixtures. No HTTP requests, installations or real notifications.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const cached = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || (existsSync(cached) ? cached : 'playwright'));
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const out = 'release/verification/update-ui';
mkdirSync(out, { recursive: true });
const entry = `
  import React, { StrictMode } from 'react';
  import { createRoot } from 'react-dom/client';
  import { MemoryRouter } from 'react-router-dom';
  import { UIProvider } from '/src/lib/ui.jsx';
  import UpdateCard from '/src/components/UpdateCard.jsx';
  import Plugins from '/src/pages/Plugins.jsx';
  import { idbSet } from '/src/lib/idb.js';
  import '/src/styles/tokens.css';
  import '/src/styles/base.css';
  import '/src/styles/app.css';
  import '/src/styles/light.css';
  import '/src/styles/mobile.css';
  import '/src/styles/cards.css';
  await idbSet('kv', 'comic:defaults', 999);
  await idbSet('kv', 'legado:defaults:1', 999);
  const root = createRoot(document.getElementById('root'));
  window.render = hidden => root.render(<StrictMode><MemoryRouter initialEntries={['/plugins']}><UIProvider>
    <Plugins /><UpdateCard hidden={hidden} />
  </UIProvider></MemoryRouter></StrictMode>);
  render(true);`;

function fixture(os) {
  window.__APP_VERSION__ = '0.4.5';
  window.version = '9.1.1';
  window.sent = []; window.events = {}; window.settings = false;
  const subtle = crypto.subtle;
  if (os === 'ios') Object.defineProperty(crypto, 'subtle', { value: undefined });
  window.open = () => sent.push('browser');
  const data = new Uint8Array(1024);
  if (os === 'ios') { data[0] = 80; data[1] = 75; }
  else data[0] = 77;
  let received = 0;
  async function fetchBody(url) {
    const hash = Array.from(new Uint8Array(await subtle.digest('SHA-256', data)), x => x.toString(16).padStart(2, '0')).join('');
    const file = 'EBOOK_' + version + ({ ios: '_ios-unsigned.ipa', windows: '_x64-setup.exe', android: '.apk' })[os];
    if (url.includes('api.github.com/')) {
      sent.push('api');
      return { tag_name: 'v' + version, draft: false, prerelease: false,
        assets: [{ name: file, digest: 'sha256:' + (window.conflict ? '1'.repeat(64) : hash), state: 'uploaded' }] };
    }
    if (url.includes('raw.githubusercontent.com/')) {
      sent.push('raw');
      return { version, [os]: { file, sha256: hash, unsigned: os === 'ios' }, notes: '优化漫画翻页的跟手感，修复书架封面偶尔不显示的问题。' };
    }
    if (url.endsWith(file)) {
      sent.push('binary');
      const bytes = data.slice();
      // 先到达的镜像内容损坏，必须重试并校验后续结果。
      if (++received === 1) bytes[128] = 123;
      return bytes;
    }
    throw new Error('unexpected URL for this fixture');
  }
  if (os === 'windows') {
    let next = 0;
    const replies = new Map();
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'fixture' } },
      invoke: async (cmd, args, opts) => {
        if (cmd === 'release_alerts') return window.settings = args.enable ?? window.settings;
        if (cmd === 'install_update') {
          if (args[128] || args.length !== 1024 || opts.headers['x-version'] !== version) throw new Error('invalid binary');
          sent.push('verified installer'); return;
        }
        if (cmd === 'plugin:http|fetch') {
          const url = args.clientConfig.url;
          const body = await fetchBody(url);
          const bytes = body instanceof Uint8Array ? body : new TextEncoder().encode(JSON.stringify(body));
          replies.set(++next, { url, bytes }); return next;
        }
        const r = replies.get(args?.rid);
        if (cmd === 'plugin:http|fetch_send') return { rid: args.rid, status: 200, statusText: 'OK',
          url: r.url, headers: [['content-length', String(r.bytes.length)]] };
        if (cmd === 'plugin:http|fetch_read_body') {
          if (r.done) return [1];
          r.done = true;
          return [...r.bytes, 0];
        }
      },
    };
    return;
  }
  if (os === 'ios') HTMLDialogElement.prototype.showModal = undefined;
  window.Capacitor = {
    isNativePlatform: () => true, getPlatform: () => os, platform: os,
    PluginHeaders: Object.entries({
      App: [], ReleaseAlerts: ['enable','disable','getStatus'], CapacitorHttp: ['get'],
      EbookNative: ['downloadUpdate','cancelUpdate','beginSave','appendSave','endSave','haptic','openExternal'],
    }).map(([name, methods]) => ({ name, methods: [...methods.map(name => ({name, rtype: 'promise'})),
      {name: 'addListener', rtype: 'callback'}, {name: 'removeListener', rtype: 'promise'}] })),
    nativeCallback: (_, method, opts, cb) => { events[opts.eventName] = cb; return 'id'; },
    nativePromise: async (plugin, method, opts) => {
      if (method === 'get') return { status: 200, data: await fetchBody(opts.url) };
      if (method === 'enable') settings = true;
      if (method === 'disable') settings = false;
      if (plugin === 'ReleaseAlerts') return { enabled: settings };
      if (method === 'openExternal') sent.push('browser');
      if (method === 'beginSave') return { token: 'save' };
      if (method === 'appendSave') {
        if (atob(opts.data).charCodeAt(128) !== 0) throw new Error('corrupted IPA');
        sent.push('valid IPA');
      }
      if (method === 'endSave') return { path: '文件' };
      if (method === 'cancelUpdate') { sent.push('cancel'); window.rejectFetch(new Error('cancelled')); }
      if (method === 'downloadUpdate') {
        sent.push('apk');
        events.updateProgress({ requestId: opts.requestId, phase: 'download', loaded: 5, total: 10 });
        if (window.mode === 'hold') return new Promise((ok, reject) => { window.rejectFetch = reject; });
        if (window.mode === 'fail') throw new Error('下载失败');
        return { status: window.mode };
      }
      return {};
    },
  };
}
const server = await createServer({
  cacheDir: 'node_modules/.vite-update-check',
  optimizeDeps: { include: ['crypto-js', 'react', 'react-dom/client', 'react-router-dom', '@capacitor/core', '@capacitor/app', '@tauri-apps/api/core', '@tauri-apps/plugin-http'] },
  server: { host: '127.0.0.1', port: 0, hmr: false },
  plugins: [{ name: 'update-fixture', resolveId(id) { if (id === '/update.fixture.jsx') return id; },
    load(id) { if (id === '/update.fixture.jsx') return entry; } }],
});
let browser;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined) });
  for (const [os, width, height, theme] of [['android', 320, 568, 'dark'], ['windows', 1090, 780, 'light'], ['ios', 390, 844, 'light']]) {
    const mobile = os !== 'windows', errors = [];
    const page = await browser.newPage({ viewport: {width, height}, isMobile: mobile, hasTouch: mobile });
    page.setDefaultTimeout(7000);
    page.on('pageerror', err => errors.push(err.stack || err.message));
    await page.addInitScript(fixture, os);
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.hostname === 'fonts.loli.net') return route.fulfill({ contentType: 'text/css', body: '' });
      if (url.origin !== origin) { errors.push(url.href); return route.abort(); }
      if (url.pathname !== '/') return route.continue();
      return route.fulfill({contentType: 'text/html', body: '<!doctype html><html class="' + (mobile ? 'ui-mobile' : '') +
        '" data-theme="' + theme + '"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
        '<div id="root"></div><script type="module" src="/update.fixture.jsx"></script>'});
    });
    const button = name => page.getByRole('button', { name, exact: true });
    const dialog = page.locator('.upd-layer[open]');
    const notice = page.locator('.upd-notice');
    try {
      await page.goto(origin);
      const toggle = page.getByRole('switch', { name: '新版系统通知' });
      await toggle.waitFor();
      await toggle.click(); await page.waitForFunction(() => settings);
      await toggle.click(); await page.waitForFunction(() => !settings);
      await page.waitForTimeout(1250);
      assert.equal(await page.evaluate(() => sent.includes('raw')), false);
      await page.evaluate(() => render(false));
      await notice.waitFor();
      assert.equal(await dialog.count(), 0);
      assert.equal(await page.evaluate(() => sent.filter(s => s === 'api').length), 1);
      await notice.getByLabel('稍后提醒').click();
      await page.evaluate(() => dispatchEvent(new Event('online')));
      await page.waitForFunction(() => sent.filter(s => s === 'raw').length === 2);
      assert.equal(await notice.count(), 0);
      await page.evaluate(() => { version = '9.1.2'; dispatchEvent(new Event('online')); });
      await notice.getByText(/9.1.2/).waitFor();
      await notice.getByText('查看').click();
      await dialog.waitFor();
      await page.screenshot({ path: out + '/' + os + '.png', animations: 'disabled' });
      assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth && d.querySelector('section').scrollWidth <= d.querySelector('section').clientWidth));
      await button('稍后').click(); await dialog.waitFor({state:'hidden'});
      if (mobile) await page.evaluate(() => events.openUpdate({}));
      else await button('检查更新').click();
      await dialog.waitFor();
      if (os === 'android') {
        await page.evaluate(() => window.mode = 'hold');
        await button('立即更新').click();
        await dialog.getByText('下载中 50%').waitFor();
        await button('取消').click();
        await page.evaluate(() => window.mode = 'fail');
        await button('立即更新').click(); await dialog.getByText('下载失败').waitFor();
        await page.evaluate(() => window.mode = 'settings');
        await button('重试').click();
        await page.evaluate(() => window.mode = 'install');
        await button('继续安装').click();
        assert.ok(await page.evaluate(() => sent.includes('cancel')));
      } else {
        await button(os === 'ios' ? '下载 IPA' : '立即更新').click();
        await page.waitForFunction(() => sent.includes('valid IPA') || sent.includes('verified installer'));
        assert.ok(await page.evaluate(() => sent.filter(s => s === 'binary').length >= 2));
      }
      await button('知道了').click();
      await dialog.waitFor({ state: 'hidden' });
      await page.evaluate(() => { window.conflict = true; window.version = '9.1.3'; dispatchEvent(new Event('online')); });
      await page.waitForTimeout(250);
      assert.equal(await notice.count(), 0);
      assert.ok(!await page.evaluate(() => sent.includes('browser')));
      assert.deepEqual(errors, []);
      console.log(os, 'startup, background, alert preference, per-version dismissal, manual check, verified in-app update passed');
    } catch (e) {
      console.log(os, errors, await page.evaluate(() => [sent, document.querySelector('.upd-layer')?.textContent]));
      throw e;
    } finally { await page.close(); }
  }
} finally { await browser?.close(); await server.close(); }
