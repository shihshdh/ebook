import { useEffect, useState } from 'react';

function canWebGL2() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const supported = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return supported;
  } catch { return false; }
}

// 触屏、帧率、电量和旧的 learned 缓存都不改变画质。系统减少动态效果或
// WebGL 暂不可用时显示静态画面，两者都恢复后自动重建。
export function useWebGL(canvasRef) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    const canvas = canvasRef.current;
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    let lost = false, supported;
    const change = () => setEnabled(!media.matches && !lost && (supported ??= canWebGL2()));
    const onLost = event => { event.preventDefault(); lost = true; change(); };
    const onRestored = () => { lost = false; change(); };
    change();
    media.addEventListener('change', change);
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onRestored);
    return () => {
      media.removeEventListener('change', change);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
    };
  }, [canvasRef]);
  return [enabled, setEnabled];
}
