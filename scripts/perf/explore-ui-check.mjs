// node scripts/perf/explore-ui-check.mjs — real genre switch and search, local covers only.
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const bundled = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || (existsSync(bundled) ? bundled : 'playwright'));
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const out = 'release/verification/explore-ui';
mkdirSync(out, { recursive: true });
const books = readdirSync('public/covers/featured').filter(f => f.endsWith('.webp')).slice(0, 16)
  .map((name, i) => ({ id: name, title: '书目 ' + i, source: 'local', tags: [['校园','奇幻','科幻','悬疑','恋爱'][i % 5]] }));
const entry = `
  import React, { useState } from 'react';
  import { createRoot } from 'react-dom/client';
  import { MemoryRouter } from 'react-router-dom';
  import { UIProvider } from '/src/lib/ui.jsx';
  import { loadLibrary, WORLDS, useLibrary } from '/src/lib/library.js';
  import '/src/styles/tokens.css';
  import '/src/styles/base.css';
  import '/src/styles/app.css';
  import '/src/styles/home.css';
  import '/src/styles/light.css';
  import '/src/styles/mobile.css';
  import '/src/lib/press.js';
  import WorldSwitch from '/src/effects/WorldSwitch.jsx';
  await loadLibrary();
  function Explore() {
    const { books } = useLibrary();
    const [active, change] = useState(null);
    const collage = Object.fromEntries(WORLDS.map((w, i) => [w.id, books.slice(i).concat(books.slice(0, i))]));
    return <div className="page explore"><WorldSwitch worlds={WORLDS} collage={collage} active={active}
      onChange={id => { window.settled = false; change(id); }} total={books.length}
      onSettle={() => { window.settled = true; }} /></div>;
  }
  const root = createRoot(document.getElementById('root'));
  root.render(<Explore />);
  window.search = async () => {
    const { default: Search } = await import('/src/pages/Search.jsx');
    root.render(<MemoryRouter><UIProvider><Search /></UIProvider></MemoryRouter>);
  };
`;
const mocks = {
  '/src/lib/covers.js': 'export const prioritizeVisibleCovers=()=>{}, useCover=b=>({url:"/covers/featured/"+b.id,real:true});',
  '/src/plugins/registry.js': `export const pluginById={}, enabledPlugins=()=>[{kind:'catalog',load:async()=>({books:${JSON.stringify(books)}})}];`,
  '/src/lib/legado.js': 'export const useSources=()=>[], useUsableSourceCount=()=>0, toBook=()=>{}, searchSources=()=>{throw Error("Unexpected search")};',
  '/src/comic/sources.js': 'export const comicSupported=false, useComicSources=()=>[];',
};
const server = await createServer({
  cacheDir: 'node_modules/.vite-explore-ui-check',
  server: { host: '127.0.0.1', port: randomInt(49152, 65000), hmr: false },
  plugins: [{ name: 'explore-fixture', resolveId(id) { if (id === '/explore.fixture.jsx') return id; },
    load(id) { if (id === '/explore.fixture.jsx') return entry; } }]
});
let browser;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({ headless: true, args: ['--enable-unsafe-swiftshader'],
    executablePath: process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined) });
  for (const theme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 402, height: 874 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, colorScheme: theme });
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (mocks[url.pathname]) return route.fulfill({ contentType: 'text/javascript', body: mocks[url.pathname] });
      if (url.pathname !== '/') return route.continue();
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
        <html class="ui-mobile platform-ios" data-theme="${theme}"><meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>
        <script>localStorage.setItem('librarium.theme','${theme}')</script>
        <script type="module" src="/explore.fixture.jsx"></script></html>` });
    });
    await page.goto(origin);
    const ws = page.locator('.ws'), buttons = ws.getByRole('tab');
    const selected = () => ws.locator('[aria-selected=true]').innerText();
    const settled = () => page.waitForFunction(() => window.settled);
    const capture = async name => {
      const target = name.startsWith('search') ? page.locator('.search-page') : ws;
      await target.screenshot({ scale: 'css', path: `${out}/${theme}-${name}.png` });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    };
    await ws.waitFor();
    await page.evaluate(() => Promise.all(Array.from(document.images, im => im.decode())));
    assert.equal(await selected(), '全部');
    await capture('overview');
    const session = await page.context().newCDPSession(page);
    const touch = async (type, index) => {
      const rect = index == null ? null : await buttons.nth(index).boundingBox();
      const x = rect && rect.x + rect.width / 2;
      await session.send('Input.dispatchTouchEvent', {type, touchPoints: rect ? [{x, y: rect.y + rect.height / 2, id: 1}] : []});
      return x;
    };
    await touch('touchStart', 0);
    await ws.locator('[data-held]').waitFor();
    await touch('touchMove', 5);
    const x = await touch('touchMove', 2);
    await ws.locator('[data-preview]').getByText('校园').waitFor();
    const lens = await ws.locator('.ws-thumb').boundingBox();
    assert(Math.abs(lens.x + lens.width / 2 - x) < 2);
    assert.equal(await selected(), '全部');
    await capture('drag');
    await touch('touchEnd');
    await settled();
    assert.equal(await selected(), '校园');
    assert.equal(await ws.locator('.ws-headline h2').innerText(), '校园');
    await capture('selected');
    await touch('touchStart', 2);
    await touch('touchMove', 4);
    await touch('touchCancel');
    assert.equal(await selected(), '校园');
    await buttons.last().tap();
    await settled();
    assert.equal(await selected(), '悬疑');
    await page.setViewportSize({width: 320, height: 568});
    await capture('small-selected');
    await buttons.last().tap();
    await settled();
    assert.equal(await selected(), '全部');
    await capture('small-overview');
    const sizes = await buttons.evaluateAll(items => items.map(el => [el.offsetWidth, el.offsetHeight]));
    console.log(theme, '320px tab sizes', sizes);
    assert(sizes.every(([w,h]) => w >= 44 && h >= 44));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await buttons.first().focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await selected(), '奇幻');
    await page.keyboard.press('Home');
    assert.equal(await selected(), '全部');
    await session.detach();
    await page.evaluate(() => window.search());
    await page.locator('.prism-glass .search-box').waitFor();
    await capture('search-small');
    await page.setViewportSize({width: 402, height: 874});
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.locator('.prism-glass[data-ready]').waitFor();
    await page.locator('.prism-glass .search-box[data-glass-ready]').waitFor({timeout: 12000});
    await capture('search');
    await page.evaluate(() => document.documentElement.classList.add('a11y-solid'));
    await page.locator('.prism-glass .search-box:not([data-glass-ready])').waitFor();
    assert.equal(await page.locator('.prism-glass .search-box').evaluate(el => getComputedStyle(el).backdropFilter), 'none');
    assert.deepEqual(errors, []);
    await page.close();
    console.log(theme, 'Explore interactions and search passed');
  }
} finally {
  try { await browser?.close(); } finally { await server.close(); }
}
