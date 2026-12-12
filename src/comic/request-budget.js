// A deadline covers source boot, callbacks and native HTTP together.
export function requestBudget(run, { timeout = 12000, signal, fallback, message = '漫画源响应超时，请重试或切换漫画源' } = {}) {
  const ctl = new AbortController();let timer,abort;
  const stopped = new Promise((resolve,reject) => {
    abort = () => { const error = new DOMException('已取消','AbortError');ctl.abort(error);reject(error); };
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort',abort,{once:true});
    timer=setTimeout(()=>{const error=new Error(message);error.name='TimeoutError';ctl.abort(error);try { const value=fallback?.(); if(value!==undefined)resolve(value); else reject(error); } catch { reject(error); }},timeout);
  });
  return Promise.race([stopped,Promise.resolve().then(()=>{ctl.signal.throwIfAborted();return run(ctl.signal);})])
    .finally(()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);});
}
export function transientComicError(error) {
  const message = String(error?.message || error || '');
  if (/AbortError|TimeoutError/.test(error?.name) ||
      /\b4\d\d\b|验证码|登录|权限|限流|取消|超时|abort|timed? ?out|challenge|captcha|unauthorized|forbidden/i.test(message)) return false;
  return /network|fetch|ECONN|网络错误|(?:HTTP|status(?: code)?|状态码|加载失败)\s*[:：]?\s*50[0234]\b/i.test(message);
}

// 仅补一次很快失败的读取。等待和第二次调用都在外层的同一个截止时间内。
export async function retryEarly(load, signal) {
  const start = Date.now();
  try { return await load(); }
  catch (error) {
    signal.throwIfAborted();
    if (Date.now() - start > 3000 || !(error instanceof EmptyChapter || transientComicError(error))) throw error;
    await new Promise(resolve => setTimeout(resolve, 400));
    signal.throwIfAborted();
    return load();
  }
}

class EmptyChapter extends Error {}

// 源检测和阅读使用相同的判断。部分源返回的是交给 onImageLoad 处理的页面 ID。
export function loadChapterImages(load, signal) {
  return retryEarly(async () => {
    const result = await load();
    const images = result?.images?.filter(url => typeof url === 'string' && url.trim());
    if (!images?.length) throw new EmptyChapter('这一话没有图片，请重试或切换漫画源');
    return images;
  }, signal);
}
