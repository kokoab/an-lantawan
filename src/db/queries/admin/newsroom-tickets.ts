import { and, eq, inArray, sql } from 'drizzle-orm';
import { insertPosition } from '../../../core/board-order';
import type { TicketFile } from '../../../core/newsroom';
import { stageNames } from '../../../core/newsroom';
import { projectFields } from '../../../core/newsroom-fields';
import {
  type ActionOf,
  canMoveTicket,
  fileFields,
  NewsroomError,
  requirePermission,
  secureUrl,
  unique,
  validateTicketFields,
} from '../../../core/newsroom-rules';
import { canEditTicketFiles } from '../../../lib/newsroom-integrations/access';
import { type Query, runBatch } from '../../batch';
import type { Db } from '../../client';
import {
  newsroomActivity as events,
  newsroomFiles as files,
  newsroomNotifications as inbox,
  newsroomProjects as projects,
  sections,
  stories,
  newsroomTickets as tickets,
} from '../../schema';
import type { SignedInEditor } from '../auth';
import { liveStory } from '../live';
import { validateProjectEvents } from './newsroom-events';
import {
  activeProject,
  currentTicket,
  directory,
  explicitReviewers,
  liveWebsitePath,
  reviewers,
  validatePeople,
} from './newsroom-read';

type Row = typeof tickets.$inferSelect;
type Patch = Partial<typeof tickets.$inferInsert>;
type Change = ActionOf<
  | 'saveTicket'
  | 'assignTicketEvent'
  | 'rescheduleTicket'
  | 'moveTicket'
  | 'checkTicket'
  | 'comment'
  | 'publishTicket'
  | 'linkFacebook'
>;
type Alert = { to: number[]; kind: string; text: string };
const reject = () => new NewsroomError('Your role cannot make that change.', 403);
const stale = () => new NewsroomError('This ticket changed. Reload it before saving again.', 409);
const assignedTo = (row: Pick<Row, 'assignees'>) => unique(row.assignees.map((a) => a.personId));

/** Roll back the whole D1 batch on concurrent edits, including any side effects.
 * revision protects every write. version tracks only the work a reviewer checks. */
async function recordChange(
  db: Db,
  editor: SignedInEditor,
  ticket: Row,
  patch: Patch,
  kind: string,
  text: string,
  alerts: Alert[] = [],
  extra: Query[] = [],
  comment?: { richText?: string | null; imageIds?: number[] },
  laneUnchanged = sql`1`,
) {
  const at = new Date().toISOString();
  // The article can change again after we read the ticket. Check it under
  // the same write lock as the stage and its activity record.
  const websiteStillLive = patch.websiteUrl
    ? sql`${liveWebsitePath} = ${patch.websiteUrl}`
    : sql`1`;
  const writes: Query[] = [
    db
      .update(tickets)
      .set({
        ...patch,
        updatedAt: at,
        revision: sql`case when revision=${ticket.revision} and ${websiteStillLive} and ${laneUnchanged} and exists (
        select 1 from newsroom_projects where id=${ticket.projectId} and archived=0
      ) then revision+1 else null end`,
      })
      .where(eq(tickets.id, ticket.id)),
    ...extra,
    db
      .insert(events)
      .values({ ticketId: ticket.id, personId: editor.id, at, kind, text, ...comment }),
  ];
  for (const alert of alerts) {
    const recipients = unique(alert.to);
    for (let i = 0; i < recipients.length; i += 10) {
      writes.push(
        db.insert(inbox).values(
          recipients.slice(i, i + 10).map((personId) => ({
            personId,
            ticketId: ticket.id,
            at,
            kind: alert.kind,
            text: alert.text,
          })),
        ),
      );
    }
  }
  await runBatch(db, writes);
  return { id: ticket.id, version: patch.version ?? ticket.version };
}

