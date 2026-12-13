// Visible covers bypass background artwork; one slow host cannot occupy every slot.
// Keep Blobs in memory, never shared object URLs: each mounted consumer owns its URL.
// low：屏幕外的（拼贴、书墙下面几张、光盘两边）同时最多几张。以前只给 1 张，屏幕外的排成一条队一张一张往外挤
// （实测冷启动 40 秒里只发出 28 个图片请求，一张其实只要 1–1.5 秒）；屏幕上的照样随时插到最前面
export function coverLoader({ load, save, remove, fetch, max = 6, perHost = 2, visiblePerHost = perHost, low = 1, keep = 120, timeout = 8000, failedFor = 3000, settle = 0 }) {
  const cache = new Map(), pending = new Map(), failures = new Map(), queue = [], hosts = new Map();
  // 写入和坏图删除按地址串行，避免较慢的 WebKit 字节回退迟于删除才写回。
  const writes = new Map(), invalid = new Set();
  function persist(key, action) {
    const task = (writes.get(key) || Promise.resolve()).then(action).catch(() => {}).finally(() => {
      if (writes.get(key) === task) writes.delete(key);
    });
    writes.set(key, task);
  }
  function invalidate(key, blob) {
    // 同一地址的另一个组件可能已取得新图，旧的 error 不能再删掉新图。
    if (cache.get(key) !== blob) return;
    cache.delete(key);
    invalid.add(key);
    while (invalid.size > keep) invalid.delete(invalid.values().next().value);
    if (remove) persist(key, () => remove(key));
  }
  let active = 0, background = 0;
  // Let a newly visible row claim the just-freed slots before filling them
  // with offscreen work. Visibility changes still pump the queue immediately.
  let resumeAt = 0, resume;
  // 同一批挂载的封面会按 DOM 列序依次读完磁盘。合并调度，按可见性及书目序号填满本批空位。
  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => { scheduled = false; pump(); }, 0);
  }
  const wanted = h => !h?.wanted || h.wanted();
  // A dropped transport can recover on the next connection. A rejected HTTP
  // response, timeout or invalid image keeps the normal cooldown.
  const dropped = error => /^(?:network|failed to fetch|network request failed)$|ECONNRESET|socket hang up|connection (?:was lost|reset)|network connection lost|连接被重置|网络连接已中断/i.test(error?.message);
  // 0 预取，1 邻近，2 可见，3 当前选中。多个订阅共享其中最高的优先级。
  const priority = job => {
    let level = -1, order = Infinity;
    for (const { near, hooks } of job.users) {
      if (!wanted(hooks)) continue;
      const value = Number(near()) || 0;
      if (value > level) { level = value; order = Infinity; }
      if (value === level) order = Math.min(order, hooks?.order ?? 0);
    }
    return { level, order };
  };
  function pump() {
    while (active < max) {
      let index = -1, best = -1, first = Infinity;
      for (let i = 0; i < queue.length; i++) {
        const job = queue[i], { level, order } = priority(job);
        if (level < 0) {
          // 页面已离开或同一本的其它源已胜出。没有活跃订阅才跳过，不中断共享中的下载。
          queue.splice(i--, 1);
          pending.delete(job.key);
          job.reject(new DOMException('封面已不需要', 'AbortError'));
          continue;
        }
        if (level < 2 && settle && resumeAt > Date.now()) {
          resume ??= setTimeout(() => { resume = undefined; pump(); }, resumeAt - Date.now());
          continue;
        }
        // 额外位置仅给当前屏内的封面，预取仍受原有的主机上限和后台总量限制。
        if ((hosts.get(job.host) || 0) >= (level >= 2 ? visiblePerHost : perHost) || (!level && background >= low)) continue;
        if (level > best || (level === best && order < first)) {
          index = i; best = level; first = order;
        }
      }
      if (index < 0) return;
      const job = queue.splice(index, 1)[0], isLow = !best;
      active++; if (isLow) background++;
      hosts.set(job.host, (hosts.get(job.host) || 0) + 1);
      job.running = true;
      for (const { hooks } of job.users) if (wanted(hooks)) hooks?.started?.();
      const controller = new AbortController();
      let timer;
      const expired = new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error('封面请求超时')); }, timeout); });
      Promise.race([Promise.resolve().then(() => fetch(job.sourceId, job.url, controller.signal)), expired])
        .then(blob => {
          job.resolve(blob);
          persist(job.key, () => save(job.key, blob));
        }, job.reject)
        .finally(() => {
          clearTimeout(timer);
          if (settle && best >= 2) resumeAt = Date.now() + settle;
          active--;
          if (isLow) background--;
          const left = hosts.get(job.host) - 1;
          if (left) hosts.set(job.host, left);
          else hosts.delete(job.host);
          if (queue.length) schedule();
        });
    }
  }
  // 对同一地址只读一次磁盘。源切换或列表复用时，直接返回已经命中的备用封面。
  const reads = new Map();
  function stored(key) {
    if (invalid.has(key)) return Promise.resolve(null);
    if (!reads.has(key)) reads.set(key, Promise.resolve().then(() => load(key)).catch(() => null).finally(() => reads.delete(key)));
    return reads.get(key);
  }
  function remember(key, blob) {
    cache.delete(key);
    cache.set(key, blob);
    invalid.delete(key);
    failures.delete(key);
    while (cache.size > keep) cache.delete(cache.keys().next().value);
    return blob;
  }
  /** hooks：{ queued(), started() }——要排队等时调 queued，真开始下时调 started（firstCover 按这个决定什么时候叫备用源） */
  function get(sourceId, url, near = () => true, hooks) {
    const key = `${sourceId}|${url}`;
    if (cache.has(key)) return Promise.resolve(remember(key, cache.get(key)));
    const hit = pending.get(key);
    if (hit) {
      if (hit.running) hooks?.started?.();
      else {
        hit.users.push({ near, hooks });
        hooks?.queued?.();
        schedule();
      }
      return hit.promise;
    }
    const failed = failures.get(key);
    if (failed && Date.now() < failed.until) return Promise.reject(new Error('封面稍后重试'));
    failures.delete(key);
    const job = { key, sourceId, url, users: [{ near, hooks }], running: false, host: (() => { try { return new URL(url).host; } catch { return sourceId; } })() };
    job.promise = (hooks?.checked ? Promise.resolve(null) : stored(key)).then(saved => saved || new Promise((resolve, reject) => {
      Object.assign(job, { resolve, reject });
      queue.push(job);
      for (const { hooks } of job.users) hooks?.queued?.();
      schedule();
    })).then(blob => remember(key, blob), error => {
      if (job.running) {
        const now = Date.now();
        const early = dropped(error) && failedFor > 650 && !(failed?.normalUntil > now);
        failures.set(key, { sourceId, until: now + (early ? 650 : failedFor), normalUntil: now + failedFor });
        while (failures.size > keep) failures.delete(failures.keys().next().value);
        if (early) throw Object.assign(new Error('封面连接中断'), { retryAfterMs: 700 });
      }
      throw error;
    }).finally(() => { if (pending.get(key) === job) pending.delete(key); });
    pending.set(key, job);
    return job.promise;
  }
  get.first = async (candidates, near, { wanted, order, onSelected } = {}) => {
    const keyOf = c => c.sourceId + '|' + c.cover;
    const selected = (key, blob) => {
      onSelected?.(() => invalidate(key, blob));
      return blob;
    };
    // 解码失败过的候选放最后。没有备用源时仍允许重新下载。
    if (invalid.size) candidates = [...candidates].sort((a, b) => invalid.has(keyOf(a)) - invalid.has(keyOf(b)));
    const keys = candidates.map(keyOf);
    for (const key of keys) if (cache.has(key)) return selected(key, remember(key, cache.get(key)));
    // 合并书目有时带几十个源，只并行检查前三个地址。单源直接走原有的去重入口。
    const checks = keys.length > 1 ? keys.slice(0, 3).filter(k => !pending.has(k)) : [];
    if (checks.length) {
      const saved = await Promise.all(checks.map(stored));
      const hit = saved.findIndex((v, i) => v && !invalid.has(checks[i]));
      if (hit >= 0) return selected(checks[hit], remember(checks[hit], saved[hit]));
    }
    const { key, blob } = await firstCover(candidates, async (c, hooks) => {
      const key = keyOf(c);
      const blob = await get(c.sourceId, c.cover, near, { ...hooks, order, checked: checks.includes(key) });
      return { key, blob };
    }, { wanted });
    return selected(key, blob);
  };
  get.refresh = () => { if (queue.length) schedule(); };
  get.retrySource = sourceId => {
    for (const [key, failure] of failures) if (failure.sourceId === sourceId) failures.delete(key);
  };
  return get;
}

