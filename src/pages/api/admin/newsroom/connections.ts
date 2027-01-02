import { requirePermission } from '../../../../core/newsroom-rules';
import { db } from '../../../../db/client';
import { demoMode, facebookCredentials } from '../../../../lib/newsroom-integrations/connections';
import { configured } from '../../../../lib/newsroom-integrations/google';
import { endpoint } from '../../../../lib/newsroom-integrations/http';

export const GET = endpoint(async (_, editor) => {
  requirePermission(editor.permissions, 'publish');
  const [fb, drive] = await Promise.all([
    facebookCredentials(db).catch(() => null),
    configured(db).catch(() => false),
  ]);
  const pageId = fb?.FACEBOOK_PAGE_ID;
  const facebook = !!(pageId && /^[1-9]\d{0,29}$/.test(pageId) && fb?.FACEBOOK_PAGE_ACCESS_TOKEN);
  return Response.json({
    ok: true,
    demo: demoMode(),
    facebook,
    drive,
    pageId: facebook ? pageId : undefined,
  });
});
