import assert from 'node:assert/strict';
import { test } from 'node:test';

globalThis.window = globalThis;
globalThis.androidBridge = {};
globalThis.__APP_VERSION__ = '0.3.17';
const calls = [];
let progress, fail, hold, rejectJob, status = 'settings', version = '0.3.18';
const update = v => ({ version: v, file: 'EBOOK_' + v + '.apk', sha256: 'ab'.repeat(32) });
const manifest = v => ({ version: v, android: update(v), notes: '更新测试' });
const github = v => ({ tag_name: 'v' + v, draft: false, prerelease: false, body: '> 测试',
  assets: [{ state: 'uploaded', name: update(v).file, digest: 'sha256:' + update(v).sha256 }] });
globalThis.Capacitor = {
  isNativePlatform: () => true, getPlatform: () => 'android',
  PluginHeaders: [
    { name: 'EbookNative', methods: ['downloadUpdate', 'cancelUpdate', 'removeListener', 'addListener']
      .map(name => ({ name, rtype: name === 'addListener' ? 'callback' : 'promise' })) },
    { name: 'CapacitorHttp', methods: [{ name: 'get', rtype: 'promise' }] },
  ],
  nativeCallback: (plugin, method, options, cb) => {
    assert.equal(method, 'addListener');
    assert.equal(options.eventName, 'updateProgress');
    progress = cb;
    return 'listener';
  },
  nativePromise: async (plugin, method, options) => {
    calls.push({ plugin, method, options });
    if (method === 'get') {
      const host = new URL(options.url).hostname;
      assert.ok(['api.github.com', 'raw.githubusercontent.com'].includes(host));
      return { status: 200, data: host === 'api.github.com' ? github(version) : manifest('0.3.17') };
    }
    if (method === 'cancelUpdate') { rejectJob(new Error('已取消')); return; }
    if (method === 'removeListener') { progress = null; return; }
    assert.equal(method, 'downloadUpdate');
    if (fail) throw new Error('无法校验');
    if (hold) return new Promise((resolve, reject) => { rejectJob = reject; });
    progress({ phase: 'ignored', requestId: 'different' });
    progress({ phase: 'download', requestId: options.requestId, loaded: 20, total: 100 });
    progress({ phase: 'verify', requestId: options.requestId });
    progress({ phase: 'install', requestId: options.requestId });
    return { status };
  },
};
globalThis.fetch = () => { throw new Error('No WebView network or browser for Android updates'); };
const { installUpdate, checkUpdate, parseUpdate, skipUpdate, newer } = await import('../src/lib/update.js');

test('latest stable release wins over stale main, concurrent checks coalesce, later applies only to one version', async () => {
  const [a, b] = await Promise.all([checkUpdate(), checkUpdate({force: true})]);
  assert.deepEqual(a, b);
  assert.equal(calls.length, 2);
  assert.equal(a.version, version);
  skipUpdate(version);
  assert.equal(await checkUpdate(), null);
  assert.deepEqual(await checkUpdate({ force: true }), a);
  version = '0.3.19';
  assert.equal((await checkUpdate()).version, version);
  assert.ok(newer('0.4.10', '0.4.9'));
  assert.ok(!newer('0.4.10-beta', '0.4.9'));
});

test('partial releases, drafts, missing hashes and substituted assets', () => {
  assert.equal(parseUpdate(manifest(version), false, 'ios'), null);
  assert.throws(() => parseUpdate({ ...github(version), draft: true }, true));
  assert.throws(() => parseUpdate({ ...github(version), prerelease: true }, true));
  for (const key of ['file', 'sha256']) {
    const m = manifest(version);
    m.android[key] = '../bad.apk';
    assert.throws(() => parseUpdate(m, false));
  }
});

test('native Android progress, settings, continue, no external browser or APK bytes over the bridge', async () => {
  const phases = [], fractions = [];
  assert.equal(await installUpdate(update(version), f => fractions.push(f), { onPhase: phase => phases.push(phase) }), 'settings');
  assert.deepEqual(fractions, [.2]);
  assert.deepEqual(phases, ['download', 'download', 'verify', 'install']);
  assert.equal(progress, null);
  const { options } = calls.find(c => c.method === 'downloadUpdate');
  assert.ok(options.urls.includes('https://github.com/shihshdh/ebook/releases/download/v0.3.19/EBOOK_0.3.19.apk'));
  assert.equal(options.sha256, update(version).sha256);
  assert.deepEqual(Object.keys(options).sort(), ['requestId', 'sha256', 'urls', 'version']);
  status = 'install';
  assert.equal(await installUpdate(update(version)), 'install');
});

test('reject unsafe updates before invoking native, release listeners on failure and cancellation', async () => {
  const before = calls.length;
  for (const u of [update('0.3.17'), update('0.3.16'), update('1.0.0/..'), {...update(version), sha256: ''}]) {
    await assert.rejects(installUpdate(u));
  }
  const ctl = new AbortController();
  ctl.abort();
  await assert.rejects(installUpdate(update(version), null, {signal: ctl.signal}), {name:'AbortError'});
  assert.equal(before, calls.length);
  fail = true;
  await assert.rejects(installUpdate(update(version)), /无法校验/);
  assert.equal(progress, null);
  fail = false; hold = true;
  const running = new AbortController();
  const job = installUpdate(update(version), null, { signal: running.signal });
  await new Promise(resolve => setImmediate(resolve));
  running.abort();
  await assert.rejects(job, /已取消/);
  const getId = method => calls.findLast(c => c.method === method).options.requestId;
  assert.equal(getId('cancelUpdate'), getId('downloadUpdate'));
  assert.equal(progress, null);
});
