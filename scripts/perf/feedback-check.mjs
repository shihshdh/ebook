// node scripts/perf/feedback-check.mjs — 离线检查反馈草稿和外观控件，浏览器和原生桥都不能访问外网。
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
const output = 'release/verification/feedback';
mkdirSync(output, { recursive: true });
const entry = `
  import React from 'react';
  import { createRoot } from 'react-dom/client';
  import { MemoryRouter } from 'react-router-dom';
  import { UIProvider } from '/src/lib/ui.jsx';
  import Plugins from '/src/pages/Plugins.jsx';
  import FeedbackButton from '/src/components/FeedbackButton.jsx';
  import { idbSet } from '/src/lib/idb.js';
  import '/src/styles/tokens.css';
  import '/src/styles/base.css';
  import '/src/styles/app.css';
  import '/src/styles/accounts.css';
  import '/src/styles/light.css';
  import '/src/styles/mobile.css';
  import '/src/styles/cards.css';
  await idbSet('kv', 'comic:defaults', 999);
  await idbSet('kv', 'legado:defaults:1', 999);
  createRoot(document.getElementById('root')).render(<MemoryRouter><UIProvider>
    <Plugins />
    <div onClick={() => window.leaks++}><FeedbackButton category="漫画源" label="反馈问题" /></div>
  </UIProvider></MemoryRouter>);
`;
const server = await createServer({
  cacheDir: 'node_modules/.vite-feedback-check',
  server: { host: '127.0.0.1', port: 0, hmr: false },
  plugins: [{ name: 'feedback-fixture', resolveId(id) { if (id === '/feedback.fixture.jsx') return id; },
    load(id) { if (id === '/feedback.fixture.jsx') return entry; } }],
});

async function checkAppearance(page, os) {
  const group = page.getByRole('radiogroup', { name: '外观' });
  const radio = name => group.getByRole('radio', { name });
  const check = async (name, preference, scheme, keyboard = false) => {
    await page.waitForFunction(([p, s]) => localStorage.getItem('librarium.theme') === p &&
      document.documentElement.dataset.theme === s, [preference, scheme]);
    assert.equal(await group.locator('[aria-checked="true"]').count(), 1);
    assert.equal(await group.locator('[tabindex="0"]').count(), 1);
    assert.ok(await radio(name).isChecked());
    assert.equal(await radio(name).getAttribute('tabindex'), '0');
    if (keyboard) assert.ok(await radio(name).evaluate(b => b === document.activeElement));
  };
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
  await page.evaluate(() => document.documentElement.style.removeProperty('--visual-height'));
  await group.scrollIntoViewIfNeeded();
  const webgl = await group.evaluate(root => {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    // GlassLens 的 drawn 回调只在原版引擎把 WebGL 的结果复制到 2D 画布以后设置这个属性。
    // 在回调所在帧取样。停稳时画布会被清空，改回静态选中项。
    window.lensFrames = 0;
    new MutationObserver(() => {
      if (!root.hasAttribute('data-glass-moving')) return;
      const c = root.querySelector('canvas');
      const pixels = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      if (pixels.some((value, i) => i % 4 === 3 && value > 0)) window.lensFrames++;
    }).observe(root, { attributeFilter: ['data-glass-moving'] });
    return !!gl;
  });
  const flat = () => page.waitForFunction(() => {
    const group = document.querySelector('.appearance-control');
    const current = group.querySelector('[aria-checked="true"] [data-glass-highlight]');
    return !group.hasAttribute('data-glass-moving') && current?.clientWidth > 0 && getComputedStyle(current).opacity === '1';
  });
  if (webgl) await page.waitForFunction(() => document.querySelector('.appearance-control').style.touchAction === 'pan-y');
  await radio('深色').click();
  await check('深色', 'dark', 'dark');
  if (webgl) await page.waitForFunction(() => window.lensFrames > 0);
  await flat();
  await radio('深色').press('ArrowRight');
  await check('跟随系统', 'system', 'light', true);
  await page.emulateMedia({ colorScheme: 'dark' });
  await check('跟随系统', 'system', 'dark');
  await page.keyboard.press('ArrowRight');
  await check('浅色', 'light', 'light', true);
  await page.keyboard.press('End');
  await check('跟随系统', 'system', 'dark', true);
  await page.keyboard.press('Home');
  await check('浅色', 'light', 'light', true);
  const frames = await page.evaluate(() => window.lensFrames);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => !document.querySelector('.appearance-control').style.touchAction);
  await radio('深色').click();
  await check('深色', 'dark', 'dark');
  await flat();
  await page.evaluate(() => document.documentElement.classList.add('a11y-solid'));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await radio('浅色').click();
  await check('浅色', 'light', 'light');
  await flat();
  assert.equal(await page.evaluate(() => window.lensFrames), frames);
  await page.evaluate(() => document.documentElement.classList.remove('a11y-solid'));
  if (webgl) {
    await page.waitForFunction(() => document.querySelector('.appearance-control').style.touchAction === 'pan-y');
    await radio('深色').click();
    await check('深色', 'dark', 'dark');
    await page.waitForFunction(n => window.lensFrames > n, frames);
    await flat();
  }
  console.log(os, '外观切换、键盘、辅助功能通过', webgl ? 'GlassLens 动态画面和恢复通过' : '无 WebGL2，使用静态选中项');
}

