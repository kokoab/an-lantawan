import type { PDFDocumentLoadingTask, PDFPageProxy } from 'pdfjs-dist';
import { type PageImageBox, pageImageKey } from '../../core/page-images';
import type { PageBox } from '../../core/reader';
import { zoomCache, zoomRenderer } from './zoom-tiles';

export interface ImagePage {
  zoom?: ReturnType<typeof zoomRenderer>;
  pageNumber: number;
  imageUrl: string;
  getViewport(options: { scale: number }): PageBox;
  cleanup(): void;
  pdfPage(): Promise<PDFPageProxy>;
}

/** Fitted pages need only an image. Share one lazy PDF task for missing images or unavailable zoom tiles. */
export function imageDocument(
  url: string,
  boxes: PageImageBox[],
  open: () => PDFDocumentLoadingTask,
) {
  let task: PDFDocumentLoadingTask | undefined;
  let closed = false;
  const cache = zoomCache();
  const document = () => {
    if (closed) throw new Error('Issue closed');
    if (!task) {
      const current = open();
      task = current;
      void current.promise.catch(() => {
        if (task === current && !closed) {
          task = undefined;
          void current.destroy();
        }
      });
    }
    return task.promise;
  };
  const pages = boxes.map<ImagePage>(({ width, height }, index) => {
    let original: PDFPageProxy | undefined;
    return {
      pageNumber: index + 1,
      imageUrl: pageImageKey(url, index + 1),
      zoom: zoomRenderer(url, index + 1, boxes[index], cache),
      getViewport: ({ scale }: { scale: number }) => ({
        width: width * scale,
        height: height * scale,
      }),
      cleanup: () => original?.cleanup(),
      async pdfPage() {
        const doc = await document();
        original ??= await doc.getPage(index + 1);
        return original;
      },
    };
  });
  return {
    promise: Promise.resolve({
      numPages: pages.length,
      async getPage(n: number) {
        const page = pages[n - 1];
        if (!page || closed) throw new Error('Page unavailable');
        return page;
      },
    }),
    destroy() {
      closed = true;
      cache.clear();
      return task?.destroy();
    },
  };
}

export async function drawPageImage(url: string, canvas: HTMLCanvasElement, signal: AbortSignal) {
  const image = new Image();
  const cancel = () => image.removeAttribute('src');
  signal.addEventListener('abort', cancel);
  try {
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
    // Avoid resampling the artwork twice on its way to the screen.
    // Keep small fitted pages within their original bitmap budget.
    if (
      image.naturalWidth &&
      image.naturalHeight &&
      image.naturalWidth <= canvas.width * 1.25 &&
      image.naturalHeight <= canvas.height * 1.25
    ) {
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
    }
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No canvas available');
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}
