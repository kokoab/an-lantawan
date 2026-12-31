import type { PrintPreviews } from './print-previews';

/** The index is the reader's signal that every fitted page is ready. Always send it last. */
async function savePreviews(
  id: number,
  previews: PrintPreviews,
  signal: AbortSignal,
  progress: (n: number) => void,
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
      progress(++done);
    }
  };
  // The small turn grid is optional and can still help if a full page fails.
  const grid = sheet ? post('', sheet).catch(() => {}) : undefined;
  await Promise.all([grid, send(), send(), send()]);
  const index = pages.map(({ width, height }) => ({ width, height }));
  await post('&index=1', new Blob([JSON.stringify(index)], { type: 'application/json' }));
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
      await Promise.race([
        savePreviews(id, data, signal, (n) => update(`Saving page ${n} of ${count}…`)),
        stopped,
      ]);
      return 'Pages optimized for reading.';
    } catch {
      controller.abort();
      return 'Page optimization failed. The reader will use the original PDF.';
    } finally {
      clearTimeout(timer);
      report = undefined;
    }
  };
}
