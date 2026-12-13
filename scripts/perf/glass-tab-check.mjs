// Offline navigation regression. Real route links, local covers, no app boot.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const bundled = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || (existsSync(bundled) ? bundled : 'playwright'));
const useWebKit = process.env.GLASS_ENGINE === 'webkit';
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const out = process.env.GLASS_TAB_OUT || 'release/verification/glass-tabs';
const demo = process.env.GLASS_DEMO === '1';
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
  const tabs = ['home','explore','shelf','plugin'].map((icon, i) => ({
    icon, label: ['首页','探索','书架','插件'][i], to: ['/','/explore','/shelf','/plugins'][i],
  }));
  const root = createRoot(document.getElementById('root'));
  window.renderDock = rss => root.render(
    <MemoryRouter><Tabs tabs={rss ? [...tabs.slice(0,3), {to:'/rss',icon:'rss',label:'订阅'}, tabs[3]] : tabs}
      searchTab={{to:'/search',label:'搜索'}} /></MemoryRouter>
  );
  window.renderDock(false);
`;

const server = await createServer({
  cacheDir: 'node_modules/.vite-glass-tab-check',
  server: { host: '127.0.0.1', port: 0, hmr: false },
  plugins: [{ name: 'glass-tabs-fixture', resolveId(id) { if (id === '/tabs.fixture.jsx') return id; },
    load(id) { if (id === '/tabs.fixture.jsx') return entry; } }]
});
let browser;
async function checkTabs() {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = useWebKit ? await webkit.launch({headless:true}) :
    await chromium.launch({ headless: true, args: ['--enable-unsafe-swiftshader'], executablePath: process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined) });
  const viewport = { width: 402, height: demo ? 134 : 260 };
  const page = await browser.newPage({ viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
    recordVideo: demo ? {dir:out, size:viewport} : undefined });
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
  const settled = async () => page.waitForSelector('.lg-tabbar:not([data-lifted]):not([data-glass-moving])', { timeout: 3500 });
  const first = await pos(links.first()), last = await pos(links.last()), middle = await pos(links.nth(2));
  if (demo) {
    // Real-time browser recording of the running component. No time scaling.
    const play = async () => {
      await page.mouse.move(...first);
      await page.mouse.down();
      await page.waitForTimeout(650);
      for (const [end, duration] of [[last,1450],[middle,680],[first,980],[middle,660]]) {
        const start = performance.now();
        const from = await page.evaluate(()=>window.pointerX) || first[0];
        let t = 0;
        do {
          t = Math.min(1,(performance.now()-start)/duration);
          await page.mouse.move(from+(end[0]-from)*t, end[1]+3*Math.sin(t*Math.PI));
        } while (t<1);
        await page.waitForTimeout(230);
      }
      await page.mouse.up();
      await settled();
    };
    await page.evaluate(()=>addEventListener('pointermove',e=>{window.pointerX=e.clientX;}));
    await page.waitForTimeout(300);
    await play();
    await page.evaluate(()=>document.documentElement.dataset.theme='dark');
    await page.waitForTimeout(600);
    await play();
    await page.waitForTimeout(400);
    const video = page.video();
    await page.close();
    await video.saveAs(join(out,'dock.webm'));
    await video.delete();
    assert.deepEqual(errors, []);
    console.log('Browser recording saved');
    return;
  }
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
    return !pendingFrames.size && window.quietSamples >= 2;
  }, null, { polling: 160, timeout: 8000 });
  await page.evaluate(() => { framesWhileHeld = 0; });
  await page.waitForTimeout(130);
  const idle = await page.evaluate(() => framesWhileHeld);
  const offsets = [], opticalOffsets = [];
  const optical = await nav.evaluate(el=>el.hasAttribute('data-glass-moving'));
  if (!useWebKit) assert(optical, 'WebGL lens did not draw');
  const silhouette = () => nav.evaluate(el => {
    if (!el.hasAttribute('data-glass-moving')) {
      const {x,width,height} = el.querySelector('.lg-lens').getBoundingClientRect();
      return {center:x+width/2, width, height};
    }
    const canvas = el.querySelector('canvas');
    const { width, height } = canvas, r = canvas.getBoundingClientRect();
    const raw = canvas.getContext('2d').getImageData(0,0,width,height).data;
    let left = width, right = -1, top = height, bottom = -1;
    // The edge is translucent, unlike the opaque text in the centre.
    for (let i=3; i<raw.length; i+=4) if (raw[i] >= 90) {
      const x = ((i-3)/4)%width;
      left = Math.min(x,left); right = Math.max(x,right);
      const y = Math.floor(i/4/width);
      top = Math.min(top,y); bottom = Math.max(bottom,y);
    }
    if (right < 0) throw new Error('Empty glass canvas');
    return {center:r.left + (left + right + 1) * r.width / (2*width),
      width:(right-left+1)*r.width/width, height:(bottom-top+1)*r.height/height};
  });
  const still = await silhouette();
  console.log({optical, still});
  assert(still.width / still.height > 1.16 && still.width / still.height < 1.31);
  assert(still.height > (await nav.boundingBox()).height + 8);
  await page.screenshot({path:out+'/hold.png'});
  // WebKit may deliver integer CSS pixels for fractional Playwright coordinates.
  await page.evaluate(()=>addEventListener('pointermove',e=>{ window.sampleX=e.clientX; },true));
  for (const target of [last, first, middle]) {
    await page.mouse.move(...target);
    await frame();
    const pointer = await page.evaluate(()=>window.sampleX);
    assert(Math.abs(pointer-target[0]) < 1.1);
    const [x] = await pos(nav.locator('.lg-lens'));
    opticalOffsets.push(Math.round(((await silhouette()).center - pointer) * 10) / 10);
    offsets.push(Math.round((x - pointer) * 10) / 10);
  }
  console.log({ idle, offsets, opticalOffsets });
  assert(opticalOffsets.every(n => Math.abs(n) < 2));
  assert.equal(idle, 0);
  assert(offsets.every(n => Math.abs(n) < 1));
  // Freeze only the next animation frame after the physical pointer event,
  // so the screenshot samples the rendered motion, not the relaxed lens.
  await page.mouse.move(...first);
  await page.waitForTimeout(520);
  await page.evaluate(() => {
    const schedule = window.requestAnimationFrame;
    const queue = [];
    window.requestAnimationFrame = fn => {
      if (!window.paused) return schedule(fn);
      queue.push(fn);
      return -1;
    };
    window.resumeFrames = () => {
      window.requestAnimationFrame = schedule;
      queue.forEach(fn=>schedule(fn));
    };
    addEventListener('pointermove', () => schedule(()=>{window.paused=true;}), {once:true});
  });
  const crossing = [(middle[0]+first[0]*3)/4, middle[1]];
  await page.mouse.move(...crossing);
  await page.waitForFunction(()=>window.paused,null,{polling:25});
  const moving = await silhouette();
  console.log({moving});
  assert(Math.abs(moving.center-crossing[0]) < 2);
  assert(moving.width > still.width+2 && moving.height < still.height);
  await page.screenshot({ path: out + '/drag.png' });
  await page.evaluate(()=>window.resumeFrames());
  await page.mouse.move(...middle);
  await page.waitForFunction(()=>!pendingFrames.size,null,{polling:60,timeout:5000});
  const round = await silhouette();
  assert(Math.abs(round.width-still.width)<1 && Math.abs(round.height-still.height)<1);
  await page.mouse.up();
  await settled();
  assert.equal(await nav.locator('a.active').getAttribute('href'), '/shelf');
  assert(Math.abs((await pos(nav.locator('.lg-pill')))[0] - middle[0]) < 1);
  await page.mouse.move(...middle);
  await page.mouse.down();
  await page.mouse.move(...first);
  await nav.dispatchEvent('pointercancel', { pointerId: 1, pointerType: 'mouse', isPrimary: true });
  await page.mouse.up();
  await settled();
  assert.equal(await nav.locator('a.active').getAttribute('href'), '/shelf');
  await page.mouse.move(...first);
  await page.mouse.down();
  await page.mouse.move(first[0]+2,first[1]-22);
  await page.mouse.up();
  await settled();
  assert.equal(await nav.locator('a.active').getAttribute('href'), '/shelf');
  await links.last().focus();
  await page.keyboard.press('Enter');
  await settled();
  assert.equal(await nav.locator('a.active').getAttribute('href'), '/search');
  await page.evaluate(() => document.documentElement.dataset.theme = 'dark');
  await page.waitForTimeout(320);
  await page.evaluate(()=>document.activeElement.blur());
  await page.screenshot({ path: out + '/dark.png' });
  if (!useWebKit) {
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
  }
  // Stationary pressure changes are pointer moves with identical coordinates.
  const pen = (type, pressure) => links.nth(2).dispatchEvent(type, {
    pointerId:79, pointerType:'pen', button:0, isPrimary:true, pressure, clientX:middle[0], clientY:middle[1],
  });
  const quiet = () => page.waitForFunction(()=>!pendingFrames.size,null,{polling:100,timeout:7000});
  await pen('pointerdown',.12);
  await nav.locator('.lg-lens').waitFor();
  await quiet();
  const lightPress = await silhouette();
  await page.screenshot({path:out+'/soft.png'});
  await pen('pointermove',.92);
  await quiet();
  const firmPress = await silhouette();
  await page.screenshot({path:out+'/firm.png'});
  console.log({lightPress,firmPress});
  assert(firmPress.width > lightPress.width+5 && firmPress.height > lightPress.height+4);
  await pen('pointermove',.12);
  await quiet();
  assert(Math.abs((await silhouette()).width-lightPress.width)<1);
  await pen('pointercancel',0);
  await settled();
  const finger = (type, width) => links.nth(2).dispatchEvent(type, {
    pointerId:81, pointerType:'touch', button:0, isPrimary:true, pressure:.5,
    width, height:width, clientX:middle[0], clientY:middle[1],
  });
  await finger('pointerdown',12);
  await nav.locator('.lg-lens').waitFor();
  await quiet();
  const smallContact = await silhouette();
  await finger('pointermove',19);
  await quiet();
  const largeContact = await silhouette();
  console.log({smallContact,largeContact});
  assert(largeContact.width > smallContact.width + 2);
  await finger('pointercancel',12);
  await settled();
  await page.mouse.move(...middle);
  await page.mouse.down();
  await page.mouse.move(...first);
  await page.setViewportSize({width:320,height:568});
  await settled();
  await page.mouse.up();
  await page.evaluate(()=>window.renderDock(true));
  await links.nth(5).waitFor();
  assert.equal(await links.count(),6);
  assert((await links.first().boundingBox()).width >= 44);
  assert.equal(await links.last().getAttribute('href'),'/search');
  await page.setViewportSize({width:402,height:260});
  await page.evaluate(()=>window.renderDock(false));
  await links.nth(5).waitFor({state:'detached'});
  await frame();
  await page.evaluate(() => document.documentElement.classList.add('a11y-solid'));
  assert.equal(await nav.evaluate(el=>getComputedStyle(el).backdropFilter), 'none');
  await page.mouse.move(...first);
  await page.mouse.down();
  await page.waitForTimeout(500);
  await page.mouse.move(...middle);
  assert(!await nav.evaluate(el=>el.hasAttribute('data-glass-moving')));
  const backup = await silhouette();
  assert(backup.width > backup.height + 2);
  await page.mouse.up();
  await settled();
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
  await links.last().tap();
  await page.waitForSelector('.lg-tab.active[href="/search"]');
  assert.deepEqual(errors, []);
  console.log('Glass tab interactions passed');
}
try {
  await checkTabs();
} finally {
  try { await browser?.close(); } finally { await server.close(); }
}
