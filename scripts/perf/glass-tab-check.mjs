// Offline navigation regression. Real route links, local covers, no app boot.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const bundled = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || (existsSync(bundled) ? bundled : 'playwright'));
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const out = 'release/verification/glass-tabs';
mkdirSync(out, { recursive: true });
const entry = `
  import React from 'react';
  import { createRoot } from 'react-dom/client';
  import { MemoryRouter } from 'react-router-dom';
  import '/src/styles/tokens.css';
  import '/src/styles/base.css';
  import '/src/styles/mobile.css';
  import '/src/styles/cards.css';
  import Tabs from '/src/components/GlassTabBar.jsx';
  const tabs = ['home','explore','shelf','rss','plugin'].map((icon, i) => ({
    icon, label: ['首页','探索','书架','订阅','插件'][i], to: ['/','/explore','/shelf','/rss','/plugins'][i],
  }));
  createRoot(document.getElementById('root')).render(
    <MemoryRouter><Tabs tabs={tabs} searchTab={{to:'/search',label:'搜索'}} /></MemoryRouter>
  );
`;

const server = await createServer({
  cacheDir: 'node_modules/.vite-glass-tab-check',
  server: { host: '127.0.0.1', port: 0, hmr: false },
  plugins: [{ name: 'glass-tabs-fixture', resolveId(id) { if (id === '/tabs.fixture.jsx') return id; },
    load(id) { if (id === '/tabs.fixture.jsx') return entry; } }]
});
let browser;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({ headless: true, args: ['--enable-unsafe-swiftshader'], executablePath: process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined) });
  const page = await browser.newPage({ viewport: { width: 402, height: 260 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname !== '/') return route.continue();
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <html class="ui-mobile" data-theme="light" style="--native-safe-bottom:34px"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>
      <div style="display:flex">${[1779,3027,2353].map(id=>'<img src="/covers/featured/'+id+'.webp" width="33%" height="280" style="object-fit:cover;flex:1;min-width:0">').join('')}</div>
      <script type="module" src="/tabs.fixture.jsx"></script></html>` });
  });
  await page.goto(origin);
  const nav = page.locator('.lg-tabbar');
  await page.waitForSelector('.lg-tabbar[style]');
  const links = nav.locator('a');
  const pos = async el => {
    const b = await el.boundingBox();
    return [b.x + b.width / 2, b.y + b.height / 2];
  };
  const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  const settled = async () => page.waitForSelector('.lg-tabbar:not([data-lifted])', { timeout: 1800 });
  const first = await pos(links.first()), last = await pos(links.last()), middle = await pos(links.nth(2));
  await page.screenshot({ path: out + '/light.png' });
  await page.evaluate(() => {
    const schedule = requestAnimationFrame;
    window.framesWhileHeld = 0;
    const cancel = cancelAnimationFrame;
    const pending = window.pendingFrames = new Set();
    window.requestAnimationFrame = fn => {
      framesWhileHeld++;
      const id = schedule(now => { pending.delete(id); fn(now); });
      pending.add(id);
      return id;
    };
    window.cancelAnimationFrame = id => { pending.delete(id); cancel(id); };
  });
  await page.mouse.move(...first);
  await page.mouse.down();
  // 弱 GPU 上每帧积分步长有上限，记录最后一次调度后再看空转。
  await page.waitForSelector('.lg-tabbar[data-lifted] .lg-lens');
  await page.waitForFunction(() => {
    const same = window.previousFrames === framesWhileHeld;
    window.quietSamples = same ? window.quietSamples + 1 : 0;
    window.previousFrames = framesWhileHeld;
    return !pendingFrames.size && window.quietSamples >= 2 && !!document.querySelector('.lg-tabbar[data-glass-moving]');
  }, null, { polling: 160, timeout: 8000 });
  await page.evaluate(() => { framesWhileHeld = 0; });
  await page.waitForTimeout(130);
  const idle = await page.evaluate(() => framesWhileHeld);
  const offsets = [], opticalOffsets = [];
  const opticalX = () => nav.locator('canvas').evaluate(canvas => {
    const { width, height } = canvas, r = canvas.getBoundingClientRect();
    const raw = canvas.getContext('2d').getImageData(0,0,width,height).data;
    let left = width, right = -1;
    for (let i=3; i<raw.length; i+=4) if (raw[i] >= 180) {
      const x = ((i-3)/4)%width;
      left = Math.min(x,left); right = Math.max(x,right);
    }
    if (right < 0) throw new Error('Empty glass canvas');
    return r.left + (left + right + 1) * r.width / (2*width);
  });
  for (const target of [last, first, middle]) {
    await page.mouse.move(...target);
    await frame();
    const [x] = await pos(nav.locator('.lg-lens'));
    opticalOffsets.push(Math.round((await opticalX() - target[0]) * 10) / 10);
    offsets.push(Math.round((x - target[0]) * 10) / 10);
  }
  console.log({ idle, offsets, opticalOffsets });
  assert(opticalOffsets.every(n => Math.abs(n) < 2));
  assert.equal(idle, 0);
  assert(offsets.every(n => Math.abs(n) < 1));
  await page.screenshot({ path: out + '/drag.png' });
  await page.mouse.up();
  await settled();
  assert.equal(await nav.locator('a.active').getAttribute('href'), '/shelf');
  assert(Math.abs((await pos(nav.locator('.lg-pill')))[0] - middle[0]) < 1);
  await page.mouse.move(...middle);
  await page.mouse.down();
  await page.mouse.move(...first);
  await nav.dispatchEvent('pointercancel', { pointerId: 1, pointerType: 'mouse', isPrimary: true });
  await page.mouse.up();
  await links.last().focus();
  await page.keyboard.press('Enter');
  await settled();
  assert.equal(await nav.locator('a.active').getAttribute('href'), '/plugins');
  await page.evaluate(() => document.documentElement.dataset.theme = 'dark');
  await page.waitForTimeout(320);
  await page.screenshot({ path: out + '/dark.png' });
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, [x, y] = []) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: x == null ? [] : [{ x, y, id: 1 }],
  });
  await touch('touchStart', last);
  await touch('touchMove', first);
  await touch('touchMove', middle);
  await frame();
  assert(Math.abs((await pos(nav.locator('.lg-lens')))[0] - middle[0]) < 1);
  await page.waitForTimeout(340);
  await page.screenshot({ path: out + '/dark-touch.png' });
  await touch('touchEnd');
  await settled();
  assert.equal(await nav.locator('a.active').getAttribute('href'), '/shelf');
  assert.equal(await nav.locator('.lg-lens').isVisible(), false);
  await cdp.detach();
  await page.evaluate(() => document.documentElement.classList.add('a11y-solid'));
  assert.equal(await nav.evaluate(el=>getComputedStyle(el).backdropFilter), 'none');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.touchscreen.tap(...first);
  assert.equal(await nav.getAttribute('data-lifted'), null);
  assert.equal(await nav.locator('a.active').getAttribute('href'), '/');
  for (const width of [320, 844]) {
    await page.setViewportSize({ width, height: 360 });
    await frame();
    const bounds = await page.locator('.lg-dock').boundingBox();
    assert(bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y + bounds.height <= 360);
    assert((await links.first().boundingBox()).width >= 44);
  }
  await page.locator('.lg-search').tap();
  await page.waitForSelector('.lg-search.is-on');
  assert.deepEqual(errors, []);
  console.log('Glass tab interactions passed');
} finally {
  try { await browser?.close(); } finally { await server.close(); }
}
