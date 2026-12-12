// node --experimental-vm-modules --test scripts/library-recovery-test.mjs
// 用真实书库、轻小说插件和书目整理逻辑，仅替换网络、持久层、插件列表和 React 订阅。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { build } from '../src/plugins/mojimoon/build.js';

function raw(title, fetchedAt = Date.now()) {
  return {
    catalog: JSON.stringify({ pages: { 1: [{ aid: 7, title, tags: '校园 奇幻' }] } }),
    csv: 'novel_link,main,author\n', index: '{}', fetchedAt,
  };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => Promise.withResolvers();

async function setup(cache) {
  const env = {
    cache, writes: 0, response: raw('第一版'), enabled: ['mojimoon', 'public'],
    publicTitle: '古籍', failed: false,
  };
  const context = vm.createContext({ console: { warn() {} } });
  async function read(path, stubs) {
    const module = new vm.SourceTextModule(readFileSync(new URL('../src/' + path, import.meta.url), 'utf8'), { context });
    await module.link(spec => {
      const values = stubs[spec];
      assert.ok(values, '禁止访问未声明的模块 ' + spec);
      return new vm.SyntheticModule(Object.keys(values), function () {
        for (const [k, v] of Object.entries(values)) this.setExport(k, v);
      }, { context });
    });
    await module.evaluate();
    return module.namespace;
  }
  const mojimoon = await read('plugins/mojimoon/index.js', {
    '../../lib/idb.js': {
      idbGet: async () => env.cache,
      idbSet: async (_, key, value) => { env.cache = value; env.writes++; },
    },
    '../../lib/net.js': {
      getBinary: null, releaseAssetUrls: null, repoFileUrls: (_, __, ___, path) => path,
      getText: async path => {
        const data = await env.response;
        if (data instanceof Error) throw data;
        return data[{ 'out/wenku_catalog.json': 'catalog', 'out/merged.csv': 'csv', 'out/epub_index.json': 'index' }[path]];
      },
    },
    '../../lib/native.js': { isNative: false },
    './build.js': { build },
  });
  const pub = {
    id: 'public', short: '公版古籍', kind: 'catalog',
    load: async () => {
      if (env.failed) throw new Error('本地文件缺失');
      return { books: [{ id: 'public:1', title: env.publicTitle, source: 'public', tags: ['公版'] }] };
    },
  };
  const lib = await read('lib/library.js', {
    'react': { useSyncExternalStore: (_, getSnapshot) => getSnapshot() },
    '../plugins/registry.js': { enabledPlugins: () => [mojimoon, pub].filter(p => env.enabled.includes(p.id)) },
  });
  return { env, load: lib.loadLibrary, view: lib.useLibrary, retry: () => lib.loadLibrary({ force: true }) };
}

test('初次轻小说缺失时仍可读古籍，重试成功后取消警告', async () => {
  const { env, load, retry } = await setup();
  env.response = new Error('离线');
  const partial = await load();
  assert.equal(partial.status, 'ready');
  assert.equal(partial.books.length, 1);
  assert.match(partial.warning, /轻小说文库未能载入/);
  env.response = raw('恢复');
  const ok = await retry();
  assert.equal(ok.warning, '');
  assert.equal(ok.byId.get('mojimoon:7').title, '恢复');
  assert.equal(ok.books.length, 2);
});

test('刷新失败只沿用失败目录，其他目录照常更新，停用后立即移除', async () => {
  const { env, load, retry, view } = await setup();
  await load();
  env.response = new Error('离线');
  env.publicTitle = '新版古籍';
  const partial = await retry();
  assert.match(partial.warning, /轻小说文库更新失败.*保留/);
  assert.equal(partial.byId.get('mojimoon:7').title, '第一版');
  assert.equal(partial.byId.get('public:1').title, '新版古籍');
  assert.equal(partial.tags.length, 3);
  env.enabled = ['public'];
  const off = load();
  assert.equal(view().byId.has('mojimoon:7'), false);
  assert.equal((await off).warning, '');
  assert.equal(view().tags.length, 1);
  env.enabled = [];
  assert.equal((await load()).books.length, 0);
});

test('全部失败且没有书时沿用 error 和 message', async () => {
  const { env, load } = await setup();
  env.failed = true;
  env.response = new Error('离线');
  const result = await load();
  assert.equal(result.status, 'error');
  assert.match(result.message, /书库打不开.*离线/);
  assert.equal(result.warning, '');
});

test('并发普通读取复用，较晚返回的旧请求不会覆盖内存或磁盘的新版本', async () => {
  const { env, load, retry, view } = await setup();
  const gate = deferred();
  env.response = gate.promise;
  const first = retry();
  assert.equal(first, load());
  env.response = raw('新版');
  await retry();
  gate.resolve(raw('慢旧版'));
  await first;
  assert.equal(view().byId.get('mojimoon:7').title, '新版');
  assert.equal((await load()).byId.get('mojimoon:7').title, '新版');
  assert.equal(env.writes, 1);
  assert.match(env.cache.catalog, /新版/);
});

test('请求未完成时更改启用列表，旧结果不能复活已关闭书源', async () => {
  const { env, retry, load, view } = await setup();
  const gate = deferred();
  env.response = gate.promise;
  const first = retry();
  env.enabled = ['public'];
  await load();
  gate.resolve(raw('晚到'));
  await first;
  assert.equal(view().books.length, 1);
  assert.equal(view().books[0].source, 'public');
  assert.equal(view().message, '');
});

test('过期缓存先展示，后台刷新失败给提示，手动刷新恢复', async () => {
  const { env, load, retry, view } = await setup(raw('昨天', 1));
  const gate = deferred();
  env.response = gate.promise;
  assert.equal((await load()).byId.get('mojimoon:7').title, '昨天');
  gate.reject(new Error('网络错误'));
  await tick();
  assert.match(view().warning, /保留/);
  assert.equal(view().byId.get('mojimoon:7').title, '昨天');
  env.response = raw('今天');
  const result = await retry();
  assert.equal(result.warning, '');
  assert.equal(result.byId.get('mojimoon:7').title, '今天');
});

test('启动时直接强制刷新失败仍能打开磁盘缓存', async () => {
  const { env, retry } = await setup(raw('离线书目'));
  env.response = new Error('网络错误');
  const result = await retry();
  assert.match(result.warning, /保留/);
  assert.equal(result.byId.get('mojimoon:7').title, '离线书目');
  assert.equal(env.writes, 0);
});

test('后台刷新成功时替换旧目录且不重复请求其他插件', async () => {
  const { env, load, view } = await setup(raw('旧版', 1));
  const gate = deferred();
  env.response = gate.promise;
  await load();
  env.failed = true;
  gate.resolve(raw('更新版'));
  await tick();
  assert.equal(view().byId.get('mojimoon:7').title, '更新版');
  assert.equal(view().warning, '');
  assert.equal(view().books.length, 2);
  assert.equal(env.writes, 1);
});

test('旧缓存损坏可自动恢复，之后坏响应和空书目均不覆盖好缓存', async () => {
  const { env, load, retry } = await setup({ ...raw('缓存'), index: 'bad' });
  assert.equal((await load()).byId.get('mojimoon:7').title, '第一版');
  const saved = env.cache;
  for (const bad of [{ catalog: 'broken' }, { catalog: '{}' }, { csv: '<html>错误</html>' }, { index: 'broken' }]) {
    env.response = { ...raw('损坏'), ...bad };
    const result = await retry();
    assert.match(result.warning, /保留/);
    assert.equal(result.byId.get('mojimoon:7').title, '第一版');
    assert.equal(env.cache, saved);
  }
});
