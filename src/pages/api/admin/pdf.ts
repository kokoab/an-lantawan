import type { APIRoute } from 'astro';
import { z } from 'zod';
import { optionalText } from '../../../core/forms';
import { MAX_BYTES } from '../../../core/media';
import { pdfValidator } from '../../../core/pdf-validation';
import { db } from '../../../db/client';
import { editorOf, record } from '../../../lib/admin';
import { writeLibraryFile } from '../../../lib/uploads';

const invalid = (error: string, status = 422) => Response.json({ ok: false, error }, { status });

/** A raw File body keeps both multipart parsing and large buffers out of the Worker. */
export const POST: APIRoute = async (context) => {
  const editor = editorOf(context);
  const { request, url } = context;
  const name = z.string().min(1).max(255).safeParse(url.searchParams.get('name'));
  const length = Number(request.headers.get('Content-Length'));
  if (!request.body || !name.success || !Number.isSafeInteger(length) || length < 12)
    return invalid('Choose a complete PDF to upload.');
  if (length > MAX_BYTES.pdf) return invalid('Keep PDFs under 80 MB.', 413);

  let description: string;
  try {
    description = decodeURIComponent(request.headers.get('X-Upload-Description') ?? '');
  } catch {
    return invalid('Check the description and try again.');
  }
  const alt = optionalText(300).safeParse(description);
  if (!alt.success) return invalid('Keep the description under 300 characters.');
  // FixedLengthStream preserves the declared size required by R2. Validate the last
  // bytes *before* forwarding them, so R2 cannot commit an incomplete PDF.
  const stream = new FixedLengthStream(length);
  const validate = pdfValidator(length);
  const writer = stream.writable.getWriter();
  const reader = request.body.getReader();
  const pump = async () => {
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        validate(chunk.value);
        await writer.write(chunk.value);
      }
      await writer.close();
    } catch (error) {
      await writer.abort(error);
      throw error;
    }
  };
  const type = { kind: 'pdf' as const, ext: 'pdf', mime: 'application/pdf' };
  try {
    const [media] = await Promise.all([
      writeLibraryFile(
        db,
        name.data,
        type,
        stream.readable,
        { bytes: length, alt: alt.data },
        editor.id,
      ),
      pump(),
    ]);
    await record(editor, {
      action: 'upload',
      entityType: 'media',
      entityId: media.id,
      summary: `Uploaded ${media.key.split('/').pop()}`,
    });
    return Response.json({ ok: true, item: { id: media.id, key: media.key, bytes: length } });
  } catch {
    return invalid('The upload didn’t finish. Check the PDF and try again.');
  }
};
