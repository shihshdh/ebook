// node scripts/perf/search-coverage-check.mjs — real Search, pool, tag matching and glass UI, local data only.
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
const out = 'release/verification/search-coverage';
mkdirSync(out, { recursive: true });

const fixture = `
  import React, { useState } from 'react';
  import { createRoot } from 'react-dom/client';
  import { MemoryRouter } from 'react-router-dom';
  import { UIProvider } from '/src/lib/ui.jsx';
  import { PageActiveContext } from '/src/lib/pageActive.js';
  import { loadLibrary } from '/src/lib/library.js';
  import '/src/styles/tokens.css';
  import '/src/styles/base.css';
  import '/src/styles/app.css';
  import '/src/styles/home.css';
  import '/src/styles/light.css';
  import '/src/styles/mobile.css';
  import Search from '/src/pages/Search.jsx';
  import BookSheet from '/src/components/BookSheet.jsx';
  await loadLibrary();
  window.useState = useState;
  window.calls = [];
  function Demo() {
    const [active, setActive] = useState(true);
    window.setActive = setActive;
    return <MemoryRouter initialEntries={['/search']}><PageActiveContext.Provider value={active}>
      <UIProvider><Search /><BookSheet /></UIProvider>
    </PageActiveContext.Provider></MemoryRouter>;
  }
  createRoot(document.getElementById('root')).render(<Demo />);
`;
const mocks = {
  '/src/lib/covers.js': 'export const prioritizeVisibleCovers=()=>{}, useCover=b=>({url:"/covers/featured/1779.webp",real:true});',
  '/src/plugins/registry.js': `
    const books = Array.from({length: 137}, (_, i) => ({
      source: 'local', title: '星海旅行 ' + i, id: 'local:' + i, author: '本地作者', tags: ['科幻', '题材' + i%30],
      downloads: [{kind:'txt',label:'整本下载'}]
    }));
    books.push({...books[0], id:'local:extra', title:'科幻文摘', tags:['文学']});
    export const pluginById = { local: { short: '文库', name: '本地文库' } };
    export const enabledPlugins = () => [{id:window.off?'off':'legado'}, {kind:'catalog', load:async()=>({books})}];
  `,
  '/src/lib/legado.js': `
    const entry = {id:'text', enabled:true, source:{bookSourceName:'文字源甲'}};
    export const useSources = () => [entry], useUsableSourceCount = () => 1;
    export function toBook(e, item) {return {id:'text:'+item.name,source:'legado',title:item.name, author:'',tags:[], downloads:[{}]};}
    export async function searchSources(term, {onResult}) {
      window.calls.push(['text', term]);
      onResult({entry, items:[{name:term+' · 文字'}]});
    }
  `,
  '/src/comic/sources.js': `
    export const comicSupported = true;
    export function useComicSources() {
      const [list, setList] = window.useState(null);
      window.setComics = id => {
        window.comics = id ? [{id,name:'漫画源'+id,enabled:true}, {id:'bad',name:'慢源',enabled:true}] : [];
        setList(window.comics);
      };
      return list;
    }
  `,
  '/src/comic/library.js': `
    export async function searchComics(term, {onResult, cursors}) {
      const [source, bad] = window.comics;
      const id = source.id;
      window.calls.push(['comics', term, id, cursors ? [...cursors.keys()] : null]);
      if (!cursors) onResult({source:bad, comics:[], error:'超时'});
      if (term === '延迟') await new Promise(r => { window.resume = r; });
      if (cursors && window.failPage) {
        window.failPage = false;
        onResult({source, comics:[], error:'翻页失败'});
        return;
      }
      onResult({source, comics:[{id:cursors?'2':'1', title:term+' · 漫画'+id+(cursors?'下':'上')}],
        cursor:cursors?null:{page:2,keyword:term}});
    }
  `,
};
const server = await createServer({
  cacheDir:'node_modules/.vite-search-coverage',
  server:{host:'127.0.0.1',port:randomInt(18000,30000),hmr:false},
  plugins:[{name:'search-coverage-fixture',resolveId(id) { if (id==='/search.fixture.jsx') return id; },
    load(id) { if (id==='/search.fixture.jsx') return fixture; }}]
});
let browser;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader'],
    executablePath:process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined)});
  for (const width of [390, 1290]) {
    const mobile = width < 600, theme = mobile ? 'light' : 'dark';
    const page = await browser.newPage({viewport:{width,height:844}, hasTouch:mobile, isMobile:mobile, colorScheme:theme});
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (mocks[url.pathname]) return route.fulfill({contentType:'text/javascript',body:mocks[url.pathname]});
      if (url.pathname !== '/') return route.continue();
      return route.fulfill({contentType:'text/html',body:`<!doctype html>
        <html class="${mobile ? 'ui-mobile platform-ios' : ''}" data-theme="${theme}"><meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>
        <script>localStorage.setItem('librarium.theme','${theme}')</script>
        <script type="module" src="/search.fixture.jsx"></script></html>`});
    });
    await page.goto(origin);
    const input = page.getByRole('textbox', { name:'搜索' });
    const stats = page.locator('.results-count');
    const rows = page.locator('.result-list li');
    const fill = term => input.fill(term);
    const calls = () => page.evaluate(() => window.calls);
    await page.locator('.prism-glass').waitFor();
    await page.getByRole('button',{name:'全部 32 个'}).click();
    assert.equal(await page.locator('.search-idle .chip').count(),32);
    await fill('星海');
    await page.waitForFunction(() => window.calls.length > 0);
    await page.evaluate(() => window.setComics('甲'));
    await stats.filter({hasText:'139'}).waitFor();
    console.log(width, 'first search', await stats.innerText(), await calls());
    assert.match(await stats.innerText(), /139/);
    assert.deepEqual(await calls(), [['text','星海'], ['comics','星海','甲',null]]);
    await rows.nth(29).waitFor();
    assert.equal(await rows.count(), 30);
    const choose = name => page.getByRole('radio', { name, exact:true }).click();
    const more = page.getByRole('button', { name:'加载更多漫画' });
    const screenshot = async name => {
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.screenshot({path:`${out}/${name}-${width}.png`, scale:'css'});
    };
    await screenshot('all');
    await page.getByText('搜索失败 · 1', {exact:true}).click();
    await page.getByText('慢源 · 超时').waitFor();
    await choose('漫画');
    assert.equal(await rows.count(), 1);
    await page.evaluate(() => { window.failPage = true; });
    await more.click();
    await page.getByText('漫画翻页失败 · 1', {exact:true}).click();
    await page.getByText('漫画源甲 · 翻页失败').waitFor();
    assert.equal(await rows.count(), 1);
    await more.click();
    await rows.nth(1).waitFor();
    assert.match(await stats.innerText(), /漫画 2 部 · 已搜索 2\/2/);
    assert.equal(await more.count(), 0);
    assert.deepEqual((await calls()).slice(2), [['comics','星海','甲',['甲']],['comics','星海','甲',['甲']]]);
    await page.locator('.search-segments:not([data-glass-moving])').waitFor();
    await screenshot('comics');
    await choose('文字');
    await stats.filter({hasText:'138'}).waitFor();
    await page.keyboard.press('Home');
    await stats.filter({hasText:'140'}).waitFor();
    assert.equal((await calls()).length,4);
    await page.evaluate(() => {window.setActive(false); window.setComics('乙');});
    await page.waitForTimeout(1050);
    assert.equal((await calls()).length,4);
    await page.evaluate(() => window.setActive(true));
    await stats.filter({hasText:'139'}).waitFor();
    assert.deepEqual((await calls()).slice(4), [['comics','星海','乙',null]]);
    await choose('漫画');
    assert.deepEqual(await rows.locator('strong').allTextContents(), ['星海 · 漫画乙上']);
    await page.evaluate(() => { window.off = true; window.setComics('乙'); });
    await stats.filter({hasText:'2/2'}).waitFor();
    await page.getByRole('link',{name:'管理文字源，启用 0 个，共 1 个'}).waitFor();
    assert.equal((await calls()).length,5);
    await fill('延迟');
    await page.waitForFunction(() => window.resume);
    await fill('更换');
    await page.evaluate(() => window.resume());
    await rows.locator('strong').filter({hasText:'更换'}).waitFor();
    assert.deepEqual(await rows.locator('strong').allTextContents(), ['更换 · 漫画乙上']);
    await page.getByRole('button', {name:'清空'}).click();
    const n = (await calls()).length;
    const links = page.locator('.search-sources a');
    assert.deepEqual(await links.evaluateAll(els=>els.map(el=>el.getAttribute('href'))), ['/plugins#booksources', '/plugins#comicsources']);
    assert(await links.evaluateAll(els => els.every(el => {
      const r = el.getBoundingClientRect();
      return r.height >= 44 && el.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2));
    })));
    await page.getByRole('button',{name:/科幻/}).click();
    await stats.filter({hasText:'137'}).waitFor();
    while (await rows.count() < 137) {
      const count = await rows.count();
      await page.locator('.mw-more').scrollIntoViewIfNeeded();
      await page.waitForFunction(n=>document.querySelectorAll('.result-list li').length > n, count);
    }
    assert.equal(await rows.count(),137);
    assert.equal(await rows.locator('strong').filter({hasText:'科幻文摘'}).count(),0);
    assert.equal((await calls()).length,n);
    await page.getByRole('button', {name:'按关键词搜索'}).click();
    await stats.filter({hasText:'139'}).waitFor();
    assert.equal((await calls()).length,n+1);
    if (mobile) {
      await page.setViewportSize({width:320,height:568});
      await page.evaluate(() => window.scrollTo(0,0));
      await page.waitForTimeout(600);
      await screenshot('small');
      const targetSizes = await page.getByRole('radio').evaluateAll(items => items.map(el => [el.offsetWidth, el.offsetHeight]));
      assert(targetSizes.every(([w,h]) => w >= 44 && h >= 44));
    }
    await fill('星');
    const before = (await calls()).length;
    await page.waitForTimeout(1000);
    assert.equal((await calls()).length,before);
    await input.press('Enter');
    await stats.filter({hasText:'漫画 1 部'}).waitFor();
    assert.deepEqual((await calls()).slice(before), [['comics','星','乙',null]]);
    await page.evaluate(() => window.setComics(null));
    await choose('漫画');
    await stats.filter({hasText:'没有启用漫画源'}).waitFor();
    assert.equal(await rows.count(),0);
    assert.equal(await more.count(),0);
    await choose('全部');
    await rows.first().locator('button').click();
    const detail = page.getByRole('dialog', { name:'星海旅行 0', exact:true });
    await detail.getByText('整本下载').waitFor();
    await detail.getByText('来源：本地文库').waitFor();
    await detail.getByRole('button', {name:'关闭'}).click();
    await detail.waitFor({state:'hidden'});
    assert.deepEqual(errors,[]);
    console.log(width,'pagination, filters, hidden page, source switch, cancellation, tag search passed');
    await page.close();
  }
} finally {
  try { await browser?.close(); } finally { await server.close(); }
}
