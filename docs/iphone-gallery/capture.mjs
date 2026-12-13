// GitHub Actions only. The installed app uses production web assets and the Debug simulator tour bridge.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const [device, out] = process.argv.slice(2);
const sim = (...args) => execFileSync('xcrun', ['simctl', ...args], { timeout: 60000 }).toString().trim();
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
    if (Date.now() - start > 100000) throw Error('bridge timeout ' + n);
    await sleep(300);
  }
  const result = JSON.parse(readFileSync(file));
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
  // Only the author's live listing is searched. Do not use the general manga or novel catalogs.
  localStorage.setItem('librarium.plugins', JSON.stringify(['mojimoon','public']));
  const db = await new Promise((resolve,reject) => {
    const req = indexedDB.open('librarium',1);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const source = ${JSON.stringify({"bookSourceName":"80% Relatable","bookSourceUrl":"https://8pr.itch.io","searchUrl":"https://8pr.itch.io/mrrd","ruleSearch":{"bookList":"@css:html","name":"@css:.upload_name strong[title$=\".epub\"]@text##\\.epub[\\s\\S]*$","bookUrl":"@css:a.action_btn[href$=\"#comments\"]@href","coverUrl":"@css:div.screenshot_list a@href","intro":"@css:meta[name=\"description\"]@content","author":"@css:.game_info_panel_widget a[href=\"https://8pr.itch.io\"]@text"}})};
  const tx = db.transaction('kv','readwrite'), kv = tx.objectStore('kv');
  const complete = new Promise((resolve,reject) => { tx.oncomplete=resolve; tx.onabort=()=>reject(tx.error); });
  kv.put([], 'comic:sources'); kv.put(2, 'comic:defaults');
  kv.put([{ id:'mrrd', source, enabled:true, addedAt:Date.now() }], 'legado:sources');
  kv.put(2, 'legado:defaults:1');
  await complete; db.close();
  location.hash='#/shelf';
  setTimeout(()=>location.reload(),1800);`);
await sleep(5500);
// File input, via the same import path as the shelf's document picker. Never write test book data to the app database.
const data = readFileSync(process.env.GALLERY_EPUB).toString('base64');
await shot('shelf', `
  const input = await wait(()=>$('.route.is-active .shelf-page input[type=file]'), 'shelf');
  const bytes=Uint8Array.from(atob('${data}'), c=>c.charCodeAt(0));
  const files=new DataTransfer();
  files.items.add(new File([bytes],'Mythic-Rarity Raid Drops.epub',{type:'application/epub+zip'}));
  input.files=files.files;
  input.dispatchEvent(new Event('change',{bubbles:true}));
  await cover('.shelf-cover');
  await sleep(3000);`);
await shot('cover', `
  $('.shelf-cover').click();
  await wait(()=>$('.rd-content.is-ready iframe'), 'reader');
  await sleep(2000);`);
const tab = name => `
  $('.rd-menu-trigger')?.click(); await sleep(600);
  (await wait(()=>button('.rd-dock button','${name}'), 'tab')).click();
  await wait(()=>$('.rd-panel'),'panel');`;
await shot('contents', tab('目录') + `await wait(()=>$('.rd-toc li button'), 'chapters');`);
await shot('reading', `
  const chapter = await wait(()=>[...document.querySelectorAll('.rd-toc li button')].find(b=>b.textContent.includes('Level 1-1')), 'Level 1-1');
  chapter.click(); await sleep(2600);
  await wait(()=>!$('.rd-panel') && $('.rd-content.is-ready iframe'),'chapter open');
  if ($('.reader2.is-open')) $('.reader2').dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:innerWidth/2,clientY:innerHeight/2}));
  await wait(()=>!$('.reader2.is-open'),'hide reader controls');`);
// Reopen at the saved position via the ordinary shelf, so the chapter return stack is empty.
await run(`
  location.hash='#/shelf';
  await wait(()=>$('.route.is-active .shelf-cover'), 'back to shelf');
  await sleep(1800);
  $('.route.is-active .shelf-cover').click();
  await wait(()=>$('.rd-content.is-ready iframe'), 'resume'); await sleep(3000);`);
await shot('type', tab('字体'));
await shot('paper', tab('纸张'));
await shot('day', `
  button('.rd-papers button','纸白').click(); await sleep(800); $('.rd-scrim')?.click();
  await sleep(600);
  if ($('.reader2.is-open')) $('.reader2').dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:innerWidth/2,clientY:innerHeight/2}));
  await wait(()=>$('.reader2[data-theme="light"]:not(.is-open)'), 'day mode');`);
await shot('home', `
  location.hash='#/';
  await wait(()=>$('.route.is-active .hero-title')?.textContent.includes('Mythic'), 'recent book');
  await cover('.pick-cover'); await sleep(1800);`);
await shot('search', `
  location.hash='#/search?q=Mythic-Rarity';
  await wait(()=>$('.route.is-active .result strong')?.textContent.includes('Mythic'), 'live listing',45000);
  await cover('.result');
  document.activeElement?.blur(); await sleep(900);`);
await shot('detail', `
  document.activeElement?.blur();
  $('.route.is-active .result').click();
  await wait(()=>$('.sheet-title')?.textContent.includes('Mythic'),'sheet');
  await cover('.sheet-cover-wrap');`);
