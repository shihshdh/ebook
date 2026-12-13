import { enhanceTile } from './enhance.js';

self.onmessage = ({ data: { pixels, width, height, scale } }) => {
  const result = enhanceTile(pixels, width, height, scale);
  self.postMessage(result, result ? [result.buffer] : []);
};
