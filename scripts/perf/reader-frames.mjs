// Fixture-only rendering benchmark. node scripts/perf/reader-frames.mjs <tag> <rounds=3> <baseline|ab> [main|memo]
// Alternation: A/B, B/A, A/B. Both use the same untouched transport modules.
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {mkdirSync,writeFileSync,readFileSync,unlinkSync} from 'node:fs';
import {createServer} from 'vite';
import sharp from 'sharp';
import {createHash} from 'node:crypto';
import bundled from '../../src/comic/default-sources.js';
const [tag='main',rounds='3',selection='baseline',control='main']=process.argv.slice(2);
const require=createRequire('C:/Users/ys221/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json');
const {chromium}=require('playwright');
const baseline=(control==='memo'?readFileSync('scripts/perf/reader-memo.fixture.txt','utf8'):execFileSync('git',['show','3781fae:src/pages/ComicReader.jsx'],{encoding:'utf8'})).replaceAll("'../","'/src/");
writeFileSync('scripts/perf/reader-main.fixture.jsx',baseline);
const out='release/verification/reader-r13',snapshots=out;mkdirSync(out,{recursive:true});mkdirSync(snapshots,{recursive:true});
const images={};
for(const [name,width,height] of [['page',1600,2260],['strip',800,12000]]){
 images[name]={width,height,bytes:await sharp('public/covers/featured/1779.webp').resize(width,height,{fit:'fill'}).jpeg({quality:85}).toBuffer()};
}
let server,browser;
const sha=s=>createHash('sha256').update(s.replaceAll('\r\n','\n')).digest('hex');
const report={tag,at:new Date().toISOString(),candidateSHA:sha(readFileSync('src/pages/ComicReader.jsx','utf8')),baseline:control==='memo'?'memo-only':'3781fae',viewport:{width:402,height:874,dpr:3,cpu:4},latency:350,images:Object.fromEntries(Object.entries(images).map(([k,v])=>[k,{width:v.width,height:v.height,bytes:v.bytes.length}])),runs:[]};
async function run(variant,kind,round){
 const ctx=await browser.newContext({viewport:{width:402,height:874},deviceScaleFactor:3,isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 Version/18.5 Mobile/15E148 Safari/604.1'});
 const page=await ctx.newPage(),errors=[],blocked=[],requests=[];
 try{
  await ctx.route('**/*',route=>{const u=new URL(route.request().url());if(u.hostname==='127.0.0.1')return route.continue();if(u.hostname==='fonts.loli.net')return route.fulfill({contentType:'text/css',body:''});blocked.push(u.href);return route.abort()});
  // Load Vite's React preamble and styles, without booting App/catalogue or any source discovery.
  await page.route('**/src/main.jsx',route=>route.fulfill({contentType:'application/javascript',body:''}));
  page.on('pageerror',e=>errors.push(e.message));
  await page.exposeBinding('__fixtureHTTP',async(_,o)=>{if(!o.url.startsWith('https://reader.fixture/'))throw Error('Blocked native request '+o.url);requests.push(o.url);await new Promise(r=>setTimeout(r,350));return {status:200,headers:{'Content-Type':'image/jpeg'},data:images[kind].bytes.toString('base64'),url:o.url}});
  await page.addInitScript(()=>{if(self!==top)return;sessionStorage.setItem('librarium.splash','1');const names={CapacitorHttp:['request'],EbookNative:['ready','setBars','setImmersive','consumeFile','addListener','removeListener','haptic','prepareHaptics','accessibility','setBackground'],App:['addListener','removeListener','getState']};window.Capacitor={isNativePlatform:()=>true,getPlatform:()=> 'ios',platform:'ios',PluginHeaders:Object.entries(names).map(([name,methods])=>({name,methods:methods.map(name=>({name,rtype:name==='addListener'?'callback':'promise'}))})),nativePromise:async(p,m,o)=>p==='CapacitorHttp'?window.__fixtureHTTP(o):{},nativeCallback:()=> 'fixture'};});
  await page.goto('http://127.0.0.1:5196');await page.waitForLoadState('networkidle');
  await page.evaluate(async({variant,kind,runtime})=>{
   await Promise.all(['tokens','base','app','home','accounts','light','mobile'].map(n=>import(`/src/styles/${n}.css`)));
   document.documentElement.classList.add('platform-capacitor','ui-mobile','platform-ios');const style=document.documentElement.style;style.setProperty('--native-safe-top','62px');style.setProperty('--native-safe-bottom','34px');
   localStorage.setItem('librarium.comic.reader',JSON.stringify({mode:kind==='strip'?'scroll':'page'}));
   const {idbSet}=await import('/src/lib/idb.js');
   const code=`class ReaderFixture extends ComicSource{name='渲染夹具';key='komga';version='1';comic={loadInfo:async()=>new ComicDetails({title:'本地渲染夹具',chapters:new Map([['1','第1话'],['2','第2话'],['3','第3话']])}),loadEp:async(c,ep)=>{await new Promise(r=>setTimeout(r,160));return {images:Array.from({length:200},(_,i)=>'https://reader.fixture/'+ep+'/'+i+'.jpg')}}}}`;
   await idbSet('kv','comic:sources',[{id:'render:fixture',repo:'render',key:'komga',name:'渲染夹具',className:'ReaderFixture',enabled:true,code}]);await idbSet('kv','comic:defaults',999);await idbSet('kv','comic:runtime:render',{code:runtime});await idbSet('kv','comic:progress',[]);
   const {default:React}=await import('/node_modules/.vite/deps/react.js');const {default:{createRoot}}=await import('/node_modules/.vite/deps/react-dom_client.js');const transformed=await(await fetch('/src/pages/ComicReader.jsx')).text();const routerPath=transformed.match(/from ["']([^"']*react-router-dom[^"']*)/)[1];const {MemoryRouter,Routes,Route}=await import(routerPath);const {default:Reader}=await import(variant==='baseline'?'/scripts/perf/reader-main.fixture.jsx':'/src/pages/ComicReader.jsx');const {default:Sheet}=await import('/src/components/BookSheet.jsx');const {UIProvider,useUIActions}=await import('/src/lib/ui.jsx');
   const root=createRoot(document.getElementById('root')),h=React.createElement;
   const book={id:'comic:render:fixture:book',source:'comic',title:'本地渲染夹具',author:'Fixture',tags:[],downloads:[],comics:[{sourceId:'render:fixture',sourceName:'渲染夹具',comicId:'book',title:'本地渲染夹具'}]};
   function Open(){const {openBook}=useUIActions();React.useEffect(()=>openBook(book),[]);return h(Sheet)}
   window.mountReader=()=>root.render(h(MemoryRouter,{key:'reader',initialEntries:['/read/comic/render%3Afixture/book/0']},h(UIProvider,null,h(Routes,null,h(Route,{path:'/read/comic/:sourceId/:comicId/:index',element:h(Reader)})))));
   root.render(h(MemoryRouter,null,h(UIProvider,null,h(Open),h(Routes,null,h(Route,{path:'/read/comic/:sourceId/:comicId/:index',element:h(Reader)})))));
  },{variant,kind,runtime:bundled.runtime});
  await page.waitForSelector('.cs-read-row .btn-gold');await page.waitForTimeout(500);
  const cdp=await ctx.newCDPSession(page);await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
  await page.evaluate(()=>{
   window.__frames=[];window.__loaf=[];window.__long=[];window.__record=false;
   new PerformanceObserver(l=>{if(__record)__loaf.push(...l.getEntries().map(e=>({start:e.startTime,duration:e.duration,blocking:e.blockingDuration,styleAndLayout:e.styleAndLayoutStart?e.startTime+e.duration-e.styleAndLayoutStart:0,scripts:e.scripts.map(s=>({source:s.sourceURL,function:s.sourceFunctionName,invoker:s.invoker,duration:s.duration,forcedLayout:s.forcedStyleAndLayoutDuration}))})))}).observe({type:'long-animation-frame'});
   new PerformanceObserver(l=>{if(__record)__long.push(...l.getEntries().map(e=>e.duration))}).observe({type:'longtask'});
   function tick(t){if(__record)__frames.push(t);requestAnimationFrame(tick)}requestAnimationFrame(tick);
   window.startFrames=()=>{__frames=[];__loaf=[];__long=[];__record=true};window.stopFrames=()=>{__record=false;return {frames:__frames,loaf:__loaf,long:__long}};
  });
  const scenes={};
  async function scene(name,fn){await page.evaluate(()=>startFrames());const start=Date.now();await fn();await page.waitForTimeout(200);const raw=await page.evaluate(()=>stopFrames());const gaps=raw.frames.slice(1).map((t,i)=>t-raw.frames[i]).sort((a,b)=>a-b),q=x=>gaps[Math.min(gaps.length-1,Math.floor(gaps.length*x))]||0;scenes[name]={elapsed:Date.now()-start,frames:gaps.length,p50:q(.5),p95:q(.95),p99:q(.99),max:gaps.at(-1)||0,over33:gaps.filter(x=>x>33.4).length,longBlocking:raw.long.reduce((s,d)=>s+Math.max(0,d-50),0),loafBlocking:raw.loaf.reduce((s,e)=>s+e.blocking,0),styleAndLayout:raw.loaf.reduce((s,e)=>s+e.styleAndLayout,0),raw};console.log(variant,kind,round,name,JSON.stringify({...scenes[name],raw:undefined}));}
  const visible=()=>page.waitForFunction(()=>{const el=document.querySelector('.cr-scroll');return [...(el?.querySelectorAll('img')||[])].some(i=>i.complete&&i.naturalWidth&&getComputedStyle(i.closest('.cr-frame')||i).visibility!=='hidden')});
  await scene('entry',async()=>{await page.locator('.cs-read-row .btn-gold').click();await visible();await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))});
  await page.waitForTimeout(700);await page.locator('.cr-scroll').screenshot({path:`${snapshots}/${tag}-${variant}-${kind}-${round}.png`});
  if(kind==='strip'){
   // Exact ten viewport lengths down, then back; CDP compositor touch input.
   const height=await page.locator('.cr-scroll').evaluate(e=>e.clientHeight);
   const positions=[];await scene('scroll',async()=>{for(const dir of [1,-1]){for(let n=0;n<20;n++){const y=dir>0?740:160;await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:201,y}]});for(let k=1;k<=10;k++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:201,y:y-dir*(height/2+15)*k/10}]});await page.waitForTimeout(16)}await page.waitForTimeout(140);await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:201,y:y-dir*(height/2+15)}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});}const top=await page.locator('.cr-scroll').evaluate(e=>e.scrollTop);positions.push(top);if(dir===1&&(top<height*9||top>height*11))throw Error('Touch scroll distance '+top);if(dir===-1&&top>height/2)throw Error('Touch return '+top);}});scenes.scroll.positions=positions;

  }else{
   // Begin 10 pages before the chapter boundary: 20 real turns, crossing once.
   await page.keyboard.press('t');await page.locator('[aria-label="关闭面板"]').click();
   await page.locator('.rd-dock [data-seg]').filter({hasText:'进度'}).click();
   await page.locator('input[aria-label="本话进度"]').evaluate(input=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'190');input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}))});
   await page.locator('[aria-label="关闭面板"]').click();await page.waitForFunction(()=>document.querySelector('.cr-frame.is-visible [data-image="190"]')?.naturalWidth>0);
   await scene('turns',async()=>{for(let n=0;n<20;n++){await page.keyboard.press('ArrowRight');await page.waitForFunction(index=>document.querySelector('.cr-frame.is-visible [data-image=\"'+index+'\"]')?.naturalWidth>0,(191+n)%200);await page.waitForTimeout(180)}await visible()});
  }
  await page.waitForTimeout(600);await scene('chrome',async()=>{for(let n=0;n<3;n++){await page.locator('.cr-scroll').tap({position:{x:201,y:350}});await page.waitForTimeout(450)}await page.keyboard.press('t');await page.waitForSelector('.panel-toc');await page.waitForTimeout(450);await page.locator('[aria-label="关闭面板"]').click();await page.waitForTimeout(450)});
  if(errors.length||blocked.length)throw Error(JSON.stringify({errors,blocked}));
  const motion=await page.evaluate(()=>['.rd-top','.rd-bottom','.rd-stage','.rd-ribbon','.rd-dock'].map(selector=>{const s=getComputedStyle(document.querySelector(selector));return {selector,animation:s.animation,transition:s.transition,backdrop:s.backdropFilter}}));
  const styleIDs=await page.evaluate(()=>[...document.querySelectorAll('style[data-vite-dev-id]')].map(e=>e.getAttribute('data-vite-dev-id').replaceAll('\\','/')));
  for(const name of ['comic','reader'])if(styleIDs.filter(id=>id.endsWith('/src/styles/'+name+'.css')).length!==1)throw Error('Duplicate/missing reader stylesheet '+name);
  const result={variant,kind,round,motion,styleIDs,scenes,requests:requests.length,errors,blocked};report.runs.push(result);writeFileSync(`${out}/${tag}.json`,JSON.stringify(report,null,2));
 }finally{await ctx.close()}
}
try{
 server=await createServer({server:{host:'127.0.0.1',port:5196,strictPort:true}});await server.listen();browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 for(let round=1;round<=+rounds;round++){const variants=selection==='baseline'?['baseline']:round%2?['baseline','candidate']:['candidate','baseline'];for(const v of variants)for(const kind of ['strip','page'])await run(v,kind,round)}
}finally{await browser?.close();await server?.close();for(const f of ['scripts/perf/reader-main.fixture.jsx','scripts/perf/reader-main.comic.css','scripts/perf/reader-main.reader.css'])try{unlinkSync(f)}catch{}}
