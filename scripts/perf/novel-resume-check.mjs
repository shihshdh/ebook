// 本地 TXT 转 EPUB 后重开，检查正文实际位置，避免百分比相同掩盖退页。
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';

const bundled = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { chromium, webkit } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || (existsSync(bundled) ? bundled : 'playwright'));
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const web = process.argv.includes('--webkit');
const entry = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import '/src/styles/tokens.css';
import '/src/styles/base.css';
import '/src/styles/mobile.css';
import Reader from '/src/pages/Reader.jsx';
import { addToShelf, getShelfItem } from '/src/lib/shelf.js';
const id = 'reader.fixture';
const text = Array.from({length:8}, (_,k) => ['第'+(k+1)+'章 夜行记',
  ...Array.from({length:48}, (_,n) => '段落'+(1+k*48+n)+'。离线阅读测试，来时山路青如黛，归去星河映眼帘。每一段都是本地夹具。')].join('\\n')).join('\\n');
window.progress = async () => (await getShelfItem(id))?.progress?.cfi;
if (!await window.progress()) await addToShelf({
  id, title: '续读夹具', ext: 'txt', progress: { cfi: 'epubcfi(/6/8!/4/62/1:0)', percent: .47 },
}, new Blob([text]));
createRoot(document.getElementById('root')).render(
  <MemoryRouter initialEntries={['/read/'+id]}><Routes>
    <Route path="/read/:id" element={<Reader/>}/>
  </Routes></MemoryRouter>
);`;
const server = await createServer({
  cacheDir: 'node_modules/.vite-novel-resume',
  server: { host: '127.0.0.1', port: 0, hmr: false },
  optimizeDeps: { entries: ['src/pages/Reader.jsx'], include: ['react-dom/client'] },
  plugins: [{ name: 'novel-resume', enforce: 'pre',
    resolveId(id) { if (id === '/resume.fixture.jsx') return id; },
    load(id) { if (id === '/resume.fixture.jsx') return entry; },
  }],
});
let browser;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await (web ? webkit : chromium).launch({ headless: true,
    executablePath: web ? undefined : process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined) });
  for (const mobile of [true, false]) {
    const page = await browser.newPage(mobile ? { viewport: {width:360,height:720}, hasTouch:true, isMobile:true } :
      { viewport: {width:1280,height:800} });
    const errors = [];
    page.on('pageerror', e => { errors.push(e.message); console.error(e); });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.hostname === 'fonts.loli.net') return route.fulfill({ contentType:'text/css', body:'' });
      if (url.origin !== origin) { errors.push(url.href); return route.abort(); }
      if (url.pathname === '/') return route.fulfill({contentType:'text/html',body:
        '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/resume.fixture.jsx"></script>'});
      if (url.pathname.endsWith('song.woff2')) await new Promise(done => setTimeout(done, 800));
      return route.continue();
    });
    const visible = () => page.evaluate(() => {
      const wrap = document.querySelector('.epub-container'), frame = wrap.querySelector('iframe');
      const x = frame.getBoundingClientRect().left - wrap.getBoundingClientRect().left;
      return [...frame.contentDocument.querySelectorAll('p')].filter(p => {
        const rect = p.getBoundingClientRect();
        return x + rect.left < wrap.clientWidth - 10 && x + rect.right > 10;
      }).map(p => Number(p.textContent.match(/\d+/)[0]));
    });
    const open = async () => {
      await page.goto(origin);
      await page.locator('.rd-content.is-ready iframe').first().waitFor();
      await page.waitForTimeout(1500);
      return { lines: await visible(), cfi: await page.evaluate(() => window.progress()) };
    };
    const first = await open();
    console.log(mobile ? 'mobile' : 'desktop', first);
    assert.ok(first.lines.includes(174), '恢复页必须包含第 174 段');
    assert.deepEqual(await open(), first);
    await page.keyboard.press('PageDown');
    for (let i = 0; i < 50 && await page.evaluate(() => window.progress()) === first.cfi; i++) {
      await page.waitForTimeout(100);
    }
    const next = { lines: await visible(), cfi: await page.evaluate(() => window.progress()) };
    console.log('next page', next);
    assert.notEqual(next.cfi, first.cfi);
    assert.ok(next.lines[0] > first.lines[0]);
    assert.deepEqual(await open(), next);
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
