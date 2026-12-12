import { appReady } from './native.js';

// 所有入口共用一次原生交接，包括不显示开屏的阅读、解锁和切换账户。
// 隐藏的 WebView 可能根本不调度 rAF，不能等到窗口可见才请求显示窗口。
let ready;
export function whenWindowReady() {
  if (!ready) ready = new Promise(resolve => {
    let frame, fallback;
    function reveal() {
      clearTimeout(fallback);
      cancelAnimationFrame(frame);
      // 即使插件没有回调，原生侧也会在 2–2.5s 后放行。
      const timeout = setTimeout(resolve, 4000);
      appReady().catch(() => {}).finally(() => { clearTimeout(timeout); resolve(); });
    }
    fallback = setTimeout(reveal, 240);
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(reveal); });
  });
  return ready;
}
