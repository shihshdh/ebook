import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';

test('older WebViews without throwIfAborted can read a chapter and still cancel it', () => {
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    delete AbortSignal.prototype.throwIfAborted;
    await import('./src/lib/native.js');
    const { requestBudget, loadChapterImages } = await import('./src/comic/request-budget.js');
    const ctl = new AbortController();
    const chapter = () => requestBudget(s => loadChapterImages(() => ({ images: ['page1'] }), s), { signal: ctl.signal });
    assert.deepEqual(await chapter(), ['page1']);
    ctl.abort();
    await assert.rejects(chapter(), { name: 'AbortError' });
    assert.throws(() => ctl.signal.throwIfAborted(), { name: 'AbortError' });
  `], { cwd: new URL('..', import.meta.url), encoding: 'utf8', timeout: 5000 });
  assert.equal(run.status, 0, run.stderr);
});

test('real Capacitor proxy: native open, immersive mode and file import do not hang on then()', () => {
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    globalThis.window = globalThis;
    globalThis.webkit = {messageHandlers:{bridge:{}}};
    const calls = [];
    const methods = ['ready','openLanzou','openWeb','setImmersive','setBars','consumeFile'];
    globalThis.Capacitor = {
      isNativePlatform:()=>true, getPlatform:()=> 'ios',
      PluginHeaders:[{name:'EbookNative',methods:[...methods.map(name=>({name,rtype:'promise'})),{name:'addListener',rtype:'callback'},{name:'removeListener',rtype:'promise'}]}],
      nativePromise: async (plugin,method,options)=>{ calls.push({plugin,method,options}); return method === 'consumeFile' ? {name:'book.txt',data:btoa('book text')} : {}; },
      nativeCallback: (plugin,method)=>{calls.push({plugin,method});return 'listener';}
    };
    const native = await import('./src/lib/native.js');
    let timer;
    await Promise.race([
      (async()=>{
        await Promise.all([native.appReady(), native.appReady()]);
        await native.lanzou.open({url:'https://example.com/book',pwd:'test',title:'Book'});
        await native.browser.open({url:'https://example.com'});
        native.setImmersive(true);
        native.setSystemBars({dark:true});
        let imported;
        const off = native.onOpenedFile(file=>{imported=file;});
        await new Promise(r=>setTimeout(r,30)); off();
        assert.equal(imported.name,'book.txt');
        assert.equal(new TextDecoder().decode(imported.bytes),'book text');
      })(),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('native bridge hung')),1000);})
    ]).finally(()=>clearTimeout(timer));
    // ready() only dismisses the Android native splash. iOS mounts the JS splash directly.
    assert.equal(calls.some(c=>c.method==='ready'), false);
    for (const method of methods.slice(1)) assert.ok(calls.some(c=>c.method===method),method+' never reached native bridge');
    assert.ok(!calls.some(c=>c.method==='then'));
    assert.equal(calls.find(c=>c.method==='openLanzou').options.pwd,'test');
  `], {cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:5000});
  assert.equal(run.status,0,run.stderr||run.stdout);
  assert.doesNotMatch(run.stderr + run.stdout, /already registered/);
});

