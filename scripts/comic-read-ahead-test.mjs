// PLAYWRIGHT_MODULE is optional when Playwright is installed locally.
// node scripts/comic-read-ahead-test.mjs release/ahead-baseline
// Offline fixture only. Fixed response latency isolates scheduling from live servers.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
const out = resolve(process.argv[2] || 'release/read-ahead-test');
const web = resolve(out,'web');
mkdirSync(out,{recursive:true});
assert(!existsSync(web),'Use a new output directory');
const fixture = readFileSync('scripts/ios-tour-fixture.mjs','utf8')
  .replaceAll("from '../src/", "from './src/")
  .replace('const fixture = window.__readerFixture;', `const fixture = window.__readerFixture;
    if(key==='image'){
      fixture.starts ??= [];
      fixture.starts.push([pathname,performance.now()]);
      fixture.active=(fixture.active||0)+1;
      fixture.peak=Math.max(fixture.peak||0,fixture.active);
      await new Promise(ok=>setTimeout(ok,420));
      fixture.active--;
    }`)
  .replace("return canvas.toDataURL('image/jpeg', .9).split(',')[1];","return canvas.toDataURL('image/jpeg', .78).split(',')[1];");
const result=spawnSync(process.execPath,['--input-type=module','-',web],{input:fixture,encoding:'utf8'});
if(result.status!==0) throw Error(result.stderr);
assert(readFileSync(resolve(web,'index.html'),'utf8').includes('__readerFixture'));
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser=await chromium.launch({channel:existsSync(chromium.executablePath())?undefined:'chrome'});
const origin='https://reader.fixture';
const report=[];
try {
  for(const mode of ['page','spread','scroll']) {
    for(let run=0;run<3;run++) {
      const spread=mode==='spread', strip=mode==='scroll', rtl=spread && run===2;
      const ctx=await browser.newContext({offline:true,hasTouch:true,isMobile:true,
        viewport:spread?{width:1280,height:800}:{width:402,height:874}});
      try {
        const page=await ctx.newPage(),errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        await ctx.route('**/*',route=>{
          const url=new URL(route.request().url());
          const path=resolve(web,'.'+(url.pathname==='/'?'/index.html':url.pathname));
          if(url.origin===origin && path.startsWith(web+sep) && existsSync(path))return route.fulfill({path});
          errors.push(url.origin);return route.abort();
        });
        await page.addInitScript(({strip,spread,rtl})=>{
          if(top!==self)return;
          window.Capacitor={platform:'android',getPlatform:()=>'android',isNativePlatform:()=>true,
            PluginHeaders:[],nativePromise:async()=>({}),nativeCallback:()=> 'fixture'};
          sessionStorage.setItem('reader.fixture:librarium.splash','1');
          localStorage.setItem('reader.fixture:librarium.comic.reader',JSON.stringify({mode:strip?'scroll':'page',spread,rtl}));
        },{strip,spread,rtl});
        await page.goto(origin+'/#/shelf');
        await page.waitForFunction(()=>!!document.querySelector('.route.is-active')&&!document.querySelector('.splash'));
        const stats=await page.evaluate(async({spread,strip,rtl})=>{
          const f=window.__readerFixture, frame=()=>new Promise(requestAnimationFrame);
          const sleep=n=>new Promise(r=>setTimeout(r,n));
          const start=performance.now();
          location.hash='#/read/comic/fixture%3Areader/0/0';
          const shown=i=>{
            const img=document.querySelector(strip?'.cr-page[data-page="'+i+'"] img':'.is-visible img[data-image="'+i+'"]');
            return img?.complete && img.naturalWidth;
          };
          async function waitAt(i){
            const t=performance.now();
            while(!shown(i)||(spread&&!shown(i+1))){
              if(performance.now()-t>5000)throw Error('page missing '+i);
              await frame();
            }
            await frame();
            return Math.round(performance.now()-t);
          }
          await waitAt(0);
          const first=Math.round(performance.now()-start);
          await sleep(1250);
          const launched=f.starts.length;
          const waits=[];
          const turn=forward=>window.dispatchEvent(new KeyboardEvent('keydown',{key:forward!==rtl?'ArrowRight':'ArrowLeft'}));
          for(let i=spread?2:1;i<12;i+=spread?2:1) {
            if(strip)document.querySelector('.cr-page[data-page="'+i+'"]').scrollIntoView({block:'start',behavior:'instant'});
            else turn(true);
            waits.push(await waitAt(i));
            await sleep(95);
          }
          const current=f.starts.filter(([p])=>p.endsWith('/0/1')).map(([p])=>p);
          let crossing;
          if(!strip) {
            // Leave time to prime the next chapter, then time until all visible
            // images belong to that chapter (carry-over frames have no index).
            await sleep(1100);
            const warmed=f.starts.filter(([p])=>p.endsWith('/0/2')).map(([p])=>p);
            turn(true);
            const ms=await waitAt(0);
            if(!location.hash.endsWith('/0/1'))throw Error('did not enter chapter two');
            const requests=f.starts.filter(([p])=>warmed.includes(p)).length;
            const back=[], reverseWaits=[];
            if(spread) {
              // Reverse immediately on one run while native responses are in flight.
              if (!rtl) await sleep(1900);
              for(let i=10;i>=0;i-=2) {
                turn(false);
                const since=performance.now();
                while(!shown(i) && !shown(i+1)) {
                  if(performance.now()-since>5000)throw Error('previous spread missing '+i);
                  await frame();
                }
                await frame();
                reverseWaits.push(Math.round(performance.now()-since));
                back.push([...document.querySelectorAll('.is-visible img[data-image]')].map(el=>Number(el.dataset.image)).sort((a,b)=>a-b));
                await sleep(95);
              }
              if(!location.hash.endsWith('/0/0'))throw Error('did not return to chapter one');
            }
            const rereads=f.starts.filter(([p])=>current.includes(p)).length-current.length;
            crossing={rtl,warmed,ms,requests,back,reverseWaits,rereads};
          }
          return {first,launched,peak:f.peak,waits,stalls:waits.filter(t=>t>90).length,
            current,crossing,
            errors:[...f.errors,...f.blocked]};
        },{spread,strip,rtl});
        assert.deepEqual([...errors,...stats.errors],[]);
        assert.equal(stats.current.length,new Set(stats.current).size,'duplicate request');
        assert.equal(stats.current.length,12);
        assert(stats.peak <= 3, 'too many parallel downloads: '+stats.peak);
        assert(stats.launched >= 3, 'missing initial batch');
        if(stats.crossing) {
          const {warmed,requests,ms,back,reverseWaits,rereads}=stats.crossing;
          console.log('chapter',rtl?'RTL':'LTR',warmed.length,ms,'reverse',reverseWaits.join(','),'rereads',rereads);
          assert.deepEqual(warmed,spread?['/image/0/0/2','/image/1/0/2']:['/image/0/0/2']);
          assert.equal(requests,warmed.length,'next chapter redownloaded');
          if(spread) {
            assert.deepEqual(back,[[10,11],[8,9],[6,7],[4,5],[2,3],[0,1]]);
            assert.equal(reverseWaits.length,6);
            assert.equal(stats.crossing.rereads,0,'cached chapter was downloaded again');
          }
        }
        report.push({mode,run,...stats});
        console.log(mode,run,stats.first,stats.launched,stats.peak,stats.stalls,stats.waits.join(','));
        writeFileSync(resolve(out,'result.json'),JSON.stringify(report,null,2));
      } finally {await ctx.close();}
    }
  }
} finally {await browser.close();}
