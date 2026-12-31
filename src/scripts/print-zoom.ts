import { TILE_EDGE, zoomSize } from '../core/page-images';
import { renderTask } from './reader/detail';
import { openLocalPdf } from './reader/pdf';

function encode(worker: Worker, pixels: ImageData, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    worker.onmessage = ({ data }) => {
      signal.removeEventListener('abort', cancel);
      if (data) resolve(data);
      else reject(new Error('Zoom encoding failed'));
    };
    worker.onerror = () => {
      signal.removeEventListener('abort', cancel);
      reject(new Error('Zoom encoder unavailable'));
    };
    worker.postMessage(pixels, [pixels.data.buffer]);
  });
}

/** Render directly from the PDF in bounded strips. Keep just one page of compressed tiles. */
export async function createZoomPages(
  file: File,
  signal: AbortSignal,
  save: (n: number, body: Blob, tiles: number[]) => Promise<void>,
) {
  signal.throwIfAborted();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!ctx) throw new Error('No canvas available');
  const worker = new Worker(new URL('./webp-worker.ts', import.meta.url), { type: 'module' });
  const task = openLocalPdf(file);
  try {
    const doc = await task.promise;
    for (let n = 1; n <= doc.numPages; n++) {
      signal.throwIfAborted();
      const page = await doc.getPage(n);
      try {
        const raw = page.getViewport({ scale: 1 });
        const { width, height } = zoomSize(raw);
        const viewport = page.getViewport({ scale: width / raw.width });
        const tiles: Uint8Array<ArrayBuffer>[] = [];
        canvas.width = width;
        for (let y = 0; y < height; y += TILE_EDGE) {
          signal.throwIfAborted();
          canvas.height = Math.min(TILE_EDGE, height - y);
          const transform = [width / viewport.width, 0, 0, height / viewport.height, 0, -y];
          await renderTask(page.render({ canvas, viewport, transform }), signal);
          for (let x = 0; x < width; x += TILE_EDGE) {
            const pixels = ctx.getImageData(x, 0, Math.min(TILE_EDGE, width - x), canvas.height);
            tiles.push(await encode(worker, pixels, signal));
          }
        }
        await save(
          n,
          new Blob(tiles, { type: 'application/octet-stream' }),
          tiles.map((t) => t.length),
        );
      } finally {
        page.cleanup();
      }
    }
  } finally {
    worker.terminate();
    canvas.width = canvas.height = 0;
    await task.destroy();
  }
}
