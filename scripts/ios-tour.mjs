// iPhone 模拟器里的界面巡检：真 App（调试版，-EBOOK_TOUR 启动）里一屏一屏走过去，每屏用 simctl 截整屏
// （带状态栏、灵动岛 / 刘海、Home 横条），顺手查有没有横向溢出、标签栏是不是压在 Home 横条上。
// 通道见 ios/App/App/EbookNative.swift 的 startTour：往 App 的 Documents/tour/ 写 cmd-<n>.js，App 跑完写 res-<n>.json。
//
//   node scripts/ios-tour.mjs <模拟器 UDID> <输出目录> <light|dark>
//   结果：<输出目录>/<序号>-<名字>.png，<输出目录>/tour.json（每一步的检查结果）
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [device, out, appearance = 'light'] = process.argv.slice(2);
if (!device || !out) { console.error('usage: node scripts/ios-tour.mjs <udid> <out-dir> [light|dark]'); process.exit(2); }
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const data = execFileSync('xcrun', ['simctl', 'get_app_container', device, 'app.librarium.reader', 'data']).toString().trim();
const dir = join(data, 'Documents', 'tour');
mkdirSync(dir, { recursive: true });

// 每段 JS 前面都带上这些
const HELPERS = `
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const until = async (fn, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { try { const v = fn(); if (v) return v; } catch {} await sleep(250); } return null; };
const byText = (sel, re) => $$(sel).find(b => re.test(b.textContent || ''));
// 按坐标点：阅读器按点的位置分左翻 / 右翻 / 中间开菜单，el.click() 的坐标是 0
const tap = (x, y) => { const el = document.elementFromPoint(x, y); el?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window })); return el ? el.tagName + '.' + String(el.className).slice(0, 40) : 'nothing'; };
// 首屏及滚动时，背景始终从屏幕顶端绘制，系统图标下方不能叠回实色或模糊层。
const checkFullScreen = () => {
  const glass = $('.library-glass')?.getBoundingClientRect();
  if (!glass || Math.abs(glass.top) > 1 || glass.bottom < innerHeight - 1 || $('.status-veil, .ios-edge-top'))
    throw Error('书库没有覆盖整个视口或顶部仍然有遮罩');
};
const page = () => {
  const r = document.documentElement, cs = getComputedStyle(r), bar = $('.lg-tabbar');
  const b = bar?.getBoundingClientRect();
  return {
    hash: location.hash, w: innerWidth, h: innerHeight,
    blocked: window.__readerFixture?.blocked,
    errors: window.__readerFixture?.errors,
    overflowX: r.scrollWidth > innerWidth + 1,
    safeTop: cs.getPropertyValue('--native-safe-top').trim() || cs.getPropertyValue('--safe-top').trim(),
    safeBottom: cs.getPropertyValue('--native-safe-bottom').trim() || cs.getPropertyValue('--safe-bottom').trim(),
    tabbar: b && b.width ? { top: Math.round(b.top), bottom: Math.round(b.bottom) } : null,
    // 横向超出屏幕的元素（只记前几个，宽的在前）
    wide: $$('body *').filter(e => { const q = e.getBoundingClientRect(); return q.width > 0 && (q.right > innerWidth + 1 || q.left < -1) && getComputedStyle(e).position !== 'fixed'; })
      .filter(e => !e.closest('.mw-wall, .world-switch, [class*=carousel], [class*=scroller], .cr-scroll, .rd-track, ol, .chips, .explore-kind'))
      .slice(0, 5).map(e => e.tagName.toLowerCase() + '.' + String(e.className).split(' ')[0]),
  };
};
`;

let n = 0;
async function run(name, body, timeout = 120000) {
  const i = n++;
  const tmp = join(dir, `cmd-${i}.tmp`);
  writeFileSync(tmp, `${HELPERS}\nconst __r = await (async () => { ${body} })();\nreturn JSON.stringify({ r: __r === undefined ? null : __r, page: page() });`);
  renameSync(tmp, join(dir, `cmd-${i}.js`));
  const res = join(dir, `res-${i}.json`), t = Date.now();
  while (!existsSync(res)) {
    if (Date.now() - t > timeout) return { name, ok: false, error: `${timeout / 1000}s 没回` };
    await sleep(300);
  }
  await sleep(100);
  const r = JSON.parse(readFileSync(res, 'utf8'));
  if (!r.ok) return { name, ok: false, error: r.error };
  try { const v = JSON.parse(r.value); return { name, ok: true, result: v.r, page: v.page }; } catch { return { name, ok: false, error: '巡检结果格式错误' }; }
}

