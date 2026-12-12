/** node scripts/perf/home-quality-check.mjs — offline Home regression, including mobile materials. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';
import sharp from 'sharp';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const bundled = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || (existsSync(bundled) ? bundled : 'playwright'));
const installedChrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const output = 'release/verification/home-quality';
mkdirSync(output, { recursive: true });
const ids = ['1779', '3027', '2353', '3111', '2032', '3110', '2906', '2607', '2554', '2214', '2177'];
const catalog = {
  1779: ['三日间的幸福', '三秋缒'], 3027: ['通往夏天的隧道，再见的出口', '八目迷'],
  2353: ['薇尔莉特·伊芙加登', '晓佳奈'], 3111: ['即使，这份恋情今晚就会从世界上消失', '一条岬'],
  2032: ['我想吃掉你的胰脏', '住野夜'], 3110: ['春夏秋冬代行者', '晓佳奈'],
  2906: ['Unnamed Memory', '古宫九时'], 2607: ['你的故事', '三秋缒'],
  2554: ['Hello,Hello and Hello', '叶月文'], 2214: ['恋爱寄生虫', '三秋缒'], 2177: ['言叶之庭', '新海诚']
};
const books = ids.map(aid => ({
  id: 'mojimoon:' + aid, aid, source: 'mojimoon', title: catalog[aid][0], author: catalog[aid][1],
  publisher: '日本文学', description: aid === '2214'
    ? '高坂习惯独居，佐薙总戴着耳机。两个都不擅长与人相处的人，约好一起练习如何走进人群。'
    : '单行本 · 全一卷',
  tags: ['青春', '幻想'], downloads: [{ kind: 'illustrated', volumes: [] }], illustrated: true,
  animated: ['2353', '2032', '2906', '2177'].includes(aid), status: '已完结', updated: '2026-12-11'
}));
const registry = 'const books=' + JSON.stringify(books) + '; export const enabledPlugins=()=>[{id:"legado",kind:"remote"},{id:"mojimoon",kind:"catalog",load:async()=>({books,fetchedAt:0})}];';
const covers = 'const available=' + JSON.stringify(ids.filter(id => existsSync('public/covers/featured/' + id + '.webp'))) + '; export const prioritizeVisibleCovers=()=>{}; export const useCover=(b)=>({url:"/covers/featured/"+(available.includes(b.aid)?b.aid:"1779")+".webp",real:true,onError:()=>{}});';
const cases = [
  ['desktop', 1366, 900, false, 'light'], ['iphone', 402, 874, true, 'light'],
  ['android', 360, 800, true, 'dark'], ['small', 320, 740, true, 'light'], ['landscape', 844, 390, true, 'dark']
];

// 只改最底层颜色，采样推荐卡顶部没有书封的区域。即使画布均在绘制，
// 旧版书页实底和卡片快照也会遮掉光弧，合成像素几乎没有变化。
async function checkThroughGlass(page) {
  const card = await page.locator('.pick').boundingBox();
  const clip = { x: Math.round(card.x + card.width / 2) - 8, y: Math.round(card.y) + 8, width: 16, height: 4 };
  const sample = async color => {
    const override = await page.addStyleTag({ content:
      `.library-glass { background: ${color}; } .library-glass canvas { visibility: hidden; }` });
    const shot = await page.screenshot({ clip, scale: 'css' });
    await override.evaluate(style => style.remove());
    const { channels: [r, g, b] } = await sharp(shot).stats();
    return .2126 * r.mean + .7152 * g.mean + .0722 * b.mean;
  };
  const delta = Math.round(await sample('#fff') - await sample('#000'));
  assert.ok(delta >= 20, 'glass background obstructed, luminance delta ' + delta);
  return delta;
}

async function checkHomeMotion(page, reduced) {
  const previous = page.getByRole('button', { name: '上一本', exact: true });
  const next = page.getByRole('button', { name: '下一本', exact: true });
  const stat = page.locator('.stat').first();
  const offset = el => el.evaluate(async node => {
    // 先结算焦点样式，再等本次过渡结束，避免把键盘行程与鼠标悬停混在一起。
    getComputedStyle(node).translate;
    await Promise.all(node.getAnimations().map(a => a.finished));
    return getComputedStyle(node).translate;
  });
  await page.mouse.move(5, 5);
  await previous.focus();
  await page.keyboard.press('Tab');
  assert.ok(await next.evaluate(el => el.matches(':focus-visible')));
  assert.equal(await offset(next.locator('svg')), reduced ? 'none' : '2px');
  await page.keyboard.press('Tab');
  assert.ok(await stat.evaluate(el => el.matches(':focus-visible')));
  assert.equal(await offset(stat.locator('small')), reduced ? 'none' : '0px -2px');
  const box = await previous.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  assert.equal(await offset(previous.locator('svg')), reduced ? 'none' : '-4px');
  await page.mouse.move(5, 5);
  await page.mouse.up();
  assert.equal(await offset(previous.locator('svg')), 'none');
}

async function checkTopbar(page) {
  const group = page.getByRole('group', { name: '账户与外观' });
  const account = group.getByRole('button', { name: '账户：我' });
  const theme = group.getByRole('button', { name: '切换到深色' });
  await account.locator('svg').waitFor();
  const [a, b] = await Promise.all([account.boundingBox(), theme.boundingBox()]);
  assert.ok([a, b].every(r => r.width >= 44 && r.height >= 44) && a.x + a.width <= b.x);

  const menu = group.getByRole('menu');
  const current = menu.getByRole('menuitemradio', { checked: true });
  const manage = menu.getByRole('menuitem', { name: /管理账户/ });
  await account.press('ArrowDown');
  await current.waitFor();
  assert.equal(await account.getAttribute('aria-expanded'), 'true');
  assert.equal(await manage.getAttribute('href'), '/plugins#account');
  assert.equal(await current.locator('.avatar').count(), 0);
  assert.ok(await current.evaluate(el => el.matches(':focus')));
  await page.keyboard.press('ArrowDown');
  assert.ok(await manage.evaluate(el => el.matches(':focus')));
  await page.keyboard.press('ArrowUp');
  assert.ok(await current.evaluate(el => el.matches(':focus')));
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  assert.ok(await account.evaluate(el => el.matches(':focus')));
  await account.click();
  await menu.waitFor();
  await page.mouse.move(10, 10);
  await menu.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  const clip = { x: page.viewportSize().width - 340, y: 0, width: 340, height: 264 };
  await page.screenshot({ path: output + '/desktop-account.png', clip });
  await page.mouse.click(10, 10);
  await menu.waitFor({ state: 'hidden' });
  assert.equal(await account.getAttribute('aria-expanded'), 'false');

  await theme.click();
  await page.mouse.move(10, 10);
  await page.locator('html[data-theme="dark"]:not(.theme-fade)').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('librarium.theme')), 'dark');
  assert.equal(await group.locator('.tt-moon').evaluate(el => getComputedStyle(el).opacity), '1');
  await page.screenshot({ path: output + '/desktop-dark.png', clip: { ...clip, height: 92 } });
  await group.getByRole('button', { name: '切换到浅色' }).click();
  await page.locator('html[data-theme="light"]:not(.theme-fade)').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('librarium.theme')), 'light');
  assert.equal(await group.locator('.tt-sun').evaluate(el => getComputedStyle(el).opacity), '1');

  await page.evaluate(async () => {
    const { updateAccount, DEFAULT_ID } = await import('/src/lib/accounts.js');
    updateAccount(DEFAULT_ID, { avatar: '/covers/featured/1779.webp' });
  });
  await account.locator('img').evaluate(img => img.decode());

  // 最窄的桌面窗口也要装得下订阅、账户和右上角的系统按钮。
  const desktop = page.viewportSize();
  await page.locator('.topnav a[href="/rss"]').waitFor();
  await page.evaluate(() => document.documentElement.classList.add('platform-tauri'));
  await page.setViewportSize({ ...desktop, width: 761 });
  const nav = await page.locator('.topnav').boundingBox();
  const actions = await group.boundingBox();
  assert.ok(nav.height <= 64 && nav.x + nav.width < actions.x && actions.x + actions.width <= 761 - 138);
  await page.setViewportSize(desktop);
  await page.evaluate(() => document.documentElement.classList.remove('platform-tauri'));
}

let browser;
const server = await createServer({ cacheDir: 'node_modules/.vite-home-quality', server: { host: '127.0.0.1', port: 0, hmr: false } });
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({
    headless: true, executablePath: process.env.CHROME_PATH || (existsSync(installedChrome) ? installedChrome : undefined),
    args: ['--enable-unsafe-swiftshader']
  });
  for (const [name, width, height, mobile, theme] of cases) {
    const initiallyReduced = name === 'small';
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: mobile ? 3 : 1,
      isMobile: mobile, hasTouch: mobile, reducedMotion: initiallyReduced ? 'reduce' : 'no-preference', colorScheme: theme });
    const page = await ctx.newPage();
    const errors = [], external = [];
    page.on('pageerror', e => { errors.push(e.message); console.error(name, e.message); });
    await ctx.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) {
        if (url.hostname === 'fonts.loli.net') return route.fulfill({ contentType: 'text/css', body: '' });
        external.push(url.href);
        return route.abort();
      }
      const js = body => route.fulfill({ contentType: 'text/javascript', body });
      if (url.pathname === '/src/plugins/registry.js') return js(registry);
      if (url.pathname === '/src/lib/legado.js') return js('export const useSources = () => Array(3).fill({enabled:true});');
      if (url.pathname === '/src/comic/sources.js') return js('export const comicSupported=true, useComicSources=()=>[{enabled:true},{enabled:false}];');
      if (url.pathname === '/src/lib/covers.js') return js(covers);
      if (url.pathname === '/home-quality-test') return route.fulfill({ contentType: 'text/html',
        body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/scripts/perf/home-quality.fixture.jsx"></script>' });
      return route.continue();
    });
    await ctx.addInitScript(({ mobile, theme }) => {
      localStorage.setItem('librarium.theme', theme);
      localStorage.setItem('librarium.tier.learned', JSON.stringify({ gpu: '', tier: 'low' }));
      Object.defineProperty(navigator, 'connection', { value: { saveData: true } });
      Object.defineProperty(navigator, 'getBattery', { value: async () => ({ charging: false, level: .01, addEventListener() {} }) });
      // Same DOM attributes as src/main.jsx, before Home's first render.
      window.__homeFixture = { mobile, theme };
    }, { mobile, theme });
    try {
      await page.goto(origin + '/home-quality-test');
      await page.waitForSelector('.pick-cover img');
      if (initiallyReduced) {
        await page.waitForSelector('.hero-river canvas:not(.is-live)', { state: 'attached' });
        await page.emulateMedia({ reducedMotion: 'no-preference' });
      }
      await page.waitForSelector('.hero-river canvas.is-live', { timeout: 8000 });
      await page.waitForLoadState('networkidle');
      await page.waitForSelector('.library-glass canvas[data-painted]');
      await page.waitForFunction(() => ['.library-glass canvas', '.hero-river canvas', '.pick', '.pick-body', '.hero-cta'].every(
        selector => getComputedStyle(document.querySelector(selector)).opacity === '1'));
      await page.locator('.pick[data-glass-ready]').waitFor({ timeout: 12000 });
      await page.locator('.hero-cta .btn-gold[data-glass-ready]').waitFor({ timeout: 12000 });
      await page.locator(mobile ? '.lg-tabbar' : '.topnav').waitFor();
      const metrics = await page.evaluate(() => {
        const river = document.querySelector('.hero-river canvas');
        const riverBg = getComputedStyle(river.parentElement).backgroundColor;
        const foreground = getComputedStyle(document.querySelector('.hero-cta .btn-gold')).color;
        const rgb = s => s.match(/[\d.]+/g).map(Number);
        const lum = c => c.slice(0,3).map(v => v / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4)
          .reduce((v,c,i) => v + c * [.2126,.7152,.0722][i], 0);
        const canvas = document.querySelector('.hero-cta .btn-gold canvas'), r = canvas.getBoundingClientRect();
        const btn = canvas.parentNode.getBoundingClientRect();
        const color = canvas.getContext('2d').getImageData((btn.x + btn.width / 2 - r.x) * canvas.width / r.width,
          (btn.y + btn.height / 2 - r.y) * canvas.height / r.height, 1, 1).data;
        const a = lum(rgb(foreground)), b = lum(Array.from(color));
        const contrast = ((Math.max(a,b)+.05)/(Math.min(a,b)+.05)).toFixed(2);
        const title = getComputedStyle(document.querySelector('.hero-title'));
        return { contrast, riverBg, pixelRatio: river.width / river.clientWidth, glass: document.querySelectorAll('.hero [data-glass-ready]').length, title: title.fontFamily,
          overflow: document.documentElement.scrollWidth > innerWidth + 1 };
      });
      assert(+metrics.contrast >= 4.5, name + ' button contrast ' + metrics.contrast);
      assert.equal(metrics.riverBg, 'rgba(0, 0, 0, 0)', name + ' page river backdrop');
      assert.equal(metrics.pixelRatio, mobile ? 2 : 1, name);
      assert.equal(metrics.glass, 4, name);
      assert.match(metrics.title, mobile ? /-apple-system|PingFang|system-ui/i : /Noto Serif|Songti/i, name);
      if (mobile) assert.doesNotMatch(metrics.title, /Noto Serif|Songti/i, name);
      assert.equal(metrics.overflow, false, name);
      await page.screenshot({ path: output + '/' + name + '.png', scale: 'css' });
      metrics.throughGlass = await checkThroughGlass(page);
      if (name === 'desktop') {
        await checkHomeMotion(page, false);
        const link = page.locator('.topnav a[href="/shelf"]');
        const bounds = await link.boundingBox();
        await page.mouse.move(bounds.x + 12, bounds.y + 15);
        await page.mouse.down();
        await page.locator('.topnav[data-glass-moving]').waitFor({ timeout: 4500 });
        await page.mouse.up();
        await page.locator('.topnav a.active[href="/shelf"]').waitFor();
        await page.locator('.topnav a[href="/"]').click();
        await page.locator('.topnav a.active[href="/"]').waitFor();
      }
      const title = page.locator('.hero-title');
      const initial = await title.innerText();
      assert(await page.locator('.pick-behind').evaluateAll(els =>
        els.length === 2 && els.every(el => getComputedStyle(el).position === 'absolute')));
      const cover = await page.locator('.pick-cover').boundingBox();
      await page.mouse.move(cover.x + 60, cover.y + 60);
      await page.mouse.down();
      await page.mouse.move(cover.x - 21, cover.y + 60, { steps: 6 });
      await page.mouse.up();
      assert.notEqual(await title.innerText(), initial);
      await page.getByRole('button', { name: '上一本', exact: true }).click();
      assert.equal(await title.innerText(), initial);
      if (mobile) {
        await page.evaluate(() => document.documentElement.classList.add('a11y-solid'));
        await page.locator('.pick:not([data-glass-host])').waitFor();
        assert.equal(await page.locator('.pick').evaluate(e => getComputedStyle(e).backdropFilter), 'none');
      }
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.waitForSelector('.hero-river canvas:not(.is-live)', { state: 'attached' });
      if (name === 'desktop') await checkHomeMotion(page, true);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.waitForSelector('.hero-river canvas.is-live');
      if (name === 'desktop') {
        await page.locator('.hero-river canvas').evaluate(canvas => {
          window.lose = canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
          window.lose.loseContext();
        });
        await page.waitForSelector('.hero-river canvas:not(.is-live)', { state: 'attached' });
        await page.evaluate(() => window.lose.restoreContext());
        await page.waitForSelector('.hero-river canvas.is-live');
        await checkTopbar(page);
      }
      if (name === 'desktop' || name === 'android') {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.evaluate(() => window.renderPrism());
        await page.waitForSelector('.prism-glass.is-static');
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        const canvas = page.locator('.prism-glass.has-webgl[data-ready] canvas');
        await canvas.waitFor();
        const ratio = await canvas.evaluate(el => el.width / el.clientWidth);
        assert.ok(Math.abs(ratio - (mobile ? 2.5 : 1.25)) < 0.01, name + ' prism DPR ' + ratio);
      }
      assert.deepEqual(errors, [], name);
      assert.deepEqual(external, [], name);
      console.log(name, JSON.stringify(metrics));
    } finally { await ctx.close(); }
  }
} finally {
  try { await browser?.close(); } finally { await server.close(); }
}
