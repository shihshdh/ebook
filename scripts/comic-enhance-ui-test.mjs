// node scripts/ios-tour-fixture.mjs release/enhance-web
// node scripts/comic-enhance-ui-test.mjs release/enhance-web
// Offline browser checks only. No device or Apple runtime is implied.
import {createRequire} from 'node:module';
import {resolve,sep} from 'node:path';
import {readFileSync,existsSync} from 'node:fs';
import assert from 'node:assert/strict';

const {chromium,webkit}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir=resolve(process.argv[2] || 'release/enhance-web');
assert(readFileSync(resolve(dir,'index.html'),'utf8').includes('__readerFixture'));
const host='https://reader.fixture';
const toggle='.cr-enhance-toggle';
const canvas='.cr-enhanced';
const browser=process.env.TEST_WEBKIT ? await webkit.launch({executablePath:process.env.WEBKIT_PATH}) : await chromium.launch({channel:existsSync(chromium.executablePath())?undefined:'chrome',
  args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
try {
  const modes=['single','spread','rtl','strip','long','ios-layout','memory','no-worker','interrupted'];
  for(const mode of process.argv.length>3 ? process.argv.slice(3) : modes) {
    assert(modes.includes(mode), 'unknown mode '+mode);
    console.log('Testing',mode);
    const double=['spread','rtl'].includes(mode);
    const strip=['strip','long'].includes(mode);
    const ctx=await browser.newContext({offline:!process.env.TEST_WEBKIT,isMobile:true,hasTouch:true,deviceScaleFactor:3,
      viewport:double?{width:1220,height:880}:{width:402,height:874}});
    try {
      const page=await ctx.newPage(), errors=[];
      page.setDefaultTimeout(process.env.TEST_WEBKIT?35000:8000);
      if(process.env.TEST_WEBKIT) page.on('console',m=>{if(m.type()==='error') console.error(m.text().slice(0,110))});
      page.on('pageerror',e=>errors.push(e.message));
      await ctx.route('**/*',route=>{
        const url=new URL(route.request().url());
        if(url.protocol==='blob:' && url.origin===host) return route.continue();
        const path=resolve(dir,'.'+(url.pathname==='/'?'/index.html':url.pathname));
        if (url.origin===host && path.startsWith(dir+sep) && existsSync(path)) return route.fulfill({path});
        errors.push(url.protocol+' '+url.pathname.slice(0,44));
        return route.abort();
      });
      await page.addInitScript(({mode,strip,double})=>{
        if (top!==self) return;
        const platform=mode==='ios-layout'||window.webkit?.messageHandlers?'ios':'android';
        if(platform==='ios') window.__EBOOK_BRIDGE_GUARD__='main-frame';
        window.Capacitor={platform,getPlatform:()=>platform,isNativePlatform:()=>true,PluginHeaders:[],
          nativePromise:async()=>({}),nativeCallback:()=> 'fixture'};
        sessionStorage.setItem('reader.fixture:librarium.splash','1');
        const key='reader.fixture:librarium.comic.reader';
        if(!localStorage.getItem(key)) localStorage.setItem(key,JSON.stringify({mode:strip?'scroll':'page',spread:double,rtl:mode==='rtl'}));
        Object.defineProperty(navigator,'deviceMemory',{value:mode==='memory'?2:8});
        const NativeWorker=window.Worker;
        window.work={busy:0,max:0};
        window.Worker=class extends NativeWorker {
          constructor(url,options) {
            if(mode==='no-worker' && String(url).includes('enhance.worker')) throw Error('unsupported');
            super(url,options);
            this.enhance=String(url).includes('enhance.worker');
            if(this.enhance) this.addEventListener('message',()=>window.work.busy--);
          }
          postMessage(...args) {
            if(this.enhance) window.work.max=Math.max(window.work.max,++window.work.busy);
            super.postMessage(...args);
          }
          terminate(){if(this.enhance)window.work.busy=0;super.terminate();}
        };
      },{mode,strip,double});
      await page.goto(host+'/#/shelf');
      await page.waitForFunction(()=>!!document.querySelector('.route.is-active .shelf-page')&&!document.querySelector('.splash'));
      const open=async()=>{
        await page.evaluate(()=>{location.hash='#/read/comic/fixture%3Areader/0/0'});
        await page.waitForFunction(()=>document.querySelector('.cr-frame.is-visible img, .cr-page img')?.naturalWidth);
        await page.locator('.rd-dock button').filter({hasText:'阅读方式'}).click();
        await page.locator('.cr-enhance-toggle').waitFor();
      };
      try { await open(); } catch (error) {
        console.error(errors,await page.evaluate(()=>[document.body.innerText.slice(-320),window.__readerFixture]));
        throw error;
      }
      assert.equal(await page.locator(toggle).getAttribute('aria-checked'),'false');
      assert.equal(await page.locator(canvas).count(),0);
      if(mode==='long') {
        await page.evaluate(async()=>{
          // Replace only a test image, through an in-memory URL in the isolated fixture.
          const surface=document.createElement('canvas');
          surface.width=320;surface.height=14500;
          const g=surface.getContext('2d');
          g.fillStyle='white';g.fillRect(0,0,320,14500);
          g.fillStyle='black';
          for(let i=0;i<14500;i+=20) g.fillRect(8,i,304,6);
          const img=document.querySelector('.cr-page img');
          img.width=320;img.height=14500;
          img.src=URL.createObjectURL(await new Promise(ok=>surface.toBlob(ok)));
          await img.decode();
        });
      }
      const start=Date.now();
      await page.locator(toggle).click();
      assert.equal(await page.locator(toggle).getAttribute('aria-checked'),'true',mode);
      if(['memory','no-worker'].includes(mode)){
        await page.waitForFunction(()=>document.querySelector('#cr-enhance-detail').textContent.includes('原图'));
        assert.equal(await page.locator(canvas).count(),0);
      }else{
        await page.locator(canvas).first().waitFor();
        if(double) {
          // A single tile on each side is not enough: verify the two complete
          // pages, including the 840x1260 fixture that exceeds the 2x budget.
          await page.waitForFunction(()=>{
            const frames=[...document.querySelectorAll('.cr-frame.is-visible')];
            return frames.length===2 && frames.every(frame=>{
              const bands=[...frame.querySelectorAll('.cr-enhanced')];
              if(!bands.length)return false;
              const image=frame.querySelector('img');
              const scale=bands[0].width/image.naturalWidth;
              const rows=bands.reduce((n,tile)=>n+tile.height,0);
              return scale>1 && Math.abs(rows-scale*image.naturalHeight)<=2;
            });
          });
        }
        if(mode==='interrupted') {
          await page.evaluate(()=>window.dispatchEvent(new Event('memorywarning')));
          await page.waitForFunction(()=>!document.querySelector('.cr-enhanced'));
        }else{
          if(mode==='long') {
            await page.evaluate(()=>{document.querySelector('.cr-scroll').scrollTop=7300});
            await page.waitForFunction(()=>[...document.querySelectorAll('.cr-enhanced')].some(c=>parseFloat(c.style.top)>6000));
          }
          await page.waitForTimeout(480);
          const stats=await page.evaluate(()=>{
            const parts=[...document.querySelectorAll('.cr-enhanced')];
            return {...window.work,all:parts.reduce((s,c)=>s+c.width*c.height,0),biggest:Math.max(...parts.map(c=>c.width*c.height))};
          });
          assert.equal(stats.max,1);
          assert(stats.all>0 && stats.all<=6*1024*1024 && stats.biggest<=384*1024,JSON.stringify(stats));
          if(mode==='single'){
            await page.evaluate(()=>{location.hash='#/shelf'});
            await page.waitForFunction(()=>!document.querySelector('.cr-scroll'));
            await open();
            await page.locator(canvas).first().waitFor();
            assert.equal(await page.locator(toggle).getAttribute('aria-checked'),'true');
          }
        }
      }
      await page.locator(toggle).click();
      assert.equal(await page.locator(canvas).count(),0);
      assert.equal(await page.locator(toggle).getAttribute('aria-checked'),'false');
      if(mode==='spread'){
        // The outgoing pair is only pinned while paginating. In strip mode
        // both old URLs must be released when they leave the reading window.
        await page.locator('.rd-panel button').filter({hasText:'上下条漫'}).click();
        await page.waitForSelector('.cr-page[data-page="0"] img');
        await page.locator('.cr-page[data-page="10"]').evaluate(row=>row.scrollIntoView({block:'start',behavior:'instant'}));
        await page.waitForFunction(()=>document.querySelector('.cr-page[data-page="10"] img')?.naturalWidth &&
          !document.querySelector('.cr-page[data-page="0"] img,.cr-page[data-page="1"] img'));
        await page.locator('.rd-panel button').filter({hasText:'左右翻页'}).click();
        await page.waitForFunction(()=>document.querySelector('.cr-frame.is-visible img[data-image="10"]')?.naturalWidth);
      }
      const problems=await page.evaluate(()=>[...__readerFixture.errors,...__readerFixture.blocked]);
      assert.deepEqual([...errors,...problems],[]);
      console.log('PASS',mode,Date.now()-start,'ms including UI and waits');
    } finally {await ctx.close();}
  }
} finally {await browser.close();}