export async function changeTicket(db: Db, editor: SignedInEditor, command: Change) {
  if (!command.id) throw new NewsroomError('Choose a ticket.');
  const ticket = await currentTicket(db, command.id);
  const { id, key, stage, version } = ticket;
  const assigned = assignedTo(ticket);
  const patch: Patch = {};
  const alerts: Alert[] = [];
  const extra: Query[] = [];
  let laneUnchanged = sql`1`;
  let reviewRecipients = ticket.reviewerIds;
  let kind: string;
  let text: string;
  switch (command.action) {
    case 'assignTicketEvent': {
      requirePermission(editor.permissions, 'tickets');
      if (command.revision !== ticket.revision) throw stale();
      if (stage === 'published')
        throw new NewsroomError('Published tickets keep their publication record.');
      if (ticket.eventId === command.eventId) return { id, version };
      await validateProjectEvents(db, ticket.projectId, [command.eventId]);
      patch.eventId = command.eventId;
      kind = 'event';
      text = command.eventId ? `assigned ${key} to an event.` : `removed ${key} from its event.`;
      break;
    }
    case 'rescheduleTicket': {
      requirePermission(editor.permissions, 'tickets');
      if (command.revision !== ticket.revision) throw stale();
      if (stage === 'published' || ticket.backlog)
        throw new NewsroomError('Only scheduled, unpublished tickets can be moved.');
      // Event dates are Manila calendar days. Do the arithmetic in UTC so
      // a machine's local time zone cannot change the length of a range.
      let when: string;
      if (command.eventDate && ticket.eventDate) {
        if (command.eventDate === ticket.eventDate) return { id, version };
        patch.eventDate = command.eventDate;
        if (ticket.eventEnd) {
          const duration = Date.parse(ticket.eventEnd) - Date.parse(ticket.eventDate);
          const end = new Date(Date.parse(command.eventDate) + duration).toISOString();
          if (end.startsWith('+')) throw new NewsroomError('Choose an earlier date.');
          patch.eventEnd = end.slice(0, 10);
        }
        when = new Date(command.eventDate).toLocaleDateString('en-US', {
          timeZone: 'UTC',
          dateStyle: 'medium',
        });
      } else if (command.postAt && ticket.postAt && !ticket.eventDate) {
        const date = new Date(command.postAt);
        if (date.getTime() === Date.parse(ticket.postAt)) return { id, version };
        patch.postAt = date.toISOString();
        when = date.toLocaleString('en-US', {
          timeZone: 'Asia/Manila',
          dateStyle: 'medium',
          timeStyle: 'short',
        });
      } else {
        throw new NewsroomError('Only scheduled, unpublished tickets can be moved.');
      }
      kind = 'rescheduled';
      text = `rescheduled ${key} for ${when} (Manila).`;
      alerts.push({
        to: assigned.filter((person) => person !== editor.id),
        kind: 'assignment',
        text: `${key} · ${ticket.title} is now scheduled for ${when} (Manila).`,
      });
      break;
    }
    case 'saveTicket':
    case 'moveTicket': {
      const saving = command.action === 'saveTicket';
      const backlog = command.backlog ?? ticket.backlog;
      const moving = command.stage !== stage;
      // Workflow changes have their own command. A stale edit cannot return
      // another editor's work or undo a later move out of the backlog.
      if (
        saving &&
        (moving ||
          (command.revision !== undefined && command.revision !== ticket.revision) ||
          (command.revision === undefined && backlog !== ticket.backlog))
      )
        throw stale();
      if (
        moving &&
        !canMoveTicket(editor.permissions, assigned.includes(editor.id), stage, command.stage)
      )
        throw reject();
      if (stage === 'published')
        throw new NewsroomError('Published tickets keep their publication record.');
      if (backlog !== ticket.backlog) requirePermission(editor.permissions, 'tickets');
      if (backlog && command.stage !== 'todo')
        throw new NewsroomError('Backlog tickets start in To do.');
      if (!saving && command.revision !== undefined && command.revision !== ticket.revision)
        throw stale();
      if (moving || backlog !== ticket.backlog) patch.boardRank = null;
      if (!saving && command.beforeId !== undefined) {
        if (
          backlog ||
          (!moving &&
            !editor.permissions.includes('workflow') &&
            !editor.permissions.includes('tickets'))
        )
          throw reject();
        const destination = and(
          eq(tickets.projectId, ticket.projectId),
          eq(tickets.stage, command.stage),
          eq(tickets.backlog, false),
          sql`${tickets.id} != ${ticket.id}`,
        );
        const lane = await db
          .select({
            id: tickets.id,
            postAt: tickets.postAt,
            eventDate: tickets.eventDate,
            boardRank: tickets.boardRank,
            revision: tickets.revision,
          })
          .from(tickets)
          .where(destination);
        const position = insertPosition(lane, command.beforeId);
        if (!position) throw stale();
        // Recheck membership and ordering under the same lock as the move. A
        // rebalance can change neighbours' ranks without editing their work.
        const expected = JSON.stringify(lane.map((row) => [row.id, row.revision, row.boardRank]));
        laneUnchanged = sql`(select count(*) from ${tickets} where ${destination}) = ${lane.length}
          and not exists (
            select id, revision, board_rank from ${tickets} where ${destination}
            except select value->>0, value->>1, value->>2 from json_each(${expected})
          )`;
        patch.boardRank = position.rank;
        if (position.rebalance.length) {
          const ranks = JSON.stringify(
            Object.fromEntries(position.rebalance.map((item) => [item.id, item.rank])),
          );
          extra.push(
            db
              .update(tickets)
              .set({ boardRank: sql`json_extract(${ranks}, '$."' || id || '"')` })
              .where(
                and(
                  eq(tickets.projectId, ticket.projectId),
                  eq(tickets.stage, command.stage),
                  sql`id in (select cast(key as integer) from json_each(${ranks}))`,
                ),
              ),
          );
        }
      } else if (!saving && !moving && backlog === ticket.backlog) return { id, version };
      patch.stage = command.stage;
      patch.backlog = backlog;
      if (saving) {
        requirePermission(editor.permissions, 'tickets');
        if (command.projectId !== ticket.projectId)
          throw new NewsroomError('Choose the ticket’s original project.');
        if (command.version !== undefined && command.version !== version) throw stale();
        if (command.storyId !== undefined && command.storyId !== ticket.storyId) {
          requirePermission(editor.permissions, 'stories');
          if (ticket.websiteUrl)
            throw new NewsroomError('This ticket is already linked to a live article.');
          patch.websiteUrl = null;
        }
        const [people, project] = await Promise.all([
          directory(db),
          activeProject(db, ticket.projectId),
          validateProjectEvents(db, ticket.projectId, [command.eventId]),
        ]);
        validatePeople(people, [...assignedTo(command), ...command.reviewerIds]);
        // Preserve fields omitted by older clients and by publication-only edits.
        const metadata = {
          eventId: command.eventId === undefined ? ticket.eventId : command.eventId,
          eventDate: command.eventDate === undefined ? ticket.eventDate : command.eventDate,
          eventEnd: command.eventEnd === undefined ? ticket.eventEnd : command.eventEnd,
          output: command.output ?? ticket.output,
          tags: command.tags ?? ticket.tags,
          values: command.values ?? ticket.values,
        };
        validateTicketFields(projectFields(project), { ...command, ...metadata });
        const {
          title,
          type,
          requirements,
          caption,
          postAt,
          coverageAt,
          location,
          assignees,
          reviewerIds,
          storyId,
        } = command;
        reviewRecipients = reviewers(people, reviewerIds);
        Object.assign(patch, {
          ...metadata,
          title,
          type,
          requirements,
          requirementsRich:
            command.requirementsRich === undefined && requirements === ticket.requirements
              ? ticket.requirementsRich
              : (command.requirementsRich ?? null),
          caption,
          postAt,
          coverageAt,
          location,
          assignees,
          reviewerIds: explicitReviewers(people, reviewerIds),
          storyId,
          version: version + 1,
          checks: [],
        });
        const fresh = assignedTo(command).filter((personId) => !assigned.includes(personId));
        alerts.push({ to: fresh, kind: 'assignment', text: `You were assigned ${key} · ${title}` });
      }
      if (!saving && !moving && command.beforeId !== undefined && backlog === ticket.backlog) {
        kind = 'reordered';
        text = 'reordered ' + key + ' in ' + stageNames[stage] + '.';
        break;
      }
      const returning = moving && command.stage === 'todo';
      kind = returning ? 'returned' : moving || !saving ? 'moved' : 'updated';
      const destination = backlog ? 'the backlog' : stageNames[command.stage];
      const note = !saving && command.note ? `\n${command.note}` : '';
      text =
        kind === 'updated'
          ? `updated ${key}.`
          : `moved ${key} ${returning ? 'back ' : ''}to ${destination}.${note}`;
      if (returning)
        alerts.push({
          to: patch.assignees ? assignedTo({ assignees: patch.assignees }) : assigned,
          kind,
          text: `${editor.name} ${text}`,
        });
      if (command.stage === 'review' && (moving || saving))
        alerts.push({
          to: reviewRecipients,
          kind: 'review',
          text: `${key} is ready for review.`,
        });
      break;
    }
    case 'checkTicket': {
      if (!ticket.reviewerIds.includes(editor.id)) throw reject();
      if (version !== command.version) throw stale();
      const checks = ticket.checks.filter((c) => c.personId !== editor.id);
      if (command.checked === (checks.length !== ticket.checks.length)) return { id, version };
      if (command.checked)
        checks.push({ personId: editor.id, version, at: new Date().toISOString() });
      patch.checks = checks;
      kind = command.checked ? 'checked' : 'unchecked';
      text = `${kind} version ${version} of ${key}.`;
      break;
    }
    case 'comment':
      if (command.imageIds?.length) {
        requireFileEdit(ticket, editor);
        const images = await db
          .select({ id: files.id })
          .from(files)
          .where(
            and(
              eq(files.ticketId, id),
              inArray(files.id, command.imageIds),
              inArray(files.kind, [
                'drive-image',
                'private-image',
                'drive-comment-image',
                'private-comment-image',
              ]),
              sql`${files.previewUrl} is not null`,
            ),
          );
        if (images.length !== command.imageIds.length)
          throw new NewsroomError('Choose images attached to this ticket.');
      }
      if (command.mentionIds.length) validatePeople(await directory(db), command.mentionIds);
      kind = 'comment';
      text = command.text;
      alerts.push({
        to: command.mentionIds,
        kind: 'mention',
        text: `${editor.name} mentioned you on ${key}.\n${text}`,
      });
      break;
    case 'publishTicket':
      requirePermission(editor.permissions, 'publish');
      if (command.revision !== undefined && command.revision !== ticket.revision) throw stale();
      if (stage !== 'ready' || ticket.backlog)
        throw new NewsroomError('Move the ticket to Ready to publish first.');
      if (command.channels.includes('website')) {
        if (!ticket.websiteUrl)
          throw new NewsroomError(
            'Publish the linked website story first. Refresh to check its current status.',
          );
        patch.websiteUrl = ticket.websiteUrl;
      }
      if (command.facebookCaption && command.channels.includes('facebook'))
        patch.caption = command.facebookCaption;
      if (command.facebookUrls.length && !command.channels.includes('facebook'))
        throw new NewsroomError('Choose Facebook for the linked posts.');
      if (command.publishedAt && Date.parse(command.publishedAt) > Date.now())
        throw new NewsroomError('Choose a posting time that has already passed.');
      patch.stage = 'published';
      patch.channels = command.channels;
      patch.facebookUrls = unique([...ticket.facebookUrls, ...command.facebookUrls]);
      patch.publishedAt = command.publishedAt ?? new Date().toISOString();
      kind = 'published';
      text = `marked ${key} as Published on ${command.channels.join(', ')}.`;
      break;
    case 'linkFacebook':
      requirePermission(editor.permissions, 'publish');
      if (stage !== 'published')
        throw new NewsroomError('Mark this ticket as Published before linking Facebook posts.');
      if (ticket.facebookUrls.includes(command.url)) return { id, version };
      if (ticket.facebookUrls.length >= 30)
        throw new NewsroomError('This ticket already has 30 Facebook links.');
      patch.facebookUrls = [...ticket.facebookUrls, command.url];
      patch.channels = unique([...ticket.channels, 'facebook']);
      kind = 'facebook';
      text = `linked a Facebook post to ${key}.`;
      break;
  }
  return recordChange(
    db,
    editor,
    ticket,
    patch,
    kind,
    text,
    alerts,
    extra,
    command.action === 'comment'
      ? { richText: command.richText, imageIds: command.imageIds }
      : undefined,
    laneUnchanged,
  );
}

