import type { PageImageBox } from '../core/page-images';
import type { PrintPreviews } from './print-previews';

/** The index is the reader's signal that every fitted page is ready. Always send it last. */
async function savePreviews(
  id: number,
  file: File,
  previews: PrintPreviews,
  signal: AbortSignal,
  update: (text: string) => void,
) {
  const post = async (suffix: string, body: Blob) => {
    signal.throwIfAborted();
    const response = await fetch(`/api/admin/pdf-preview?id=${id}${suffix}`, {
      method: 'POST',
      body,
      signal,
    });
    if (!response.ok) throw new Error('Preview upload failed');
  };
  const { sheet, pages } = previews;
  let done = 0;
  const queue = pages.entries();
  const send = async () => {
    for (const [i, page] of queue) {
      await post(`&page=${i + 1}`, page.image);
      update(`Saving page ${++done} of ${pages.length}…`);
    }
  };
  // The small turn grid is optional and can still help if a full page fails.
  const grid = sheet ? post('', sheet).catch(() => {}) : undefined;
  await Promise.all([grid, send(), send(), send()]);
  const index: PageImageBox[] = pages.map(({ width, height }) => ({ width, height }));
  try {
    update('Preparing high-resolution zoom…');
    const { createZoomPages } = await import('./print-zoom');
    await createZoomPages(file, signal, async (n, body, tiles, hd) => {
      update(`Saving ${hd ? 'high-resolution ' : ''}zoom for page ${n} of ${pages.length}…`);
      await post(`&zoom=${n}${hd ? '&hd=1' : ''}`, body);
      index[n - 1][hd ? 'hdTiles' : 'tiles'] = tiles;
    });
  } catch {
    // Keep all fitted pages and any complete zoom packs. Other pages can zoom via PDF.
    signal.throwIfAborted();
  }
  await post('&index=1', new Blob([JSON.stringify(index)], { type: 'application/json' }));
  return index.every((box) => box.tiles);
}

/** Start conversion alongside the PDF upload. Only send images after the server assigns an ID. */
export function preparePreviews(file: File, count: number, controller: AbortController) {
  const { signal } = controller;
  let report: ((s: string) => void) | undefined;
  let timer: ReturnType<typeof setTimeout>;
  const update = (text: string) => {
    if (!report || signal.aborted) return;
    report(text);
    clearTimeout(timer);
    // Allow a long issue to finish while pages keep arriving, but never trap a stalled save.
    timer = setTimeout(() => controller.abort(), 30_000);
  };
  const ready = import('./print-previews').then((m) =>
    m.createPrintPreviews(file, signal, (n) => update(`Preparing page ${n} of ${count}…`)),
  );
  // The render can fail before the original PDF upload completes.
  ready.catch(() => {});
  return async (id: number, onProgress: (s: string) => void) => {
    report = onProgress;
    update('Preparing pages for the reader…');
    const stopped = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    try {
      signal.throwIfAborted();
      const data = await Promise.race([ready, stopped]);
      if (!data) return 'This issue exceeds the page preview limit.';
      if (data.pages.length !== count) throw new Error('Page count changed');
      const complete = await Promise.race([savePreviews(id, file, data, signal, update), stopped]);
      return complete
        ? 'Pages optimized for reading.'
        : 'Pages saved. Some pages will use the PDF for zoom.';
    } catch {
      controller.abort();
      return 'Page optimization failed. The reader will use the original PDF.';
    } finally {
      clearTimeout(timer);
      report = undefined;
    }
  };
}
