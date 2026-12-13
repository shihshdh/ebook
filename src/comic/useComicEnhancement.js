import { useLayoutEffect, useState } from 'react';
import { HALO, MAX_VISIBLE, rowsPerTile } from './enhance.js';

const selector = '.cr-page img, .cr-frame.is-visible img, .cr-frame[data-sliding] img';

function release(canvas) {
  canvas.remove();
  canvas.width = canvas.height = 0;
}

// Measure the painted bitmap, not the letterboxed <img> on Android. Frame
// transforms move both the image and its canvases together during a swipe.
function geometry(img, box, maxScale) {
  const parent = img.parentElement.getBoundingClientRect();
  const w = img.naturalWidth, h = img.naturalHeight;
  if (!w || !h || !img.complete || !box.width || !box.height) return;
  const ratio = Math.min(box.width / w, box.height / h);
  const magnification = ratio * (window.devicePixelRatio || 1) * (window.visualViewport?.scale || 1);
  if (magnification <= 1.05 || w > 4096) return;
  const scale = maxScale === 3 && magnification > 2.2 && w <= 2048 ? 3 : 2;
  const rows = Math.min(1024, rowsPerTile(w, scale));
  const [x,y] = getComputedStyle(img).objectPosition.split(' ').map(value => parseFloat(value)/100);
  const left = box.left-parent.left+(box.width-w*ratio)*x;
  const top = box.top-parent.top+(box.height-h*ratio)*y;
  return { w, h, scale, rows, left, top, ratio, screenY:parent.top+top, src:img.currentSrc };
}

function same(a, b) {
  return b && a.src===b.src && a.scale===b.scale && a.w===b.w && a.h===b.h &&
    a.ratio===b.ratio && Math.abs(a.top-b.top)<.01 && Math.abs(a.left-b.left)<.01;
}