export async function moveToBoard(db: Db, editor: SignedInEditor, ids: number[]) {
  requirePermission(editor.permissions, 'tickets');
  const at = new Date().toISOString();
  const rows = await db
    .select({ id: tickets.id, key: tickets.key })
    .from(tickets)
    .innerJoin(projects, eq(projects.id, tickets.projectId))
    .where(and(inArray(tickets.id, ids), eq(tickets.backlog, true), eq(projects.archived, false)))
    .limit(50);
  if (rows.length !== ids.length)
    throw new NewsroomError('Choose backlog tickets from active projects.');
  const writes: Query[] = [
    db
      .update(tickets)
      .set({ backlog: false, updatedAt: at, revision: sql`revision+1` })
      .where(inArray(tickets.id, ids)),
  ];
  for (let i = 0; i < rows.length; i += 10)
    writes.push(
      db.insert(events).values(
        rows.slice(i, i + 10).map((row) => ({
          ticketId: row.id,
          personId: editor.id,
          at,
          kind: 'moved',
          text: `moved ${row.key} to the board.`,
        })),
      ),
    );
  await runBatch(db, writes);
  return { ids };
}

function requireFileEdit(ticket: Row, editor: SignedInEditor) {
  if (ticket.stage === 'published')
    throw new NewsroomError('Published ticket files cannot be changed.', 409);
  if (!canEditTicketFiles(ticket, editor.id, editor.permissions)) throw reject();
}