let shotNo = 0;
const report = [];
async function step(name, body, { settle = 1200, timeout } = {}) {
  const r = await run(name, body, timeout);
  await sleep(settle);
  const file = join(out, `${String(++shotNo).padStart(2, '0')}-${name}.png`);
  try { execFileSync('xcrun', ['simctl', 'io', device, 'screenshot', file], { stdio: 'ignore' }); } catch (e) { r.ok = false; r.error ||= String(e.message || e).slice(0, 120); }
  report.push(r);
  console.log(`${r.ok ? 'ok ' : 'ERR'} ${name}${r.ok ? '' : ' ' + r.error}${r.page?.overflowX ? ' [横向溢出 ' + r.page.wide.join(' ') + ']' : ''} ${r.result ? JSON.stringify(r.result).slice(0, 160) : ''}`);
  return r;
}

// App 起来、首页渲染出来；起不来（闪退、通道没开）就别一屏屏干等了
const boot = await run('boot', `if (window.__readerFixture?.host !== 'reader.fixture') throw Error('缺少离线夹具');
  return await until(() => !$('.splash') && $('.route.is-active .hero-cta') && $('.lg-tabbar') && window.__readerFixture.hits.out === 3 && 'ready', 60000);`, 90000);
if (!boot.ok || boot.result !== 'ready') {
  try { execFileSync('xcrun', ['simctl', 'io', device, 'screenshot', join(out, '00-boot-failed.png')], { stdio: 'ignore' }); } catch { /* 截不到就算了 */ }
  writeFileSync(join(out, 'tour.json'), JSON.stringify([boot], null, 1));
  console.log('App 没起来：' + boot.error);
  process.exit(1);
}

// Real WKWebView glass interaction: press, drag and release the actual control.
await step('tab-glass-held', `const bar=$('.lg-tabbar'); const items=$$('.lg-tabbar > .lg-tabs > a');
  if(!bar || items.length<3) throw Error('标签栏不可用');
  const a=items[0].getBoundingClientRect(),b=items[2].getBoundingClientRect();window.__glassEnd={x:b.x+b.width/2,y:b.y+b.height/2};
  bar.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:73,isPrimary:true,pointerType:'touch',clientX:a.x+a.width/2,clientY:a.y+a.height/2}));
  for(let n=1;n<=8;n++){bar.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:73,isPrimary:true,pointerType:'touch',clientX:(a.x+a.width/2)+(b.x+b.width/2-a.x-a.width/2)*n/8,clientY:b.y+b.height/2}));await sleep(18);}
  // 冷启动的首帧可能晚于定时器。先让最后一次 pointermove 绘制，再检查按住位置。
  await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
  await sleep(300);const lens=$('.lg-lens'),q=lens.getBoundingClientRect(),canvas=bar.querySelector('canvas');
  const optical=bar.hasAttribute('data-glass-moving');
  const probe=document.createElement('div');probe.style.cssText='position:fixed;visibility:hidden;padding-bottom:var(--safe-b)';document.body.append(probe);
  const safe=parseFloat(getComputedStyle(probe).paddingBottom);probe.remove();
  return {visible:getComputedStyle(lens).visibility,filter:getComputedStyle(lens).backdropFilter||getComputedStyle(lens).webkitBackdropFilter,w:q.width,h:q.height,barH:bar.clientHeight,
    slotW:b.width,safe,dy:q.y+q.height/2-window.__glassEnd.y,bottomGap:innerHeight-q.bottom,
    painted:optical?!!(canvas?.width&&canvas.height&&getComputedStyle(canvas).opacity>0):getComputedStyle(lens).opacity>0, delta:q.x+q.width/2-window.__glassEnd.x};`,{settle:150});
await step('tab-glass-rest', `const bar=$('.lg-tabbar');bar.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:73,isPrimary:true,pointerType:'touch',clientX:__glassEnd.x,clientY:__glassEnd.y}));await until(()=>!bar.hasAttribute('data-lifted'),3000);
  const p=$('.lg-pill').getBoundingClientRect(),a=$('.lg-tabbar a.active')?.getBoundingClientRect();return {delta:a?p.x+p.width/2-a.x-a.width/2:999,lifted:bar.hasAttribute('data-lifted'),target:location.hash};`,{settle:100});
