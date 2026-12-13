// Only compressed, validated image blobs from this open book. No DOM,
// canvas, object URLs or cross-account state survive a reader session.
export function recentPages({ limit = 24, maxBytes = 8 * 1024 * 1024, ttl = 15000, now = Date.now } = {}) {
  const entries = new Map();
  let bytes = 0;
  function remove(key) {
    const item = entries.get(key);
    if (!item) return;
    bytes -= item.blob.size;
    entries.delete(key);
  }
  return {
    get(key) {
      const hit = entries.get(key);
      if (!hit) return;
      remove(key);
      if (now() - hit.at >= ttl) return;
      entries.set(key, hit);
      bytes += hit.blob.size;
      return hit.blob;
    },
    put(key, blob) {
      remove(key);
      if (blob.size > maxBytes || !limit) return;
      while (entries.size >= limit || bytes + blob.size > maxBytes) remove(entries.keys().next().value);
      entries.set(key, {blob, at: now()});
      bytes += blob.size;
    },
    clear() { entries.clear(); bytes = 0; },
  };
}