export async function attachNewsroomFile(
  db: Db,
  editor: SignedInEditor,
  id: number,
  input: Pick<TicketFile, 'name' | 'kind' | 'url' | 'previewUrl'>,
  purpose: 'ticket' | 'comment' = 'ticket',
) {
  const ticket = await currentTicket(db, id);
  requireFileEdit(ticket, editor);
  const checked = fileFields.safeParse(input);
  if (!checked.success) throw new NewsroomError('Choose a file name and a secure link.');
  const file = checked.data;
  if (file.kind.startsWith('drive-')) {
    const host = new URL(file.url).hostname;
    if (!['drive.google.com', 'docs.google.com'].includes(host) || !ticket.driveFolderUrl)
      throw new NewsroomError('Choose a file from this ticket’s Drive folder.');
  }
  const [prior] = await db
    .select({ id: files.id, kind: files.kind })
    .from(files)
    .where(and(eq(files.ticketId, id), eq(files.url, file.url)))
    .limit(1);
  const commentKind = file.kind === 'drive-image' ? 'drive-comment-image' : 'private-comment-image';
  if (prior && prior.kind === file.kind) return { id: prior.id, version: ticket.version };
  if (purpose === 'comment') {
    if (!['drive-image', 'private-image'].includes(file.kind) || !file.previewUrl)
      throw new NewsroomError('Choose an image for this comment.');
    if (prior?.kind === commentKind) return { id: prior.id, version: ticket.version };
    if (prior) throw new NewsroomError('This link is already attached to the ticket.');
    // Staging a discussion image does not revise the work or invalidate checks.
    const [created] = await db
      .insert(files)
      .values({
        ...file,
        kind: commentKind,
        ticketId: sql`(select t.id from newsroom_tickets t join newsroom_projects p on p.id=t.project_id where t.id=${id} and t.stage!='published' and p.archived=0 and t.revision=${ticket.revision})`,
        personId: editor.id,
        at: new Date().toISOString(),
      })
      .returning({ id: files.id });
    return { id: created.id, version: ticket.version };
  }
  const promote =
    prior && prior.kind === commentKind && ['drive-image', 'private-image'].includes(file.kind);
  if (prior && !promote) throw new NewsroomError('This link is already attached to the ticket.');
  return recordChange(
    db,
    editor,
    ticket,
    { version: ticket.version + 1, checks: [] },
    'file',
    `added ${file.name}.`,
    [],
    [
      promote
        ? db
            .update(files)
            .set({ ...file, personId: editor.id, at: new Date().toISOString() })
            .where(eq(files.id, prior.id))
        : db
            .insert(files)
            .values({ ...file, ticketId: id, personId: editor.id, at: new Date().toISOString() }),
    ],
  );
}

