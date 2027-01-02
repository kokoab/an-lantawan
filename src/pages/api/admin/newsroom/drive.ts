import { db } from '../../../../db/client';
import { previewDrive, writeDrive } from '../../../../lib/newsroom-integrations/drive';
import { recoverDrive } from '../../../../lib/newsroom-integrations/drive-recovery';
import { configured } from '../../../../lib/newsroom-integrations/google';
import { endpoint } from '../../../../lib/newsroom-integrations/http';

export const GET = endpoint(async ({ url }, editor) =>
  url.search
    ? previewDrive(db, editor, url)
    : Response.json({ ok: true, configured: await configured(db) }),
);
export const POST = endpoint(async ({ request }, editor) =>
  request.headers.get('Content-Type')?.split(';')[0] === 'application/json'
    ? Response.json({ ok: true, ...(await recoverDrive(db, editor, request)) })
    : Response.json({ ok: true, url: await writeDrive(db, editor, request) }),
);
