import { type PageImageBox, pageZoomKey, TILE_EDGE, zoomSize } from '../../core/page-images';

/** Retain compressed bytes across nearby pans. Release decoded bitmaps after each draw. */
export function zoomCache() {
  const blobs = new Map<string, Blob>();
  let size = 0;
  return {
    clear() {
      blobs.clear();
      size = 0;
    },
    async get(url: string, offset: number, length: number, signal: AbortSignal) {
      const key = `${url}:${offset}`;
      const hit = blobs.get(key);
      if (hit) {
        blobs.delete(key);
        blobs.set(key, hit);
        return hit;
      }
      const end = offset + length - 1;
      const response = await fetch(url, {
        headers: { Range: `bytes=${offset}-${end}` },
        signal,
      });
      if (
        response.status !== 206 ||
        !response.headers.get('Content-Range')?.startsWith(`bytes ${offset}-${end}/`)
      ) {
        await response.body?.cancel();
        throw new Error('Zoom region unavailable');
      }
      const body = await response.blob();
      signal.throwIfAborted();
      if (body.size !== length) throw new Error('Incomplete zoom region');
      const blob = body.slice(0, length, 'image/webp');
      if (!blobs.has(key)) {
        blobs.set(key, blob);
        size += blob.size;
        for (const [old, value] of blobs) {
          if (size <= 8 * 1024 * 1024) break;
          blobs.delete(old);
          size -= value.size;
        }
      }
      return blob;
    },
  };
}

export function zoomRenderer(
  pdf: string,
  number: number,
  box: PageImageBox,
  cache: ReturnType<typeof zoomCache>,
) {
  const sizes = box.tiles;
  if (!sizes?.length) return;
  const { width, height } = zoomSize(box);
  const url = pageZoomKey(pdf, number);
  return async (
    canvas: HTMLCanvasElement,
    pageWidth: number,
    pageHeight: number,
    left: number,
    top: number,
    signal: AbortSignal,
    progress?: () => void,
  ) => {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.imageSmoothingQuality = 'high';
    const horizontal = (x: number) => Math.round(left + (x * pageWidth) / width);
    const vertical = (y: number) => Math.round(top + (y * pageHeight) / height);
    const visible = [];
    let offset = 0;
    let i = 0;
    for (let y = 0; y < height; y += TILE_EDGE) {
      for (let x = 0; x < width; x += TILE_EDGE) {
        const length = sizes[i++];
        const w = Math.min(TILE_EDGE, width - x);
        const h = Math.min(TILE_EDGE, height - y);
        const x0 = horizontal(x);
        const y0 = vertical(y);
        const x1 = horizontal(x + w);
        const y1 = vertical(y + h);
        if (x0 < canvas.width && y0 < canvas.height && x1 > 0 && y1 > 0)
          visible.push({
            offset,
            length,
            w,
            h,
            x0,
            y0,
            x1,
            y1,
            distance: Math.hypot(x0 + x1 - canvas.width, y0 + y1 - canvas.height),
          });
        offset += length;
      }
    }
    // Both neighbours share rounded boundaries. Bound concurrent decodes on phones.
    const queue = visible.sort((a, b) => a.distance - b.distance).values();
    const next = async () => {
      for (const tile of queue) {
        signal.throwIfAborted();
        const blob = await cache.get(url, tile.offset, tile.length, signal);
        signal.throwIfAborted();
        const bitmap = await createImageBitmap(blob);
        try {
          signal.throwIfAborted();
          const { w, h, x0, y0, x1, y1 } = tile;
          if (bitmap.width !== w || bitmap.height !== h) throw new Error('Invalid zoom tile');
          ctx.drawImage(bitmap, x0, y0, x1 - x0, y1 - y0);
          progress?.();
        } finally {
          bitmap.close();
        }
      }
    };
    const results = await Promise.allSettled([next(), next(), next()]);
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  };
}
