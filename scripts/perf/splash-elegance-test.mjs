// node scripts/perf/splash-elegance-test.mjs — real startup and CSS, no catalog or native client.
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

// Keep index.html, main.jsx, startup.js, Splash and the production style order.
const app = `
  import React, { useState } from 'react';
  import Splash, { shouldShowSplash } from './components/Splash.jsx';
  export default function App() {
    const [show, setShow] = useState(shouldShowSplash);
    return show ? <Splash onDone={() => setShow(false)} /> : <main id="home" />;
  }
`;
const native = `
  export const platform = 'tauri', isIOS = false, mobileUI = false;
  export const win = { setBackground() {} };
  export function setSystemBars() {}
  export function watchAccessibility() {}
  export function appReady() {
    window.readyCalls++;
    return window.nativeReady;
  }
`;

const server = await createServer({
  cacheDir: 'node_modules/.vite-splash-test',
  server: { host: '127.0.0.1', port: randomInt(18000, 30000), hmr: false },
  plugins: [{
    name: 'splash-fixture',
    load(id) {
      if (id.endsWith('/src/App.jsx')) return app;
      if (id.endsWith('/src/lib/native.js')) return native;
    },
    // The browser can preconnect before Playwright intercepts an HTTP request.
    transformIndexHtml(html) { return html.replace(/<link rel="preconnect"[^>]*>/g, ''); },
  }],
});

async function check(browser, origin, mode) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 }, serviceWorkers: 'block',
    reducedMotion: mode === 'reduced' ? 'reduce' : 'no-preference',
  });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  await page.addInitScript(hidden => {
    window.readyCalls = 0;
    window.nativeReady = new Promise(resolve => { window.release = resolve; });
    Object.defineProperties(document, {
      hidden: { get: () => hidden },
      visibilityState: { get: () => hidden ? 'hidden' : 'visible' },
    });
    window.reveal = () => {
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    };
    new MutationObserver(() => {
      const splash = document.querySelector('.splash');
      if (splash) window.hadSplash = true;
      if (splash?.hasAttribute('data-running')) window.started ??= performance.now();
      if (window.started && !splash) window.finished ??= performance.now();
    }).observe(document, { subtree: true, childList: true, attributeFilter: ['data-running'] });
  }, mode === 'hidden');
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const splash = page.locator('.splash');
  const running = page.locator('.splash[data-running]');
  await splash.waitFor({ state: 'attached' });
  if (mode === 'hidden') {
    await page.evaluate(() => window.release());
    // A hidden window outlives both the 2.8s animation and its cleanup timeout.
    await page.waitForTimeout(3200);
    assert.equal(await splash.count(), 1, 'splash removed while hidden');
    assert.equal(await running.count(), 0, 'animation started while hidden');
    await page.evaluate(() => window.reveal());
  } else {
    await page.waitForFunction(() => window.readyCalls > 0);
    await page.waitForTimeout(mode === 'delayed' ? 3200 : 180);
    assert.equal(await splash.count(), 1, 'splash removed before appReady resolved');
    assert.equal(await running.count(), 0, 'animation started before appReady resolved');
    await page.evaluate(() => window.release());
  }
  await running.waitFor({ state: 'attached' });
  if (mode === 'hidden' || mode === 'delayed') {
    await page.waitForFunction(() => performance.now() - window.started >= 1500);
    assert.ok(await running.evaluate(el => +getComputedStyle(el).opacity >= .95 &&
      +getComputedStyle(el.querySelector('.splash-symbol')).opacity >= .95), 'splash faded too early');
    if (mode === 'hidden') await page.screenshot({ path: 'release/verification/search-previews/splash.png' });
  }
  if (mode === 'skip') await page.locator('.splash-skip').click();
  await page.locator('#home').waitFor({ state: 'attached' });
  const result = await page.evaluate(() => ({
    ms: Math.round(window.finished - window.started), readyCalls: window.readyCalls,
    marker: sessionStorage.getItem('librarium.splash'),
  }));
  assert.equal(result.readyCalls, 1, 'main and Splash must share one readiness promise');
  assert.equal(result.marker, '1');
  const [min, max] = { skip: [0, 500], reduced: [350, 1000] }[mode] ?? [2500, 3400];
  assert.ok(result.ms >= min && result.ms <= max, `${mode} duration ${result.ms}ms`);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.evaluate(() => window.release());
  await page.locator('#home').waitFor({ state: 'attached' });
  await page.waitForFunction(() => window.readyCalls > 0);
  assert.equal(await page.evaluate(() => !!window.hadSplash), false, 'same-session reload should skip splash');
  assert.deepEqual(errors, []);
  console.log(mode, result);
  await page.close();
}

let browser;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({
    headless: true, executablePath: process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined),
  });
  for (const mode of ['hidden', 'delayed', 'skip', 'reduced']) await check(browser, origin, mode);
} finally {
  await browser?.close();
  await server.close();
}
