import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';import {requestBudget} from '../src/comic/request-budget.js';
const file=readFileSync(new URL('../src/comic/library.js',import.meta.url),'utf8');const code=file.slice(file.indexOf('export async function searchComics'),file.indexOf('// ---------- 详情')).replace('export async function','async function')+';searchComics';
const pause=ms=>new Promise(r=>setTimeout(r,ms));

test('retry keeps successful and disabled sources idle and limits concurrent slow connections', async () => {
  const calls = [], received = [];
  const sources = ['ok','a','b','c','d','disabled'].map(id => ({ id, key:id, enabled:id !== 'disabled' }));
  let peak = 0, pending = 0;
  const search = vm.runInNewContext(code, {
    listComicSources: async () => sources, mobileUI: true, sourcePriority: () => 0,
    measureSource: (_, job) => job(), requestBudget, localizeComics: async c => c,
    withSource: async (id, fn) => fn({ meta: { searchOptions: [] }, call: async (_, args, {timeout}) => {
      calls.push([id,args[2],timeout]);
      peak = Math.max(peak, ++pending);
      await pause(5);
      pending--;
      return { comics: [{ id }] };
    } }),
  });
  await search('漫画', {sourceIds:new Set(['a','b','c','d','disabled','removed']),onResult:r=>received.push(r)});
  assert.equal(peak, 3);
  assert.deepEqual(calls, ['a','b','c','d'].map(id => [id,1,22000]));
  assert.equal(received.filter(r => !r.error).length, 4);
});

test('manual continuation only queries enabled sources with a later page or a new token', async () => {
  const calls = [];
  const sources = ['pages', 'token', 'single', 'repeat', 'disabled'].map(id => ({ id, name: id, key: id, enabled: true }));
  const search = vm.runInNewContext(code, {
    listComicSources: async () => sources, mobileUI: true, sourcePriority: () => 0,
    measureSource: (_, job) => job(), requestBudget, localizeComics: async c => c,
    withSource: async (id, fn) => fn({ meta: { searchOptions: [] }, call: async (_, [word, opts, page, next]) => {
      calls.push([id, page, next]);
      const comics = [{ id: 'a' }];
      if (page === 2 && id !== 'repeat') comics.push({ id: 'b' });
      return id === 'token' ? { comics, next: 'more' } : { comics, maxPage: id === 'single' ? 1 : id === 'repeat' ? 500 : 2 };
    } }),
  });
  const first = new Map();
  await search('新书', { onResult: r => first.set(r.source.id, r.cursor) });
  assert.equal(first.get('single'), null);
  assert.equal(first.get('pages').page, 2);
  assert.equal(calls.length, 5);
  calls.length = 0;
  sources.at(-1).enabled = false;
  await search('换词', { cursors: first, onResult: () => assert.fail('stale cursor') });
  assert.equal(calls.length, 0);
  const second = [];
  await search('新书', { cursors: first, onResult: r => second.push(r) });
  assert.deepEqual(calls, [['pages', 2, null], ['token', 2, 'more'], ['repeat', 2, null]]);
  assert.deepEqual(second.flatMap(r => r.comics.map(c => c.id)), ['b', 'b']);
  assert(second.every(r => r.cursor === null && !r.error));
});
test('actual multi-source search starts six sources together, fastest preferred first',async()=>{let release;const gate=new Promise(r=>release=r);const started=[],got=[];const sources=Array.from({length:8},(_,i)=>({id:String(i),name:String(i),key:String(i),enabled:true}));const search=vm.runInNewContext(code,{listComicSources:async()=>sources,mobileUI:true,sourcePriority:s=>s.id==='7'?-1:Number(s.id),measureSource:(_,job)=>job(),requestBudget,withSource:async(id,fn)=>{started.push(id);await gate;return fn({meta:{searchOptions:[]},call:async()=>({comics:[{id,title:id}]})});},localizeComics:async c=>c});const work=search('漫画',{onResult:r=>got.push(r),timeout:1000});await pause(20);assert.equal(started.length,6);assert.equal(started[0],'7');release();await work;assert.equal(got.length,8);});
test('stalled source initialization is covered by search timeout',async()=>{const got=[];const search=vm.runInNewContext(code,{listComicSources:async()=>[{id:'slow',name:'slow',key:'slow',enabled:true}],mobileUI:true,sourcePriority:()=>0,measureSource:(_,job)=>job(),requestBudget,withSource:()=>new Promise(()=>{}),localizeComics:async c=>c});const at=Date.now();await search('漫画',{timeout:25,onResult:r=>got.push(r)});assert.ok(Date.now()-at<250);assert.equal(got[0].error,'超时');});
