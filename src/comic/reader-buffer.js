// Bounded, direction-aware page downloads. Each task owns its cancellation and URL.
// A jump cancels obsolete work; a visible page never waits behind a full speculative window.
export function readerBuffer({ length, load, change, dispose = page => page?.url && URL.revokeObjectURL(page.url), ahead = 4, behind = 2, concurrency = 3, maxAheadPixels = Infinity }) {
  const ready = new Map(), active = new Map();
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
      const controller = new AbortController(); active.set(i, controller);
      Promise.resolve().then(() => { controller.signal.throwIfAborted(); return load(i, { signal: controller.signal, front: i === center || i === right }); }).then(page => {
        if (dead || active.get(i) !== controller) { dispose(page); return; }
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
        if (!dead && active.get(i) === controller && !controller.signal.aborted) {
          ready.set(i, { error: String(error?.message || '没取到').slice(0, 60), ...(error?.reopen ? { reopen: true } : {}) }); emit();
        }
      }).finally(() => {
        if (active.get(i) === controller) active.delete(i);
        pump();
      });
    }
  };
  function plan() {
    order = center === right ? [center] : [center, right];
    for (let n = 1; n <= runway; n++) order.push(reverse ? center - n : right + n);
    for (let n = 1; n <= behind; n++) order.push(reverse ? right + n : center - n);
    order = order.filter(i => i >= 0 && i < length);
    const keep = new Set([...order, ...pinned]);
    for (const i of active.keys()) if (!keep.has(i)) cancel(i);
    let changed = false;
    for (const [i, page] of ready) if (!keep.has(i)) { dispose(page); ready.delete(i); changed = true; }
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
