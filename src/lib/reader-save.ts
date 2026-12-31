import { env } from 'cloudflare:workers';
import { z } from 'zod';
import { checkbox, hexColor, optionalId, parseForm } from '../core/forms';
import { AUDIO_LIMIT, audioType } from '../core/reader';
import type { Db } from '../db/client';
import { saveReaderFields } from '../db/queries/admin/issues';
import { deleteMedia, getMedia } from '../db/queries/admin/media';
import type { SignedInEditor } from '../db/queries/auth';
import { type issues, PAGE_TURNS } from '../db/schema';
import { type readFormWithFiles, record } from './admin';
import { removeStored, resolveUpload, writeUpload } from './uploads';

const settings = z.object({
  backgroundColor: hexColor,
  pageTurn: z.enum(PAGE_TURNS),
  remove_audio: checkbox,
  remove_background: checkbox,
  pdfId: optionalId,
  pages: z.union([z.literal(''), z.coerce.number().int().min(1).max(2000)]),
});

export async function saveReader(
  db: Db,
  issue: typeof issues.$inferSelect,
  form: Awaited<ReturnType<typeof readFormWithFiles>>,
  editor: SignedInEditor,
) {
  const parsed = parseForm(settings, form.values);
  if (!parsed.ok) return 'Check the colour, page count and page turn, then try again.';
  const d = parsed.data;
  const audio = form.files.audio;
  if (audio && audio.size > AUDIO_LIMIT) return 'Keep the soundtrack under 12 MB.';
  const bytes = audio ? new Uint8Array(await audio.arrayBuffer()) : null;
  const type = bytes && audioType(bytes);
  if (audio && !type) return 'Choose an MP3 or WAV audio file.';

  if (d.pdfId && (await getMedia(db, d.pdfId))?.kind !== 'pdf') return 'Upload the PDF again.';
  const pdf = d.pdfId
    ? { ok: true as const, id: d.pdfId }
    : await resolveUpload(db, { name: 'pdf', current: issue.pdfId, want: 'pdf' }, form, editor.id);
  if (!pdf.ok) return pdf.error;
  if (!pdf.id) return 'Choose a PDF.';
  const created: number[] = [];
  let saved = false;
  let audioKey = d.remove_audio ? null : issue.audioKey;
  if (!d.pdfId && pdf.id !== issue.pdfId) created.push(pdf.id);
  try {
    const background = await resolveUpload(
      db,
      {
        name: 'background',
        current: issue.backgroundId,
        want: 'image',
        alt: `Reader background for ${issue.title}`,
      },
      form,
      editor.id,
    );
    if (!background.ok) return background.error;
    if (background.id && background.id !== issue.backgroundId) created.push(background.id);
    if (bytes && type) {
      audioKey = await writeUpload(audio.name, type, bytes, editor.id);
    }
    saved = await saveReaderFields(db, issue, {
      backgroundId: background.id,
      backgroundColor: d.backgroundColor,
      pageTurn: d.pageTurn,
      audioKey,
      pdfId: pdf.id,
      pages: pdf.id === issue.pdfId ? issue.pages : d.pages || null,
    });
  } finally {
    if (!saved) {
      if (audioKey && audioKey !== issue.audioKey) await env.MEDIA.delete(audioKey);
      for (const id of created) {
        const file = await getMedia(db, id);
        if (file) {
          await deleteMedia(db, id);
          await removeStored(file.key);
        }
      }
    }
  }
  if (!saved) return 'Someone changed this issue. Reload it before saving again.';
  if (issue.audioKey && issue.audioKey !== audioKey) await env.MEDIA.delete(issue.audioKey);
  await record(editor, {
    action: 'update',
    entityType: 'issue',
    entityId: issue.id,
    summary: `Updated reader settings for ${issue.title}`,
  });
  return null;
}