// Hedge a slow preferred source without waiting its full timeout. At most two
// source attempts per book run together; only the winning Blob becomes a URL.
// 备用源从「首选源真开始下载」那一刻起算：以前从排进队起算，队一堵，每部有两个源的漫画 0.7 秒后都多塞一张进队，越堵越多
export function firstCover(candidates, get, { stagger = 700, wanted = () => true } = {}) {
  if (!candidates.length) return Promise.reject(new Error('没有取得到的封面'));
  return new Promise((resolve, reject) => {
    let next = 0, active = 0, done = false, timer;
    const arm = () => { clearTimeout(timer); if (!done && next < candidates.length && active < 2) timer = setTimeout(launch, stagger); };
    const launch = () => {
      clearTimeout(timer);
      if (done || next >= candidates.length || active >= 2) return;
      if (!wanted()) { done = true; reject(new DOMException('封面已不需要', 'AbortError')); return; }
      const c = candidates[next++]; active++;
      let queued = false;
      const hooks = { wanted: () => !done && wanted(), queued: () => { queued = true; clearTimeout(timer); }, started: () => { if (queued) { queued = false; arm(); } } };
      Promise.resolve().then(() => get(c, hooks)).then(blob => { if (!done) { done = true; clearTimeout(timer); resolve(blob); } }, error => {
        active--;
        if (done) return;
        if (!wanted()) { done = true; clearTimeout(timer); reject(new DOMException('封面已不需要', 'AbortError')); return; }
        if (next >= candidates.length && !active) {
          done = true;
          clearTimeout(timer);
          reject(candidates.length === 1 && error?.retryAfterMs ? error : new Error('没有取得到的封面'));
        }
        else launch();
      });
      arm();
    };
    launch();
  });
}
