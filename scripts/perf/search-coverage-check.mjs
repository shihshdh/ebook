// node scripts/perf/search-coverage-check.mjs — real Search, pool, tag matching and glass UI, local data only.
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import sharp from 'sharp';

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
  import { trackPointerGlow } from '/src/lib/motion.js';
  import '/src/lib/press.js';
  import Search from '/src/pages/Search.jsx';
  import BookSheet from '/src/components/BookSheet.jsx';
  import '/src/styles/tokens.css';
  import '/src/styles/base.css';
  import '/src/styles/app.css';
  import '/src/styles/home.css';
  import '/src/styles/light.css';
  import '/src/styles/mobile.css';
  import '/src/styles/cards.css';
  await loadLibrary();
  trackPointerGlow();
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
  '/src/lib/covers.js': 'export const prioritizeVisibleCovers=()=>{}, useCover=b=>({url:"/covers/featured/"+(b?.aid || 1779)+".webp",real:true});',
  '/src/plugins/registry.js': `
    const picks = [1779,3027,2353,2607,3111,2032,2177,3110,2922,4099,2214,2102,4218,3646,2906,3414];
    const books = Array.from({length: 137}, (_, i) => ({
      ...(picks[i] ? {source:'mojimoon', aid:String(picks[i])} : {source:'local'}),
      title: '星海旅行 ' + i, id: 'local:' + i, author: '本地作者', tags: ['科幻', '题材' + i%30],
      downloads: [{kind:'txt',label:'整本下载'}]
    }));
    books.push({...books[picks.length], id:'local:extra', title:'科幻文摘', tags:['文学']});
    const local = { short: '文库', name: '本地文库' };
    export const pluginById = { local, mojimoon: local };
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
    export async function searchComics(term, {onResult, cursors, sourceIds}) {
      const [source, bad] = window.comics;
      const id = source.id;
      if (sourceIds) {
        window.calls.push(['retry',term,[...sourceIds]]);
        onResult({source:bad,comics:[{id:'recovered',title:term+' · 补齐'}]});
        return;
      }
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
    const history = () => page.evaluate(() => JSON.parse(localStorage.getItem('librarium.search') || '[]'));
    const box = page.locator('.search-hero .search-box');
    await box.waitFor();
    if (mobile) assert.equal(await box.getAttribute('data-apart'), 'true', '空搜索框应立即显示筛选按钮');
    await input.focus();
    assert.equal(await box.evaluate(el => getComputedStyle(el).outlineStyle), 'none');
    await page.locator('.search-box[data-apart="true"]').waitFor();
    const comicDrop = box.getByRole('button', {name:'筛选漫画结果'});
    await page.waitForFunction(() =>
      [...document.querySelectorAll('.search-drop')].every(el => getComputedStyle(el.firstChild).opacity === '1'));
    await page.screenshot({path:`${out}/idle-${width}.png`, scale:'css'});
    const drops = await box.locator('.search-drop').evaluateAll(els => els.map(el => el.getBoundingClientRect().toJSON()));
    assert(drops.every(r => r.width >= 44 && r.height >= 44) && drops[0].right < drops[1].left);
    // 让光带从搜索页外侧经过。只检查画布存在会漏掉输入框把真实背景盖住的问题。
    await page.locator('.search-box[data-glass-ready]').waitFor();
    const sample = async color => {
      await page.evaluate(color => {
        document.getElementById('root').style.background = color;
      }, color);
      const field = await box.locator('.search-field').boundingBox();
      const clip = { x: Math.round(field.x + field.width - 58), y: Math.round(field.y + field.height / 2 - 3), width: 14, height: 6 };
      return (await sharp(await page.screenshot({ clip })).stats()).channels[0].mean;
    };
    const transmission = Math.round(await sample('#eef5ff') - await sample('#536f99'));
    await page.evaluate(() => document.getElementById('root').style.removeProperty('background'));
    console.log(width, 'search field red-channel difference', transmission);
    assert(transmission > 28, 'Search field lost the live background');
    const scope = box.getByRole('button', {name:'取消类型筛选'});
    if (mobile) {
      // 直接点初始中心，避免定位器等待液滴动画结束，漏掉清空后短暂的触摸错位。
      const tapDrop = ({x, y, width, height}) => page.touchscreen.tap(x + width / 2, y + height / 2);
      for (const [i, name] of ['文字', '漫画'].entries()) {
        await page.locator('.search-hero h1').tap();
        assert(await input.evaluate(el => !el.matches(':focus')));
        assert.equal(await box.getAttribute('data-apart'), 'true', '收起键盘后筛选按钮应保持可用');
        await tapDrop(drops[i]);
        assert.equal((await scope.innerText()).trim(), name);
        assert.equal(await box.getAttribute('data-apart'), 'false');
        assert(await input.evaluate(el => el.matches(':focus')));
        await scope.tap();
        assert.equal(await box.getAttribute('data-apart'), 'true');
      }
      await fill('星'); // 单字不触发远程搜索
      assert.equal(await box.getAttribute('data-apart'), 'false');
      await box.getByRole('button', {name:'清空'}).tap();
      await tapDrop(drops[1]);
      assert.equal((await scope.innerText()).trim(), '漫画');
    } else {
      await input.press('Tab');
      await page.keyboard.press('Tab');
      assert(await comicDrop.evaluate(el => el.matches(':focus')));
      await page.keyboard.press('Enter');
    }
    await scope.waitFor();
    assert(await input.evaluate(el => el.matches(':focus')));
    await input.press('Escape');
    assert.equal(await box.locator('.search-scope').count(), 0);
    assert.deepEqual(await calls(), []);

    const books = page.locator('.search-books .search-book');
    const covers = async () => {
      await books.nth(7).waitFor();
      assert.equal(await books.count(), 8);
      return books.locator('img').evaluateAll(imgs => Promise.all(imgs.map(async img => {
        await img.decode();
        return img.src;
      })));
    };
    const first = await covers();
    const tile = page.locator('.search-category').first();
    await tile.locator('feDisplacementMap').waitFor({state: 'attached'});
    assert.match(await tile.locator('.surface-glass').evaluate(e => getComputedStyle(e).backdropFilter), /url\(.+lens-/);
    if (!mobile) {
      await tile.hover({ position: { x: 8, y: 8 } });
      await page.waitForFunction(() => document.querySelector('.search-category').style.getPropertyValue('--rim-angle'));
      assert.match(await tile.evaluate(el => getComputedStyle(el, '::after').backgroundImage), /conic-gradient/);
      const r = await tile.boundingBox();
      const angle = async x => {
        await page.mouse.move(r.x + r.width / 2 + x, r.y + r.height - 12);
        await page.waitForTimeout(85);
        return tile.evaluate(el => parseFloat(el.style.getPropertyValue('--rim-angle')));
      };
      assert(Math.abs(await angle(3) - await angle(-3)) < 25, 'specular highlight spins at the lower edge');
      await page.mouse.down();
      await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('.search-category')).scale) < .99);
      await page.mouse.move(4,4);
      await page.mouse.up();
      await page.waitForFunction(() => getComputedStyle(document.querySelector('.search-category')).scale === 'none');
      assert.equal(await input.inputValue(), '');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await tile.focus();
      await page.keyboard.down('Space');
      assert.equal(await tile.evaluate(el => getComputedStyle(el).scale), 'none');
      await input.focus();
      await page.keyboard.up('Space');
      await page.emulateMedia({ reducedMotion: 'no-preference' });
    }
    assert(await books.locator('img').evaluateAll(imgs => imgs.every(img => img.loading === 'eager')));
    if (mobile) {
      await page.setViewportSize({ width: 320, height: 740 });
      await page.evaluate(() => { document.documentElement.style.fontSize = '20px'; });
      const layout = await page.evaluate(() => {
        const targets = document.querySelectorAll('.search-sources a, .search-action, .search-category');
        const sized = [...targets].every(el => {
          const r = el.getBoundingClientRect();
          return r.width >= 44 && r.height >= 44 && r.left >= 0 && r.right <= innerWidth;
        });
        const tile = document.querySelector('.search-category');
        return { sized, width: document.documentElement.scrollWidth,
          title: getComputedStyle(document.querySelector('.search-hero h1')).fontSize,
          edge: getComputedStyle(tile, '::after').pointerEvents,
          depth: getComputedStyle(tile).boxShadow.includes('inset') };
      });
      assert.deepEqual(layout, {sized: true, width: 320, title: '42.5px', edge: 'none', depth: true});
      await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
      await page.setViewportSize({ width, height: 844 });
    }
    const strip = page.locator('.search-strip');
    await books.first().press('ArrowRight');
    assert(await books.nth(1).evaluate(el => el.matches(':focus')));
    await page.keyboard.press('ArrowLeft');
    assert(await books.first().evaluate(el => el.matches(':focus')));
    if (mobile) {
      await strip.evaluate(el => { el.scrollLeft = el.scrollWidth; });
      await page.waitForFunction(() => document.querySelector('.search-strip').scrollLeft > 0);
    }
    await page.getByRole('button', {name:'换一批'}).click();
    const second = await covers();
    assert.equal(await strip.evaluate(el => el.scrollLeft), 0);
    assert.equal(new Set([...first, ...second]).size, 16);
    await books.first().click();
    const suggested = page.getByRole('dialog', {name:/星海旅行/});
    await suggested.getByText('整本下载').waitFor();
    await suggested.getByRole('button', {name:'关闭'}).click();
    await suggested.waitFor({state:'hidden'});
    assert.deepEqual(await history(), []);
    await page.locator('.search-category').filter({hasText:'科幻'}).click();
    await stats.filter({hasText:'标签 · 137 本'}).waitFor();
    assert.equal(await input.inputValue(), '科幻');
    await box.getByRole('button', {name:'清空'}).click();
    assert.deepEqual(await calls(), []);
    await page.getByRole('button',{name:'全部 32 个'}).click();
    assert.equal(await page.locator('.search-tags button:not([aria-expanded])').count(),32);
    await page.getByRole('button',{name:'收起',exact:true}).click();
    await page.locator('.search-more-tags').waitFor({state:'hidden'});
    assert.equal(await page.locator('.search-category').count(),6);
    await fill('星海');
    assert.equal(await page.locator('.search-idle').count(), 0);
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
    const tags = page.locator('.search-tags button').filter({hasText:'科幻'});
    if (!await tags.isVisible()) await page.getByRole('button',{name:'全部 32 个'}).click();
    await tags.click();
    await stats.filter({hasText:'137'}).waitFor();
    // 下一批可能在两次轮询之间挂完，末页不再显示「继续往下翻」。
    await page.waitForFunction(() => {
      document.querySelector('.mw-more')?.scrollIntoView({block:'end'});
      return document.querySelectorAll('.result-list li').length >= 137;
    });
    assert.equal(await rows.count(),137);
    assert.equal(await rows.locator('strong').filter({hasText:'科幻文摘'}).count(),0);
    assert.equal((await calls()).length,n);
    await page.getByRole('button', {name:'按关键词搜索'}).click();
    await stats.filter({hasText:'139'}).waitFor();
    assert.equal((await calls()).length,n+1);
    const failed = page.locator('.remote-errors').first();
    if (!await failed.evaluate(el=>el.open)) await failed.locator('summary').click();
    await failed.getByRole('button',{name:'只重试失败的漫画源'}).click();
    await stats.filter({hasText:'140'}).waitFor();
    assert.deepEqual((await calls()).slice(n+1), [['retry','科幻',['bad']]]);
    await choose('漫画');
    assert.equal(await rows.count(),2);
    assert.equal(await failed.count(),0);
    await more.click();
    await rows.nth(2).waitFor();
    assert.deepEqual((await calls()).at(-1), ['comics','科幻','乙',['乙']]);
    await choose('全部');
    if (mobile) {
      await page.setViewportSize({width:320,height:568});
      await page.evaluate(() => window.scrollTo(0,0));
      await page.waitForTimeout(600);
      await screenshot('small');
      assert.equal(await page.evaluate(() => window.innerWidth), 320);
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
    assert.deepEqual(await history(), ['星']);
    await fill('星海');
    await rows.first().locator('button').click();
    await detail.getByRole('button', {name:'关闭'}).click();
    await detail.waitFor({state:'hidden'});
    await box.getByRole('button', {name:'清空'}).click();
    assert.deepEqual(await history(), ['星海', '星']);
    await page.getByRole('button', {name:'编辑记录'}).click();
    await page.getByRole('button', {name:'删除记录：星', exact:true}).click();
    await page.getByRole('button', {name:'完成编辑'}).click();
    assert.deepEqual(await history(), ['星海']);
    assert.equal(await page.getByRole('button', {name:/删除记录/}).count(), 0);
    await page.getByRole('button', {name:'编辑记录'}).click();
    await page.locator('.search-history').getByRole('button', {name:'清空'}).click();
    assert.deepEqual(await history(), []);
    assert.deepEqual(errors,[]);
    console.log(width,'recommendations, history, pagination, filters, hidden page, source switch, cancellation, tag search passed');
    await page.close();
  }
} finally {
  try { await browser?.close(); } finally { await server.close(); }
}
