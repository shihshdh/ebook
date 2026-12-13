// While a single-page turn is pending, use the closest completed request on
// the way to it. Never cross a reversal, hide a failure or show a speculative page.
export function frameForTurn(pages, target, displayed, turns) {
  if (pages[target] || displayed == null || turns[0] !== target) return target;
  const distance = target - displayed;
  for (let n = 1; n < turns.length && n < Math.abs(distance); n++) {
    const i = turns[n];
    if (i !== target - n * Math.sign(distance)) break;
    if (pages[i]?.url) return i;
  }
  return target;
}

// Bounded, direction-aware page downloads. Each task owns its cancellation and URL.
// A jump cancels obsolete work; a visible page never waits behind a full speculative window.
export function readerBuffer({ length, load, warm, change, dispose = page => page?.url && URL.revokeObjectURL(page.url), ahead = 4, behind = 2, concurrency = 3, maxAheadPixels = Infinity }) {
  const ready = new Map(), active = new Map();
  const warmed = new Set();
  let compressed = new Set();
  let center = 0, right = 0, pinned = new Set(), order = [], dead = false;
  let reverse = false, runway = ahead;
  const emit = () => { if (!dead) change(Object.fromEntries(ready)); };
  const cancel = i => { const task = active.get(i); active.delete(i); task?.abort(); };
  const pump = () => {
    if (dead) return;
    // Reserve a slot for each missing visible image, including a spread's second page.
    const missing = order.slice(0, right-center+1).filter(i => !ready.has(i) && !active.has(i));
    if (active.size + missing.length > concurrency) {
      const rank = i => order.includes(i) ? order.indexOf(i) : order.length;
      for (const i of [...active.keys()].sort((a,b) => rank(b) - rank(a))) {
        if (active.size + missing.length <= concurrency) break;
        if (i !== center && i !== right) cancel(i);
      }
    }
    for (const i of order) {
      if (active.size >= concurrency) break;
      if (ready.has(i) || active.has(i)) continue;
      const preloadOnly = compressed.has(i);
      if (preloadOnly && warmed.has(i)) continue;
      const controller = new AbortController(); active.set(i, controller);
      Promise.resolve().then(() => {
        controller.signal.throwIfAborted();
        if (preloadOnly) return warm(i, controller.signal);
        return load(i, { signal: controller.signal, front: i === center || i === right });
      }).then(page => {
        if (preloadOnly) return;
        // The window can shrink or move while a previously requested image
        // decodes. Its compressed bytes already live in the recent-page cache.
        if (dead || active.get(i) !== controller || (compressed.has(i) && !pinned.has(i))) {
          dispose(page);
          return;
        }
        ready.set(i, page);
        // Keep the largest observed page as an estimate for the rest of this
        // chapter. This only limits speculation; never evict visible/pinned pages.
        const area = page.width * page.height;
        if (area > 0 && area * runway > maxAheadPixels && runway > 2) {
          runway = Math.max(2, Math.floor(maxAheadPixels / area));
          plan();
        }
        emit();
      }, error => {
        if (!preloadOnly && !compressed.has(i) && !dead && active.get(i) === controller && !controller.signal.aborted) {
          ready.set(i, { error: String(error?.message || '没取到').slice(0, 60), ...(error?.reopen ? { reopen: true } : {}) }); emit();
        }
      }).finally(() => {
        if (active.get(i) === controller) {
          active.delete(i);
          if (compressed.has(i)) warmed.add(i);
        }
        pump();
      });
    }
  };
  function plan() {
    order = center === right ? [center] : [center, right];
    for (let n = 1; n <= runway; n++) order.push(reverse ? center - n : right + n);
    for (let n = 1; n <= behind; n++) order.push(reverse ? right + n : center - n);
    order = order.filter(i => i >= 0 && i < length);
    // Spare transport slots can fill the existing compressed LRU. No image
    // nodes or pixel buffers beyond the decode window, especially for strips.
    compressed = new Set();
    if (warm && runway > 2) {
      for (let n = runway + 1; n <= Math.min(ahead, runway + 2); n++) {
        const i = reverse ? center - n : right + n;
        if (i >= 0 && i < length) compressed.add(i);
      }
    }
    for (const i of warmed) if (!compressed.has(i)) warmed.delete(i);
    const keep = new Set([...order, ...pinned]);
    for (const i of active.keys()) if (!keep.has(i) && !compressed.has(i)) cancel(i);
    let changed = false;
    for (const [i, page] of ready) if (!keep.has(i)) {
      if (compressed.has(i)) warmed.add(i);
      dispose(page); ready.delete(i); changed = true;
    }
    order.push(...compressed);
    return changed;
  }
  return {
    window(at, { pin = [], reverse: backwards = false, spread = false } = {}) {
      if (dead) return;
      center = Math.max(0, Math.min(length - 1, at));
      // A spread pairs the centre with centre + 1, even moving backwards or reading RTL.
      right = spread && center + 1 < length ? center + 1 : center;
      pinned = new Set(pin);
      reverse = backwards;
      if (plan()) emit();
      pump();
    },
    // Transfer the outgoing painted page to the chapter-transition owner.
    detach(i) { const page = ready.get(i); if (page?.url) { ready.delete(i); return page; } return null; },
    // Only the failures whose signed addresses actually changed are obsolete.
    // Let the existing window pump them in its normal priority order.
    forgetErrors(indices) {
      let changed = false;
      for (const i of indices) if (ready.get(i)?.error) { ready.delete(i); changed = true; }
      if (changed) { emit(); pump(); }
    },
    retry(i) { const old = ready.get(i); if (old) dispose(old); ready.delete(i); cancel(i); emit(); pump(); },
    destroy() {
      dead = true;
      for (const i of active.keys()) cancel(i);
      for (const page of ready.values()) dispose(page);
      ready.clear(); order = [];
    },
  };
}
