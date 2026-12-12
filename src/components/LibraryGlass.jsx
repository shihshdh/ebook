import { useEffect, useRef } from 'react';
import { cappedRaf } from '../lib/frame.js';
import fragment from '../effects/library-glass.frag?raw';
import '../styles/library-glass.css';

const vertex = 'attribute vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }';

// 只画一个全屏三角形。背景独立限帧，书封、文字和玻璃控件仍按原分辨率绘制。
function paint(canvas, gl) {
  const program = gl.createProgram();
  if (!program) return;
  for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(kind);
    if (!shader) { gl.deleteProgram(program); return; }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  const touch = document.documentElement.classList.contains('ui-mobile') || matchMedia('(pointer: coarse)').matches;
  const fr = cappedRaf(touch ? 15 : 30);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement;
  let buffer, uniforms, last, time = reduce.matches ? 4 : 0, idle, interrupted = false;
  let x = 0, y = 0, tx = 0, ty = 0;
  let resize = true;
  function draw(now) {
    if (document.hidden || interrupted || gl.isContextLost()) return;
    if (!uniforms) {
      if (parallel && !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) {
        fr.request(draw);
        return;
      }
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { stop(); return; }
      gl.useProgram(program);
      buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const a = gl.getAttribLocation(program, 'a');
      gl.enableVertexAttribArray(a);
      gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
      uniforms = Object.fromEntries(['R', 'T', 'P', 'DARK', 'SS', 'BG', 'FLOW'].map(key => [key, gl.getUniformLocation(program, key)]));
      gl.uniform1f(uniforms.SS, 4);
      gl.uniform1f(uniforms.FLOW, 1);
    }
    if (resize) {
      const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
      const scale = Math.min(devicePixelRatio || 1, 2);
      const width = Math.round(w * scale), height = Math.round(h * scale);
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(uniforms.R, canvas.width, canvas.height);
      resize = false;
    }
    const dt = last ? Math.min(now - last, 250) : 0;
    last = now;
    time += dt / 1000;
    const follow = 1 - Math.pow(.96, dt * .06);
    x += (tx - x) * follow;
    y += (ty - y) * follow;
    gl.uniform2f(uniforms.P, x, y);
    gl.uniform1f(uniforms.T, time);
    const dark = root.dataset.theme === 'dark' ? 1 : 0;
    gl.uniform1f(uniforms.DARK, dark);
    gl.uniform3f(uniforms.BG, 1 - dark, 1 - dark, 1 - dark);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!canvas.hasAttribute('data-painted')) canvas.setAttribute('data-painted', '');
    if (!reduce.matches) fr.request(draw);
  }
  function wake() {
    last = 0;
    if (!document.hidden && !interrupted) fr.request(draw);
    else fr.cancel();
  }
  function move(e) {
    if (reduce.matches || e.pointerType !== 'mouse') return;
    tx = e.clientX / innerWidth * 2 - 1;
    ty = e.clientY / innerHeight * 2 - 1;
  }
  function pause() {
    if (reduce.matches) return;
    interrupted = true;
    fr.cancel();
    clearTimeout(idle);
    idle = setTimeout(() => { interrupted = false; wake(); }, 250);
  }
  const size = new ResizeObserver(() => { resize = true; wake(); });
  size.observe(canvas);
  const theme = new MutationObserver(wake);
  theme.observe(root, { attributeFilter: ['data-theme'] });
  reduce.addEventListener('change', wake);
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('pointermove', move, { passive: true });
  window.addEventListener('scroll', pause, { passive: true, capture: true });
  wake();
  function stop() {
    clearTimeout(idle);
    fr.cancel();
    theme.disconnect();
    size.disconnect();
    reduce.removeEventListener('change', wake);
    document.removeEventListener('visibilitychange', wake);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('scroll', pause, true);
    if (buffer) gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
    canvas.removeAttribute('data-painted');
  }
  return stop;
}

export default function LibraryGlass() {
  const ref = useRef(null);
  useEffect(() => {
    // StrictMode 的第一次挂载会立即撤销，不为它创建 WebGL 上下文。
    const el = ref.current;
    let canvas, gl, stop;
    function lost(event) {
      event.preventDefault();
      stop?.();
      stop = null;
    }
    function restore() { stop = paint(canvas, gl); }
    function dispose() {
      if (!canvas) return;
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restore);
      stop?.();
      stop = null;
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      gl = null;
      canvas.remove();
      canvas = null;
    }
    // 降低透明度或进入阅读时连同画布一起释放，恢复后重新申请上下文。
    function sync() {
      if (!el.clientWidth) { dispose(); return; }
      if (canvas) return;
      canvas = document.createElement('canvas');
      gl = canvas.getContext('webgl', { antialias: false, alpha: false, depth: false, powerPreference: 'low-power' });
      if (!gl) return;
      canvas.addEventListener('webglcontextlost', lost);
      canvas.addEventListener('webglcontextrestored', restore);
      el.append(canvas);
      restore();
    }
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => { observer.disconnect(); dispose(); };
  }, []);
  return <div className="library-glass" aria-hidden="true" ref={ref} />;
}
