/**
 * Print issues: a PDF uploads as soon as it's picked, with progress, while the rest of the
 * form is filled in. The form waits for it, then sends only the uploaded file's ID.
 */
import { MAX_BYTES } from '../core/media';

const MB = 1024 * 1024;

const MAX = MAX_BYTES.pdf;
const size = (bytes: number) =>
  bytes < MB ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${Math.round(bytes / MB)} MB`;
const timeLeft = (seconds: number) => {
  if (seconds < 5) return 'Almost done.';
  if (seconds < 90) return `About ${Math.round(seconds / 5) * 5} seconds left.`;
  return `About ${Math.round(seconds / 60)} minutes left.`;
};

/** Leaving the page stops unfinished previews, so saving the form waits for them this long. */
const PREVIEW_WAIT = 10_000;

/** Previews are a bonus: the PDF is already saved, so a failure only means the reader has none. */
async function saveTurnSheet(id: number, sheet: Promise<Blob | null>, signal: AbortSignal) {
  try {
    const body = await sheet;
    if (body) await fetch(`/api/admin/pdf-preview?id=${id}`, { method: 'POST', body, signal });
  } catch {
    // Stopped, or the pages couldn't be drawn or sent.
  }
}

for (const root of document.querySelectorAll<HTMLElement>('[data-pdf-upload]')) {
  const q = <T extends Element>(s: string) => root.querySelector<T>(s);
  const file = q<HTMLInputElement>('[data-pdf-file]');
  const id = q<HTMLInputElement>('[data-pdf-id]');
  const drop = q<HTMLElement>('[data-pdf-drop]');
  const box = q<HTMLElement>('[data-pdf-box]');
  const name = q<HTMLElement>('[data-pdf-name]');
  const replace = q<HTMLElement>('[data-pdf-replace]');
  const cancel = q<HTMLButtonElement>('[data-pdf-cancel]');
  const progress = q<HTMLProgressElement>('[data-pdf-progress]');
  const status = q<HTMLElement>('[data-pdf-status]');
  const error = q<HTMLElement>('[data-pdf-error]');
  const form = root.closest('form');
  if (
    !file ||
    !id ||
    !drop ||
    !box ||
    !name ||
    !replace ||
    !cancel ||
    !progress ||
    !status ||
    !error ||
    !form
  )
    continue;

  const submits = [...form.querySelectorAll<HTMLButtonElement>('button[type="submit"]')];
  const waiting = form.querySelector<HTMLElement>('[data-pdf-waiting]');
  // What to go back to on cancel: the last file uploaded or already on the issue, or nothing.
  let before = {
    hasFile: !box.hidden,
    name: name.textContent ?? '',
    status: status.textContent ?? '',
  };
  let xhr: XMLHttpRequest | null = null;
  // The last uploaded PDF's previews, which may still be drawing when it's replaced.
  let savedPreviews: AbortController | null = null;
  let savingPreviews: Promise<void> | null = null;

  const lock = (on: boolean) => {
    file.disabled = on;
    for (const b of submits) b.disabled = on;
    if (waiting) waiting.hidden = !on;
  };
  const busy = (on: boolean) => {
    lock(on);
    progress.hidden = !on;
    cancel.hidden = !on;
    replace.hidden = on;
  };
  const showError = (text: string) => {
    error.textContent = text;
    error.hidden = false;
  };
  const restore = () => {
    busy(false);
    file.value = '';
    box.hidden = !before.hasFile;
    drop.hidden = before.hasFile;
    name.textContent = before.name;
    status.textContent = before.status;
  };

  file.addEventListener('change', async () => {
    const picked = file.files?.[0];
    if (!picked) return;
    error.hidden = true;
    if (picked.size > MAX) {
      file.value = '';
      showError('That PDF is bigger than 80 MB. Save a smaller copy and try again.');
      return;
    }
    drop.hidden = true;
    box.hidden = false;
    name.textContent = picked.name;
    status.textContent = `0 of ${size(picked.size)}. You can keep filling in the form.`;
    progress.value = 0;
    busy(true);

    let pageCount: number;
    cancel.hidden = true;
    status.textContent = 'Checking the pages…';
    try {
      const { inspectPdf } = await import('./reader/pdf');
      pageCount = await inspectPdf(picked);
    } catch {
      restore();
      showError('Choose an unlocked PDF with up to 2,000 pages that opens in a browser.');
      return;
    }
    cancel.hidden = false;
    const previews = new AbortController();
    const sheet = import('./print-previews').then((m) =>
      m.createTurnSheet(picked, previews.signal),
    );
    // It can fail long before the upload ends, when saveTurnSheet starts listening.
    sheet.catch(() => {});
    const stop = () => {
      previews.abort();
      restore();
    };
    const started = Date.now();
    xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/admin/pdf?name=${encodeURIComponent(picked.name)}`);
    xhr.responseType = 'json';
    xhr.upload.addEventListener('progress', (e) => {
      if (!e.lengthComputable) return;
      progress.value = (e.loaded / e.total) * 100;
      const rate = e.loaded / Math.max(1, (Date.now() - started) / 1000);
      status.textContent = `${size(e.loaded)} of ${size(e.total)}. ${timeLeft((e.total - e.loaded) / rate)} You can keep filling in the form.`;
    });
    xhr.addEventListener('load', () => {
      const res = xhr?.response as {
        ok?: boolean;
        error?: string;
        item?: { id: number; bytes: number; key: string };
      } | null;
      if (xhr?.status === 200 && res?.ok && res.item) {
        const url = `/media/${res.item.key}`;
        const pages = form.querySelector<HTMLInputElement>('input[name="pages"]');
        if (pages) pages.value = String(pageCount);
        id.value = String(res.item.id);
        file.value = '';
        busy(false);
        status.textContent = `${pageCount} pages / ${(res.item.bytes / MB).toFixed(1)} MiB. Uploaded.`;
        before = { hasFile: true, name: picked.name, status: status.textContent };
        root.dispatchEvent(new CustomEvent('pdfchange', { bubbles: true, detail: url }));
        savedPreviews?.abort();
        savedPreviews = previews;
        const saving = saveTurnSheet(res.item.id, sheet, previews.signal).then(() => {
          if (savingPreviews === saving) savingPreviews = null;
        });
        savingPreviews = saving;
      } else {
        stop();
        showError(res?.error ?? 'The upload didn’t finish. Check the connection and try again.');
      }
    });
    xhr.addEventListener('error', () => {
      stop();
      showError('The upload didn’t finish. Check the connection and try again.');
    });
    xhr.addEventListener('abort', stop);
    xhr.send(picked);
  });

  cancel.addEventListener('click', () => xhr?.abort());

  const holdForPreviews = async (event: SubmitEvent) => {
    if (!savingPreviews) return;
    event.preventDefault();
    // Nothing is being saved yet, so the unsaved-changes warning must stay on.
    event.stopImmediatePropagation();
    let closed = false;
    const close = () => {
      closed = true;
    };
    const dialog = form.closest('dialog');
    dialog?.addEventListener('close', close, { once: true });
    lock(true);
    status.textContent = 'Finishing the page previews. This takes up to 10 seconds.';
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, PREVIEW_WAIT);
    });
    await Promise.race([savingPreviews, limit]);
    clearTimeout(timer);
    dialog?.removeEventListener('close', close);
    status.textContent = before.status;
    lock(false);
    if (closed) return;
    savedPreviews?.abort();
    savingPreviews = null;
    form.requestSubmit(event.submitter);
  };
  // Capture runs this before the page's other submit listeners.
  form.addEventListener('submit', holdForPreviews, { capture: true });
}

// Cover pickers show the chosen file's name.
for (const input of document.querySelectorAll<HTMLInputElement>('input[data-file]')) {
  const label = input.closest('label')?.querySelector<HTMLElement>('[data-file-label]');
  input.addEventListener('change', () => {
    const picked = input.files?.[0];
    if (label && picked) label.textContent = picked.name;
  });
}

// “Add an issue” opens again when what was sent needs fixing.
const add = document.getElementById('add-issue');
if (add instanceof HTMLDialogElement && add.dataset.open !== undefined) add.showModal();
