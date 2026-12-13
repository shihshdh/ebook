// CapacitorHttp can outlive an aborted JS consumer. Reserve the native slot
// until the bridge settles, even when the old reader has stopped waiting.
export function nativePageSlots(limit = 3) {
  const pending = [];
  let active = 0;
  function pump() {
    while (active < limit && pending.length) {
      const { run, resolve, reject, signal, cancel } = pending.shift();
      signal?.removeEventListener('abort', cancel);
      active++;
      let freed = false;
      const release = () => {
        if (freed) return;
        freed = true;
        clearTimeout(watchdog);
        active--;
        pump();
      };
      // A lost bridge callback must not block the queue indefinitely.
      const watchdog = setTimeout(release, 55000);
      Promise.resolve().then(() => { signal?.throwIfAborted(); return run(); })
        .then(resolve, reject).finally(release);
    }
  }
  return (run, signal, front) => new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const cancel = () => {
      const i = pending.indexOf(entry);
      if (i >= 0) pending.splice(i, 1);
      reject(new DOMException('已取消', 'AbortError'));
    };
    const entry = { run, resolve, reject, signal, cancel };
    signal?.addEventListener('abort', cancel, {once:true});
    if (front) pending.unshift(entry);
    else pending.push(entry);
    pump();
  });
}
