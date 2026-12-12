// node scripts/perf/library-glass-check.mjs — real shader, isolated from the catalog and native bridge.
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const bundled = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || (existsSync(bundled) ? bundled : 'playwright'));
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const fixture = `
  import React from 'react';
  import { createRoot } from 'react-dom/client';
  import LibraryGlass from '/src/components/LibraryGlass.jsx';
  import '/src/styles/tokens.css';
  import '/src/styles/base.css';
  import '/src/styles/app.css';
  import '/src/styles/light.css';
  import '/src/styles/mobile.css';
  const root = createRoot(document.getElementById('root'));
  window.reading = active => root.render(active ? <main /> : <LibraryGlass />);
  window.reading(false);
`;
const server = await createServer({
  cacheDir: 'node_modules/.vite-library-glass',
  server: { host: '127.0.0.1', port: randomInt(18000, 30000), hmr: false },
  plugins: [{
    name: 'library-glass-fixture',
    resolveId(id) { if (id === '/glass.fixture.jsx') return id; },
    load(id) { if (id === '/glass.fixture.jsx') return fixture; },
  }],
});

let browser;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({
    headless: true, args: ['--enable-unsafe-swiftshader'],
    executablePath: process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined),
  });
  const page = await browser.newPage({
    viewport: { width: 390, height: 680 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname !== '/') return route.continue();
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <html class="ui-mobile" data-theme="light"><meta charset="utf-8">
      <body style="height:400vh"><div id="root"></div><script type="module" src="/glass.fixture.jsx"></script>` });
  });
  // Observe real draw submissions and theme uniforms without costly GPU readbacks.
  await page.addInitScript(() => {
    window.drawCount = 0;
    for (const { prototype } of [WebGLRenderingContext, WebGL2RenderingContext]) {
      const { getUniformLocation, uniform1f, drawArrays } = prototype;
      let dark, value;
      prototype.getUniformLocation = function(program, name) {
        const location = getUniformLocation.call(this, program, name);
        if (name === 'DARK') dark = location;
        return location;
      };
      prototype.uniform1f = function(location, n) {
        if (location === dark) value = n;
        return uniform1f.call(this, location, n);
      };
      prototype.drawArrays = function(...args) {
        drawArrays.apply(this, args);
        window.drawCount++;
        window.dark = value;
      };
    }
  });
  await page.goto(origin);
  const backdrop = page.locator('.library-glass');
  const painted = backdrop.locator('canvas[data-painted]');
  const frames = () => page.evaluate(() => window.drawCount);
  await painted.waitFor();
  await page.waitForTimeout(350);
  assert.equal(await frames(), 1, 'reduced motion should render once');
  assert.equal(await page.evaluate(() => window.dark), 0);
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.waitForFunction(() => window.dark === 1);
  await page.waitForTimeout(350);
  assert.equal(await frames(), 2, 'theme should cause one repaint');
  await painted.evaluate(canvas => {
    window.loss = canvas.getContext('webgl').getExtension('WEBGL_lose_context');
    window.loss.loseContext();
  });
  await painted.waitFor({ state: 'detached' });
  await page.evaluate(() => window.loss.restoreContext());
  await painted.waitFor();
  assert.equal(await page.evaluate(() => window.dark), 1);
  assert.equal(await frames(), 3, 'recovered background should repaint once');

  async function unmount() {
    await page.evaluate(() => window.reading(true));
    await backdrop.waitFor({ state: 'detached' });
    const before = await frames();
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    await page.waitForTimeout(400);
    assert.equal(await frames(), before, 'background still drawing inside reader');
  }
  await unmount();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => window.reading(false));
  await painted.waitFor();
  await page.waitForFunction(() => window.drawCount >= 6);
  const [start, end] = await page.evaluate(async () => {
    // Scroll continuously past the debounce window, allowing one frame to drain first.
    let start;
    for (let i = 0; i < 24; i++) {
      window.scrollBy(0, 6);
      await new Promise(requestAnimationFrame);
      if (i === 3) start = window.drawCount;
    }
    return [start, window.drawCount];
  });
  assert.equal(end, start, 'background drawing during scroll');
  await page.waitForFunction(n => window.drawCount > n, end);
  await page.evaluate(() => document.documentElement.classList.add('a11y-solid'));
  await backdrop.waitFor({ state: 'hidden' });
  await painted.waitFor({ state: 'detached' });
  const paused = await frames();
  await page.waitForTimeout(350);
  assert.equal(await frames(), paused, 'hidden background still drawing');
  await page.evaluate(() => document.documentElement.classList.remove('a11y-solid'));
  await painted.waitFor({ timeout: 4000 });
  await page.waitForFunction(n => window.drawCount >= n + 4, paused, { timeout: 4000 });
  await unmount();

  await page.evaluate(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type, ...args) {
      if (type.includes('webgl')) { window.noWebGL = true; return null; }
      return getContext.call(this, type, ...args);
    };
    window.reading(false);
  });
  await backdrop.waitFor();
  await page.waitForFunction(() => window.noWebGL);
  assert.equal(await painted.count(), 0);
  assert.notEqual(await backdrop.evaluate(el => getComputedStyle(el).backgroundImage), 'none', 'no CSS fallback');
  assert.deepEqual(errors, []);
  console.log('PASS: WebGL, reduced motion, theme, scroll pause/resume, reader cleanup, CSS fallback, solid mode');
} finally {
  try { await browser?.close(); } finally { await server.close(); }
}