const sheetEdges = async () => step('sheet-safe-corners', `const s=$('.sheet'),q=s.getBoundingClientRect(),probe=document.createElement('div');probe.style.cssText='position:fixed;visibility:hidden;padding-bottom:var(--safe-b)';document.body.append(probe);const safe=parseFloat(getComputedStyle(probe).paddingBottom)||0;probe.remove();
  const body=s.querySelector('.sheet-body');const last=s.querySelector('.cx-chapter-list li:last-child');const old=body.scrollTop;body.scrollTop=body.scrollHeight;await sleep(100);const lastBottom=last.getBoundingClientRect().bottom,bodyBottom=body.getBoundingClientRect().bottom;body.scrollTop=old;return {gap:innerHeight-q.bottom,safe,radius:parseFloat(getComputedStyle(s).borderBottomLeftRadius),left:q.left,right:q.right,width:innerWidth,lastBottom,bodyBottom};`,{settle:100});
const readerTurns = async () => step('comic-page-turns', `const mode=byText('.rd-dock button',/^阅读方式$/);mode?.click();await sleep(200);byText('.rd-settings button',/^左右翻页$/)?.click();$('.rd-scrim')?.click();
  const ready=()=>$$('.cr-frame.is-visible img').some(i=>i.complete&&i.naturalWidth);if(!await until(ready,20000))throw Error('翻页模式没有显示正文');
  const before=$('.rd-ambient-bottom span')?.textContent||'';const match=before.match(/[0-9]+/g);const start=+(match?.[0]||1)-1,total=+(match?.[1]||1);let record=true,black=0,frames=0;
  function sample(){if(!record)return;frames++;if(!ready())black++;requestAnimationFrame(sample)}requestAnimationFrame(sample);
  const turns=[];try{for(let n=1;n<=Math.min(5,total-start-1);n++){const at=Date.now();tap(innerWidth*.8,innerHeight*.5);const target=start+n;const loaded=await until(()=>$$('.cr-frame.is-visible img').some(i=>i.dataset.image===String(target)&&i.complete&&i.naturalWidth),20000);turns.push({ms:Date.now()-at,loaded:!!loaded});if(!loaded)break;await sleep(200);}}finally{record=false;}
  return {turns,black,frames,total};`,{settle:200,timeout:150000});
const readerChrome = async () => step('comic-reader-chrome', `
  if ($('.comic-reader2.is-open')) {
    tap(innerWidth / 2, innerHeight / 2);
    if (!await until(() => $('.comic-reader2 .rd-menu-trigger'), 3000)) throw Error('阅读菜单没有收起');
  }
  tap(innerWidth / 2, innerHeight / 2);
  return !!await until(() => $('.comic-reader2.is-open .rd-bottom.show .rd-dock'), 3000);`);
const home = async () => step('home', `location.hash = '#/'; scrollTo(0,0);
  if (!matchMedia('(prefers-color-scheme: ' + document.documentElement.dataset.theme + ')').matches) throw Error('模拟器系统外观未生效');
  const label = await until(() => $('.route.is-active .home .feature-label'));
  checkFullScreen();
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;visibility:hidden;padding-top:var(--safe-t)';
  document.body.append(probe);
  const safe = parseFloat(getComputedStyle(probe).paddingTop);
  probe.remove();
  if (!label || label.getBoundingClientRect().top < safe) throw Error('推荐文字进入了状态栏');
  return document.documentElement.dataset.theme;`);
const shelf = async () => step('shelf', `location.hash = '#/shelf';
  return await until(() => byText('.route.is-active .shelf-item .shelf-ext', /^漫画$/) && '漫画');`);
const plugins = async () => step('plugins', `location.hash = '#/plugins';
  const section=await until(() => $('.route.is-active #comicsources .bs-list'));
  const toggle = await until(() => $('.route.is-active .upd-preference [role="switch"]:enabled'));
  const status = await window.Capacitor.Plugins.ReleaseAlerts.getStatus();
  if (status.enabled !== false || toggle?.getAttribute('aria-checked') !== 'false') throw Error('新版通知未保持默认关闭');
  section.scrollIntoView({block:'center'});
  return [...section.querySelectorAll('.bs-name strong')].map(el=>el.textContent);`);

