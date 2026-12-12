// node scripts/ios-tour-fixture.mjs <空目录>。仅供模拟器巡检，产物与 dist 和正式包完全分开。
// 不启动服务器。在 Vite 构建期间将 App 的 HTTP 适配器接到内存数据，仍经过漫画源沙箱、
// 搜索、章节加载、图片解码、轻小说书目 Worker 以及原来的 React 路由和阅读器。
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { build, normalizePath } from 'vite';
import bundled from '../src/comic/default-sources.js';
import { DEFAULTS_VERSION as textVersion } from '../src/plugins/legado/defaults.js';

if (!process.argv[2]) throw Error('请指定模拟器夹具专用的空目录');
const outDir = resolve(process.argv[2]);
if (['dist', 'ios/App/App/public', 'android/app/src/main/assets/public'].some(dir => resolve(dir) === outDir)
    || (existsSync(outDir) && readdirSync(outDir).length)) throw Error('只允许输出到独立的空目录');

const source = `class TourSource extends ComicSource {
  name = '本地漫画';
  key = 'reader';
  version = '1.0';
  async read(path) { return JSON.parse((await Network.get('https://reader.fixture/' + path)).body); }
  explore = [{ title: '推荐', type: 'multiPageComicList', load: page => this.read('list/' + page) }];
  search = { load: (q, _, page) => this.read('search/' + page + '?q=' + encodeURIComponent(q)) };
  category = { parts: [{ type: 'fixed', categories: ['奇幻', '校园', '科幻', '恋爱', '悬疑'] }] };
  categoryComics = { load: name => this.read('genre?q=' + encodeURIComponent(name)) };
  comic = {
    loadInfo: id => this.read('info/' + id),
    loadEp: (id, ep) => this.read('chapter/' + id + '/' + ep)
  };
}`;
const sourcePack = { version: bundled.version, repo: 'fixture', runtime: bundled.runtime,
  sources: [{ name: '本地漫画', key: 'reader', className: 'TourSource', fileName: 'reader.js', version: '1.0', enabled: true, code: source }] };

