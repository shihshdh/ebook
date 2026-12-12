// 原生网络层：桌面（Tauri）和手机（Capacitor）用原生 HTTP，不受 CORS 限制。
// 网页版返回 null，由 net.js 退回浏览器 fetch + 带 CORS 的镜像。
//
// 约定（net.js 依赖这三个导出，签名不要改）：
//   platform: 'web' | 'tauri' | 'capacitor'
//   nativeGetText(url, opts?)                → Promise<string>，非 2xx 抛错
//   nativeGetBinary(url, onProgress?, opts?) → Promise<Blob>，onProgress(loaded, total) 可选，非 2xx 抛错
//   opts = { signal?: AbortSignal, timeout?: number }：net.js 多镜像竞速时用 signal 中止输掉的请求
//
// 插件按平台懒加载，浏览器不承担原生桥接的启动开销。

// 早期 WebView 能发出 abort 事件，但没有 throwIfAborted。避免在读取目录和章节前直接抛 TypeError。
if (typeof AbortSignal !== 'undefined' && !AbortSignal.prototype.throwIfAborted) {
  Object.defineProperty(AbortSignal.prototype, 'throwIfAborted', {
    configurable: true, writable: true,
    value() {
      if (this.aborted) throw this.reason ?? new DOMException('已取消', 'AbortError');
    },
  });
}

export const platform =
  typeof window !== 'undefined' && window.__TAURI_INTERNALS__ ? 'tauri'
  : typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.() ? 'capacitor'
  : 'web';

export const isNative = platform !== 'web';
export const mobileOS = platform === 'capacitor' ? window.Capacitor.getPlatform() : null;
export const isIOS = mobileOS === 'ios' || (typeof navigator !== 'undefined' && /iPhone|iPad|iPod/.test(navigator.userAgent));
export const supportsPackageUpdate = platform === 'tauri' || mobileOS === 'android';
/** 手机客户端（iPhone、安卓）：用同一套 iOS 设计语言的界面（styles/mobile.css、液态玻璃标签栏、原生触感） */
export const mobileUI = isIOS || mobileOS === 'android';

// 响应头 → 普通对象，名字一律小写（Tauri / 浏览器给 Headers，Capacitor 给大小写不定的对象）
const headersOf = (h) => Object.fromEntries(typeof h?.entries === 'function'
  ? [...h.entries()] : Object.entries(h || {}).map(([k, v]) => [k.toLowerCase(), String(v)]));