if (appearance === 'dark') {
  // 模拟器已经切到深色：外观选「跟随系统」，App 跟着变深色
  await step('appearance-system', `location.hash = '#/plugins';
    const button = await until(() => [...document.querySelectorAll('.route.is-active [aria-label="外观"] button')].find(b => b.textContent.trim() === '跟随系统'));
    if (!button) throw Error('没有找到当前页面的外观设置');
    button.click();
    await until(() => document.documentElement.getAttribute('data-theme') === 'dark', 5000);
    return {theme: document.documentElement.getAttribute('data-theme'), systemDark: matchMedia('(prefers-color-scheme: dark)').matches, selected: button.getAttribute('aria-checked')};`);
  await home();
  await step('explore-comic', `location.hash = '#/explore'; await until(() => $('.route.is-active .explore-kind')); byText('.route.is-active .explore-kind .chip', /^漫画$/)?.click();
    return await until(() => $$('.route.is-active .explore-comic .mw-tile').length > 4, 90000) && $$('.route.is-active .explore-comic .mw-tile').length;`, { settle: 3000 });
  await step('comic-sheet', `$('.route.is-active .explore-comic .mw-tile')?.click(); return await until(() => $$('.sheet .cx-chapter-list li').length, 60000);`, { settle: 2000 });
  await sheetEdges();
  await step('comic-reader', `const b = byText('.sheet .cs-read-row button, .sheet button', /开始看|继续看/); b?.click();
    return await until(() => [...document.querySelectorAll('.cr-scroll img')].some(i => i.complete && i.naturalWidth), 60000) && 'image';`, { settle: 2500 });
  await readerTurns();
  await readerChrome();
  await shelf();
  await plugins();
} else {
  await home();
  await step('home-scrolled', `scrollTo(0, 900); await sleep(600); checkFullScreen(); return scrollY;`);
  await step('explore-novel', `scrollTo(0, 0); location.hash = '#/explore'; await until(() => $('.route.is-active .explore-kind'));
    byText('.route.is-active .explore-kind .chip', /^轻小说$/)?.click(); return await until(() => $$('.route.is-active .mw-tile').length, 30000) && $$('.route.is-active .mw-tile').length;`, { settle: 2500 });
  await step('explore-comic-top', `byText('.route.is-active .explore-kind .chip', /^漫画$/)?.click(); scrollTo(0, 0);
    return await until(() => $$('.route.is-active .explore-comic .mw-tile').length > 4, 90000) && $$('.route.is-active .explore-comic .mw-tile').length;`, { settle: 4000 });
  await step('comic-disc-covers', `const discs = await until(() => $('.route.is-active .explore-comic .discshelf'), 90000);
    if (!discs) throw Error('漫画光盘架没有出现'); discs.scrollIntoView({block:'center'});
    const ready = await until(() => [...discs.querySelectorAll('.disc-face .cover.is-real img')].filter(i => i.complete && i.naturalWidth > 60 && i.closest('.disc').offsetWidth > 80).length >= 2, 60000);
    return {real: !!ready, count: discs.querySelectorAll('.disc-face .cover.is-real').length};`, {settle:1000,timeout:160000});
  await step('explore-novel-return', `byText('.route.is-active .explore-kind .chip', /^轻小说$/)?.click(); scrollTo(0,0); await sleep(400);
    const page=$('.route.is-active .explore:not([hidden])'), hero=page?.querySelector('.ws');
    return {top:hero?.getBoundingClientRect().top, hidden:$$('.route.is-active .page[hidden]').map(e=>e.getBoundingClientRect().height), padding:parseFloat(getComputedStyle(page).paddingTop)};`,{settle:300});
  await step('explore-comic-return', `byText('.route.is-active .explore:not([hidden]) .explore-kind .chip', /^漫画$/)?.click();scrollTo(0,0);
    return !!await until(()=>$('.route.is-active .explore-comic:not([hidden]) .mw-tile'));`);
  await step('explore-comic-wall', `$('.route.is-active .explore-comic .filters, .route.is-active .filters')?.scrollIntoView({ block: 'start' }); scrollBy(0, -60); await sleep(2500);
    return $$('.route.is-active .explore-comic .mw-tile').slice(0, 6).map(t => t.getAttribute('aria-label') || t.textContent.trim().slice(0, 12));`, { settle: 1500 });
  await step('comic-sheet', `scrollTo(0, 0); await sleep(300); $('.route.is-active .explore-comic .mw-tile')?.click();
    return await until(() => $$('.sheet .cx-chapter-list li').length, 60000);`, { settle: 2000 });
  await step('comic-sheet-chapters', `$('.sheet .sheet-body')?.scrollBy(0, 460); await sleep(600);
    const btns = $$('.sheet .cx-chapter-list button').slice(0, 20).map(b => Math.round(b.getBoundingClientRect().height));
    return { title: $('.sheet-title')?.textContent, minTap: Math.min(...btns) };`);
  await step('comic-shelf-add', `const b = byText('.sheet .cs-read-row button', /加入书架/); b?.click(); return await until(() => byText('.sheet .cs-read-row button', /已在书架/), 20000) ? 'added' : 'not added';`);
  await sheetEdges();
  await step('comic-reader', `const b = byText('.sheet .cs-read-row button', /开始看|继续看/); b?.click();
    return await until(() => $$('.cr-scroll img').some(i => i.complete && i.naturalWidth), 60000) ? 'image shown' : 'no image';`, { settle: 3000 });
  await readerTurns();
  await readerChrome();
  await step('comic-reader-toc', `const t = byText('.rd-dock button, .rd-dock [role=tab]', /目录/); t?.click(); await sleep(800); return !!$('.panel-toc, .rd-toc');`);
  await step('comic-reader-settings', `$('.rd-panel [aria-label="关闭面板"]').click(); await sleep(350);
    byText('.rd-dock [role=tab]', /^阅读方式$/).click();
    return !!await until(() => byText('.rd-settings [aria-selected=true]', /^左右翻页$/));`);
  await step('comic-enhance', `const toggle = $('.cr-enhance-toggle');
    if(toggle?.getAttribute('aria-checked')!=='false') throw Error('画质增强未默认关闭');
    const image = $('.cr-frame.is-visible img');
    const original = image.currentSrc;
    const rect = image.getBoundingClientRect();
    const magnification = Math.min(rect.width/image.naturalWidth,rect.height/image.naturalHeight)*devicePixelRatio;
    toggle.click();
    if(!await until(()=>toggle.getAttribute('aria-checked')==='true',2000)) throw Error('增强开关无响应');
    const enhanced = !!await until(()=>$('.cr-frame.is-visible .cr-enhanced'),magnification>1.05?14000:500);
    toggle.click();
    const restored = !!await until(()=>!$('.cr-enhanced') && toggle.getAttribute('aria-checked')==='false'
      && image.isConnected && image.complete && image.currentSrc===original,3000);
    return {magnification, enhanced, restored};`);
  await step('comic-reader-immersive', `byText('.rd-settings button', /^上下条漫$/).click();
    await until(() => $('.comic-reader2.mode-scrolled .cr-scroll img'));
    $('.rd-scrim').click(); await sleep(500); tap(innerWidth / 2, innerHeight / 2); await sleep(400);
    const st = $('.cr-scroll'), y=st.scrollTop; st.scrollBy(0, innerHeight * 0.8);
    return !!await until(()=>st.scrollTop>y && $('.comic-reader2:not(.is-open) .rd-menu-trigger'),3000);`);
  await shelf();
  await step('search', `location.hash = '#/search?q=' + encodeURIComponent('咒术回战'); return await until(() => /漫画 [1-9]/.test($('.route.is-active .results-count')?.textContent || ''), 60000) ? $('.route.is-active .results-count').textContent : 'no comic results';`, { settle: 2500 });
  await plugins();
  await step('comic-switch-shape', `const switches=$$('#comicsources .switch').slice(0,12);return switches.map(e=>{const r=e.getBoundingClientRect();return {w:r.width,h:r.height};});`,{settle:300});
  await step('novel-sheet', `location.hash = '#/'; await until(()=>$('.route.is-active .home')); scrollTo(0, 0);
    const b = await until(()=>$('.route.is-active .illus-card')); b.scrollIntoView({block:'center'}); await sleep(400);
    const title=b.querySelector('.illus-title').textContent; b.click();
    return !!await until(() => $('.sheet .vol-list') && $('.sheet .sheet-title')?.textContent.startsWith(title.replace(/…$/,'')), 15000);`, { settle: 1800 });
  // 下载按钮先入架、不会自动打开。用固定本地TXT验证真实阅读器，避免把上游下载慢误算成阅读器失败。
  await step('novel-reader', `const id='local:tour-novel';
    const text=['第一章 旅途', ...Array(180).fill('这是一段用于iPhone阅读验收的本地小说正文。'), '第二章 归来', ...Array(120).fill('远处的灯火亮了起来。')].join(String.fromCharCode(10));
    $('.sheet-close').click(); if(!await until(()=>!$('.sheet'),3000))throw Error('详情没有关闭');
    const q=indexedDB.open('reader.fixture',1), db=await new Promise((r,j)=>{q.onsuccess=()=>r(q.result);q.onerror=j});
    await new Promise((r,j)=>{const t=db.transaction(['shelf','blob'],'readwrite');t.objectStore('shelf').put({id,title:'iPhone小说验收',ext:'txt',source:'local',addedAt:Date.now()},id);t.objectStore('blob').put(new Blob([text],{type:'text/plain'}),id);t.oncomplete=r;t.onerror=j});db.close();
    location.hash='#/read/'+encodeURIComponent(id);
    const ok=await until(()=>$('.reader2 .epub-container iframe')?.contentDocument?.body?.textContent?.includes('iPhone阅读验收'),60000);
    return {label:'本地TXT→真实EPUB阅读器',ok:!!ok,hash:location.hash};`, {settle:2000,timeout:90000});
  await step('novel-reader-chrome', `$('.reader2 .rd-menu-trigger')?.click();
    return !!await until(()=>$('.reader2:not(.comic-reader2).is-open .rd-bottom.show .rd-dock'),5000);`);
}

