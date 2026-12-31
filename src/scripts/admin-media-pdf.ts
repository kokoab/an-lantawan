import { MAX_BYTES } from '../core/media';

const input = document.querySelector<HTMLInputElement>('#upload-file');
const form = input?.form;
const message = form?.querySelector<HTMLElement>('[data-upload-message]');
const submit = form?.querySelector<HTMLButtonElement>('button[type=submit]');

if (form && input && message && submit) {
  form.addEventListener('submit', async (event) => {
    const file = input.files?.[0];
    if (!file || (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name))) return;
    event.preventDefault();
    if (submit.disabled) return;
    message.hidden = false;
    const error = (detail: string) => {
      message.className = 'field-error';
      message.textContent = detail;
      submit.disabled = input.disabled = false;
    };
    if (file.size > MAX_BYTES.pdf) return error('Keep PDFs under 80 MB.');
    const alt = String(new FormData(form).get('alt') ?? '');
    submit.disabled = input.disabled = true;
    message.className = 'hint';
    message.textContent = 'Checking the PDF…';
    try {
      const { inspectPdf } = await import('./reader/pdf');
      await inspectPdf(file);
    } catch {
      return error('Choose an unlocked PDF with up to 2,000 pages that opens in a browser.');
    }
    message.textContent = 'Uploading the PDF…';
    try {
      const response = await fetch(`/api/admin/pdf?name=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        body: file,
        headers: { 'X-Upload-Description': encodeURIComponent(alt) },
      });
      const result = (await response.json()) as {
        ok?: boolean;
        item?: { id: number };
        error?: string;
      };
      if (response.ok && result.ok && result.item) {
        location.assign(`/admin/media/${result.item.id}?done=uploaded`);
      } else error(result.error ?? 'The upload didn’t finish. Try again.');
    } catch {
      error('The upload didn’t finish. Check your connection and try again.');
    }
  });
}