// Fresh processes prevent module caching from hiding differences between platforms.
for (const [os, platform, canUpdate] of [
  ['ios', 'capacitor', false], ['android', 'capacitor', true],
  ['web', 'web', false], ['windows', 'tauri', true],
]) {
  test(`${os}: native routing and package update eligibility`, () => {
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      globalThis.window = ${os === 'windows' ? '{ __TAURI_INTERNALS__: {} }' : `{
        Capacitor: { isNativePlatform: () => ${platform === 'capacitor'}, getPlatform: () => '${os}' }
      }`};
      globalThis.__APP_VERSION__ = '0.3.16';
      const native = await import('./src/lib/native.js');
      assert.equal(native.platform, '${platform}');
      assert.equal(native.supportsPackageUpdate, ${canUpdate});
      ${!canUpdate ? `
        globalThis.fetch = () => { throw new Error('unsupported platforms must not fetch APK updates'); };
        const update = await import('./src/lib/update.js');
        if (native.platform === 'web') assert.equal(await update.checkUpdate({ force: true }), null);
        await assert.rejects(update.installUpdate({ version: '0.4.0', file: 'test.apk' }), /安装包/);
        await assert.rejects(native.downloadAndroidUpdate({}), /APK/);
        assert.equal(native.installApk, undefined);
        const off = native.onBackButton(() => true);
        off();
      ` : ''}
    `], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr || run.stdout);
  });
}

test('iOS haptics and accessibility reach the native plugin', () => {
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    globalThis.window = globalThis;
    globalThis.webkit = {messageHandlers:{bridge:{}}};
    const calls = [];
    const methods = ['haptic','prepareHaptics','accessibility'];
    globalThis.Capacitor = {
      isNativePlatform:()=>true, getPlatform:()=> 'ios',
      PluginHeaders:[{name:'EbookNative',methods:[...methods.map(name=>({name,rtype:'promise'})),{name:'addListener',rtype:'callback'},{name:'removeListener',rtype:'promise'}]}],
      nativePromise: async (plugin,method,options)=>{ calls.push({plugin,method,options}); return method === 'accessibility' ? {reduceTransparency:true,increaseContrast:false} : {}; },
      nativeCallback: (plugin,method)=>{calls.push({plugin,method});return 'listener';}
    };
    const native = await import('./src/lib/native.js');
    await new Promise(r=>setTimeout(r,50));   // 插件对象在模块加载后异步建好
    native.prepareHaptic('selection');
    native.haptic('selection');
    native.haptic('soft', .6);
    native.haptic('success');
    let state;
    const off = native.watchAccessibility(s=>{state=s;});
    await new Promise(r=>setTimeout(r,50)); off();
    const h = calls.filter(c=>c.method==='haptic').map(c=>c.options);
    assert.deepEqual(h.map(o=>o.kind), ['selection','soft','success']);
    assert.equal(h[1].intensity, .6);
    assert.ok(calls.some(c=>c.method==='prepareHaptics'));
    assert.equal(state.reduceTransparency, true);
  `], {cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:5000});
  assert.equal(run.status,0,run.stderr||run.stdout);
});

test('Android uses the mobile UI and native semantic haptics, falling back on old builds', () => {
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    globalThis.window = globalThis;
    globalThis.androidBridge = { postMessage(){} };
    const calls = [];
    let hasHaptic = true;
    globalThis.Capacitor = {
      isNativePlatform:()=>true, getPlatform:()=> 'android',
      PluginHeaders:[{name:'EbookNative',methods:[{name:'haptic',rtype:'promise'},{name:'addListener',rtype:'callback'},{name:'removeListener',rtype:'promise'}]},
        {name:'Haptics',methods:['impact','notification','vibrate','selectionStart','selectionChanged','selectionEnd'].map(name=>({name,rtype:'promise'}))}],
      nativePromise: async (plugin,method,options)=>{ calls.push({plugin,method,options}); if (method==='haptic' && !hasHaptic) throw new Error('not implemented'); return {}; },
      nativeCallback: (plugin,method)=>{calls.push({plugin,method});return 'listener';}
    };
    const native = await import('./src/lib/native.js');
    assert.equal(native.mobileUI, true);
    assert.equal(native.isIOS, false);
    await new Promise(r=>setTimeout(r,50));
    native.haptic('selection');
    native.haptic('error');
    await new Promise(r=>setTimeout(r,20));
    assert.deepEqual(calls.filter(c=>c.plugin==='EbookNative'&&c.method==='haptic').map(c=>c.options.kind), ['selection','error']);
    hasHaptic = false;
    native.haptic('success');
    await new Promise(r=>setTimeout(r,100));
    assert.ok(calls.some(c=>c.plugin==='Haptics'), 'old APK without EbookNative.haptic falls back to @capacitor/haptics');
  `], {cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:5000});
  assert.equal(run.status,0,run.stderr||run.stdout);
});