export async function setDriveFolder(db: Db, editor: SignedInEditor, id: number, url: string) {
  const ticket = await currentTicket(db, id);
  requireFileEdit(ticket, editor);
  if (
    !secureUrl.safeParse(url).success ||
    !/^https:\/\/drive\.google\.com\/drive\/folders\/[\w-]+/.test(url)
  )
    throw new NewsroomError('Choose a Google Drive folder.');
  if (ticket.driveFolderUrl === url) return { id };
  if (ticket.driveFolderUrl)
    throw new NewsroomError('This ticket already has a Drive folder.', 409);
  return recordChange(
    db,
    editor,
    ticket,
    { driveFolderUrl: url },
    'file',
    'created a Drive folder.',
  );
}
/** Commit the verified replacement against the revision checked before calling Google. */
export async function recoverTicketDriveItem(
  db: Db,
  editor: SignedInEditor,
  ticket: Row,
  url: string,
  documentId?: number,
) {
  requireFileEdit(ticket, editor);
  const extra: Query[] = [];
  if (documentId) {
    const [duplicate] = await db
      .select({ id: files.id })
      .from(files)
      .where(and(eq(files.ticketId, ticket.id), eq(files.url, url)))
      .limit(1);
    if (duplicate) throw new NewsroomError('This link is already attached to the ticket.', 409);
    extra.push(
      db
        .update(files)
        .set({ url, personId: editor.id, at: new Date().toISOString() })
        .where(
          and(
            eq(files.ticketId, ticket.id),
            eq(files.id, documentId),
            eq(files.kind, 'drive-document'),
          ),
        ),
    );
  }
  return recordChange(
    db,
    editor,
    ticket,
    {
      ...(!documentId ? { driveFolderUrl: url } : {}),
      version: ticket.version + 1,
      checks: [],
    },
    'file',
    documentId ? 'updated the Google Doc link.' : 'updated the Drive folder link.',
    [],
    extra,
  );
}

