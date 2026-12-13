// 离线验证目录和章节缓存。保留实际加载代码，替换源接口与本地存储。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const disk = new Map();
const mocks = {
  './sources.js': {
    withSource: async (_, fn) => fn({ call: (...args) => globalThis.sourceCall(...args) }),
    listComicSources: async () => [],
  },
  './cover-cache.js': {
    loadDetails: async key => disk.get(key),
    saveDetails: (key, v) => disk.set(key, { v, at: Date.now() }),
    loadCover() {}, saveCover() {}, removeCover() {},
  },
};
globalThis.comicMocks = mocks;
registerHooks({ resolve(name, context, next) {
  if (context.parentURL?.endsWith('/comic/library.js') && Object.hasOwn(mocks, name)) {
    const js = `export const { ${Object.keys(mocks[name])} } = globalThis.comicMocks['${name}'];`;
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(js) };
  }
  return next(name, context);
} });
const { comicDetails, chapterImages } = await import('../src/comic/library.js');

test('空目录不常驻内存，手动刷新跳过磁盘和内存的旧目录', async () => {
  let i = 0;
  globalThis.sourceCall = async () => ({ chapters: ++i === 1 ? [] : [{ id: String(i) }] });
  const info = opts => comicDetails('fixture', 'empty', opts);
  assert.deepEqual((await info()).chapters, []);
  assert.equal((await info()).chapters[0]?.id, '2');
  assert.equal((await info()).chapters[0]?.id, '2');
  assert.equal((await info({ refresh: true })).chapters[0]?.id, '3');
  assert.equal(disk.get('fixture|empty').v.chapters[0].id, '3');
});

test('空图片列表只自动重试一次，之后点重试可以拿到有效图片', async () => {
  let n = 0;
  globalThis.sourceCall = async () => ({ images: ++n < 3 ? ['  '] : ['opaque-page-id'] });
  const read = () => chapterImages('fixture', 'book', 'empty');
  await assert.rejects(read(), /没有图片/);
  assert.equal(n, 2);
  assert.deepEqual(await read(), ['opaque-page-id']);
  assert.equal(n, 3);
});

test('同时预加载与阅读共享同一次早期 503 重试，成功结果短期复用', async () => {
  let n = 0;
  globalThis.sourceCall = async () => {
    if (++n === 1) throw Error('请求章节失败，状态码: 503');
    return { images: ['https://reader.fixture/1'] };
  };
  const read = () => chapterImages('fixture', 'book', 'early');
  const [a, b] = await Promise.all([read(), read()]);
  assert.equal(a, b);
  assert.equal(await read(), a);
  assert.equal(n, 2);
});

test('登录、限流、无权限、下架、取消和超时均不自动重试', async () => {
  for (const message of ['HTTP 401', 'HTTP 403', 'HTTP 404', 'HTTP 429', '请登录', '已取消', '网络超时', 'Network timeout']) {
    let n = 0;
    globalThis.sourceCall = async () => { n++; throw Error(message); };
    await assert.rejects(chapterImages('fixture', 'book', message), { message });
    assert.equal(n, 1, message);
  }
});

test('签名地址到期后重取，同时重新打开只发一个请求', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  let n = 0;
  globalThis.sourceCall = async () => ({ images: [`https://reader.fixture/page?token=${++n}`] });
  const read = () => chapterImages('fixture', 'book', null);
  const old = await read();
  t.mock.timers.tick(5 * 60000);
  const [a, b] = await Promise.all([read(), read()]);
  assert.notDeepEqual(a, old);
  assert.equal(a, b);
  assert.equal(n, 2);
});