// Android 原生桥（CapacitorHttp）把二进制当 base64 传回来。以前用 Uint8Array.from(atob(…), c => c.charCodeAt(0))：
// 每个字节一次 JS 回调，外加一个同样大的临时数组——一张 300KB 的封面几十万次回调（Node 实测 17ms，换成下面 1.7ms，手机上再慢几倍）。
// 漫画正文图 Codex 第十一轮在 comic/images.js 另走了分块的快路；这里管其余所有原生请求（漫画封面、书源、下载）
function base64Bytes(data) {
  const bin = atob(data.replace(/^data:[^,]*,/, '').replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/**
 * 书源需要保留错误页正文，且必须按原始字节而不是桥接默认 UTF-8 解码。
 * raw: true 时不解码，返回 { status, url, headers, bytes }（漫画源要图片字节和响应头）
 */
export async function nativeRequest({ url, method = 'GET', headers = {}, body, charset, signal, timeout = 20000, raw = false }) {
  if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
  // 有的书源照抄浏览器请求头，带着 Accept-Encoding: gzip, br：手动指定后原生 HTTP 不再替我们解压，拿回来的是压缩字节，
  // 正文一片乱码。去掉它，压缩交给 HTTP 栈自己协商、自己解
  headers = Object.fromEntries(Object.entries(headers).filter(([k]) => k.toLowerCase() !== 'accept-encoding'));
  const controller = new AbortController();
  let timer, rejectStop;
  const stopped = new Promise((_, reject) => { rejectStop = reject; });
  const stop = reason => { rejectStop(reason); controller.abort(reason); };
  const onAbort = () => stop(new DOMException('已取消', 'AbortError'));
  signal?.addEventListener('abort', onAbort, { once: true });
  if (timeout > 0) timer = setTimeout(() => stop(new DOMException('请求超时', 'TimeoutError')), timeout);
  try {
    return await Promise.race([stopped, (async () => {
      let response, bytes, type, bridgedText;
      if (platform === 'capacitor') {
        const { CapacitorHttp } = await import('@capacitor/core');
        controller.signal.throwIfAborted();
        response = await CapacitorHttp.request({ url, method, headers, data: body,
          responseType: 'arraybuffer', connectTimeout: timeout, readTimeout: timeout });
        const data = response.data;
        type = Object.entries(response.headers || {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1];
        // arraybuffer 在两个原生桥都以 base64 返回，只有原生已解析的 JSON 例外。
        // Android 的错误流单独处理：vnd.api+json 也会被解析，其他类型直接返回文本。
        const androidErrorStream = mobileOS === 'android' && response.error === true;
        const bridgeType = mobileOS === 'ios' ? String(type || '').toLowerCase() : String(type || '');
        if (bridgeType.includes('application/json') || (androidErrorStream && bridgeType.includes('application/vnd.api+json'))) {
          bridgedText = JSON.stringify(data);
        } else if (androidErrorStream && typeof data === 'string') {
          bridgedText = data;
        }
        if (bridgedText !== undefined) bytes = new TextEncoder().encode(bridgedText);
        else if (typeof data === 'string') bytes = base64Bytes(data);
        else if (data instanceof ArrayBuffer) bytes = new Uint8Array(data);
        else if (ArrayBuffer.isView(data)) bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        // Capacitor 遇到 application/json 会忽略 responseType 并解析 JSON。
        // 此时字节已被桥接消费，只能恢复 JSON 文本；HTML/GBK 仍走原始字节路径。
        else if (data === null || typeof data === 'object') bytes = new TextEncoder().encode(JSON.stringify(data));
        else throw new Error('原生请求未返回原始字节');
      } else {
        const fetcher = platform === 'tauri' ? (await import('@tauri-apps/plugin-http')).fetch : globalThis.fetch;
        controller.signal.throwIfAborted();
        response = await fetcher(url, { method, headers, body, signal: controller.signal,
          ...(platform === 'tauri' ? { connectTimeout: timeout } : {}) });
        bytes = new Uint8Array(await response.arrayBuffer());
        type = response.headers.get('content-type');
      }
      controller.signal.throwIfAborted();
      if (raw) return { status: response.status, url: response.url || url, headers: headersOf(response.headers), bytes };
      const fromHeader = /charset\s*=\s*["']?([^\s;"']+)/i.exec(type || '')?.[1];
      // 书源往往只在搜索地址里写了 charset，目录页、正文页不写；GBK 网站又常常不声明编码或声明错。
      // 按内容判断（合法 UTF-8 就是 UTF-8，否则在声明的编码 / GB18030 / Big5 里挑），和阅读 App 一样
      const { decodeBytes, declaredCharset } = await import('./charset.js');
      const text = bridgedText ?? decodeBytes(bytes, [charset, fromHeader, declaredCharset(bytes)]);
      return { status: response.status, url: response.url || url, text };
    })()]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

// CapacitorHttp 的请求中止不了：signal 一到就让 Promise 先 reject，原生那边下完的结果直接丢掉
function abortable(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new DOMException('已取消', 'AbortError'));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new DOMException('已取消', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(v => { signal.removeEventListener('abort', onAbort); resolve(v); },
      e => { signal.removeEventListener('abort', onAbort); reject(e); });
  });
}

export async function nativeGetText(url, { signal, timeout = 20000 } = {}) {
  if (platform === 'web') return null;
  if (platform === 'tauri') {
    const { fetch } = await import('@tauri-apps/plugin-http');
    const response = await fetch(url, { connectTimeout: timeout, signal });
    checkStatus(response.status);
    return response.text();
  }
  const { CapacitorHttp } = await import('@capacitor/core');
  const response = await abortable(CapacitorHttp.get({ url, responseType: 'text', connectTimeout: timeout, readTimeout: 120000 }), signal);
  checkStatus(response.status);
  // Capacitor 对 application/json 会自动解析，即使显式指定 text。
  return typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
}

export async function nativeGetBinary(url, onProgress, { signal, timeout = 20000 } = {}) {
  if (platform === 'web') return null;
  if (platform === 'tauri') {
    const { fetch } = await import('@tauri-apps/plugin-http');
    const response = await fetch(url, { connectTimeout: timeout, signal });
    checkStatus(response.status);
    const total = Number(response.headers.get('content-length')) || 0;
    if (!response.body || !onProgress) {
      const blob = await response.blob(); onProgress?.(blob.size, total || blob.size); return blob;
    }
    const reader = response.body.getReader(), chunks = [];
    let loaded = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        chunks.push(value); loaded += value.byteLength; onProgress(loaded, total);
      }
    } finally { reader.releaseLock(); }
    onProgress(loaded, total || loaded);
    return new Blob(chunks, { type: response.headers.get('content-type') || 'application/octet-stream' });
  }
  const { CapacitorHttp } = await import('@capacitor/core');
  onProgress?.(0, 0);
  const response = await abortable(CapacitorHttp.get({ url, responseType: 'arraybuffer', connectTimeout: timeout, readTimeout: 120000 }), signal);
  checkStatus(response.status);
  const type = Object.entries(response.headers || {}).find(([key]) => key.toLowerCase() === 'content-type')?.[1] || 'application/octet-stream';
  let blob;
  if (response.data instanceof Blob) blob = response.data;
  else if (response.data instanceof ArrayBuffer || ArrayBuffer.isView(response.data)) blob = new Blob([response.data], { type });
  else if (typeof response.data === 'string') {
    // Android 原生桥以 base64 传输二进制；分块转换，避免大书展开参数导致栈溢出。
    const base64 = response.data.replace(/^data:[^,]*,/, '').replace(/\s/g, '');
    const chunks = [];
    for (let offset = 0; offset < base64.length; offset += 32768) {
      const decoded = atob(base64.slice(offset, offset + 32768));
      const part = new Uint8Array(decoded.length);
      for (let i = 0; i < decoded.length; i++) part[i] = decoded.charCodeAt(i);
      chunks.push(part);
    }
    blob = new Blob(chunks, { type });
  } else throw new Error('原生下载返回了无效的二进制内容');
  // CapacitorHttp 本身没有流式进度事件，只上报开始与完成，不伪造下载百分比。
  onProgress?.(blob.size, blob.size);
  return blob;
}

function checkStatus(status) {
  if (status < 200 || status >= 300) throw new Error(`HTTP ${status}`);
}

/**
 * 诊断测速：只等响应头，不下正文。Tauri 的 fetch 拿到响应头就返回，随即中止；
 * Capacitor 只能整包下载，所以改用 HEAD 请求（GitHub 和加速代理都支持）。
 * 网页端返回 null，由 net.js 用浏览器 fetch 测。
 */
export async function nativeProbe(url, { signal, timeout = 8000 } = {}) {
  if (platform === 'web') return null;
  if (platform === 'tauri') {
    const { fetch } = await import('@tauri-apps/plugin-http');
    const ctrl = new AbortController();
    signal?.addEventListener('abort', () => ctrl.abort(), { once: true });
    const response = await fetch(url, { connectTimeout: timeout, signal: ctrl.signal });
    ctrl.abort();
    checkStatus(response.status);
    return true;
  }
  const { CapacitorHttp } = await import('@capacitor/core');
  const response = await abortable(CapacitorHttp.request({ url, method: 'HEAD', connectTimeout: timeout, readTimeout: timeout }), signal);
  checkStatus(response.status);
  return true;
}

// ---------- 窗口（Windows 客户端的自绘标题栏用；其它平台动作是空操作，查询返回 false） ----------
let tauriWin = null;
const cw = async () => {
  if (platform !== 'tauri') return null;
  if (!tauriWin) tauriWin = (await import('@tauri-apps/api/window')).getCurrentWindow();
  return tauriWin;
};
const call = (fn, fallback) => async (...args) => {
  const w = await cw();
  if (!w) return fallback;
  try { return await fn(w, ...args); } catch (e) { console.warn('[win]', e); return fallback; }
};

export const win = {
  minimize: call(w => w.minimize()),
  toggleMaximize: call(w => w.toggleMaximize()),
  close: call(w => w.close()),
  isMaximized: call(w => w.isMaximized(), false),
  setFullscreen: call((w, on) => w.setFullscreen(!!on)),
  isFullscreen: call(w => w.isFullscreen(), false),
  show: call(async w => { await w.show(); await w.setFocus(); }),
  /** 切主题时同步窗口底色：拖动改大小的一瞬间露出来的是它 */
  setBackground: call((w, hex) => {
    const n = parseInt(String(hex).replace('#', ''), 16);
    return w.setBackgroundColor([(n >> 16) & 255, (n >> 8) & 255, n & 255, 255]);
  }),
  /** 最大化状态变化（用 resized 事件推导）。返回取消订阅 */
  onMaximizedChange(cb) {
    if (platform !== 'tauri') return () => {};
    let off = null, dead = false, last = null;
    cw().then(async w => {
      const check = async () => { const m = await w.isMaximized().catch(() => false); if (m !== last) { last = m; cb(m); } };
      await check();
      const un = await w.onResized(check);
      if (dead) un(); else off = un;
    });
    return () => { dead = true; off?.(); };
  },
};

// ---------- 安卓（其它平台全是空操作，前端可以无条件调用） ----------
// EbookNative 是 android/app/src/main/java/app/librarium/reader/EbookNative.java 里的本地插件
let ebookNative = null;
const nativePlugin = async () => {
  if (platform !== 'capacitor') return { plugin: null };
  if (!ebookNative) {
    const core = await import('@capacitor/core');
    ebookNative ||= core.registerPlugin('EbookNative');
  }
  // Capacitor 6 proxies expose a callable `then`; returning the proxy from an
  // async function assimilates it and hangs forever. Box it in a plain object.
  return { plugin: ebookNative };
};

/** 页面第一帧画好了：Windows 亮出窗口，安卓撤掉启动页 */
export async function appReady() {
  if (platform === 'tauri') return win.show();
  if (mobileOS === 'android') return (await nativePlugin()).plugin?.ready();
}

// 返回键：后注册的先处理（最上层的面板），返回 true 表示处理了；都不处理就退到后台（安卓惯例，不杀进程）
const backHandlers = [];
let backHooked = false;
export function onBackButton(handler) {
  if (mobileOS !== 'android') return () => {};
  backHandlers.push(handler);
  if (!backHooked) {
    backHooked = true;
    import('@capacitor/app').then(({ App }) => App.addListener('backButton', () => {
      for (let i = backHandlers.length - 1; i >= 0; i--) {
        try { if (backHandlers[i]() === true) return; } catch (e) { console.warn('[back]', e); }
      }
      App.minimizeApp();
    }));
  }
  return () => { const i = backHandlers.lastIndexOf(handler); if (i >= 0) backHandlers.splice(i, 1); };
}

// 触感走自己的原生插件（EbookNative.haptic）：
//   iOS：UIFeedbackGenerator 常驻、用完就 prepare，手指一碰就在同一帧震；
//   安卓：View.performHapticFeedback（CLOCK_TICK / CONFIRM / REJECT……系统定义的语义触感，跟随系统「触摸反馈」开关）。
// 插件对象启动时就建好，震的那一下不用再等一次动态 import；原生没这个方法（旧安装包）时退回 @capacitor/haptics
if (mobileOS) import('@capacitor/core').then(m => { ebookNative ||= m.registerPlugin('EbookNative'); }).catch(() => {});
const capHaptic = (kind) => import('@capacitor/haptics').then(({ Haptics, ImpactStyle, NotificationType }) => {
  if (kind === 'success' || kind === 'warning' || kind === 'error')
    return Haptics.notification({ type: kind === 'success' ? NotificationType.Success : kind === 'warning' ? NotificationType.Warning : NotificationType.Error });
  return Haptics.impact({ style: kind === 'medium' || kind === 'rigid' ? ImpactStyle.Medium : kind === 'heavy' ? ImpactStyle.Heavy : ImpactStyle.Light });
}).catch(() => {});

/** 触感，按 HIG 的语义用：
 *  'selection'（值在变：切标签、拨过一格、换片停稳）· 'light' / 'soft' / 'rigid' / 'medium' / 'heavy'（东西落位、碰撞，intensity 0–1）
 *  · 'success' / 'warning' / 'error'（一件事的结果）。旧写法 'select' 等同 'selection' */
export function haptic(kind = 'light', intensity = 1) {
  if (platform !== 'capacitor') return;
  if (kind === 'select') kind = 'selection';
  if (ebookNative) { ebookNative.haptic({ kind, intensity }).catch(() => capHaptic(kind)); return; }
  capHaptic(kind);
}

/** 手指刚落在会震的控件上：先把触感引擎叫醒，接下来那一下没有起振延迟（只 iOS 有意义） */
export function prepareHaptic(kind = 'selection') {
  if (mobileOS === 'ios' && ebookNative) ebookNative.prepareHaptics({ kind }).catch(() => {});
}

/** iOS 无障碍设置：降低透明度、增强对比度、减弱动态效果、粗体。cb({ reduceTransparency, increaseContrast, reduceMotion, boldText })，改了会再回调 */
export function watchAccessibility(cb) {
  if (mobileOS !== 'ios') return () => {};
  let handle = null, dead = false;
  nativePlugin().then(async ({ plugin: p }) => {
    if (!p) return;
    p.accessibility().then(s => { if (!dead) cb(s); }).catch(() => {});
    const h = await p.addListener('accessibility', s => { if (!dead) cb(s); });
    if (dead) h.remove(); else handle = h;
  }).catch(() => {});
  return () => { dead = true; handle?.remove(); };
}

/** 系统栏图标颜色跟主题：dark=true（深色主题）用浅色图标 */
export function setSystemBars({ dark } = {}) {
  nativePlugin().then(({ plugin: p }) => p?.setBars({ dark: !!dark })).catch(() => {});
}

/** 阅读时藏起状态栏和导航栏（从边缘划一下临时呼出），离开阅读器恢复 */
export function setImmersive(on) {
  nativePlugin().then(({ plugin: p }) => p?.setImmersive({ on: !!on })).catch(() => {});
}

// ---------- 下载文件夹（只在 Windows 客户端；蓝奏云这类只能在浏览器里下的书，下好后自动入架） ----------
export const downloadsFolder = {
  available: platform === 'tauri',
  /** 「下载」文件夹里 since（毫秒时间戳）之后出现的 EPUB / TXT / ZIP：[{ name, size, time }] */
  async recent(since) {
    if (platform !== 'tauri') return [];
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke('recent_downloads', { since: Math.floor(since) });
  },
  /** 读一个文件（只认文件名），返回 Uint8Array */
  async read(name) {
    const { invoke } = await import('@tauri-apps/api/core');
    const buf = await invoke('read_download', { name });
    return buf instanceof ArrayBuffer ? new Uint8Array(buf) : new Uint8Array(buf);
  },
};

/**
 * 安卓「用 EBOOK 打开 / 分享到 EBOOK」带进来的文件：cb({ name, bytes:Uint8Array })。
 * 冷启动带进来的那个也会补发一次。返回取消订阅。
 */
export function onOpenedFile(cb) {
  if (platform !== 'capacitor') return () => {};
  let handle = null, dead = false;
  const take = async () => {
    const { plugin: p } = await nativePlugin();
    const r = await p.consumeFile().catch(e => { console.warn('[open-with]', e); return {}; });
    if (!r?.data || dead) return;
    const bin = atob(r.data), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    cb({ name: r.name || 'book.epub', bytes });
  };
  nativePlugin().then(async ({ plugin: p }) => {
    handle = await p.addListener('fileOpened', take);
    if (dead) { handle.remove(); return; }
    await take();
  }).catch(e => console.warn('[open-with]', e));
  return () => { dead = true; handle?.remove(); };
}

// ---------- 网页（订阅源）：Windows 开一个网页窗口，安卓开 EBOOK 自带的网页页面，网页版开新标签 ----------
// 远程网页拿不到 EBOOK 的任何本地能力；页面里下载到的 EPUB / TXT / ZIP 走蓝奏云同一条路进书架
export const browser = {
  async openExternal({ url }) {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('只能打开网页地址');
    if (mobileOS === 'android') return (await nativePlugin()).plugin.openExternal({ url: parsed.href });
    window.open(parsed.href, '_blank', 'noopener');
  },
  async open({ url, title = '' }) {
    if (platform === 'capacitor') return (await nativePlugin()).plugin.openWeb({ url, title });
    if (platform === 'tauri') {
      const { invoke } = await import('@tauri-apps/api/core');
      return invoke('open_web', { url, title });
    }
    window.open(url, '_blank', 'noopener');
  },
};

// ---------- 蓝奏云：Windows 是小窗，安卓是一个全屏下载页。提取码自动填好，用户点下载，下完自动进书架 ----------
export const lanzou = {
  available: platform !== 'web',
  async open({ url, pwd = '', title = '' }) {
    if (platform === 'capacitor') return (await nativePlugin()).plugin.openLanzou({ url, pwd, title });
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke('open_lanzou', { url, pwd, title });
  },
  /** Windows 小窗每下完一个文件回调一次：cb({ name, bytes:Uint8Array })。返回取消订阅。安卓下好的文件走 onOpenedFile */
  onFile(cb) {
    if (platform !== 'tauri') return () => {};
    let off = null, dead = false;
    import('@tauri-apps/api/event').then(async ({ listen }) => {
      const un = await listen('lanzou-file', async ({ payload: name }) => {
        try {
          const { invoke } = await import('@tauri-apps/api/core');
          const buf = await invoke('take_lanzou_file', { name });
          cb({ name, bytes: new Uint8Array(buf) });
        } catch (e) { console.warn('[lanzou]', e); }
      });
      if (dead) un(); else off = un;
    });
    return () => { dead = true; off?.(); };
  },
};

// ---------- 保存导出文件（账户备份） ----------
const b64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
// APK 只在 Android 私有目录内流式下载，桥上只传进度和安装状态。
export async function downloadAndroidUpdate(options, onProgress, signal) {
  if (mobileOS !== 'android') throw new Error('此平台不支持安装 APK');
  signal?.throwIfAborted();
  const { plugin } = await nativePlugin();
  const requestId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  const listener = await plugin.addListener('updateProgress', event => {
    if (event.requestId === requestId && !signal?.aborted) onProgress(event);
  });
  const cancel = () => plugin.cancelUpdate({ requestId }).catch(() => {});
  try {
    signal?.throwIfAborted();
    signal?.addEventListener('abort', cancel, { once: true });
    return await plugin.downloadUpdate({ ...options, requestId });
  } finally {
    signal?.removeEventListener('abort', cancel);
    await listener.remove().catch(() => {});
  }
}

/**
 * 把导出的文件存到「下载」：
 *   Windows 客户端 → 下载文件夹，存完在资源管理器里选中它
 *   安卓 → 下载/EBOOK（分块传给原生，大文件也不会撑爆内存）
 *   网页 → 浏览器下载
 * @returns {Promise<string>} 给用户看的位置
 */
export async function saveExport(name, bytes) {
  if (platform === 'tauri') {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke('save_export', bytes, { headers: { 'x-name': encodeURIComponent(name) } });
  }
  if (platform === 'capacitor') {
    const { plugin: p } = await nativePlugin();
    const { token } = await p.beginSave({ name });
    const CHUNK = 3 * 1024 * 1024;
    for (let i = 0; i < bytes.length; i += CHUNK) await p.appendSave({ token, data: b64(bytes.subarray(i, i + CHUNK)) });
    return (await p.endSave({ token, name })).path;
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return '浏览器的下载文件夹';
}
