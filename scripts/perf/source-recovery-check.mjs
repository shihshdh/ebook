// node scripts/perf/source-recovery-check.mjs
// Real plugin UI, bundled source lists and isolated IndexedDB. Only the two source engines,
// covers and networked text catalog are fixtures. No live sources or native app required.
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const bundled = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || (existsSync(bundled) ? bundled : 'playwright'));
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const out = 'release/verification/source-recovery';
mkdirSync(out, { recursive: true });

const entry = `
  import React from 'react';
  import { createRoot } from 'react-dom/client';
  import { MemoryRouter, Routes, Route, useNavigate } from 'react-router-dom';
  import { UIProvider } from '/src/lib/ui.jsx';
  import { idbGet, idbSet } from '/src/lib/idb.js';
  import { listSources } from '/src/lib/legado.js';
  import { listComicSources } from '/src/comic/sources.js';
  import { enabledPlugins, setPluginEnabled } from '/src/plugins/registry.js';
  import { loadLibrary } from '/src/lib/library.js';
  import Plugins from '/src/pages/Plugins.jsx';
  import Explore from '/src/pages/Explore.jsx';
  import '/src/styles/tokens.css';
  import '/src/styles/base.css';
  import '/src/styles/app.css';
  import '/src/styles/home.css';
  import '/src/styles/accounts.css';
  import '/src/styles/light.css';
  import '/src/styles/mobile.css';

  // Seed a normal account, remove two entries from each list and cold-reload.
  // Both lists have a manual opt-out and a failed source waiting for retest.
  if (location.search === '?seed') {
    setPluginEnabled('legado', false);
    const expected = {};
    for (const [kind, read] of [['legado', listSources], ['comic', listComicSources]]) {
      const list = await read();
      const [manual, waiting, a, b] = list.filter(s => s.enabled);
      manual.enabled = false;
      manual.autoOff = false;
      waiting.enabled = false;
      waiting.autoOff = true;
      waiting.test = { ok: false, at: 1, why: '上次测试超时' };
      const keep = list.filter(s => s !== a && s !== b);
      await idbSet('kv', kind + ':sources', keep);
      expected[kind] = {
        manual: manual.id, size: list.length, ids: list.map(s => s.id).sort(),
        waiting: keep.filter(s => s.autoOff).map(s => kind === 'comic' ? s.className : s.source.bookSourceName).sort(),
        enabled: keep.filter(s => s.enabled).length + 2,
      };
    }
    window.seeded = expected;
  } else {
    window.tried = { legado: [], comic: [] };
    window.statusOf = async (kind, manual) => {
      const list = await idbGet('kv', kind + ':sources');
      return {
        ids: list.map(s => s.id).sort(),
        manual: list.find(s => s.id === manual).enabled,
        enabled: list.filter(s => s.enabled).length,
        passed: list.filter(s => s.test?.ok).length,
        plugin: enabledPlugins().some(p => p.id === 'legado'),
        tried: window.tried[kind].slice().sort(),
      };
    };
    await loadLibrary();
    function App() {
      window.go = useNavigate();
      return <Routes>
        <Route path="/plugins" element={<Plugins />} />
        <Route path="/explore" element={<Explore />} />
      </Routes>;
    }
    createRoot(document.getElementById('root')).render(
      <React.StrictMode><MemoryRouter initialEntries={['/plugins' + location.hash]}>
        <UIProvider><main className="pages"><App /></main></UIProvider>
      </MemoryRouter></React.StrictMode>);
  }
`;

const mocks = {
  '/src/plugins/legado/index.js': `
    export async function search(source) {
      window.tried.legado.push(source.bookSourceName);
      return [{ bookUrl: '/fixture/book' }];
    }
    export const bookInfo = async () => ({ tocUrl: '/fixture/toc' });
    export const toc = async () => [{ url: '/fixture/chapter' }];
    export const content = async () => '测试章节';
  `,
  '/src/comic/runtime/host.js': `
    export class Sandbox {
      constructor({ className }) {
        this.name = className;
        this.meta = { search: true, searchOptions: [] };
        this.ready = Promise.resolve();
      }
      async call(method) {
        switch (method) {
          case 'search':
            window.tried.comic.push(this.name);
            return { comics: [{ id: 'fixture', title: '本地漫画' }] };
          case 'info': return { chapters: [{ id: 'one' }] };
          case 'ep': return { images: ['https://reader.fixture/page'] };
          case 'image': return { url: 'https://reader.fixture/page' };
          default: throw Error('Unexpected ' + method);
        }
      }
      async http() {
        const body = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='), c => c.charCodeAt(0)).buffer;
        return { status: 200, body };
      }
      close() {}
    }
  `,
  '/src/plugins/mojimoon/index.js': `
    export const id = 'mojimoon', kind = 'catalog', name = '轻小说文库', version = '1.0';
    export const load = async () => ({ books: [{ id: 'fixture', source: id, title: '测试轻小说', author: '本地', tags: ['奇幻'] }] });
  `,
  '/src/lib/covers.js': 'export const sourceCoverUrls=()=>[], prioritizeVisibleCovers=()=>{}, useCover=()=>({real:false});',
};