let browser;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined) });
  for (const [os, width, height, theme] of [['desktop', 1180, 800, 'light'], ['android', 320, 568, 'dark'], ['ios', 393, 852, 'light']]) {
    const errors = [], mobile = os !== 'desktop';
    const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile });
    page.setDefaultTimeout(12000);
    page.on('response', r => { if (r.status() >= 400) console.error(r.status(), r.url()); });
    page.on('pageerror', err => errors.push(err.message));
    await page.context().route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.hostname === 'fonts.loli.net') return route.fulfill({ contentType: 'text/css', body: '' });
      if (url.origin !== origin) { errors.push(url.href); return route.abort(); }
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html',
        body: '<!doctype html><html class="' + (mobile ? 'ui-mobile' : '') + '" data-theme="' + theme +
          '"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/feedback.fixture.jsx"></script>' });
      return route.continue();
    });
    await page.addInitScript(os => {
      window.urls = []; window.leaks = 0;
      window.open = url => window.urls.push(url);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text; } } });
      if (os === 'desktop') {
        window.__TAURI_INTERNALS__ = { metadata: { currentWindow: { label: 'fixture' } }, invoke: async () => {} };
        return;
      }
      if (os === 'ios') HTMLDialogElement.prototype.showModal = undefined;
      window.Capacitor = {
        isNativePlatform: () => true, getPlatform: () => os, platform: os,
        PluginHeaders: [{ name: 'EbookNative', methods: [{ name: 'openExternal', rtype: 'promise' }] },
          { name: 'App', methods: [{ name: 'addListener', rtype: 'callback' }] }],
        nativePromise: async (_, method, options) => { if (method === 'openExternal') window.urls.push(options.url); },
        nativeCallback: (_, method, opts, handler) => { if (opts.eventName === 'backButton') window.androidBack = handler; return 'fixture'; },
      };
    }, os);
    try {
      await page.goto(origin);
      const button = name => page.getByRole('button', { name, exact: true });
      const dialog = page.getByRole('dialog', { name: '意见反馈' });
      await button('意见反馈').click();
      await dialog.waitFor();
      await page.screenshot({ path: output + '/' + os + '.png', animations: 'disabled' });
      assert.ok(await dialog.locator('form').evaluate(f => f.scrollWidth <= f.clientWidth));
      const submit = button('前往 GitHub'), field = dialog.getByRole('textbox', { name: '反馈内容' });
      assert.ok(await submit.isDisabled());
      await dialog.getByRole('radio', { name: '界面' }).check();
      const notes = '反馈 & #1 ? = %\n下一行';
      await field.fill(notes);
      if (mobile) {
        await page.evaluate(() => document.documentElement.style.setProperty('--visual-height', '300px'));
        assert.ok(await dialog.locator('form').evaluate(f => f.clientHeight < 300 && f.clientHeight < f.scrollHeight));
      }
      await button('复制').click();
      assert.deepEqual(await page.evaluate(() => urls), []);
      assert.equal(await page.evaluate(() => copied), '[界面] 反馈 & #1 ? = %\n\n' + notes);
      await submit.click();
      await page.waitForFunction(() => window.urls.length === 1);
      const u = new URL(await page.evaluate(() => urls[0]));
      assert.equal(u.origin + u.pathname, 'https://github.com/shihshdh/ebook/issues/new');
      assert.equal(u.searchParams.get('body'), notes);
      assert.equal(u.searchParams.get('title'), '[界面] 反馈 & #1 ? = %');
      await dialog.getByRole('switch').click();
      await submit.click();
      await page.waitForFunction(() => window.urls.length === 2);
      const withVersion = new URL(await page.evaluate(() => urls[1])).searchParams.get('body');
      assert.match(withVersion, /EBOOK [\d.]+ · (iOS|Android|Windows)$/);
      await field.fill('反馈'.repeat(350));
      await button('复制正文').click();
      assert.equal(await page.evaluate(() => copied), '反馈'.repeat(350) + withVersion.slice(notes.length));
      await submit.click();
      await page.waitForFunction(() => window.urls.length === 3);
      assert.ok(!new URL(await page.evaluate(() => urls[2])).searchParams.has('body'));
      if (os === 'android') await page.evaluate(() => androidBack());
      else await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      assert.equal(await page.locator('#root').getAttribute('aria-hidden'), null);
      assert.equal(await page.evaluate(() => document.activeElement.textContent), '意见反馈');
      await button('反馈问题').click();
      assert.ok(await dialog.getByRole('radio', { name: '漫画源' }).isChecked());
      await page.evaluate(() => {
        navigator.clipboard.writeText = async () => { throw Error('blocked'); };
        window.addEventListener('keydown', () => window.leaks++);
      });
      await field.fill('章节打不开');
      await button('复制').click();
      assert.equal(await page.getByLabel('手动复制').inputValue(), '[漫画源] 章节打不开\n\n章节打不开');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      assert.equal(await page.evaluate(() => leaks), 0);
      await checkAppearance(page, os);
      assert.deepEqual(errors, []);
      console.log(os, '反馈表单、草稿、复制和关闭通过');
    } catch (error) { console.error(os, errors); throw error; }
    finally { await page.close(); }
  }
} finally {
  try { await browser?.close(); } finally { await server.close(); }
}