// 检查实际内容：命令成功执行不代表漫画出图/目录就绪。
const required = {
  'home': r => r === appearance,
  'home-scrolled': r => r > 0,
  'shelf': r => r === '漫画',
  'plugins': r => r?.length === 1 && r[0] === '本地漫画',
  // The held capsule grows with the tab slot. Check the settled, unforced
  // gesture at both ends of the size range, including clearance for Home.
  'tab-glass-held': r => {
    if (!r || r.visible !== 'visible' || !/blur/.test(r.filter) || !r.painted) return false;
    const expectedW = r.slotW + 22;
    const expectedH = Math.min(r.barH + 12, expectedW * .85);
    return Math.abs(r.w - expectedW) < 3 && Math.abs(r.h - expectedH) < 3 &&
      Math.abs(r.delta) < 2 && Math.abs(r.dy) < 1 && r.bottomGap >= (r.safe === 0 ? 6 : 15);
  },
  'tab-glass-rest': r => Math.abs(r?.delta)<1 && !r.lifted && r.target === '#/shelf',
  'sheet-safe-corners': r => r?.gap>=Math.max(8,r.safe)-1 && r.radius>=30 && r.left>=0 && r.right<=r.width && r.lastBottom>0 && r.lastBottom<r.bodyBottom-8,
  'comic-page-turns': r => r?.total===12 && r.turns.length===5 && r.turns.every(t=>t.loaded) && r.frames>0 && r.black===0,
  'comic-disc-covers': r => r?.real === true && r.count >= 2,
  'explore-novel-return': r => r?.top >= 0 && r.padding >= 8 && r.padding <= 100 && Math.abs(r.top-r.padding)<2 && r.hidden.every(h=>h===0),
  'comic-switch-shape': r => r?.length > 0 && r.every(s=>Math.abs(s.w-51)<.1&&Math.abs(s.h-31)<.1),
  'appearance-system': r => r?.theme === 'dark' && r?.systemDark && r?.selected === 'true',
  'explore-novel': r => Number(r) > 0,
  'explore-comic': r => Number(r) > 4,
  'explore-comic-top': r => Number(r) > 4,
  'explore-comic-return': r => r === true,
  'explore-comic-wall': r => r?.length >= 5 && r.every(Boolean),
  'comic-sheet': r => Number(r) === 36,
  'comic-sheet-chapters': r => r?.minTap>=44 && !!r.title,
  'comic-reader': r => r === 'image' || r === 'image shown',
  'comic-reader-toc': r => r === true,
  'comic-reader-chrome': r => r === true,
  'comic-reader-settings': r => r === true,
  'comic-enhance': r => r?.restored && r.magnification>0 && (r.magnification<=1.05 || r.enhanced),
  'comic-reader-immersive': r => r === true,
  'comic-shelf-add': r => r === 'added',
  'search': r => typeof r === 'string' && /漫画 3 部/.test(r),
  'novel-sheet': r => r === true,
  'novel-reader': r => r?.ok === true,
  'novel-reader-chrome': r => r === true,
};
for (const row of report) if (row.ok && (!required[row.name]?.(row.result) || row.page?.blocked?.length !== 0 || row.page?.errors?.length !== 0)) {
  row.ok = false; row.error = '实际页面未达到预期：' + JSON.stringify(row.result);
}
writeFileSync(join(out, 'tour.json'), JSON.stringify(report, null, 1));
const bad = report.filter(r => !r.ok || r.page?.overflowX);
console.log(`${report.length} 屏，${bad.length} 屏有问题`);
for (const row of bad) console.error(row.name, row.error || '横向溢出');
if (bad.length) process.exitCode = 1;