async function checkLayout(page, selector) {
  const overflow = await page.evaluate(selector => {
    const rows = document.querySelectorAll(selector);
    return [...rows].filter(el => {
      const rect = el.getBoundingClientRect();
      return rect.left < -1 || rect.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1;
    }).map(el => [el.className, el.clientWidth, el.scrollWidth]).slice(0, 5);
  }, selector);
  assert.deepEqual(overflow, []);
}
async function run(browser, origin, { width, height, theme, first }) {
  const mobile = width < 700;
  const page = await browser.newPage({
    viewport: { width, height }, hasTouch: mobile, isMobile: mobile, colorScheme: theme,
    reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      if (['xhr', 'fetch'].includes(route.request().resourceType())) errors.push('Unexpected external request');
      return route.abort();
    }
    if (mocks[url.pathname]) return route.fulfill({ contentType: 'text/javascript', body: mocks[url.pathname] });
    if (url.pathname !== '/') return route.continue();
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <html class="${mobile ? 'ui-mobile platform-ios platform-capacitor' : 'platform-tauri'}" data-theme="${theme}">
      <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>
      <script>
        localStorage.setItem('librarium.theme', '${theme}');
        ${mobile ? "window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>'ios'};window.__EBOOK_BRIDGE_GUARD__='main-frame';" : 'window.__TAURI_INTERNALS__={};'}
      </script><script type="module" src="/source-recovery.fixture.jsx"></script></html>` });
  });
  await page.goto(origin + '/?seed');
  await page.waitForFunction(() => window.seeded);
  const expected = await page.evaluate(() => window.seeded);
  assert.equal(expected.legado.size, 209);
  assert.equal(expected.comic.size, 38);
  await page.goto(origin + '/#' + first);
  const selector = 'html, .plugins-page, .booksources, .bs-head, .bs-actions, .bs-row, .source-recovery, .source-recovery > div';
  const master = page.getByRole('switch', { name: /Legado/ });
  const names = ['booksources', 'comicsources'];
  for (const name of names) {
    const section = page.locator('#' + name);
    await section.getByText('缺少 2 个内置源', { exact: false }).waitFor();
    await section.getByRole('button', { name: '仅复测' }).waitFor();
  }
  assert.equal(await master.getAttribute('aria-checked'), 'false');
  await checkLayout(page, selector);
  for (const name of [first, names.find(n => n !== first)]) {
    const kind = name === 'booksources' ? 'legado' : 'comic';
    const section = page.locator('#' + name);
    const { manual, ids, waiting, enabled, size } = expected[kind];
    const state = () => page.evaluate(([k, m]) => window.statusOf(k, m), [kind, manual]);
    if (name !== first) await page.evaluate(hash => window.go('/plugins#' + hash), name);
    await page.waitForFunction(id => {
      const top = document.getElementById(id).getBoundingClientRect().top;
      return top >= -1 && top < innerHeight / 3;
    }, name);
    await page.screenshot({ path: join(out, width + '-' + kind + '.png'), scale: 'css' });
    assert.equal((await state()).ids.length, size - 2);
    if (kind === 'legado') {
      assert.match(await section.locator('.bs-head').innerText(), /插件已关闭/);
      await section.getByRole('button', { name: '启用文字书源插件' }).click();
      assert.equal(await master.getAttribute('aria-checked'), 'true');
      assert.equal((await state()).plugin, true);
    }
    await section.getByRole('button', { name: '补齐内置源' }).click();
    await section.getByText(size + ' 个已添加', { exact: false }).waitFor();
    const restored = await state();
    assert.deepEqual(restored.ids, ids);
    assert.equal(restored.manual, false);
    assert.equal(restored.enabled, enabled);
    assert.deepEqual(restored.tried, []);
    await section.getByRole('button', { name: '仅复测' }).click();
    await section.locator('.source-recovery').waitFor({ state: 'detached' });
    const retested = await state();
    assert.deepEqual(retested.tried, waiting);
    assert.equal(retested.manual, false);
    assert.equal(retested.enabled, enabled + waiting.length);
    assert.equal(retested.passed, waiting.length);
    await checkLayout(page, selector);
    console.log(width, kind, 'restored', size, 'retested', waiting.length, 'enabled', retested.enabled);
  }
  await page.evaluate(() => window.go('/explore?kind=public'));
  const count = page.locator('.filters-summary .filters-count');
  await count.getByText('427', { exact: true }).waitFor();
  assert.match(await count.innerText(), /公版/);
  // The horizontal tag strip intentionally reaches into the mobile gutters.
  await checkLayout(page, 'html, .filters-row, .filters-summary');
  assert(await page.locator('.filters-tags').evaluate(el => {
    const rect = el.getBoundingClientRect();
    return rect.left >= -1 && rect.right <= innerWidth + 1;
  }));
  await page.getByRole('button', { name: '清除筛选' }).click();
  await count.getByText('428', { exact: true }).waitFor();
  assert.doesNotMatch(await count.innerText(), /公版/);
  assert.deepEqual(errors, []);
  await page.close();
}

const server = await createServer({
  cacheDir: 'node_modules/.vite-source-recovery-check',
  server: { host: '127.0.0.1', port: randomInt(49152, 65000), hmr: false },
  plugins: [{ name: 'source-recovery-fixture',
    resolveId(id) { if (id === '/source-recovery.fixture.jsx') return id; },
    load(id) { if (id === '/source-recovery.fixture.jsx') return entry; },
  }],
});
let browser;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({ headless: true, args: ['--enable-unsafe-swiftshader'],
    executablePath: process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined) });
  for (const view of [
    { width: 320, height: 740, theme: 'light', first: 'comicsources' },
    { width: 402, height: 874, theme: 'dark', first: 'booksources' },
    { width: 1280, height: 860, theme: 'light', first: 'comicsources' },
  ]) await run(browser, origin, view);
  console.log('Source recovery and public catalog checks passed.');
} finally {
  await browser?.close();
  await server.close();
}
