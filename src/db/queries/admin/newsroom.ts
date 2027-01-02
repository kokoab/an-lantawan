import { and, eq, isNull, sql } from 'drizzle-orm';
import { defaultTicketTypes, type MutationResult } from '../../../core/newsroom';
import {
  type NewsroomAction,
  NewsroomError,
  requirePermission,
  unique,
} from '../../../core/newsroom-rules';
import type { Db } from '../../client';
import {
  editors,
  newsroomNotifications as inbox,
  newsroomProjectEvents as projectEvents,
  newsroomProjects as projects,
  newsroomRoles as roles,
} from '../../schema';
import { activityInsert } from '../activity';
import type { SignedInEditor } from '../auth';
import { currentEvent, deleteProjectEvent, updateEvent } from './newsroom-events';
import { createWork, savePlan } from './newsroom-plans';
import { activeProject, activeSectionNames, directory, validatePeople } from './newsroom-read';
import { attachNewsroomFile, changeTicket, moveToBoard } from './newsroom-tickets';

export { currentEvent, setEventDriveFolder } from './newsroom-events';
export { activeProject, currentTicket, getNewsroomTicket, newsroomSnapshot } from './newsroom-read';
export { attachNewsroomFile, setDriveFolder, setWebsiteStory } from './newsroom-tickets';

// Fields can be edited in the settings form or directly in a plan header.
// Recheck the exact stored definition in the write transaction. The NOT NULL
// prefix constraint rolls back the accompanying audit entry on a conflict.
function guardedPrefix(
  project: typeof projects.$inferSelect,
  previous: typeof project.fields | undefined,
) {
  const expected = project.fields === null ? null : JSON.stringify(project.fields);
  if (previous !== undefined && JSON.stringify(previous) !== JSON.stringify(project.fields))
    throw new NewsroomError('Project fields changed. Reload before editing them again.', 409);
  return sql<string>`case when archived=0 and fields is ${expected} then prefix else null end`;
}