export async function setWebsiteStory(
  db: Db,
  editor: SignedInEditor,
  id: number,
  storyId: number,
  websiteUrl: string,
) {
  requirePermission(editor.permissions, 'stories');
  requirePermission(editor.permissions, 'publish');
  const ticket = await currentTicket(db, id);
  if (ticket.storyId !== storyId || ticket.stage !== 'ready')
    throw new NewsroomError('Check the linked story and ticket stage.', 409);
  if (!secureUrl.safeParse(websiteUrl).success && !/^\/[\w-]+\/[\w-]+\/?$/.test(websiteUrl))
    throw new NewsroomError('Check the published story link.');
  const [published] = await db
    .select({ section: sections.slug, slug: stories.slug })
    .from(stories)
    .innerJoin(sections, eq(sections.id, stories.sectionId))
    .where(and(eq(stories.id, storyId), liveStory))
    .limit(1);
  const path = new URL(websiteUrl, 'https://example.test').pathname.replace(/\/$/, '');
  if (!published || path !== `/${published.section}/${published.slug}`)
    throw new NewsroomError('Check that the linked story is live.', 409);
  if (ticket.websiteUrl === path) return { id };
  return recordChange(
    db,
    editor,
    ticket,
    { storyId, websiteUrl: path },
    'website',
    'published the linked story on the website.',
  );
}
