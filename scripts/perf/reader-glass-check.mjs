// Local UI-only fixture with the production reader and pointer handlers.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const bundled = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || (existsSync(bundled) ? bundled : 'playwright'));
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const out = 'release/verification/reader-glass';
mkdirSync(out, { recursive: true });

const entry = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import '/src/styles/tokens.css';
import '/src/styles/base.css';
import '/src/styles/light.css';
import '/src/styles/mobile.css';
import '/src/styles/cards.css';
import '/src/lib/press.js';
import Reader from '/src/pages/ComicReader.jsx';
localStorage.setItem('librarium.comic.reader', JSON.stringify({ mode: 'page' }));
createRoot(document.getElementById('root')).render(
  <MemoryRouter initialEntries={['/read/comic/reader.fixture/book/0']}>
    <Routes><Route path="/read/comic/:sourceId/:comicId/:index" element={<Reader/>}/></Routes>
  </MemoryRouter>
);`;
const fixture = `
export const useComicSources = () => [];
export const comicDetails = async () => ({title: '测试漫画', chapters: Array.from({length:40}, (_,i) => ({id:i,title:'第'+(i+1)+'话'}))});
export const chaptersOf = d => d.chapters;
export const chapterImages = async () => Array(20).fill('/covers/featured/1779.webp');
let resume;
const slow = new Promise(resolve => resume = resolve);
window.resumePage = resume;
export const chapterPageLoader = () => async i => {
  if (i === 3) await slow;
  return location.origin + '/covers/featured/' + (i % 2 ? '2214' : '1779') + '.webp?page=' + i;
};
export function saveProgress() {}
export function prefetchChapter() {}
export async function getProgress() {}
export async function ensureComicShelf() {}
export async function persistComicProgress() {}
export function comicShelfProgress() {}
export function readPath() {}
`;
const server = await createServer({
  cacheDir: 'node_modules/.vite-reader-glass',
  optimizeDeps: { entries: ['src/reader/chrome.jsx'], include: ['react', 'react-dom/client', 'react-router-dom'] },
  server: { host: '127.0.0.1', port: 5227, hmr: false },
  plugins: [{ name: 'reader-glass', enforce: 'pre',
    resolveId(id, from) {
      if (id === '/glass.fixture.jsx') return id;
      if (from?.endsWith('/pages/ComicReader.jsx') && /comic\/(library|sources|shelf)\.js$/.test(id)) return '/reader.fixture.js';
    },
    load(id) {
      if (id === '/glass.fixture.jsx') return entry;
      if (id === '/reader.fixture.js') return fixture;
    },
  }],
});
let browser;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined) });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' });
  const errors = [];
  page.on('pageerror', e => { errors.push(e.message); console.error(e); });
  page.setDefaultTimeout(15000);
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'fonts.loli.net') return route.fulfill({ contentType: 'text/css', body: '' });
    if (url.origin !== origin) { errors.push(url.href); return route.abort(); }
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body:
      '<!doctype html><html class="ui-mobile" data-theme="light" style="--native-safe-top:54px;--native-safe-bottom:34px"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div><script type="module" src="/glass.fixture.jsx"></script></body></html>' });
    return route.continue();
  });
  await page.goto(origin);
  await page.locator('.cr-frame.is-visible img').first().waitFor();
  const dock = page.locator('.rd-dock');
  const tabs = dock.getByRole('tab');
  const lens = dock.locator('.liquid-tabs-thumb');
  const session = await page.context().newCDPSession(page);
  const touch = (type, x, y) => session.send('Input.dispatchTouchEvent', {
    type: 'touch' + type, touchPoints: x == null ? [] : [{ x, y, id: 1 }],
  });
  const center = async item => { const r = await item.boundingBox(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
  const selected = i => tabs.nth(i).evaluate(el => el.getAttribute('aria-selected') === 'true');
  const painted = i => page.locator('.cr-frame.is-visible img[data-image="' + i + '"]').waitFor();
  const ready = i => page.waitForFunction(i => document.querySelector('.cr-frame img[data-image="' + i + '"]')?.naturalWidth > 0, i);
  const offsets = () => page.evaluate(() => {
    const stage = document.querySelector('.cr-stage');
    return Object.fromEntries([...stage.querySelectorAll('.cr-frame')].filter(frame =>
      getComputedStyle(frame).visibility === 'visible').map(frame =>
      [frame.firstElementChild.dataset.image, Math.round(frame.getBoundingClientRect().left - stage.getBoundingClientRect().left)]));
  });
  const swipe = async (start, end) => {
    await touch('Start', start, 300);
    await touch('Move', end, 300);
    await page.waitForTimeout(50);
  };
  await ready(1);
  await page.evaluate(() => {
    window.turnFrames = [];
    function sample() {
      const stage = document.querySelector('.cr-stage');
      const frames = [...stage.querySelectorAll('.cr-frame')].filter(frame =>
        getComputedStyle(frame).visibility === 'visible' && frame.firstElementChild.naturalWidth > 0);
      const { left, right } = stage.getBoundingClientRect();
      let edge = left;
      for (const r of frames.map(f => f.getBoundingClientRect()).sort((a,b) => a.left - b.left)) {
        if (r.left <= edge + 1) edge = Math.max(edge, r.right);
      }
      window.turnFrames.push(right - edge);
      window.sampleTurn = requestAnimationFrame(sample);
    }
    sample();
  });
  await swipe(302, 172);
  assert.deepEqual(await offsets(), { 0: -130, 1: 260 }, 'drag follows the finger');
  await page.screenshot({ path: out + '/turn.png' });
  await touch('End');
  await painted(1);
  await ready(2);
  await swipe(302, 172);
  await touch('End');
  await painted(2);
  await swipe(302, 172);
  assert.deepEqual(await offsets(), { 2: 0 }, 'waiting on a page must not expose a blank area');
  await touch('End');
  assert.deepEqual(await offsets(), { 2: 0 });
  await page.evaluate(() => window.resumePage());
  await painted(3);
  await swipe(84, 204);
  assert.deepEqual(await offsets(), { 2: -270, 3: 120 });
  await touch('Cancel');
  await page.waitForTimeout(420);
  assert.deepEqual(await offsets(), { 3: 0 });
  await swipe(84, 204);
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [
    { x: 204, y: 300, id: 1 }, { x: 220, y: 380, id: 2 },
  ] });
  await touch('End');
  await page.waitForTimeout(420);
  assert.deepEqual(await offsets(), { 3: 0 }, 'multi-touch cancels a swipe');
  await swipe(84, 204);
  await touch('End');
  await painted(2);
  await page.touchscreen.tap(326, 300);
  await painted(3);
  await ready(4);
  await swipe(172, 96);
  await touch('Move', 251, 300);
  await page.waitForTimeout(50);
  assert.deepEqual(await offsets(), { 2: -311, 3: 79 }, 'reversal must hide the previous neighbor');
  await touch('Move', 174, 300);
  await touch('End');
  await page.waitForTimeout(420);
  assert.deepEqual(await offsets(), { 3: 0 }, 'short drag settles without advancing');
  const sampled = await page.evaluate(() => {
    cancelAnimationFrame(window.sampleTurn);
    return { frames: turnFrames.length, gaps: turnFrames.filter(gap => gap > 1).length };
  });
  assert(sampled.frames > 0);
  assert.equal(sampled.gaps, 0);
  console.log('Page coverage', sampled);
  console.log('Page turn: follow, consecutive turns, slow image, cancellation, multi-touch, reverse, tap passed');
  await tabs.first().tap();
  await page.locator('.panel-toc').waitFor();
  await page.waitForTimeout(550);
  const first = await center(tabs.first()), mode = await center(tabs.nth(3));
  await touch('Start', first.x, first.y);
  await touch('Move', mode.x, first.y);
  await page.waitForTimeout(250);
  const centerX = await dock.evaluate(el => {
    const root = el.querySelector('.liquid-tabs');
    if (!root.hasAttribute('data-glass-moving')) {
      const rect = root.querySelector('.liquid-tabs-thumb').getBoundingClientRect();
      return rect.left + rect.width / 2;
    }
    const canvas = root.querySelector('canvas'), rect = canvas.getBoundingClientRect();
    const { data, width } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    let left = width, right = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 24) continue;
      const x = (i / 4) % width;
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
    return right > left ? rect.left + (right + left) * rect.width / width / 2 : null;
  });
  assert(Math.abs(centerX - mode.x) < 3, `lens should track a drag at ${mode.x}, got ${centerX}`);
  assert(await selected(0), 'release commits the change');
  await page.screenshot({ path: out + '/drag.png' });
  await touch('End');
  await page.locator('.panel-mode').waitFor();
  assert(await selected(3));
  await page.waitForTimeout(550);
  await page.screenshot({ path: out + '/mode.png' });
  await page.locator('.rd-settings').getByText('从右往左').tap();
  await tabs.nth(3).tap();
  await swipe(84, 204);
  assert.deepEqual(await offsets(), { 3: 120, 4: -270 }, 'RTL drag');
  await touch('End');
  await painted(4);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await swipe(302, 172);
  assert.deepEqual(await offsets(), { 4: 0 }, 'reduced motion keeps the page still');
  await touch('End');
  await painted(3);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForTimeout(400);
  await tabs.nth(3).tap();
  await page.locator('.panel-mode').waitFor();
  await page.waitForTimeout(200);
  assert(await selected(3), 'touch should not toggle twice after a swipe');
  await touch('Start', mode.x, first.y);
  await touch('Move', first.x, first.y);
  await touch('Cancel');
  assert(await selected(3));
  await tabs.nth(3).focus();
  await page.keyboard.press('ArrowRight');
  assert(await selected(4));
  await page.locator('.rd-papers button').nth(1).tap();
  await page.waitForSelector('.reader2[data-theme="light"]');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 568 });
  await tabs.nth(1).tap();
  await page.locator('.panel-progress').waitFor();
  assert(Math.abs((await center(lens)).x - (await center(tabs.nth(1))).x) < 1);
  assert(await tabs.evaluateAll(els => els.every(el => el.clientWidth >= 44 && el.clientHeight >= 44 && el.scrollWidth === el.clientWidth)));
  await page.screenshot({ path: out + '/progress.png' });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const slider = page.locator('.rd-slider input');
  const track = await slider.boundingBox();
  await touch('Start', track.x + 12, track.y + 22);
  await touch('Move', track.x + track.width * .82, track.y + 22);
  await page.waitForTimeout(320);
  assert(Number(await slider.inputValue()) > 10);
  await page.screenshot({ path: out + '/slider.png' });
  await touch('End');
  assert.match(await dock.evaluate(el => getComputedStyle(el).backdropFilter), /blur/);
  await page.evaluate(() => document.documentElement.classList.add('a11y-solid'));
  assert.equal(await dock.evaluate(el => getComputedStyle(el).backdropFilter), 'none');
  await tabs.nth(1).tap();
  assert.equal(await page.locator('.rd-panel').count(), 0);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--native-safe-top', '0px');
    document.documentElement.style.setProperty('--native-safe-bottom', '21px');
  });
  await tabs.nth(3).tap();
  await page.locator('.panel-mode').waitFor();
  await page.locator('.rd-settings').getByText('双页').tap();
  await page.waitForTimeout(520);
  await page.screenshot({ path: out + '/landscape.png' });
  assert.deepEqual(errors, []);
  console.log('Reader glass: touch, drag, cancel, keyboard, light/dark, reduced motion, solid, compact, landscape passed');
} finally {
  try { await browser?.close(); } finally { await server.close(); }
}
