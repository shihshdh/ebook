// node scripts/perf/comic-covers.mjs release/cover-run [--webkit]
// 本地 reader.fixture，不访问外源。可用 PLAYWRIGHT_MODULE、WEBKIT_PATH、ROUNDS、COVER_DELAY。
import { resolve, sep } from 'node:path'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

const origin='https://reader.fixture'
const { chromium, webkit }=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const wk=process.argv.includes('--webkit'), engine=wk?'webkit':'chromium'
const tag=process.argv[2]
assert(tag && !tag.startsWith('--'), '请指定独立的测试输出目录')
const output=resolve(tag,engine)
const web=resolve(output,'web')
assert(!existsSync(web), '换一个新的测试目录，保留上次的测量结果')
mkdirSync(output,{recursive:true})
const start='const fixture = window.__readerFixture;'
const fixture=readFileSync('scripts/ios-tour-fixture.mjs','utf8').replaceAll("from '../src/","from './src/")
assert(fixture.includes(start))
const input=fixture.replace(start,start+`
    if (key==='cover') {
      const request={id,begin:Math.round(performance.now())}
      ;(fixture.traces??=[]).push(request)
      await new Promise(ok=>setTimeout(ok,window.coverDelay))
      request.end=Math.round(performance.now())
    }`)
execFileSync(process.execPath,['--input-type=module','-',web],{input,encoding:'utf8'})
assert(readFileSync(resolve(web,'index.html'),'utf8').includes('__readerFixture'))
const browser=wk
  ? await webkit.launch({executablePath:process.env.WEBKIT_PATH})
  : await chromium.launch({channel:existsSync(chromium.executablePath())?undefined:'chrome',
      args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']})
try {
const results=[]
for(let round=0;round<(Number(process.env.ROUNDS)||1);round++)for(const test of ['preview','wall']){
  const ctx=await browser.newContext({offline:!wk,isMobile:true,hasTouch:true,viewport:{width:402,height:874},deviceScaleFactor:1,locale:'zh-CN',colorScheme:'dark'})
  try {
  const p=await ctx.newPage()
  const errors=[]
  p.setDefaultTimeout(wk?30000:12000)
  p.on('pageerror',e=>errors.push(e.message.slice(0,128)))
  await ctx.route('**/*',route=>{
    const u=new URL(route.request().url())
    if(u.origin===origin && u.protocol==='blob:')return route.continue()
    const path=resolve(web,'.'+(u.pathname==='/'?'/index.html':u.pathname))
    if(u.origin===origin&&path.startsWith(web+sep)&&existsSync(path))return route.fulfill({path})
    errors.push(u.origin+u.pathname.slice(0,52))
    return route.abort()
  })
  const platform=wk?'ios':'android',delay=Number(process.env.COVER_DELAY)||350
  await p.addInitScript(({platform,delay})=>{
    if(self!==top)return
    window.coverDelay=delay
    if(platform==='ios')window.__EBOOK_BRIDGE_GUARD__='main-frame'
    window.Capacitor={platform,getPlatform:()=>platform,isNativePlatform:()=>true,PluginHeaders:[],nativePromise:async()=>({}),nativeCallback:()=> 'fixture'}
    sessionStorage.setItem('reader.fixture:librarium.splash','1')
    localStorage.setItem('reader.fixture:librarium.theme','dark')
    document.addEventListener('DOMContentLoaded',()=>{
      for(const [k,v] of Object.entries({top:32,bottom:24,left:0,right:0}))document.documentElement.style.setProperty('--native-safe-'+k,v+'px')
    })
  },{platform,delay})
  for(const warm of test==='preview'?[false]:[false,true]){
    if(warm){
      await p.evaluate(()=>[...document.querySelectorAll('.route.is-active .explore-comic .explore-kind .chip')].find(b=>b.textContent.trim()==='轻小说').click())
    }
    await p.goto(origin+(warm?'/?warm=1':'/')+'#/explore')
    await p.waitForFunction(()=>!!document.querySelector('.route.is-active .explore-kind .chip'))
    await p.waitForTimeout(450)
    const result=await p.evaluate(async ({test,warm,wk})=>{
      const pane='.route.is-active .explore-comic:not([hidden])'
      const $$=s=>[...document.querySelectorAll(pane+' '+s)]
      const f=window.__readerFixture
      const start=performance.now()
      const now=()=>Math.round(performance.now()-start)
      const frame=()=>new Promise(ok=>requestAnimationFrame(ok))
      const progress=[]
      const actions=[]
      const until=async predicate=>{
        const limit=now()+(wk?24000:8000)
        do {await frame();if(predicate())return} while(now()<limit)
        throw Error('waiting for '+predicate.toString()+' | '+document.body.innerText.slice(-300))
      }
      const waitImages=async (name,selector,min,action,anchor=null)=>{
        const entered=anchor??now()
        actions.push([name,entered])
        action?.()
        const countBefore=(f.traces||[]).length
        let first=null,all=null,blank=0,prev=entered,seen=-1,total=0
        do {
          await frame()
          const t=now()
          if((name==='wall'||name==='back') && Math.abs(document.querySelector(pane+' .mw-tile').getBoundingClientRect().top)>12)action()
          const list=$$(selector).filter(el=>{
            const rect=el.getBoundingClientRect()
            return rect.width>0 && Math.min(innerHeight-80,rect.bottom)-Math.max(32,rect.top)>60
          })
          total=list.length
          const loaded=list.filter(el=>{const i=el.querySelector('.cover.is-real img');return i?.complete&&i.naturalWidth>100}).length
          if(seen!==loaded){progress.push([name,t,loaded,total]);seen=loaded}
          if(loaded>0 && first===null)first=t-entered
          if(total<min||loaded<total)blank+=t-prev
          prev=t
          if(total>=min && loaded===total){all=t-entered;break}
        } while(now()-entered<(wk?25000:7000))
        return {total,first,all,blank,started:(f.traces||[]).length-countBefore}
      }
      const result={}
      if(!$$( '.explore-kind .chip').length){
        const btn=[...document.querySelectorAll('.route.is-active .explore-kind .chip')].find(b=>b.textContent.trim()==='漫画')
        btn.click()
      }
      await until(()=>$$('.mw-tile').length>=15)
      result.mount=now()
      const wallTop=()=>$$('.mw-tile')[0].scrollIntoView({block:'start',behavior:'instant'})
      if(test==='preview')result.preview=await waitImages('preview','.ws-preview > *',3,null,0)
      else {
        result.top=await waitImages('wall','.mw-tile',6,wallTop)
        if(!warm){
          actions.push(['next-start',now()])
          scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'})
          await until(()=>$$('.mw-tile').length>=26)
          result.bottom=await waitImages('bottom','.mw-tile',4,()=>scrollTo({top:document.documentElement.scrollHeight-225,behavior:'instant'}))
          result.back=await waitImages('back','.mw-tile',6,wallTop)
          await new Promise(ok=>setTimeout(ok,300))
        }
      }
      const traces=(f.traces||[]).map(e=>[e.id,Math.round(e.begin-start),e.end&&Math.round(e.end-start)])
      const duplicates=traces.length-new Set(traces.map(t=>t[0])).size
      return {result,traces,duplicates,progress,actions,hits:f.hits,blocked:f.blocked,errors:f.errors}
    },{test,warm,wk})
    results.push({engine,version:browser.version(),platform,round,test,warm,delay,...result,errors:[...errors,...result.errors]})
    console.log(tag,engine,round,test,warm?'warm':'cold',JSON.stringify(result.result),result.traces.map(t=>t[0]).join(','),'duplicates',result.duplicates,'errors',errors.length+result.errors.length,'blocked',result.blocked.length)
    writeFileSync(resolve(output,'results.json'),JSON.stringify(results,null,2))
    if(round===0&&!warm)await p.screenshot({path:resolve(output,test+'.png')})
    assert(!result.blocked.length&&!errors.length&&!result.errors.length)
    assert(!result.duplicates)
    if(warm){
      const cold=results.at(-2)
      const finished=new Set(cold.traces.filter(t=>t[2]).map(t=>t[0]))
      const repeated=result.traces.filter(t=>finished.has(t[0]))
      assert.equal(repeated.length,0,'已下载的封面不应在重开时重复请求')
    }
    for(const v of Object.values(result.result))if(typeof v==='object')assert(v.all!==null)
  }
  } finally {await ctx.close()}
}
} finally {await browser.close()}
