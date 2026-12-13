// GitHub Actions only. The installed app uses production web assets and the Debug simulator tour bridge.
import { createHash } from 'node:crypto';
import seed from '../../src/comic/famous-seed.js';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const [device, out] = process.argv.slice(2);
const sim = (...args) => execFileSync('xcrun', ['simctl', ...args], { timeout: 125000 }).toString().trim();
const dir = join(sim('get_app_container', device, 'app.librarium.reader', 'data'), 'Documents', 'tour');
mkdirSync(dir, { recursive: true });
mkdirSync(out, { recursive: true });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let step = 0;
async function run(body) {
  const n = step++;
  const code = `
    const $ = s => document.querySelector(s);
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    async function wait(fn, name, ms=30000) {
      const until = Date.now() + ms;
      while (Date.now() < until) { const v = fn(); if (v) return v; await sleep(200); }
      throw Error(name);
    }
    const cover = s => wait(() => $(s + ' .cover.is-real img')?.naturalWidth > 150, 'original cover');
    const button = (s,t) => Array.from(document.querySelectorAll(s)).find(b=>b.textContent.trim()===t);
    if (window.__readerFixture || window.Capacitor.getPlatform() !== 'ios' || !navigator.onLine) throw Error('not online native');
    ${body}
    return true;`;
  writeFileSync(join(dir, 'next.tmp'), code);
  renameSync(join(dir, 'next.tmp'), join(dir, 'cmd-' + n + '.js'));
  const file = join(dir, 'res-' + n + '.json'), start = Date.now();
  while (!existsSync(file)) {
    if (Date.now() - start > 150000) throw Error('bridge timeout ' + n);
    await sleep(300);
  }
  const result = JSON.parse(readFileSync(file));
  if (typeof result.value === 'string' && /^[0-9, |]+$/.test(result.value)) console.log('Catalog, public, illustrated, text, comic', result.value);
  if (!result.ok) throw Error('Command ' + n + ' failed: ' + String(result.error).split('@')[0].slice(0, 65));
}
async function shot(name, code) {
  console.log('Opening', name);
  await run(code);
  await sleep(1800);
  sim('io', device, 'screenshot', join(out, name + '.png'));
  console.log('Captured', name);
}
await run(`
  await wait(()=>!$('.splash') && $('.lg-tabbar'), 'app launch', 60000);
`);
await shot('recommendations', `
  await wait(()=>$('.route.is-active .stats .stat strong'), 'default catalog', 50000).catch(()=>{});
  await cover('.pick-cover').catch(()=>{});
  await sleep(4500);
  await wait(()=>[...document.querySelectorAll('.route.is-active .pick-behind img')].every(i=>i.naturalWidth>60),'side covers',12000).catch(()=>{});
  return [...document.querySelectorAll('.route.is-active .stats .stat strong')].map(s=>s.textContent).join(' | ');`);
// Restore only the reading position shown by the project owner. The catalog,
// enabled sources, layout and rendered page remain under the control of the app.
const entry = seed.hits['血之辙'];
const image = await fetch('https://taiwan-image.bookwalker.com.tw/product/303569/303569_1.jpg', {signal:AbortSignal.timeout(35000)});
const bytes = Buffer.from(await image.arrayBuffer());
if (!image.ok || createHash('sha256').update(bytes).digest('hex') !== '159442c4a9bb217781dc8aca5e696bbb3d2285747e1f7da7ba343da803db9d07') throw Error('unverified cover');
const { sourceId, sourceName, comic } = entry;
const id = 'comic:' + sourceId + ':' + comic.id;
const item = {
  id, bookId:id, source:'comic', ext:'comic', size:0, title:'血之辙', author:comic.subtitle,
  comic:{sourceId,sourceName,comicId:comic.id}, cover:'data:image/jpeg;base64,'+bytes.toString('base64'),
  progress:{index:0,page:18,chapter:'1',percent:0.02}, addedAt:Date.now()
};
await run(`
  const db = await new Promise((resolve,reject) => {
    const req=indexedDB.open('librarium',1);
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
  const tx=db.transaction('shelf','readwrite');
  const complete=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error)});
  const item=${JSON.stringify(item)};
  tx.objectStore('shelf').put(item,item.id);
  await complete; db.close();
  localStorage.setItem('librarium.theme','dark');
  setTimeout(()=>location.reload(),1800);`);
await sleep(5500);
await shot('blood', `
  await wait(()=>!$('.splash') && document.documentElement.dataset.theme==='dark' && $('.route.is-active .hero-title')?.textContent.includes('血之辙'), 'dark resume',55000);
  await cover('.pick-cover');
  await wait(()=>$('.route.is-active .stats .stat strong') && $('.route.is-active .pick-behind img'), 'catalog',35000);
  await sleep(4200);
  return [...document.querySelectorAll('.route.is-active .stats .stat strong')].map(s=>s.textContent).join(' | ');`);
await shot('detail', `
  $('.route.is-active .pick-actions button[aria-label="下一本"]').click();
  await wait(()=>$('.route.is-active .hero-title') && !$('.route.is-active .hero-title').textContent.includes('血之辙') && button('.route.is-active .hero-cta button','查看详情'), 'novel');
  await sleep(1600);
  button('.route.is-active .hero-cta button','查看详情').click();
  await wait(()=>$('.sheet-title') && !$('.sheet.is-partial'), 'full book details');
  await cover('.sheet-cover-wrap');
  await sleep(2600);`);
