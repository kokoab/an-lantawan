import init from '@jsquash/webp/codec/enc/webp_enc.js';
import wasm from '@jsquash/webp/codec/enc/webp_enc.wasm?url';
import { defaultOptions } from '@jsquash/webp/meta.js';

// Canvas quality=1 can still produce lossy WebP. Use libwebp's explicit lossless mode.
// In lossless mode quality controls compression effort, not pixel fidelity.
const options = { ...defaultOptions, lossless: 1, exact: 1, method: 1, quality: 30 };
const codec = init({ locateFile: () => wasm });
self.onmessage = async ({ data }: MessageEvent<ImageData>) => {
  try {
    const encoded = (await codec).encode(data.data, data.width, data.height, options);
    if (!encoded) throw new Error('WebP encoding failed');
    self.postMessage(encoded, { transfer: [encoded.buffer] });
  } catch {
    self.postMessage(null);
  }
};