function start(root, fallback) {
  if (navigator.deviceMemory <= 2) { fallback('内存较小，已保留原图'); return; }
  if (!window.Worker || !window.ResizeObserver || !window.ImageData) {
    fallback('当前设备不支持，已保留原图');
    return;
  }
  const scratch = document.createElement('canvas');
  const ctx = scratch.getContext('2d', { willReadFrequently:true });
  if (!ctx) { fallback('画布不可用，已保留原图'); return; }
  let worker, job, result, timeout, raf, stopped = false;
  const layers = new Map(), skipped = new WeakMap();
  // Reuse a single staging canvas only if two enlarged pages exceed the
  // backing-store budget. The worker still reconstructs full-resolution bands.
  let staging;

  function schedule() {
    if (!raf && !stopped) raf = requestAnimationFrame(update);
  }
  function clear() {
    for (const canvas of layers.values()) release(canvas);
    layers.clear();
    worker?.terminate();
    worker = job = result = null;
    clearTimeout(timeout);
    scratch.width = scratch.height = 0;
    if (staging) staging.width = staging.height = 0;
  }
  function fail(event) {
    stop();
    fallback(event?.type === 'memorywarning' ? '可用内存不足，已切回原图' : '增强暂不可用，已切回原图');
  }

  // Recompute only the visible bands. A single in-flight tile and no waiting
  // pixel buffers keep tall strips and fast page turns independent of decoding.
  function visible(maxScale=3) {
    const rect = root.getBoundingClientRect(), vv = window.visualViewport;
    const top = Math.max(rect.top,vv?.offsetTop || 0);
    const bottom = Math.min(rect.bottom,vv ? vv.offsetTop+vv.height : rect.bottom);
    const view = { top, bottom, height:bottom-top };
    const candidates = [];
    for (const img of root.querySelectorAll(selector)) {
      const box = img.getBoundingClientRect();
      if (box.bottom <= view.top || box.top >= view.bottom || skipped.get(img) === img.currentSrc) continue;
      const g = geometry(img,box,maxScale);
      if (!g) continue;
      const { w,h,ratio,scale,rows,screenY } = g;
      const first = Math.max(0,Math.floor((view.top-screenY)/(ratio*rows)));
      const last = Math.min(Math.ceil(h/rows), Math.ceil((view.bottom-screenY)/(ratio*rows)));
      // Never leave a sharp-to-soft boundary across a large visible image.
      // Try the lower scale, then retain the original across the whole view.
      if (last-first > 32) return maxScale===3 ? visible(2) : [];
      for (let n=first; n<last; n++) {
        const y = n*rows, end = Math.min(y+rows,h);
        const pixels = w*(end-y)*scale*scale;
        const distance = Math.abs(screenY+(y+end)*ratio/2-view.top-view.height/2);
        candidates.push({ img, g, y, end, pixels, distance, outputScale:scale });
      }
    }
    candidates.sort((a,b)=>a.distance-b.distance);
    const total = candidates.reduce((n,t)=>n+t.pixels,0);
    if (total <= MAX_VISIBLE) return candidates;
    if (maxScale===3) return visible(2);
    // Use one sampling ratio across both pages. Quantise cumulative tile
    // boundaries so adjacent bands cover exactly the same interval.
    const scale = Math.floor(2 * Math.sqrt(MAX_VISIBLE / total) * 8) / 8;
    if (scale < 1.25) return [];
    let used = 0;
    for (const tile of candidates) {
      tile.outputScale = scale;
      used += Math.floor(tile.g.w*scale) * (Math.round(tile.end*scale)-Math.round(tile.y*scale));
    }
    return used <= MAX_VISIBLE ? candidates : [];
  }

  function matches(tile, other) {
    return tile.img === other.img && tile.y === other.y && tile.outputScale === other.outputScale && same(tile.g,other.g);
  }
  function update() {
    raf = 0;
    if (document.hidden || !root.isConnected) { clear(); return; }
    const wanted = visible();
    for (const [tile,canvas] of layers) {
      const current = wanted.find(other=>matches(tile,other));
      if (current && canvas.isConnected) current.ready=true;
      else { release(canvas); layers.delete(tile); }
    }
    // Validate the finished band against this frame's measurements. A swipe
    // or a zoom during processing can make the old result obsolete.
    if (job && result) {
      const current = wanted.find(other=>matches(job,other));
      if (current) {
        paint(job,result);
        current.ready = true;
      }
      job = result = null;
    }
    if (job || stopped) return;
    job = wanted.find(tile=>!tile.ready);
    if (!job) {
      // Release temporary bitmaps once the visible bands have settled.
      if (scratch.width) scratch.width = scratch.height = 0;
      if (staging?.width) staging.width = staging.height = 0;
      return;
    }
    try {
      if (!worker) {
        worker = new Worker(new URL('./enhance.worker.js', import.meta.url), {type:'module'});
        worker.onerror = worker.onmessageerror = fail;
        worker.onmessage = finish;
      }
      const { img, g:{w,h,scale}, y, end } = job;
      const start = Math.max(0,y-HALO), height = Math.min(h,end+HALO)-start;
      job.trim = y-start;
      if (scratch.width !== w) scratch.width = w;
      if (scratch.height !== height) scratch.height = height;
      // A transparent pixel must replace the previous band's opaque pixel.
      ctx.globalCompositeOperation = 'copy';
      ctx.drawImage(img,0,start,w,height,0,0,w,height);
      const pixels = ctx.getImageData(0,0,w,height).data;
      worker.postMessage({pixels,width:w,height,scale},[pixels.buffer]);
      timeout = setTimeout(fail, 5000);
    } catch { fail(); }
  }

  function finish({data, target}) {
    if (stopped || target !== worker || !job) return;
    clearTimeout(timeout);
    if (data) result = data;
    else { skipped.set(job.img,job.g.src); job = null; }
    schedule();
  }

  function paint(tile,data) {
    const { img, g:{w,scale,ratio,left,top}, trim,y,end } = tile;
    const canvas = document.createElement('canvas');
    try {
      canvas.className = 'cr-enhanced';
      canvas.setAttribute('aria-hidden','true');
      const {outputScale} = tile;
      canvas.width = Math.max(1,Math.floor(w*outputScale));
      canvas.height = Math.round(end*outputScale)-Math.round(y*outputScale);
      const y0 = top+y*ratio;
      Object.assign(canvas.style, {
        left:left+'px', top:y0+'px', width:w*ratio+'px', height:(top+end*ratio-y0)+'px',
      });
      const width = w*scale, height = (end-y)*scale, first = trim*scale*width*4;
      const pixels = new ImageData(data.subarray(first,first+width*height*4),width,height);
      const output = canvas.getContext('2d');
      if (outputScale === scale) output.putImageData(pixels,0,0);
      else {
        staging ??= document.createElement('canvas');
        if (staging.width !== width) staging.width = width;
        if (staging.height !== height) staging.height = height;
        staging.getContext('2d').putImageData(pixels,0,0);
        output.drawImage(staging,0,0,canvas.width,canvas.height);
      }
      img.parentElement.append(canvas);
      layers.set(tile,canvas);
    } catch { release(canvas); fail(); }
  }

  const observer = new MutationObserver(records => {
    if (records.some(r=>r.type==='attributes' || [...r.addedNodes,...r.removedNodes].some(n=>n.nodeName!=='CANVAS'))) schedule();
  });
  const resize = new ResizeObserver(schedule);
  const visibility = () => document.hidden ? clear() : schedule();
  function stop() {
    stopped = true;
    cancelAnimationFrame(raf);
    observer.disconnect();
    resize.disconnect();
    root.removeEventListener('load',schedule,true);
    root.removeEventListener('scroll',schedule);
    window.removeEventListener('resize',schedule);
    window.visualViewport?.removeEventListener('resize',schedule);
    window.visualViewport?.removeEventListener('scroll',schedule);
    window.removeEventListener('memorywarning',fail);
    document.removeEventListener('visibilitychange',visibility);
    clear();
  }
  observer.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['class','src','data-sliding']});
  resize.observe(root);
  root.addEventListener('load',schedule,true);
  root.addEventListener('scroll',schedule,{passive:true});
  window.addEventListener('resize',schedule);
  window.visualViewport?.addEventListener('resize',schedule);
  window.visualViewport?.addEventListener('scroll',schedule);
  window.addEventListener('memorywarning',fail);
  document.addEventListener('visibilitychange',visibility);
  schedule();
  return stop;
}

export function useComicEnhancement(scroller, enabled) {
  const [unavailable,setUnavailable] = useState(false);
  useLayoutEffect(() => {
    setUnavailable(false);
    if (!enabled || !scroller.current) return;
    try { return start(scroller.current, setUnavailable); }
    catch { setUnavailable('增强暂不可用，已保留原图'); }
  }, [scroller,enabled]);
  return unavailable;
}
