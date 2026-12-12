// 只有官方 HTTPS 元数据能指定版本和校验值。代理只分发已知摘要的文件。
import { getBinary, releaseAssetUrls } from './net.js';
import { isNative, platform, mobileOS, nativeGetText, downloadAndroidUpdate, saveExport } from './native.js';

const OWNER = 'shihshdh', REPO = 'ebook';
const SKIP_KEY = 'librarium.update.skip';
const target = platform === 'tauri' ? 'windows' : mobileOS;
export const current = __APP_VERSION__;
const stable = v => typeof v === 'string' && /^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(v);
const filename = (v, os) => 'EBOOK_' + v + ({ windows: '_x64-setup.exe', android: '.apk', ios: '_ios-unsigned.ipa' })[os];

export function newer(a, b) {
  if (!stable(a) || !stable(b)) return false;
  const left = a.split('.').map(Number), right = b.split('.').map(Number);
  const i = left.findIndex((n, i) => n !== right[i]);
  return i >= 0 && left[i] > right[i];
}

function validate(version, file, hash, os) {
  if (!stable(version) || file !== filename(version, os) || typeof hash !== 'string' || !/^[0-9a-f]{64}$/i.test(hash)) {
    throw new Error('新版安装包信息不完整，请稍后再试');
  }
  return { version, file, sha256: hash.toLowerCase() };
}

export function parseUpdate(info, release, os = target) {
  let version, asset, notes, hash;
  if (info?.draft || info?.prerelease) throw new Error('不是正式版');
  if (release) {
    if (info?.draft !== false || info.prerelease !== false || !info.tag_name?.startsWith('v')) throw new Error('不是正式版');
    version = info.tag_name.slice(1);
    asset = info.assets?.find(item => item.state === 'uploaded' && item.name === filename(version, os));
    hash = asset?.digest?.match(/^sha256:([0-9a-f]{64})$/i)?.[1];
    notes = info.body?.trim().split('\n')[0].replace(/^>\s*/, '');
  } else {
    version = info?.version;
    asset = info?.[os];
    hash = asset?.sha256;
    notes = info?.notes;
  }
  if (!stable(version)) throw new Error('版本号无效');
  if (!asset) return null; // 支持单端发版
  const data = validate(version, release ? asset.name : asset.file, hash, os);
  return { ...data, notes: typeof notes === 'string' ? notes.trim().slice(0, 480) : '' };
}

async function latest() {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 10000);
  const load = async (url, api) => {
    const raw = await nativeGetText(url, { timeout: 7000, signal: abort.signal });
    return parseUpdate(JSON.parse(raw), api);
  };
  try {
    const [a, b] = await Promise.allSettled([
      load('https://raw.githubusercontent.com/shihshdh/ebook/main/latest.json?check=' + Date.now(), false),
      load('https://api.github.com/repos/shihshdh/ebook/releases/latest', true),
    ]);
    if (!a.value && !b.value) {
      if (a.status === 'rejected' || b.status === 'rejected') throw new Error('暂时无法确认最新版本');
      return null;
    }
    if (!a.value || !b.value) return a.value || b.value;
    if (a.value.version === b.value.version && a.value.sha256 !== b.value.sha256) {
      throw new Error('官方安装包校验信息不一致，请稍后再试');
    }
    return newer(b.value.version, a.value.version) ? b.value : a.value;
  } finally { clearTimeout(timer); }
}

let inFlight;
let dismissed;
export async function checkUpdate({ force = false } = {}) {
  if (!isNative) return null;
  inFlight ||= latest().finally(() => { inFlight = null; });
  const u = await inFlight;
  if (!u || !newer(u.version, current)) return null;
  if (!force) {
    try { dismissed ||= sessionStorage.getItem(SKIP_KEY); } catch {}
    if (dismissed === u.version) return null;
  }
  return u;
}

export function skipUpdate(version) {
  dismissed = version;
  try { sessionStorage.setItem(SKIP_KEY, version); } catch {}
}

async function sha256Hex(bytes) {
  // 一些自定义 scheme 的 WKWebView 没有 Web Crypto，仍须完整校验。
  if (!globalThis.crypto?.subtle) {
    const { default: cryptoJS } = await import('crypto-js');
    return cryptoJS.SHA256(cryptoJS.lib.WordArray.create(bytes)).toString();
  }
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
}

export async function installUpdate(u, onProgress, { onPhase, signal } = {}) {
  signal?.throwIfAborted();
  if (!isNative || !newer(u.version, current)) throw new Error('请选择适用于本机的新版安装包');
  const { file, sha256, version } = validate(u.version, u.file, u.sha256, target);
  const urls = releaseAssetUrls(OWNER, REPO, 'v' + version, file);
  const progress = (loaded, total) => {
    if (!signal?.aborted) onProgress?.(total > 0 ? Math.min(1, Math.max(0, loaded / total)) : 0);
  };
  onPhase?.('download');
  if (target === 'android') {
    const result = await downloadAndroidUpdate({ version, sha256, urls }, ({ phase, loaded, total }) => {
      onPhase?.(phase);
      if (phase === 'download') progress(loaded, total);
    }, signal);
    if (!['settings', 'install'].includes(result?.status)) throw new Error('未能打开系统安装器');
    return result.status;
  }

  // 在每条下载线路内部校验，损坏的镜像不抢占其他有效结果。
  const verified = new WeakMap();
  const blob = await getBinary(urls, progress, {
    signal, expectZip: target === 'ios',
    async validate(blob) {
      if (blob.size > 128 * 1024 * 1024) throw new Error('安装包过大');
      const data = new Uint8Array(await blob.arrayBuffer());
      if (await sha256Hex(data) !== sha256) throw new Error('安装包校验失败');
      verified.set(blob, data);
    },
  });
  signal?.throwIfAborted();
  const bytes = verified.get(blob);
  if (!bytes) throw new Error('安装包未通过校验');
  if (target === 'ios') {
    onPhase?.('save');
    await saveExport(file, bytes);
    return 'saved';
  }
  onPhase?.('verify');
  const { invoke } = await import('@tauri-apps/api/core');
  signal?.throwIfAborted();
  // 原生侧再次独立查验官方摘要，只允许启动已验证的安装向导。
  await invoke('install_update', bytes, { headers: { 'x-version': version } });
  return 'install';
}
