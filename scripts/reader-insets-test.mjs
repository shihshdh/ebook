// node scripts/ios-tour-fixture.mjs <空目录> && node scripts/reader-insets-test.mjs <同一目录>
// Playwright Chromium 离线布局回归。模拟原生注入的 CSS 像素，系统栏显隐仍需在设备验证。
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, sep } from 'node:path';
import { txtToEpub } from '../src/reader/txt.js';

assert(process.argv[2], '请传入 ios-tour-fixture 的离线构建目录');
const dir = resolve(process.argv[2]);
assert(readFileSync(resolve(dir, 'index.html'), 'utf8').includes('__readerFixture'), '仅允许离线夹具');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'https://reader.fixture';
const title = '星灯邮局';
const story = '第一章 迟到的信\n小满推开邮局的窗，捡到一封写给明天的信。\n信上只有一句话：“请把窗台上的灯留给我。”\n天快亮时，一颗迷路的星星终于找到了家。';
const epub = Buffer.from(await txtToEpub(new Blob([story]), title)).toString('base64');

// 上、右、下、左。手势区保护控件，图片和文字只避开实体遮挡。
const gesture = [0, 22, 24, 22];
const cases = [
  ['phone', 393, 852, [32, 0, 0, 0], gesture, ['scroll', 'page', 'paginated']],
  ['plain', 360, 740, [0, 0, 0, 0], gesture, ['scroll', 'page']],
  ['compact', 320, 480, [0, 0, 48, 0], [0, 0, 48, 0], ['page', 'scrolled']],
  ['landscape', 852, 393, [0, 38, 0, 46], [0, 38, 0, 0], ['scroll', 'page', 'paginated']],
  ['reverse', 915, 412, [0, 43, 0, 0], gesture, ['scroll', 'scrolled']],
  ['tablet', 1280, 800, [0, 0, 0, 38], gesture, ['spread', 'rtl', 'scroll']],
  ['ios', 402, 874, [62, 0, 34, 0], [0, 0, 0, 0], ['scroll', 'page', 'paginated']],
];

