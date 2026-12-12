// Offline browser check for novel covers. All image hosts are intercepted before DNS.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
const require = createRequire(import.meta.url);
const bundled = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || (existsSync(bundled) ? bundled : 'playwright'));
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const web = process.argv.includes('--webkit');
const baseline = process.argv.includes('--baseline');
const cover = readFileSync('public/covers/featured/1779.webp');
const server = await createServer({ cacheDir:'node_modules/.vite-novel-cover', server:{host:'127.0.0.1',port:0,hmr:false},
  plugins:[{name:'cover-test',
    resolveId(id){if(id==='/cover-setup.js')return id},
    load(id){if(id==='/cover-setup.js')return "import React from 'react';import {createRoot} from 'react-dom/client';export {React,createRoot}"}
  }]
});
let browser;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await (web ? webkit : chromium).launch({ headless:true,
    executablePath:web ? undefined : process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined) });
  for (const mobile of [false,true]) {
    const ctx = await browser.newContext({viewport:{width:400,height:800},...(mobile ? {userAgent:'iPhone'} : {})});
    const page = await ctx.newPage();
    const errors=[], requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    await ctx.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if (url.origin===origin) {
        if(url.pathname==='/test') return route.fulfill({contentType:'text/html',body:'<!doctype html><style>.cover{position:absolute;display:block;width:90px;height:125px}.cover img{width:100%;height:100%}</style><div id="root"></div>'});
        return route.continue();
      }
      if(!['reader.fixture','wsrv.nl','i0.wp.com'].includes(url.hostname)) {errors.push(url.hostname);return route.abort();}
      const id=decodeURIComponent(url.href).match(/([a-z]+\d*)\.jpg/)?.[1];
      requests.push({id,host:url.hostname,at:Date.now()});
      if (id?.startsWith('back')) await new Promise(done=>setTimeout(done,1350));
      if (id==='slow' && url.hostname==='wsrv.nl') await new Promise(done=>setTimeout(done,3200));
      if (id==='missing' && url.hostname==='wsrv.nl') return route.abort();
      return route.fulfill({contentType:'image/webp',body:cover,headers:{'Cache-Control':'public,max-age=3600'}}).catch(()=>{});
    });
    await page.goto(origin+'/test');
    await page.evaluate(async()=>{
      const {default:Cover}=await import('/src/components/Cover.jsx');
      const {React,createRoot}=await import('/cover-setup.js');
      const {prefetchCovers}=await import('/src/lib/covers.js');
      const {forgetNetStats}=await import('/src/lib/net.js');
      const root=createRoot(document.querySelector('#root'));
      const book=id=>({id,source:'mojimoon',title:id,coverSrc:'https://reader.fixture/'+id+'.jpg'});
      window.show=(id,top=10)=>{forgetNetStats();root.render(React.createElement(Cover,{key:id,book:book(id),style:{top}}))};
      window.warm=n=>prefetchCovers(Array.from({length:n},(_,i)=>book('back'+i)));
      window.shelf=cover=>root.render(React.createElement(Cover,{key:'shelf'+cover,'data-item':cover,book:{
        id:'shelf',bookId:'mojimoon:1779',source:'mojimoon',title:'书架 · 上卷',cover
      }}));
    });
    async function timed(id,fn) {
      const start=Date.now();await fn();
      await page.waitForFunction(name=>{
        const el=document.querySelector('.cover.is-real img');
        return el?.complete&&el.naturalWidth>60&&decodeURIComponent(el.currentSrc).includes('/'+name+'.jpg');
      },id,{timeout:6500});
      return Date.now()-start;
    }
    const waitForReq=async (id)=>{for(let i=0;i<100;i++){if(requests.some(r=>r.id===id))return;await page.waitForTimeout(20)}throw Error('No request '+id)};
    const slots=mobile?1:4;
    await page.evaluate(n=>window.warm(n),slots);
    await waitForReq('back'+(slots-1));
    await page.evaluate(()=>window.show('target',1050));
    await page.waitForTimeout(150);
    assert(!requests.some(r=>r.id==='target'),'offscreen cover took a visible slot');
    const promoted=await timed('target',()=>page.evaluate(()=>document.querySelector('.cover').style.top='80px'));
    const slow=await timed('slow',()=>page.evaluate(()=>window.show('slow')));
    const missing=await timed('missing',()=>page.evaluate(()=>window.show('missing')));
    const warm=await timed('slow',()=>page.evaluate(()=>window.show('slow')));
    for(const id of ['slow','missing']){
      assert(requests.some(r=>r.id===id&&r.host==='wsrv.nl'));
      assert(requests.some(r=>r.id===id&&r.host==='i0.wp.com'));
    }
    const before=requests.length;
    for (const cover of baseline ? [] : ['', 'data:image/png;base64,AAAA']) {
      await page.evaluate(value=>window.shelf(value),cover);
      await page.waitForFunction(value=>{const el=document.querySelector('.cover.is-real img');return el?.currentSrc.endsWith('/covers/featured/1779.webp') && el.naturalWidth>60 && el.closest('.cover').dataset.item===value},cover,{timeout:3000});
    }
    assert.equal(requests.length,before,'shelf should not need the network');
    console.log(mobile?'mobile':'desktop',{promoted,slow,missing,warm,errors});
    assert.deepEqual(errors,[]);
    if(!baseline){assert(promoted<950);assert(slow<1600);assert(missing<1000);assert(warm<800)}
    await ctx.close();
  }
} finally {await browser?.close();await server.close()}