// 以下函数序列化进测试包，未知地址一律抛错，没有后备网络路径。
function offlineHTTP() {
  const origin = 'https://reader.fixture';
  const novels = [[1779, '三日间的幸福'], [3027, '通往夏天的隧道，再见的出口'], [2353, '薇尔莉特·伊芙加登'],
    [2607, '你的故事'], [3111, '即使，这份恋情今晚就会从世界上消失'], [2032, '我想吃掉你的胰脏'],
    [2177, '言叶之庭'], [3110, '春夏秋冬代行者'], [2922, '我的幸福婚约'], [4099, '世界上最透明的故事'],
    [2214, '恋爱寄生虫'], [2102, '你的名字'], [2906, 'Unnamed Memory'], [2255, '魔女之旅'], [3384, '铃芽之旅']];
  const genres = ['奇幻', '校园', '科幻', '恋爱', '悬疑'];
  const titles = ['咒术回战', '回声', '海岸线', '白昼', '星河', '雪国', '晚风', '山海', '春潮', '风铃'];
  const comics = Array.from({ length: 30 }, (_, k) => ({
    id: String(k), title: (titles[k % titles.length] + (k < 10 ? '' : ' 外传' + Math.floor(k / 10))),
    cover: origin + '/cover/' + k, subtitle: '本地样本', tags: [genres[k % 5]], description: '模拟器离线巡检',
  }));
  const image = (n, cover) => {
    const canvas = document.createElement('canvas');
    const w = canvas.width = cover ? 360 : 840, h = canvas.height = cover ? 540 : 1260;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, w, h);
    gradient.addColorStop(0, 'hsl(' + (192 + (n * 17 % 42)) + ', 55%, 23%)');
    gradient.addColorStop(1, 'hsl(' + (192 + (n * 7 % 42)) + ', 62%, 78%)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#ffffff88';
    for (let j = 0; j < 18; j++) {
      ctx.beginPath();
      ctx.arc(w * (.35 + n % 5 * .09), h * .42, w * (.16 + j * .023), 0, 2 * Math.PI);
      ctx.stroke();
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold ' + Math.round(w / 11) + 'px sans-serif';
    ctx.fillText(cover ? comics[n].title : '第 ' + (n + 1) + ' 页', w * .08, h * .82, w * .84);
    return canvas.toDataURL('image/jpeg', .9).split(',')[1];
  };
  const request = async ({ url }) => {
    const { pathname, searchParams, origin: host } = new URL(url);
    const [, key, id, ep] = pathname.split('/');
    const fixture = window.__readerFixture;
    const reply = (data, type = 'application/json') => {
      fixture.hits[key] = (fixture.hits[key] || 0) + 1;
      return { status: 200, headers: { 'Content-Type': type }, url, data };
    };
    if (host === origin) {
      const q = searchParams.get('q') || '';
      if (pathname === '/out/wenku_catalog.json') return reply({ pages: { 1: novels.map(([aid, title], i) => ({
        aid, title, author: '本地样本', tags: genres[i % 5], status: '完结', description: '模拟器离线巡检', update: '2026-12-11',
      })) } });
      if (pathname === '/out/merged.csv') return reply('novel_link,main,author\n', 'text/csv');
      if (pathname === '/out/epub_index.json') return reply(Object.fromEntries(novels.map(([aid, title]) => [aid,
        { title, tag: 'test', volumes: [{ title: '第一卷', file: 'one.epub' }] }])));
      if (pathname === '/latest.json') return reply({ version: '0.0.0' });
      if (pathname === '/releases/latest') return reply({ tag_name: 'v0.0.0', draft: false, prerelease: false, assets: [] });
      if (key === 'list') return reply({ comics: comics.slice((id - 1) * 15, id * 15), maxPage: 2 });
      if (key === 'search') return reply({ comics: comics.filter(c => c.title.includes(q)), maxPage: 1 });
      if (key === 'genre') return reply({ comics: comics.filter(c => c.tags.includes(q)), maxPage: 1 });
      if (key === 'info' && comics[id]) return reply({ ...comics[id], tags: { 题材: comics[id].tags },
        chapters: Object.fromEntries(Array.from({ length: 36 }, (_, k) => [String(k + 1), '第' + (k + 1) + '话'])) });
      if (key === 'chapter' && comics[id] && ep) return reply({
        images: Array.from({ length: 12 }, (_, k) => origin + '/image/' + k + '/' + id + '/' + ep),
      });
      if (key === 'cover' || key === 'image') return reply(image(Number(id), key === 'cover'), 'image/jpeg');
    }
    fixture.blocked.push(host + pathname);
    throw Error('模拟器禁止访问外部地址 ' + host + pathname);
  };
  return { request, get: request };
}

const stub = new Map([
  // 后台预挂载的订阅页也只能使用本地资源，保留订阅标签和真实布局。
  ['lib/rss-defaults.json', JSON.stringify([{ sourceName: '本地订阅', sourceUrl: 'https://reader.fixture/feed.xml' }])],
  ['comic/default-sources.js', 'export default ' + JSON.stringify(sourcePack)],
  ['comic/famous-seed.js', 'export default { at:0, hits:{} }'],
  ['comic/famous.js', `export const FAMOUS = [], TOP_RATED = ['咒术回战','回声','海岸线','白昼','星河'].map((title, i) => ({title, world:['fantasy','campus','scifi','romance','mystery'][i]}))`],
  ['plugins/legado/default-sources.js', `export default {version:${textVersion}, sources:[]}`],
  ['lib/github-urls.js', `export const repoFileUrls = (a,b,c,path) => ['https://reader.fixture/' + path], releaseAssetUrls = () => ['https://reader.fixture/volume'];`],
]);
const httpId = '\0reader.fixture';
const root = normalizePath(resolve('src')) + '/';
const httpClients = new Set();
const fixture = {
  name: 'reader-fixture', enforce: 'pre',
  resolveId(id) { if (id === 'virtual:reader.fixture') return httpId; },
  load(id) {
    if (id === httpId) return `export const CapacitorHttp = (${offlineHTTP.toString()})();`;
    if (id.startsWith(root)) return stub.get(id.slice(root.length));
  },
  transform(code, id) {
    if (!id.startsWith(root)) return;
    const name = id.slice(root.length);
    if (name === 'lib/update.js') return code
      .replace('https://raw.githubusercontent.com/shihshdh/ebook/main/latest.json', 'https://reader.fixture/latest.json')
      .replace('https://api.github.com/repos/shihshdh/ebook/releases/latest', 'https://reader.fixture/releases/latest');
    if (name === 'styles/tokens.css') return code.replace(/@import url\('https:[^']+'\);/g, '');
    if (name === 'lib/accounts.js' || name === 'lib/idb.js' || name === 'comic/cover-cache.js') {
      return code.replaceAll('librarium', 'reader.fixture');
    }
    if (!code.includes('CapacitorHttp')) return;
    const offline = code.replaceAll("const { CapacitorHttp } = await import('@capacitor/core')",
      "const { CapacitorHttp } = await import('virtual:reader.fixture')");
    if (offline !== code) httpClients.add(name);
    if (/\{\s*CapacitorHttp\s*\}\s*=\s*await import\(['"]@capacitor/.test(offline)) throw Error('未替换 HTTP 入口 ' + name);
    return offline;
  },
  transformIndexHtml: {
    order: 'pre',
    handler(html) {
      return html.replace(/<link\b[^>]*\brel="(?:preconnect|dns-prefetch)"[^>]*>/gi, '')
        .replace('<head>', `<head>
          <meta http-equiv="Content-Security-Policy" content="connect-src 'self' data: blob:; img-src 'self' data: blob:; font-src 'self' data: blob:; style-src 'self' 'unsafe-inline' data: blob:">
          <script>
          window.__readerFixture = { host: 'reader.fixture', hits: {}, blocked: [], errors: [] };
          // 模拟器有时装过其他版本。巡检独立使用本地偏好，不读取真实账户的书源和阅读记录。
          for (const method of ['getItem', 'setItem', 'removeItem']) {
            const original = Storage.prototype[method];
            Storage.prototype[method] = function(key, ...args) { return original.call(this, 'reader.fixture:' + key, ...args); };
          }
          addEventListener('error', e => { if (e.message) window.__readerFixture.errors.push(e.message); });
          addEventListener('unhandledrejection', e => window.__readerFixture.errors.push(String(e.reason)));
          addEventListener('securitypolicyviolation', e => {
            if (/^https?:/.test(e.blockedURI)) window.__readerFixture.blocked.push(e.blockedURI);
          });
          </script>`);
    },
  },
  buildEnd(error) {
    if (!error && (!httpClients.has('lib/native.js') || !httpClients.has('comic/images.js'))) throw Error('未替换全部原生 HTTP 入口');
  },
};
await build({ plugins: [fixture], logLevel: 'error', build: { outDir, emptyOutDir: false } });
console.log('reader.fixture · 模拟器专用离线构建', outDir);