async function seed({ title, epub, mode, novel }) {
  // 在夹具给 Storage 加命名空间前写入测试偏好。
  sessionStorage.setItem('reader.fixture:librarium.splash', '1');
  if (!novel) {
    localStorage.setItem('reader.fixture:librarium.comic.reader', JSON.stringify({
      mode: mode === 'scroll' ? 'scroll' : 'page', rtl: mode === 'rtl', spread: ['spread', 'rtl'].includes(mode),
    }));
    return;
  }
  localStorage.setItem('reader.fixture:librarium.prefs', JSON.stringify({ readerTheme: 'paper', readerMode: mode }));
  const id = 'reader.fixture';
  const db = await new Promise((ok, fail) => {
    const req = indexedDB.open(id, 1);
    req.onupgradeneeded = () => { for (const key of ['shelf', 'blob', 'bookmarks', 'kv']) req.result.createObjectStore(key); };
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  await new Promise((ok, fail) => {
    const tx = db.transaction(['shelf', 'blob'], 'readwrite');
    const blob = new Blob([Uint8Array.from(atob(epub), c => c.charCodeAt(0))], { type: 'application/epub+zip' });
    tx.objectStore('shelf').put({ id, title, ext: 'epub', source: 'local', addedAt: Date.now(), size: blob.size }, id);
    tx.objectStore('blob').put(blob, id);
    tx.oncomplete = ok;
    tx.onabort = () => fail(tx.error);
  });
  db.close();
}

function installBridge({ platform, safe, gestures }) {
  if (self !== top) return;
  if (platform === 'ios') window.__EBOOK_BRIDGE_GUARD__ = 'main-frame';
  window.Capacitor = { platform, getPlatform: () => platform, isNativePlatform: () => true,
    PluginHeaders: [], nativePromise: async () => ({}), nativeCallback: () => 'fixture' };
  document.addEventListener('DOMContentLoaded', () => {
    ['top', 'right', 'bottom', 'left'].forEach((edge, i) => {
      document.documentElement.style.setProperty('--native-safe-' + edge, safe[i] + 'px');
      document.documentElement.style.setProperty('--native-gesture-' + edge, gestures[i] + 'px');
    });
  });
}

async function check(browser, [name, width, height, safe, gestures], mode) {
  const ios = name === 'ios', novel = ['paginated', 'scrolled'].includes(mode);
  const strip = mode === 'scroll', spread = ['spread', 'rtl'].includes(mode);
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, offline: true });
  const errors = [];
  try {
    const page = await ctx.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await ctx.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin && url.pathname === '/start') return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
      const file = resolve(dir, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
      if (url.origin === origin && file.startsWith(dir + sep) && existsSync(file)) return route.fulfill({ path: file });
      errors.push(url.href);
      return route.abort();
    });
    await page.goto(origin + '/start');
    await page.evaluate(seed, { title, epub, mode, novel });
    await page.addInitScript(installBridge, { platform: ios ? 'ios' : 'android', safe, gestures });
    await page.goto(origin + '/#/shelf');
    await page.waitForFunction(() => document.querySelector('.route.is-active') && !document.querySelector('.splash'));
    await page.waitForSelector('.library-glass', {state:'attached'});
    const fullScreen = await page.evaluate(()=>{
      const rect = document.querySelector('.library-glass').getBoundingClientRect();
      return Math.abs(rect.top) <= 1 && rect.bottom >= innerHeight-1 && !document.querySelector('.status-veil,.ios-edge-top');
    });
    assert(fullScreen, '手机顶部出现遮罩或背景没有铺满');
    await page.evaluate(hash => { location.hash = hash; }, novel ? '#/read/reader.fixture' : '#/read/comic/fixture%3Areader/0/0');
    const selector = strip ? '.cr-page img' : '.cr-frame.is-visible img';
    if (novel) await page.locator('.rd-content.is-ready iframe').first().waitFor();
    else await page.waitForFunction(({ selector, count }) => {
      const images = [...document.querySelectorAll(selector)];
      return images.length >= count && images.slice(0, count).every(img => img.naturalWidth);
    }, { selector, count: spread ? 2 : 1 });

    const guard = safe.map((v, i) => Math.max(v, gestures[i]));
    const box = css => page.locator(css).first().boundingBox();
    function inside(label, rect, [t, r, b, l]) {
      assert(rect && rect.width > 0 && rect.height > 0 && rect.x >= l - 1 && rect.y >= t - 1 &&
        rect.x + rect.width <= width - r + 1 && rect.y + rect.height <= height - b + 1,
        label + ' 超出安全区 ' + JSON.stringify({ rect, insets: [t, r, b, l] }));
    }
    assert.equal(await page.locator('html.platform-android').count(), ios ? 0 : 1);
    const expected = novel ? mode : strip ? 'scrolled' : 'paginated';
    assert.equal(await page.locator('.reader2.mode-' + expected).count(), 1);
    const area = novel ? '.rd-content' : '.cr-scroll';
    let previous;
    for (const open of [!novel, novel]) {
      await page.locator(open ? '.rd-top.show' : '.rd-menu-trigger').waitFor();
      // 等待工具栏弹簧动画和阅读器首帧定位结束。
      await page.waitForTimeout(650);
      const rect = await box(area);
      if (previous) assert.deepEqual(rect, previous, '切换工具栏时阅读区发生变化');
      previous = rect;
      if (ios) {
        assert.deepEqual(rect, { x: 0, y: safe[0] + 34, width, height: height - safe[0] - safe[2] - 64 });
      } else {
        for (const css of open ? ['.rd-top.show', '.rd-bottom.show'] : ['.rd-menu-trigger']) {
          inside(css, await box(css), guard);
        }
        if (novel) inside(area, rect, safe);
        else assert.deepEqual(rect, { x: 0, y: 0, width, height }, '漫画未铺满屏幕');
      }
      if (strip) {
        const img = await box(selector);
        assert(img.x >= safe[3] - 1 && img.x + img.width <= width - safe[1] + 1, '条漫横向超出安全区');
        assert(img.width >= width - safe[1] - safe[3] - 1, '条漫宽度不足');
        assert(img.y >= safe[0] - 1, '首张图片超出顶部安全区');
        const ratio = await page.locator(selector).first().evaluate(el => el.naturalHeight / el.naturalWidth);
        assert(Math.abs(img.height - img.width * ratio) < 1, '条漫图片变形');
      } else if (!novel) {
        const images = await page.locator(selector).evaluateAll(nodes => nodes.map(img => {
          const { x, y, width, height } = img.getBoundingClientRect();
          const scale = Math.min(width / img.naturalWidth, height / img.naturalHeight);
          const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
          const { objectFit, objectPosition } = getComputedStyle(img);
          const align = parseFloat(objectPosition) / 100;
          return { index: img.dataset.image, fit: objectFit,
            x: x + (width - w) * align, y: y + (height - h) / 2, width: w, height: h };
        }));
        for (const img of images) {
          assert.equal(img.fit, 'contain');
          inside('分页图片', img, safe);
        }
        const order = images.sort((a, b) => a.x - b.x).map(img => img.index);
        assert.deepEqual(order, !spread ? ['0'] : mode === 'rtl' ? ['1', '0'] : ['0', '1']);
        if (spread) assert(Math.abs(images[0].x + images[0].width - images[1].x) < 1, '双页书脊留缝');
      }
      if (open && !novel) await page.touchscreen.tap(Math.floor(width / 2), Math.floor(height / 2));
      if (!open && novel) await page.locator('.rd-menu-trigger').click();
    }
    const problems = await page.evaluate(() => [...window.__readerFixture.errors, ...window.__readerFixture.blocked]);
    assert.deepEqual([...errors, ...problems], []);
    console.log('OK', name, mode);
  } catch (error) {
    throw new Error(name + ' / ' + mode + ': ' + error.message, { cause: error });
  } finally {
    await ctx.close();
  }
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  channel: process.env.CHROME_PATH || existsSync(chromium.executablePath()) ? undefined : 'chrome',
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'],
});
try {
  for (const sample of cases) {
    const modes = sample.at(-1);
    for (const mode of modes) await check(browser, sample, mode);
  }
} finally {
  await browser.close();
}
