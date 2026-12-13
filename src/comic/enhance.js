// One RGBA band, including up to three context rows at each end. No chapter state.
export const HALO = 3;
export const MAX_TILE = 384 * 1024;
export const MAX_VISIBLE = 6 * 1024 * 1024;

export function rowsPerTile(width, scale) {
  return Math.floor(MAX_TILE / (width * scale * scale)) - 2 * HALO;
}

function coefficients(n, scale) {
  const table = [];
  for (let i = 0; i < n * scale; i++) {
    const x = (i + .5) / scale - .5;
    // Derive the fractional phase from the subpixel index. Using x - floor(x)
    // at different band offsets can round an exact half-tone in opposite ways.
    const j = Math.floor(x), t = ((i % scale + .5) / scale + .5) % 1, u = 1 - t;
    // Catmull-Rom, aligned with the centres of source and destination pixels.
    table.push([Math.max(j - 1, 0), Math.max(j, 0), Math.min(j + 1, n - 1), Math.min(j + 2, n - 1),
      -.5*t*u*u, 1 - 2.5*t*t + 1.5*t*t*t, 1 - 2.5*u*u + 1.5*u*u*u, -.5*u*t*t, t]);
  }
  return table;
}

export function enhanceTile(src, width, height, scale) {
  const pixels = width * height, stride = width * scale;
  if (pixels * scale * scale > MAX_TILE || src.length !== pixels * 4 ||
      ![2,3].includes(scale) || width < 1 || height < 1) throw Error('invalid tile');
  let gray = true;
  for (let k = 0; k < pixels; k++) {
    const i = k * 4;
    if (src[i+3] !== 255) return null; // Preserve transparent artwork via the original image.
    if (src[i] !== src[i+1] || src[i] !== src[i+2]) gray = false;
  }
  // Blend weights live at source sample centres. A hard per-cell threshold
  // would make a diagonal flicker between linear and cubic at every cell.
  // At 2× neither output pixel samples the centre of a one-pixel stroke.
  // Recover mid-tone ink while leaving low-contrast paper texture linear.
  const twice = scale === 2;
  const threshold = twice ? 58 : 136, ramp = twice ? 74 : 52;
  const weight = new Float32Array(pixels);
  for (let k=0; k<pixels; k++) {
    let low=255, high=0;
    const x=k%width;
    for (let row=Math.max(0,k-x-width); row<=Math.min(pixels-width,k-x+width); row+=width) {
      for (let p=row+Math.max(0,x-1); p<=row+Math.min(width-1,x+1); p++) {
        const value=gray ? src[p*4] : (54*src[p*4]+183*src[p*4+1]+19*src[p*4+2])/256;
        low=Math.min(low,value);
        high=Math.max(high,value);
      }
    }
    weight[k]=Math.min(1,Math.max(0,(high-low-threshold)/ramp));
  }
  const xWeights = coefficients(width, scale), yWeights = coefficients(height, scale);
  const scratch = new Float32Array(stride * height);
  const dst = new Uint8ClampedArray(pixels * scale * scale * 4);
  for (let channel=0; channel < (gray ? 1 : 3); channel++) {
    for (let y=0; y<height; y++) {
      const start = y*width*4 + channel;
      for (let x=0; x<stride; x++) {
        const w=xWeights[x];
        scratch[y*stride+x] = src[start+4*w[0]]*w[4] + src[start+4*w[1]]*w[5]
          + src[start+4*w[2]]*w[6] + src[start+4*w[3]]*w[7];
      }
    }
    for (let y=0; y<height*scale; y++) {
      const v=yWeights[y];
      const row1=v[1]*width*4+channel, row2=v[2]*width*4+channel;
      for (let x=0; x<stride; x++) {
        const w=xWeights[x];
        const a=src[row1+w[1]*4], b=src[row1+w[2]*4], c=src[row2+w[1]*4], d=src[row2+w[2]*4];
        const lo=Math.min(a,b,c,d), hi=Math.max(a,b,c,d);
        const u=scratch[v[0]*stride+x]*v[4]+scratch[v[1]*stride+x]*v[5]
          + scratch[v[2]*stride+x]*v[6]+scratch[v[3]*stride+x]*v[7];
        let out=Math.min(hi,Math.max(lo,u));
        // Low contrast four-sample cells (screentone, compression noise)
        // retain the original interpolation instead of acquiring square edges.
        const tx=w[8], ty=v[8];
        const top=weight[v[1]*width+w[1]]*(1-tx)+weight[v[1]*width+w[2]]*tx;
        const bottom=weight[v[2]*width+w[1]]*(1-tx)+weight[v[2]*width+w[2]]*tx;
        const linear=(a+(b-a)*tx)*(1-ty)+(c+(d-c)*tx)*ty;
        out=linear+(out-linear)*(top+(bottom-top)*ty);
        const idx=4*(y*stride+x);
        dst[idx+channel]=out;
        if (gray) dst[idx+1]=dst[idx+2]=dst[idx];
        dst[idx+3]=255;
      }
    }
  }
  // Work after interpolation to avoid turning source pixels into steps. Measure
  // curvature over ~one source pixel, then limit the luminance correction to
  // nearby extrema. This also works for pages alternating colour and B&W.
  const radius = scale - 1;
  const lum = new Uint8ClampedArray(dst.length / 4);
  for (let i=0; i<lum.length; i++) {
    const k=i*4;
    lum[i]=gray ? dst[k] : (54*dst[k] + 183*dst[k+1] + 19*dst[k+2]) / 256;
  }
  const step = stride * radius;
  const edgeFloor = twice ? 95 : 140, edgeRange = twice ? 85 : 64;
  const strength = twice ? 1.4 : 1.15;
  // Let a stroke recover past its interpolated neighbours. The four source
  // samples below still impose a hard per-channel bound, including on colour.
  const recovery = twice ? 12 : 0;
  for (let i=0; i<lum.length; i++) {
    const x=i%stride, v=lum[i];
    const a=x<radius?v:lum[i-radius], b=x+radius>=stride?v:lum[i+radius];
    const c=i<step?v:lum[i-step], d=i+step>=lum.length?v:lum[i+step];
    const lo=Math.min(a,b,c,d,v), hi=Math.max(a,b,c,d,v);
    if (hi-lo <= 36) continue;
    const center = ((i/stride)|0);
    const far = scale * stride;
    const left=x>=scale?lum[i-scale]:v, right=x+scale<stride?lum[i+scale]:v;
    const up=i>=far?lum[i-far]:v, down=i+far<lum.length?lum[i+far]:v;
    const contrast=Math.max(hi,left,right,up,down)-Math.min(lo,left,right,up,down);
    const gain=Math.min(1,Math.max(0,(contrast-edgeFloor)/edgeRange)) * Math.min(1,(hi-lo-36)/75) * strength;
    const diff=(v-(a+b+c+d)*.25)*gain;
    const change=Math.min(45,hi-v+recovery,Math.max(-45,lo-v-recovery,diff));
    const k=i*4;
    if (change === 0) continue;
    const wx=xWeights[x], wy=yWeights[center];
    if (gray) {
      const a=src[(wy[1]*width+wx[1])*4], b=src[(wy[1]*width+wx[2])*4];
      const c=src[(wy[2]*width+wx[1])*4], d=src[(wy[2]*width+wx[2])*4];
      dst[k+2]=dst[k+1]=dst[k]=Math.max(Math.min(a,b,c,d),Math.min(Math.max(a,b,c,d),v+change));
    } else {
      for (let j=0;j<3;j++) {
        const a=src[(wy[1]*width+wx[1])*4+j], b=src[(wy[1]*width+wx[2])*4+j];
        const c=src[(wy[2]*width+wx[1])*4+j], d=src[(wy[2]*width+wx[2])*4+j];
        dst[k+j]=Math.max(Math.min(a,b,c,d),Math.min(Math.max(a,b,c,d),dst[k+j]+change));
      }
    }
  }
  return dst;
}