export async function mutateNewsroom(
  db: Db,
  editor: SignedInEditor,
  command: NewsroomAction,
): Promise<Omit<MutationResult, 'ok'>> {
  const requireRoleAdmin = () => {
    requirePermission(editor.permissions, 'roles');
    if (editor.roleId !== 1) throw new NewsroomError('Only a Super admin can change access.', 403);
  };
  const audit = (entityType: string, summary: string, entityId?: number) =>
    activityInsert(db, {
      editorId: editor.id,
      entityType,
      entityId,
      area: 'Newsroom',
      action: command.action,
      summary,
    });
  switch (command.action) {
    case 'saveRole': {
      requireRoleAdmin();
      const { name, permissions, id } = command;
      if (id) {
        const [existing] = await db.select().from(roles).where(eq(roles.id, id)).limit(1);
        if (!existing || existing.protected)
          throw new NewsroomError('Copy this built-in role to customize it.', 403);
      }
      const values = { name, permissions };
      const save = id
        ? db.update(roles).set(values).where(eq(roles.id, id))
        : db.insert(roles).values(values);
      const [[result]] = await db.batch([
        save.returning(),
        audit('role', `Saved role ${name}`, id),
      ]);
      return { id: result.id };
    }
    case 'assignDepartment': {
      requireRoleAdmin();
      const { personId, department, position } = command;
      const [person] = await db
        .select({ name: editors.name })
        .from(editors)
        .where(and(eq(editors.id, personId), isNull(editors.archivedAt)))
        .limit(1);
      if (!person) throw new NewsroomError('Choose an active editor.');
      await db.batch([
        db.update(editors).set({ department, position }).where(eq(editors.id, personId)),
        audit('editor', `Updated staff details for ${person.name}`, personId),
      ]);
      return { id: personId };
    }
    case 'assignRole':
    case 'invitePerson': {
      requireRoleAdmin();
      const [role] = await db.select().from(roles).where(eq(roles.id, command.roleId)).limit(1);
      if (!role) throw new NewsroomError('Choose an existing role.');
      if (command.action === 'invitePerson') {
        const { name, email, roleId, department, position } = command;
        const [[result]] = await db.batch([
          db
            .insert(editors)
            .values({ name, email, roleId, department, position })
            .returning({ id: editors.id }),
          audit('editor', `Granted Google sign-in access as ${role.name}`),
        ]);
        return { id: result.id };
      }
      if (command.personId === editor.id)
        throw new NewsroomError('Ask another Super admin to change your role.', 403);
      const [person] = await db
        .select({ name: editors.name })
        .from(editors)
        .where(and(eq(editors.id, command.personId), isNull(editors.archivedAt)))
        .limit(1);
      if (!person) throw new NewsroomError('Choose an active editor.');
      await db.batch([
        db.update(editors).set({ roleId: command.roleId }).where(eq(editors.id, command.personId)),
        audit('editor', `Changed ${person.name}’s role to ${role.name}`, command.personId),
      ]);
      return { id: command.personId };
    }
    case 'deleteEvent':
      return deleteProjectEvent(db, editor, command);
    case 'saveEvent': {
      requirePermission(editor.permissions, 'tickets');
      const { id, action: _, projectId, previous, ...fields } = command;
      if (id) {
        await currentEvent(db, projectId, id);
        if (!previous) throw new NewsroomError('Reload the event before editing it.', 409);
        return updateEvent(db, editor, projectId, id, previous, fields);
      }
      await activeProject(db, projectId);
      const [[saved]] = await db.batch([
        db
          .insert(projectEvents)
          .values({ projectId, ...fields })
          .returning({ id: projectEvents.id }),
        audit('event', `Saved event ${fields.name}`),
      ]);
      return { id: saved.id };
    }
    case 'saveProject': {
      requirePermission(editor.permissions, 'projects');
      const { id, action: _, previousFields, ...fields } = command;
      const people = await directory(db);
      validatePeople(people, [...fields.memberIds, ...fields.reviewerIds]);
      const eb = new Set(people.filter((p) => p.roleId === 3).map((p) => p.id));
      fields.reviewerIds = fields.reviewerIds.filter((personId) => !eb.has(personId));
      const current = id ? await activeProject(db, id) : undefined;
      if (current && current.prefix !== fields.prefix)
        throw new NewsroomError('A project keeps its original ticket prefix.');
      const save = current
        ? db
            .update(projects)
            .set({ ...fields, prefix: guardedPrefix(current, previousFields) })
            .where(eq(projects.id, current.id))
        : db.insert(projects).values(fields);
      const [[project]] = await db.batch([
        save.returning(),
        audit('project', `Saved project ${fields.name}`, id),
      ]);
      return { id: project.id };
    }
    case 'saveFields': {
      requirePermission(editor.permissions, 'projects');
      const project = await activeProject(db, command.projectId);
      // A table-header change must not overwrite other project settings.
      const [[saved]] = await db.batch([
        db
          .update(projects)
          .set({ fields: command.fields, prefix: guardedPrefix(project, command.previousFields) })
          .where(eq(projects.id, project.id))
          .returning({ id: projects.id }),
        audit('project', `Updated fields for ${project.name}`, project.id),
      ]);
      if (!saved)
        throw new NewsroomError('This project changed. Reload it before saving again.', 409);
      return { id: project.id };
    }
    case 'addTicketType': {
      requirePermission(editor.permissions, 'projects');
      const { projectId, name } = command;
      const project = await activeProject(db, projectId);
      const types = project.ticketTypes.length
        ? project.ticketTypes
        : unique((await activeSectionNames(db)).map((section) => section.name));
      const choices = types.length ? types : defaultTicketTypes;
      if (choices.some((type) => type.toLowerCase() === name.toLowerCase()))
        throw new NewsroomError('That ticket type already exists.', 409);
      if (choices.length >= 80)
        throw new NewsroomError('A project can have up to 80 ticket types.');
      // A concurrent edit must roll back the audit entry too. The column is NOT NULL.
      await db.batch([
        db
          .update(projects)
          .set({
            ticketTypes: sql`case when archived=0 and ticket_types=${JSON.stringify(project.ticketTypes)}
            then ${JSON.stringify([...choices, name])} else null end`,
          })
          .where(eq(projects.id, projectId)),
        audit('project', `Added ticket type ${name} to ${project.name}`, projectId),
      ]);
      return { id: projectId };
    }
    case 'archiveProject': {
      requirePermission(editor.permissions, 'projects');
      const [project] = await db
        .select()
        .from(projects)
        .where(eq(projects.id, command.id))
        .limit(1);
      if (!project) throw new NewsroomError('Choose a project.');
      await db.batch([
        db.update(projects).set({ archived: command.archived }).where(eq(projects.id, command.id)),
        audit(
          'project',
          `${command.archived ? 'Archived' : 'Restored'} ${project.name}`,
          project.id,
        ),
      ]);
      return { id: command.id };
    }
    case 'readNotifications':
      if (command.ids.length)
        await db
          .update(inbox)
          .set({ read: true })
          .where(
            and(
              eq(inbox.personId, editor.id),
              sql`${inbox.id} in (select value from json_each(${JSON.stringify(command.ids)}))`,
            ),
          );
      return {};
    case 'savePreferences': {
      const { action: _, ...preferences } = command;
      await db.update(editors).set({ preferences }).where(eq(editors.id, editor.id));
      return {};
    }
    case 'savePlan':
      return savePlan(db, editor, command);
    case 'createTickets':
      return createWork(db, editor, command);
    case 'saveTicket':
      return command.id ? changeTicket(db, editor, command) : createWork(db, editor, command);
    case 'moveToBoard':
      return moveToBoard(db, editor, command.ids);
    case 'addFile':
      return attachNewsroomFile(db, editor, command.id, command);
    default:
      return changeTicket(db, editor, command);
  }
}
