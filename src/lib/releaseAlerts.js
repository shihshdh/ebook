import { platform, isNative } from './native.js';

let alerts;
async function mobilePlugin() {
  const { registerPlugin } = await import('@capacitor/core');
  alerts ||= registerPlugin('ReleaseAlerts');
  return { alerts };
}

export async function releaseAlerts(enable) {
  if (platform === 'tauri') {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke('release_alerts', { enable: enable ?? null });
  }
  if (!isNative) return false;
  const { alerts } = await mobilePlugin();
  const method = enable == null ? 'getStatus' : enable ? 'enable' : 'disable';
  return (await alerts[method]()).enabled;
}

export function onReleaseAlert(open) {
  if (platform !== 'capacitor') return;
  let active = true, handle;
  mobilePlugin().then(async ({ alerts }) => {
    if (!active) return;
    handle = await alerts.addListener('openUpdate', open);
    if (!active) await handle.remove();
  }).catch(() => {});
  return () => { active = false; handle?.remove().catch(() => {}); };
}
