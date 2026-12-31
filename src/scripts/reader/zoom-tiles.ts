import {
  type PageImageBox,
  pageZoomKey,
  TILE_EDGE,
  ZOOM_EDGE,
  zoomSize,
} from '../../core/page-images';

/** Retain compressed bytes across nearby pans. Release decoded bitmaps after each draw. */
export function zoomCache() {
  const blobs = new Map<string, Blob>();
  let size = 0;
  return {
    clear() {
      blobs.clear();
      size = 0;
    },
    get(url: string, offset: number) {
      const key = `${url}:${offset}`;
      const hit = blobs.get(key);
      if (hit) {
        blobs.delete(key);
        blobs.set(key, hit);
        return hit;
      }
    },
    async read(url: string, offset: number, length: number, signal: AbortSignal) {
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
      return body;
    },
    store(url: string, offset: number, blob: Blob) {
      const key = `${url}:${offset}`;
      if (!blobs.has(key)) {
        blobs.set(key, blob);
        size += blob.size;
        for (const [old, value] of blobs) {
          if (size <= 8 * 1024 * 1024) break;
          blobs.delete(old);
          size -= value.size;
        }
      }
    },
  };
}

export function zoomRenderer(
  pdf: string,
  number: number,
  box: PageImageBox,
  cache: ReturnType<typeof zoomCache>,
) {
  if (!box.tiles?.length) return;
  const standard = gridRenderer(pdf, number, box, cache, box.tiles, false);
  if (!box.hdTiles?.length) return standard;
  const high = gridRenderer(pdf, number, box, cache, box.hdTiles, true);
  return async (...args: Parameters<typeof standard>) => {
    const [, width, height, , , signal] = args;
    if (Math.max(width, height) > ZOOM_EDGE) {
      try {
        return await high(...args);
      } catch {
        signal.throwIfAborted();
      }
    }
    return standard(...args);
  };
}

function gridRenderer(
  pdf: string,
  number: number,
  box: PageImageBox,
  cache: ReturnType<typeof zoomCache>,
  sizes: number[],
  hd: boolean,
) {
  return async (
    canvas: HTMLCanvasElement,
    pageWidth: number,
    pageHeight: number,
    left: number,
    top: number,
    signal: AbortSignal,
    progress?: () => void,
  ) => {
    const { width, height } = zoomSize(box, hd);
    const url = pageZoomKey(pdf, number, hd);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.imageSmoothingQuality = 'high';
    const horizontal = (x: number) => Math.round(left + (x * pageWidth) / width);
    const vertical = (y: number) => Math.round(top + (y * pageHeight) / height);
    type Tile = {
      offset: number;
      length: number;
      w: number;
      h: number;
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      distance: number;
    };
    type Run = { offset: number; length: number; distance: number; tiles: Tile[]; cached?: Blob };
    const visible: Run[] = [];
    let closest: Run | undefined;
    let offset = 0;
    let i = 0;
    for (let y = 0; y < height; y += TILE_EDGE) {
      // Combine contiguous misses in a row. Keep cached tiles and offscreen
      // neighbours out of the request, and cap each batch on photo pages.
      let run: Run | undefined;
      for (let x = 0; x < width; x += TILE_EDGE) {
        const length = sizes[i++];
        const w = Math.min(TILE_EDGE, width - x);
        const h = Math.min(TILE_EDGE, height - y);
        const x0 = horizontal(x);
        const y0 = vertical(y);
        const x1 = horizontal(x + w);
        const y1 = vertical(y + h);
        if (x0 < canvas.width && y0 < canvas.height && x1 > 0 && y1 > 0) {
          const distance = Math.hypot(x0 + x1 - canvas.width, y0 + y1 - canvas.height);
          const cached = cache.get(url, offset);
          if (!run || cached || run.cached || run.length + length > 2 * 1024 * 1024) {
            run = { offset, length: 0, distance, tiles: [], cached };
            visible.push(run);
          }
          run.distance = Math.min(distance, run.distance);
          if (!closest || run.distance < closest.distance) closest = run;
          run.length += length;
          run.tiles.push({ offset, length, w, h, x0, y0, x1, y1, distance });
        }
        offset += length;
      }
    }
    const draw = async (run: Run) => {
      signal.throwIfAborted();
      const body = run.cached ?? (await cache.read(url, run.offset, run.length, signal));
      for (const tile of run.tiles.sort((a, b) => a.distance - b.distance)) {
        signal.throwIfAborted();
        const start = tile.offset - run.offset;
        const blob = run.cached ?? body.slice(start, start + tile.length, 'image/webp');
        if (!run.cached) cache.store(url, tile.offset, blob);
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

    // A photo row can take seconds to arrive. Give its center tile the full
    // connection first, while keeping small text rows in a single request.
    if (closest && !closest.cached && closest.length > 700_000) {
      const row = closest.tiles;
      const middle = row.findIndex((tile) => tile.distance === closest.distance);
      const center = row[middle];
      await draw({ ...center, tiles: [center] });
      visible.splice(visible.indexOf(closest), 1);
      for (const tiles of [row.slice(0, middle), row.slice(middle + 1)]) {
        if (!tiles.length) continue;
        visible.push({
          offset: tiles[0].offset,
          length: tiles.reduce((sum, tile) => sum + tile.length, 0),
          distance: Math.min(...tiles.map((tile) => tile.distance)),
          tiles,
        });
      }
    }

    // Share the remaining work between at most three decoders.
    const queue = visible.sort((a, b) => a.distance - b.distance).values();
    const next = async () => {
      for (const run of queue) await draw(run);
    };
    const results = await Promise.allSettled([next(), next(), next()]);
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  };
}
