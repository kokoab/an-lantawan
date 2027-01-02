import { and, count, desc, eq } from 'drizzle-orm';
import type { NavigationData } from '../../core/newsroom-navigation';
import { publicationAccount } from '../../core/newsroom-rules';
import type { Db } from '../../db/client';
import type { SignedInEditor } from '../../db/queries/auth';
import { newsroomNotifications as inbox, newsroomProjects as projects } from '../../db/schema';

/** The persistent navigation needs only project identities and the user's unread count.
 * Keep ticket bodies, plans, roles and the staff directory out of server-rendered pages. */
export async function getNewsroomNavigation(
  db: Db,
  editor: SignedInEditor,
): Promise<NavigationData> {
  const [items, [badge]] = await db.batch([
    db
      .select({
        id: projects.id,
        name: projects.name,
        year: projects.year,
        prefix: projects.prefix,
        logo: projects.logo,
        logoUrl: projects.logoUrl,
        archived: projects.archived,
      })
      .from(projects)
      .orderBy(desc(projects.id))
      .limit(500),
    db
      .select({ unread: count() })
      .from(inbox)
      .where(and(eq(inbox.personId, editor.id), eq(inbox.read, false))),
  ]);
  return {
    me: { id: editor.id, name: editor.name, roleId: editor.roleId, avatarUrl: editor.avatarUrl },
    permissions: editor.permissions,
    projects: items,
    unread: badge.unread,
    shared: editor.email === publicationAccount,
    byline: editor.person?.name,
  };
}
