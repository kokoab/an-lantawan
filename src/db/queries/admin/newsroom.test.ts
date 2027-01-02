import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { previewDrive, writeDrive } from '../../../lib/newsroom-integrations/drive';

vi.mock('../../../lib/admin', () => ({ editorOf: vi.fn() }));
const connect = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/newsroom-integrations/google', () => ({
  connectDrive: connect,
  invalidDrive: () => new Error('Invalid Drive input'),
}));

import { newsroomAction } from '../../../core/newsroom-rules';
import { testDb } from '../../test-db';
import { chooseSessionPerson, createSession, type SignedInEditor, validateSession } from '../auth';
import {
  attachNewsroomFile,
  getNewsroomTicket,
  mutateNewsroom,
  newsroomSnapshot,
  setDriveFolder,
  setEventDriveFolder,
  setWebsiteStory,
} from './newsroom';
import { planHistory, projectPlans, projectTickets, ticketHistory } from './newsroom-read';

let fixture: ReturnType<typeof testDb>;
let owner: SignedInEditor, staff: SignedInEditor, reviewer: SignedInEditor;
let projectId: number;
async function signin(id: number) {
  const { db } = fixture;
  const { token } = await createSession(db, id);
  const session = await validateSession(db, token);
  if (!session) throw new Error('Missing active account.');
  return session.editor;
}
beforeEach(async () => {
  fixture = testDb();
  fixture.sqlite.exec(`INSERT INTO editors(id,name,email,role_id) VALUES
    (401,'Test owner','owner@example.test',1),(402,'Test staff','staff@example.test',4),
    (403,'Test reviewer','reviewer@example.test',3);`);
  owner = await signin(401);
  staff = await signin(402);
  reviewer = await signin(403);
  projectId = (await newsroomSnapshot(fixture.db, owner)).projects[0].id;
});
afterEach(() => fixture.sqlite.close());
const act = (editor: SignedInEditor, action: string, fields: Record<string, unknown>) =>
  mutateNewsroom(fixture.db, editor, newsroomAction.parse({ ...fields, action }));
const row = {
  title: 'Local coverage',
  type: 'Photo',
  requirements: 'Send a photo.',
  stage: 'todo',
  backlog: false,
  postAt: null,
  coverageAt: null,
  location: '',
  assignees: [{ personId: 402, duty: 'Photo' }],
  reviewerIds: [],
};

describe('newsroom database', () => {
  it('uses authenticated editor ID despite legacy session attribution, and denies self-promotion', async () => {
    const { db, sqlite } = fixture;
    sqlite.exec(
      "INSERT INTO people(id,name,slug,can_edit) VALUES(401,'Test owner','test-owner',1)",
    );
    const { token } = await createSession(db, 402);
    await chooseSessionPerson(db, token, 401, true);
    const session = await validateSession(db, token);
    expect(session?.editor).toMatchObject({ id: 402, roleId: 4, permissions: [], person: null });
    await expect(act(staff, 'assignRole', { personId: 402, roleId: 1 })).rejects.toMatchObject({
      status: 403,
    });
    await expect(act(owner, 'assignRole', { personId: 401, roleId: 4 })).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      act(reviewer, 'invitePerson', { name: 'Test', email: 'test@example.test', roleId: 1 }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      act(owner, 'saveRole', { id: 1, name: 'Test', permissions: [] }),
    ).rejects.toMatchObject({ status: 403 });
    const { id } = await act(owner, 'saveRole', { name: 'Test planner', permissions: ['plan'] });
    await act(owner, 'assignRole', { personId: 402, roleId: id });
    expect((await validateSession(db, token))?.editor.permissions).toEqual(['plan']);
    sqlite.exec('UPDATE editors SET role_id=2 WHERE id<>401 AND role_id=1');
    expect(() => sqlite.exec('UPDATE editors SET archived_at=1 WHERE id=401')).toThrow(
      'Keep one active super admin',
    );
  });
  it('tracks real assignments, comments, versions, returns, publication and per-user alerts', async () => {
    const { db } = fixture;
    const { id } = await act(owner, 'saveTicket', { ...row, projectId });
    let data = await newsroomSnapshot(db, staff);
    expect(data.tickets[0]).toMatchObject({
      key: 'AL-1',
      reviewerIds: [403],
      version: 1,
      checks: [],
    });
    expect(data.notifications).toHaveLength(1);
    await act(owner, 'readNotifications', { ids: [data.notifications[0].id] });
    expect((await newsroomSnapshot(db, staff)).notifications[0].read).toBe(false);
    await act(staff, 'moveTicket', { id, stage: 'review' });
    await expect(act(staff, 'moveTicket', { id, stage: 'ready' })).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      act(staff, 'checkTicket', { id, checked: true, version: 1 }),
    ).rejects.toMatchObject({ status: 403 });
    await act(reviewer, 'checkTicket', { id, checked: true, version: 1 });
    await act(reviewer, 'comment', { id, text: 'Check this', mentionIds: [402] });
    await act(reviewer, 'moveTicket', { id, stage: 'todo', note: 'Revise the caption.' });
    await act(staff, 'addFile', {
      id,
      name: 'Draft',
      kind: 'link',
      url: 'https://example.test/draft',
    });
    data = await newsroomSnapshot(db, staff);
    expect(data.tickets[0]).toMatchObject({ version: 2, checks: [], files: [{ name: 'Draft' }] });
    expect(data.notifications.map((n) => n.kind)).toEqual(['returned', 'mention', 'assignment']);
    await expect(
      act(reviewer, 'checkTicket', { id, version: 1, checked: true }),
    ).rejects.toMatchObject({ status: 409 });
    await act(reviewer, 'moveTicket', { id, stage: 'ready' });
    await expect(act(reviewer, 'moveTicket', { id, stage: 'published' })).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      act(staff, 'publishTicket', { id, channels: ['facebook'], facebookUrls: [] }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      act(owner, 'publishTicket', { id, channels: ['website'], facebookUrls: [] }),
    ).rejects.toThrow('linked website');
    await act(owner, 'publishTicket', { id, channels: ['facebook'], facebookUrls: [] });
    await act(owner, 'linkFacebook', { id, url: 'https://www.facebook.com/example/posts/1' });
    expect((await newsroomSnapshot(db, owner)).tickets[0]).toMatchObject({
      stage: 'published',
      channels: ['facebook'],
    });
    expect((await ticketHistory(db, id ?? 0)).map((e) => e.kind)).toContain('checked');
    await act(owner, 'archiveProject', { id: projectId, archived: true });
    await expect(act(staff, 'comment', { id, text: 'hi', mentionIds: [] })).rejects.toMatchObject({
      status: 409,
    });
  });
  it('preserves drafts and bulk row links, increments once, batches reads regardless of size', async () => {
    const { db, invocation, batches } = fixture;
    const rows = Array.from({ length: 50 }, (_, n) => ({
      ...row,
      title: `Story ${n}`,
      rowId: `r${n}`,
    }));
    const draft = {
      title: 'January',
      projectId,
      month: '2027-01',
      document: {
        before: { type: 'doc' },
        rows: [...rows, { rowId: 'draft', title: '' }],
        after: { type: 'doc' },
      },
      version: 0,
    };
    const plan = await act(owner, 'savePlan', draft);
    const cmd = { projectId, planId: plan.id, version: plan.version, rows };
    const result = await invocation(() => act(owner, 'createTickets', cmd));
    expect(result.ids).toHaveLength(50);
    expect(await act(owner, 'createTickets', cmd)).toEqual(result);
    // Another editor may have converted a superset of this selection.
    const retry = await act(owner, 'createTickets', { ...cmd, rows: rows.slice(0, 1) });
    expect(retry.createdTickets?.r49).toBe(result.ids?.[49]);
    await expect(
      act(owner, 'savePlan', { ...draft, id: plan.id, version: 1 }),
    ).rejects.toMatchObject({ status: 409 });
    const history = await planHistory(db, plan.id ?? 0, owner);
    expect(history.map((p) => p.version)).toEqual([2, 1]);
    expect(history[0].document).toEqual(draft.document);
    batches.length = 0;
    const data = await invocation(() => newsroomSnapshot(db, staff));
    expect(data.plans[0].createdTickets.r49).toEqual(result.ids?.[49]);
    expect(data.notifications).toHaveLength(1);
    expect(data.tickets).toHaveLength(50);
    expect(batches.map((b) => b.length)).toEqual([13]);
    await act(owner, 'savePlan', {
      ...draft,
      id: plan.id,
      version: result.version,
      document: {
        ...draft.document,
        rows: [...draft.document.rows, { rowId: 'unrelated', title: 'New idea' }],
      },
    });
    await expect(act(owner, 'createTickets', cmd)).rejects.toMatchObject({ status: 409 });
  });
  it('respects removed project reviewers on individual tickets and saved Plan rows', async () => {
    const { db, sqlite } = fixture;
    sqlite.prepare("UPDATE newsroom_projects SET reviewer_ids='[402]' WHERE id=?").run(projectId);
    const inherited = await act(owner, 'saveTicket', { projectId, title: 'Use defaults' });
    expect((await getNewsroomTicket(db, inherited.id ?? 0))?.reviewerIds).toContain(402);
    const explicit = await act(owner, 'saveTicket', {
      projectId,
      title: 'Only EB',
      reviewerIds: [],
    });
    expect((await getNewsroomTicket(db, explicit.id ?? 0))?.reviewerIds).toEqual([403]);
    const rows = [{ rowId: 'r1', title: 'Only EB', reviewerIds: [] }];
    const plan = await act(owner, 'savePlan', {
      projectId,
      title: 'Only EB',
      month: '2027-01',
      version: 0,
      document: { rows },
    });
    const bulk = await act(owner, 'createTickets', {
      projectId,
      planId: plan.id,
      version: plan.version,
      rows,
    });
    expect((await getNewsroomTicket(db, bulk.ids?.[0] ?? 0))?.reviewerIds).toEqual([403]);
  });
});

describe('workspace boundaries', () => {
  it('starts a fresh counter in August in Manila and preserves archived links', async () => {
    const { db } = fixture;
    const before = await newsroomSnapshot(db, owner, new Date('2030-07-31T15:59:59Z'));
    const after = await newsroomSnapshot(db, owner, new Date('2030-07-31T16:00:00Z'));
    expect(before.projects[0].year).toBe('2029–2030');
    expect(after.projects[0].year).toBe('2030–2031');
    for (const data of [before, after]) {
      const saved = await act(owner, 'saveTicket', { ...row, projectId: data.projects[0].id });
      const ticket = await getNewsroomTicket(db, saved.id ?? 0);
      expect(ticket?.key).toBe('AL-1');
    }
    await act(owner, 'archiveProject', { id: before.projects[0].id, archived: true });
    const page = await projectTickets(db, before.projects[0].id);
    expect(page.tickets.map((t) => t.key)).toEqual(['AL-1']);
    expect(page.next).toBeNull();
  });
  it('keeps roles, departments and notification preferences independent', async () => {
    await expect(
      act(staff, 'assignDepartment', { personId: 402, department: 'News' }),
    ).rejects.toMatchObject({ status: 403 });
    await act(owner, 'assignDepartment', { personId: 402, department: 'News' });
    const preferences = {
      push: false,
      assignments: true,
      reviews: false,
      mentions: true,
      reminders: true,
      reminderHours: 12,
    };
    await act(staff, 'savePreferences', preferences);
    const data = await newsroomSnapshot(fixture.db, staff);
    expect(data.me).toMatchObject({ id: 402, department: 'News', roleId: 4 });
    expect(data.preferences).toEqual(preferences);
    expect((await newsroomSnapshot(fixture.db, owner)).preferences.reminderHours).toBe(24);
    expect(data.roles.every((role) => !role.permissions.length)).toBe(true);
    expect(data.people.every((person) => !('email' in person))).toBe(true);
  });
  it('keeps trusted Drive records distinct from manual links and rejects stale checks', async () => {
    const { db } = fixture;
    const ticket = await act(owner, 'saveTicket', { ...row, projectId });
    const id = ticket.id ?? 0;
    const file = {
      name: 'Photo',
      url: 'https://drive.google.com/file/d/test/view',
      kind: 'drive-image',
      previewUrl: `/api/admin/newsroom/drive?id=${id}&file=test`,
    };
    expect(
      newsroomAction.safeParse({
        action: 'addFile',
        id,
        name: file.name,
        url: file.url,
        kind: file.kind,
      }).success,
    ).toBe(false);
    await expect(attachNewsroomFile(db, staff, id, file)).rejects.toThrow('Drive folder');
    await setDriveFolder(db, staff, id, 'https://drive.google.com/drive/folders/test');
    await attachNewsroomFile(db, staff, id, file);
    await attachNewsroomFile(db, staff, id, file);
    const saved = await getNewsroomTicket(db, id);
    expect(saved?.files).toHaveLength(1);
    expect(saved?.version).toBe(2);
    await expect(
      act(owner, 'saveTicket', { ...row, id, projectId, version: 1 }),
    ).rejects.toMatchObject({ status: 409 });
  });
  it('returns a bounded snapshot and a complete archive cursor with over 2,000 tickets', async () => {
    const { db, sqlite, invocation, batches } = fixture;
    sqlite
      .prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<2010)
    INSERT INTO newsroom_tickets(project_id,number,key,title,type,stage,requirements,location,assignees,reviewer_ids,updated_at)
    SELECT ?,i,'AL-'||i,'Test '||i,'Photo','published','','','[]','[]','2027-01-01T00:00:00.000Z' FROM n`)
      .run(projectId);
    batches.length = 0;
    const data = await invocation(() => newsroomSnapshot(db, owner));
    expect(data.tickets).toHaveLength(2000);
    expect(data.incompleteProjectIds).toContain(projectId);
    expect(batches.map((batch) => batch.length)).toEqual([13]);
    const page = await projectTickets(db, projectId);
    expect(page.tickets).toHaveLength(500);
    const more = await projectTickets(db, projectId, page.next ?? 0);
    expect(more.tickets[0].key).toBe('AL-1510');
    expect(more.tickets.some((t) => page.tickets.some((u) => u.id === t.id))).toBe(false);
  });
});

describe('website handoff and publication', () => {
  async function handoff() {
    const { db, sqlite } = fixture;
    sqlite.exec(`INSERT INTO sections(id,name,slug) VALUES(480,'Test section','campus-news');
      INSERT INTO stories(id,section_id,title,slug,body,status,published_at)
      VALUES(480,480,'Test article','morning','{}','published',unixepoch());`);
    const result = await act(owner, 'saveTicket', {
      ...row,
      projectId,
      stage: 'ready',
      storyId: 480,
    });
    const id = result.id ?? 0;
    await setWebsiteStory(db, owner, id, 480, '/campus-news/morning');
    return id;
  }
  const recordWebsite = (id: number) =>
    act(owner, 'publishTicket', { id, channels: ['website'], facebookUrls: [] });
  it.each(['draft', 'archived', 'scheduled'])(
    'does not record a %s story as live after handoff',
    async (status) => {
      const { db, sqlite } = fixture;
      const id = await handoff();
      sqlite
        .prepare('UPDATE stories SET status=?, published_at=unixepoch()+3600 WHERE id=480')
        .run(status);
      await expect(recordWebsite(id)).rejects.toThrow('linked website');
      expect(await getNewsroomTicket(db, id)).toMatchObject({
        stage: 'ready',
        websiteUrl: null,
        channels: [],
      });
      expect((await ticketHistory(db, id)).some((e) => e.kind === 'published')).toBe(false);
      expect((await newsroomSnapshot(db, owner)).tickets[0].websiteUrl).toBeNull();
      expect((await projectTickets(db, projectId)).tickets[0].websiteUrl).toBeNull();
    },
  );
  it('uses the current article and section slugs, even when a schedule has just gone live', async () => {
    const { db, sqlite } = fixture;
    const id = await handoff();
    sqlite.exec(`UPDATE sections SET slug='sports-news' WHERE id=480;
      UPDATE stories SET slug='afternoon',status='scheduled',published_at=unixepoch()-1 WHERE id=480`);
    expect((await newsroomSnapshot(db, owner)).tickets[0].websiteUrl).toBe(
      '/sports-news/afternoon',
    );
    await recordWebsite(id);
    expect(
      sqlite.prepare('SELECT website_url,stage FROM newsroom_tickets WHERE id=?').get(id),
    ).toMatchObject({ website_url: '/sports-news/afternoon', stage: 'published' });
  });
  it('requires an explicit live handoff for the same story and never trusts a submitted origin', async () => {
    const { db, sqlite } = fixture;
    const id = await handoff();
    sqlite.prepare('UPDATE newsroom_tickets SET website_url=NULL WHERE id=?').run(id);
    await expect(recordWebsite(id)).rejects.toThrow('linked website');
    await setWebsiteStory(db, owner, id, 480, 'https://example.invalid/campus-news/morning');
    expect(
      sqlite.prepare('SELECT website_url FROM newsroom_tickets WHERE id=?').get(id),
    ).toMatchObject({ website_url: '/campus-news/morning' });
  });
  it('does not link Facebook before publication or record future publication', async () => {
    const id = await handoff();
    await expect(
      act(owner, 'linkFacebook', { id, url: 'https://facebook.com/example/posts/1' }),
    ).rejects.toThrow('Published');
    await expect(
      act(owner, 'publishTicket', {
        id,
        channels: ['facebook'],
        facebookUrls: [],
        publishedAt: new Date(Date.now() + 60000).toISOString(),
      }),
    ).rejects.toThrow('already passed');
  });
});

describe('editing and access changes', () => {
  it('never reverts workflow state or backlog from a stale edit', async () => {
    const { db } = fixture;
    const { id } = await act(owner, 'saveTicket', { ...row, projectId });
    await act(reviewer, 'moveTicket', { id, stage: 'ready' });
    await expect(
      act(owner, 'saveTicket', { ...row, projectId, id, title: 'Revision', version: 1 }),
    ).rejects.toMatchObject({ status: 409 });
    expect((await getNewsroomTicket(db, id ?? 0))?.stage).toBe('ready');
    expect(
      (await newsroomSnapshot(db, staff)).notifications.some((n) => n.kind === 'returned'),
    ).toBe(false);
    const idea = await act(owner, 'saveTicket', { ...row, projectId, backlog: true });
    await act(owner, 'moveToBoard', { ids: [idea.id] });
    await expect(
      act(owner, 'saveTicket', {
        ...row,
        projectId,
        id: idea.id,
        version: 1,
        revision: 1,
        backlog: true,
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect((await getNewsroomTicket(db, idea.id ?? 0))?.backlog).toBe(false);
  });
  it('refreshes EB membership for checks, review notices, files and archives without granting permanent access', async () => {
    const { db, sqlite } = fixture;
    const { id } = await act(owner, 'saveTicket', {
      ...row,
      projectId,
      assignees: [],
      reviewerIds: [403],
    });
    await setDriveFolder(db, owner, id ?? 0, 'https://drive.google.com/drive/folders/test');
    await act(owner, 'assignRole', { personId: 403, roleId: 4 });
    await act(owner, 'assignRole', { personId: 402, roleId: 3 });
    const former = await signin(403),
      current = await signin(402);
    await act(owner, 'moveTicket', { id, stage: 'review' });
    expect(
      sqlite.prepare('SELECT reviewer_ids FROM newsroom_tickets WHERE id=?').get(id ?? 0)
        ?.reviewer_ids,
    ).toBe('[]');
    expect((await newsroomSnapshot(db, former)).tickets[0]).toMatchObject({
      reviewerIds: [402],
      driveFolderUrl: null,
    });
    expect((await newsroomSnapshot(db, current)).notifications[0].kind).toBe('review');
    expect((await newsroomSnapshot(db, former)).notifications).toHaveLength(0);
    expect((await projectTickets(db, projectId)).tickets[0].reviewerIds).toEqual([402]);
    await expect(
      act(former, 'checkTicket', { id, checked: true, version: 1 }),
    ).rejects.toMatchObject({ status: 403 });
    await act(current, 'checkTicket', { id, checked: true, version: 1 });
    expect((await getNewsroomTicket(db, id ?? 0))?.checks).toMatchObject([{ personId: 402 }]);
  });
  it('protects file changes from unrelated staff, archived projects and published tickets', async () => {
    const { db } = fixture;
    const { id } = await act(owner, 'saveTicket', {
      ...row,
      projectId,
      stage: 'ready',
      assignees: [],
    });
    const file = { id, name: 'Photo', kind: 'link', url: 'https://example.test/photo' };
    await expect(act(staff, 'addFile', file)).rejects.toMatchObject({ status: 403 });
    await expect(
      setDriveFolder(db, staff, id ?? 0, 'https://drive.google.com/drive/folders/test'),
    ).rejects.toMatchObject({ status: 403 });
    await act(reviewer, 'checkTicket', { id, version: 1, checked: true });
    await act(owner, 'publishTicket', { id, channels: ['other'], facebookUrls: [] });
    await expect(act(owner, 'addFile', file)).rejects.toMatchObject({ status: 409 });
    expect((await getNewsroomTicket(db, id ?? 0))?.checks).toHaveLength(1);
  });
  it('redacts file metadata from plan snapshots, archives and history without changing the source', async () => {
    const { db } = fixture;
    const draftRow = {
      ...row,
      rowId: 'r1',
      assignees: [],
      fileName: 'Private notes',
      fileUrl: 'https://docs.google.com/document/d/example',
    };
    const plan = await act(owner, 'savePlan', {
      projectId,
      title: 'Draft',
      month: '2027-01',
      version: 0,
      document: { rows: [draftRow] },
    });
    const visible = await newsroomSnapshot(db, staff);
    expect(JSON.stringify(visible.plans)).not.toMatch(/Private notes|docs.google/);
    expect(JSON.stringify(await projectPlans(db, projectId, staff))).not.toMatch(
      /Private notes|docs.google/,
    );
    expect(JSON.stringify(await planHistory(db, plan.id ?? 0, staff))).not.toMatch(
      /Private notes|docs.google/,
    );
    expect(JSON.stringify(await planHistory(db, plan.id ?? 0, owner))).toContain('Private notes');
    const planner = { ...staff, permissions: ['plan'] as SignedInEditor['permissions'] };
    const original = visible.plans[0];
    await act(planner, 'savePlan', {
      id: original.id,
      projectId,
      title: 'Revised',
      month: original.month,
      version: original.version,
      document: original.document,
    });
    const [updated] = await projectPlans(db, projectId, owner);
    expect(updated.title).toBe('Revised');
    expect(updated.document.rows).toMatchObject([
      { fileName: 'Private notes', fileUrl: draftRow.fileUrl },
    ]);
  });
});

it('rejects restricted Drive actions before any external call and respects active role changes in previews', async () => {
  const { db } = fixture;
  const { id } = await act(owner, 'saveTicket', {
    ...row,
    assignees: [],
    projectId,
    stage: 'ready',
  });
  const request = (action: string) => {
    const body = new FormData();
    body.set('id', String(id));
    body.set('action', action);
    if (action === 'upload') body.set('file', new File(['test'], 'test.png'));
    return new Request('https://example.test/', {
      method: 'POST',
      body,
      headers: { 'Content-Length': '1000' },
    });
  };
  await act(owner, 'assignRole', { personId: 403, roleId: 4 });
  const former = await signin(403);
  await expect(
    previewDrive(db, former, new URL(`https://example.test/?id=${id}&preview=${'a'.repeat(64)}`)),
  ).rejects.toMatchObject({ status: 403 });
  for (const action of ['upload', 'document', 'folder']) {
    await expect(writeDrive(db, staff, request(action))).rejects.toMatchObject({ status: 403 });
  }
  await act(owner, 'publishTicket', { id, channels: ['other'], facebookUrls: [] });
  for (const action of ['upload', 'document', 'folder']) {
    await expect(writeDrive(db, owner, request(action))).rejects.toMatchObject({ status: 409 });
  }
  expect(connect).not.toHaveBeenCalled();
});

it('never regrants the old board access when converting an already-open plan', async () => {
  const { db, sqlite } = fixture;
  const selected = { ...row, assignees: [], rowId: 'r1', reviewerIds: [403] };
  const plan = await act(owner, 'savePlan', {
    projectId,
    title: 'April plan',
    month: '2027-04',
    version: 0,
    document: { rows: [selected] },
  });
  await act(owner, 'assignRole', { personId: 403, roleId: 4 });
  await act(owner, 'assignRole', { personId: 402, roleId: 3 });
  const { ids } = await act(owner, 'createTickets', {
    planId: plan.id,
    projectId,
    version: plan.version,
    rows: [selected],
  });
  expect((await getNewsroomTicket(db, ids?.[0] ?? 0))?.reviewerIds).toEqual([402]);
  expect(sqlite.prepare('SELECT reviewer_ids FROM newsroom_tickets').get()?.reviewer_ids).toBe(
    '[]',
  );
});

describe('newsroom editing and board order', () => {
  it('reschedules only active work, preserves its review checks and rejects stale changes', async () => {
    const { id } = await act(owner, 'saveTicket', {
      ...row,
      projectId,
      postAt: '2027-01-01T16:30:00.000Z',
      stage: 'review',
    });
    if (!id) throw new Error('Missing ticket');
    await act(reviewer, 'checkTicket', { id, version: 1, checked: true });
    const original = await getNewsroomTicket(fixture.db, id);
    const edit = { id, revision: original?.revision, postAt: '2027-01-31T16:30:00.000Z' };
    await expect(act(staff, 'rescheduleTicket', edit)).rejects.toMatchObject({ status: 403 });
    await act(owner, 'rescheduleTicket', edit);
    await expect(act(owner, 'rescheduleTicket', edit)).rejects.toMatchObject({ status: 409 });
    const changed = await getNewsroomTicket(fixture.db, id);
    expect(changed).toMatchObject({
      postAt: edit.postAt,
      version: 1,
      checks: original?.checks,
      stage: original?.stage,
    });
    expect(changed?.checks).toHaveLength(1);
    expect(
      (await newsroomSnapshot(fixture.db, staff)).notifications.some((n) =>
        n.text.includes('Feb 1, 2027'),
      ),
    ).toBe(true);
    fixture.sqlite.prepare("UPDATE newsroom_tickets SET stage='published' WHERE id=?").run(id);
    await expect(
      act(owner, 'rescheduleTicket', { ...edit, revision: changed?.revision }),
    ).rejects.toThrow(/unpublished/);
  });
  it('preserves a drop between equal deadlines without changing publication times or checks', async () => {
    const { compareBoardCards } = await import('../../../core/board-order');
    const postAt = '2027-04-10T01:00:00.000Z';
    const add = async (title: string) =>
      (await act(owner, 'saveTicket', { ...row, projectId, title, postAt })).id ?? 0;
    const first = await add('First'),
      next = await add('Next'),
      moving = await add('Moving');
    await act(owner, 'moveTicket', { id: moving, stage: 'todo', beforeId: next, revision: 1 });
    const snapshot = await newsroomSnapshot(fixture.db, owner);
    expect(snapshot.tickets.toSorted(compareBoardCards).map((t) => t.id)).toEqual([
      first,
      moving,
      next,
    ]);
    expect(snapshot.tickets.every((t) => t.postAt === postAt && t.version === 1)).toBe(true);
    await expect(
      act(owner, 'moveTicket', { id: moving, stage: 'review', beforeId: null, revision: 1 }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      act(staff, 'moveTicket', { id: first, stage: 'todo', beforeId: null }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      act(owner, 'moveTicket', { id: moving, stage: 'review', beforeId: next }),
    ).rejects.toMatchObject({ status: 409 });
    await act(owner, 'moveTicket', { id: moving, stage: 'review', beforeId: null, revision: 2 });
    await act(owner, 'moveTicket', { id: first, stage: 'review', beforeId: moving });
    expect(
      (await newsroomSnapshot(fixture.db, owner)).tickets
        .filter((t) => t.stage === 'review')
        .toSorted(compareBoardCards)
        .map((t) => t.id),
    ).toEqual([first, moving]);
  });
  it('uses sections by default and saves custom project types and staff positions independently of access', async () => {
    const data = await newsroomSnapshot(fixture.db, owner);
    expect(data.sectionNames).toContain('News');
    const project = data.projects.find((p) => p.id === projectId);
    if (!project) throw new Error('Missing fixture project');
    expect(project.ticketTypes).toEqual([]);
    const next = { ...project, ticketTypes: ['Feature', 'Photo essay'] };
    await act(owner, 'saveProject', next);
    await expect(act(staff, 'saveProject', next)).rejects.toMatchObject({ status: 403 });
    const invited = await act(owner, 'invitePerson', {
      name: 'Layout artist',
      email: 'layout@example.test',
      roleId: 4,
      department: 'Visuals',
      position: 'Layout artist',
    });
    const snapshot = await newsroomSnapshot(fixture.db, owner);
    expect(snapshot.projects.find((p) => p.id === projectId)?.ticketTypes).toEqual(
      next.ticketTypes,
    );
    expect(snapshot.people.find((p) => p.id === invited.id)).toMatchObject({
      roleId: 4,
      position: 'Layout artist',
    });
    expect(
      newsroomAction.safeParse({ ...project, action: 'saveProject', ticketTypes: ['News', 'news'] })
        .success,
    ).toBe(false);
  });
  it('adds project types without replacing inherited choices or changing website sections', async () => {
    const before = await newsroomSnapshot(fixture.db, owner);
    const add = (name: string) => act(owner, 'addTicketType', { projectId, name });
    await expect(act(staff, 'addTicketType', { projectId, name: 'Podcast' })).rejects.toMatchObject(
      { status: 403 },
    );
    await expect(add('news')).rejects.toMatchObject({ status: 409 });
    await add('  Photo essay  ');
    await add('Podcast');
    await expect(add('PHOTO ESSAY')).rejects.toMatchObject({ status: 409 });
    const after = await newsroomSnapshot(fixture.db, owner);
    expect(after.sectionNames).toEqual(before.sectionNames);
    expect(after.projects.find((p) => p.id === projectId)?.ticketTypes).toEqual([
      ...(before.sectionNames ?? []),
      'Photo essay',
      'Podcast',
    ]);
    await act(owner, 'archiveProject', { id: projectId, archived: true });
    await expect(add('Video')).rejects.toMatchObject({ status: 409 });
  });
  it('limits new type names and respects the project type limit', async () => {
    for (const name of ['   ', 'a'.repeat(81)]) {
      expect(newsroomAction.safeParse({ action: 'addTicketType', projectId, name }).success).toBe(
        false,
      );
    }
    const data = await newsroomSnapshot(fixture.db, owner);
    const project = data.projects.find((p) => p.id === projectId);
    await act(owner, 'saveProject', {
      ...project,
      ticketTypes: Array.from({ length: 80 }, (_, i) => `Type ${i}`),
    });
    await expect(act(owner, 'addTicketType', { projectId, name: 'Podcast' })).rejects.toMatchObject(
      { status: 422 },
    );
  });
  it('persists formatted work and restricts image comments to matching accessible attachments', async () => {
    const rich = JSON.stringify({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Send a photo.' }] }],
    });
    const id =
      (await act(owner, 'saveTicket', { ...row, projectId, requirementsRich: rich })).id ?? 0;
    const other = (await act(owner, 'saveTicket', { ...row, projectId, assignees: [] })).id ?? 0;
    const url = '/api/admin/newsroom/images?id=' + id + '&preview=' + 'a'.repeat(64);
    await act(reviewer, 'checkTicket', { id, version: 1, checked: true });
    const staged = await attachNewsroomFile(
      fixture.db,
      staff,
      id,
      { name: 'Sample.png', url, kind: 'private-image', previewUrl: url },
      'comment',
    );
    const ticket = await getNewsroomTicket(fixture.db, id);
    expect(ticket?.requirementsRich).toBe(rich);
    expect(ticket?.checks).toHaveLength(1);
    expect(ticket?.files).toHaveLength(0);
    const comment = { id, mentionIds: [], imageIds: [staged.id], text: '', richText: rich };
    await expect(act(staff, 'comment', { ...comment, id: other })).rejects.toMatchObject({
      status: 403,
    });
    await expect(act(owner, 'comment', { ...comment, id: other })).rejects.toMatchObject({
      status: 422,
    });
    await act(staff, 'comment', comment);
    const activity = await ticketHistory(fixture.db, id, undefined, owner);
    expect(activity[0]).toMatchObject({
      kind: 'comment',
      imageIds: comment.imageIds,
      richText: rich,
    });
    expect(newsroomAction.safeParse({ ...comment, action: 'comment', imageIds: [] }).success).toBe(
      false,
    );
    const linked = await getNewsroomTicket(fixture.db, id);
    expect(linked?.files[0]).toMatchObject({ id: staged.id, kind: 'private-comment-image' });
    expect(linked?.checks).toHaveLength(1);
    await attachNewsroomFile(
      fixture.db,
      staff,
      id,
      { name: 'Sample.png', url, kind: 'private-image', previewUrl: url },
      'ticket',
    );
    const promoted = await getNewsroomTicket(fixture.db, id);
    expect(promoted?.files).toHaveLength(1);
    expect(promoted?.files[0]).toMatchObject({ id: staged.id, kind: 'private-image' });
    expect(promoted?.checks).toHaveLength(0);
    expect(promoted?.version).toBe(2);
  });
});

describe('project planning and event dates', () => {
  const fields = [
    { id: 'title', kind: 'title', name: 'Assignment', required: true },
    { id: 'date', kind: 'date', name: 'When' },
    { id: 'brief', kind: 'text', name: 'Brief', required: true },
    { id: 'custom-shooters', kind: 'people', name: 'Photographers' },
    { id: 'status', kind: 'status', name: 'Progress' },
  ];
  it('round-trips project defaults and enforces configured fields for real tickets only', async () => {
    const project = (await newsroomSnapshot(fixture.db, owner)).projects[0];
    expect(project).toMatchObject({
      reminderTime: '09:00',
      defaultFolder: true,
      defaultDocument: false,
    });
    await act(owner, 'saveProject', { ...project, reminderTime: '07:45', defaultDocument: true });
    await expect(act(staff, 'saveFields', { projectId, fields })).rejects.toMatchObject({
      status: 403,
    });
    await act(owner, 'saveFields', { projectId, fields });
    const data = await newsroomSnapshot(fixture.db, owner);
    expect(data.projects[0]).toMatchObject({
      fields,
      reminderTime: '07:45',
      defaultDocument: true,
    });
    await expect(act(owner, 'saveTicket', { ...row, projectId })).rejects.toThrow(/Brief/i);
    const planned = {
      ...row,
      rowId: 'a',
      tabId: 'one',
      type: '',
      eventDate: '2027-02-28',
      eventEnd: '2027-03-02',
      output: 'WATCH',
      tags: ['Dance Dayo'],
      values: { brief: 'Film the live show' },
      assignees: [
        { personId: 402, duty: 'custom-shooters' },
        { personId: 402, duty: 'correspondent' },
      ],
      requirementsRich: JSON.stringify({
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Film the show' }] }],
      }),
    };
    const document = {
      tabs: [
        {
          id: 'one',
          name: 'Videos',
          hidden: ['date'],
          before: { type: 'doc' },
          after: { type: 'doc' },
        },
        { id: 'two', name: 'Photos', hidden: [], before: { type: 'doc' }, after: { type: 'doc' } },
      ],
      rows: [planned, { rowId: 'b', tabId: 'two', title: '' }],
    };
    const plan = await act(owner, 'savePlan', {
      projectId,
      title: 'February beats',
      month: '2027-02',
      document,
      version: 0,
    });
    const batch = { projectId, planId: plan.id, version: plan.version, rows: [planned] };
    await expect(
      act(owner, 'createTickets', { ...batch, rows: [{ ...planned, values: {} }] }),
    ).rejects.toThrow(/Brief/i);
    const result = await act(owner, 'createTickets', batch);
    expect(await act(owner, 'createTickets', batch)).toEqual(result);
    const history = await planHistory(fixture.db, plan.id ?? 0, owner);
    expect(history[0].document).toEqual(document);
    expect(history[0].createdTickets).toEqual({ a: result.ids?.[0] });
    const saved = await newsroomSnapshot(fixture.db, staff);
    expect(saved.tickets[0]).toMatchObject({
      eventDate: '2027-02-28',
      eventEnd: '2027-03-02',
      type: '',
      output: 'WATCH',
      tags: planned.tags,
      values: planned.values,
      assignees: planned.assignees,
      requirementsRich: planned.requirementsRich,
    });
    expect(saved.notifications).toHaveLength(1);
    await act(owner, 'saveFields', {
      projectId,
      fields: fields.map((f) => (f.id === 'brief' ? { ...f, name: 'Instructions' } : f)),
    });
    expect((await getNewsroomTicket(fixture.db, saved.tickets[0].id))?.values).toEqual(
      planned.values,
    );
  });

  it('detects stale project forms and rejects conflicting header edits', async () => {
    const old = (await newsroomSnapshot(fixture.db, owner)).projects[0];
    await act(owner, 'saveFields', { projectId, fields, previousFields: null });
    await expect(act(owner, 'saveProject', { ...old, previousFields: null })).rejects.toMatchObject(
      { status: 409 },
    );
    await expect(
      act(owner, 'saveFields', { projectId, fields, previousFields: null }),
    ).rejects.toMatchObject({ status: 409 });
    await act(owner, 'saveFields', { projectId, fields, previousFields: fields });
    const next = (await newsroomSnapshot(fixture.db, owner)).projects[0];
    await act(owner, 'saveProject', { ...next, fields: null, previousFields: fields });
    expect((await newsroomSnapshot(fixture.db, owner)).projects[0].fields).toBeNull();
  });

  it('allows title-only work, retains old posting timestamps and shifts event ranges as a unit', async () => {
    const id = (await act(owner, 'saveTicket', { projectId, title: 'Music coverage' })).id ?? 0;
    const fresh = await getNewsroomTicket(fixture.db, id);
    expect(fresh).toMatchObject({
      eventDate: null,
      eventEnd: null,
      postAt: null,
      type: '',
      output: '',
      tags: [],
      values: {},
      assignees: [],
      stage: 'todo',
    });
    const postAt = '2027-02-21T01:00:00.000Z';
    await act(owner, 'saveTicket', {
      ...row,
      id,
      projectId,
      revision: fresh?.revision,
      postAt,
      eventDate: '2027-02-27',
      eventEnd: '2027-03-02',
      tags: ['Fest'],
      output: 'MOJO',
    });
    const reschedule = { id, revision: 2, eventDate: '2027-12-30' };
    await act(owner, 'rescheduleTicket', reschedule);
    await expect(act(owner, 'rescheduleTicket', reschedule)).rejects.toMatchObject({ status: 409 });
    const shifted = await getNewsroomTicket(fixture.db, id);
    expect(shifted).toMatchObject({
      eventDate: '2027-12-30',
      eventEnd: '2028-01-02',
      postAt,
      tags: ['Fest'],
      output: 'MOJO',
      version: 2,
    });
    await act(owner, 'saveTicket', { ...row, id, projectId, revision: shifted?.revision, postAt });
    expect(await getNewsroomTicket(fixture.db, id)).toMatchObject({
      eventDate: '2027-12-30',
      eventEnd: '2028-01-02',
      postAt,
      tags: ['Fest'],
      output: 'MOJO',
    });
  });
});

describe('project events', () => {
  const event = {
    name: 'Dance Dayo',
    description: 'Two independent outputs',
    startDate: '2027-01-03',
    endDate: '2027-01-05',
    completed: false,
  };
  const draft = { month: '2027-01', title: 'Beats', version: 0 };
  it('deletes an event across tabs and months, keeping tickets, publication records and prior versions', async () => {
    const { db, sqlite } = fixture;
    const { id } = await act(owner, 'saveEvent', { ...event, projectId });
    const other = await act(owner, 'saveEvent', { ...event, projectId, name: 'Other' });
    if (!id || !other.id) throw Error('Missing events');
    const tab = { id: 'main', name: 'Beats', eventIds: [id, other.id], standaloneIndex: 1 };
    const second = { id: 'second', name: 'More', archived: true, eventIds: [id] };
    const item = {
      rowId: 'first',
      tabId: 'main',
      title: 'Keep this',
      fileUrl: 'https://example.test',
      eventId: id,
    };
    const extra = { rowId: 'second', tabId: 'second', eventId: other.id };
    const original = { tabs: [tab, second], rows: [item, extra] };
    const plan = await act(owner, 'savePlan', { ...draft, projectId, document: original });
    const legacy = await act(owner, 'savePlan', {
      ...draft,
      projectId,
      month: '2027-02',
      document: { rows: [{ rowId: 'old', eventId: id }] },
    });
    const untouched = await act(owner, 'savePlan', {
      ...draft,
      projectId,
      month: '2027-03',
      document: { rows: [{ rowId: 'alone' }] },
    });
    const ticket = await act(owner, 'saveTicket', { ...row, projectId, eventId: id });
    sqlite.prepare("UPDATE newsroom_tickets SET stage='published' WHERE id=?").run(ticket.id ?? 0);
    const before = await getNewsroomTicket(db, ticket.id ?? 0);
    const input = { id, projectId, previous: event };
    await expect(act(staff, 'deleteEvent', input)).rejects.toMatchObject({ status: 403 });
    await expect(
      act(owner, 'deleteEvent', { ...input, previous: { ...event, name: 'Stale' } }),
    ).rejects.toMatchObject({ status: 409 });
    expect(await getNewsroomTicket(db, ticket.id ?? 0)).toEqual(before);
    expect(await planHistory(db, plan.id ?? 0, owner)).toHaveLength(1);
    const result = await act(owner, 'deleteEvent', input);
    expect(new Set(result.ids)).toEqual(new Set([plan.id, legacy.id]));
    const snapshot = await newsroomSnapshot(db, owner);
    expect(snapshot.projectEvents?.map((e) => e.id)).toEqual([other.id]);
    expect(await getNewsroomTicket(db, ticket.id ?? 0)).toMatchObject({
      eventId: null,
      stage: 'published',
      revision: (before?.revision ?? 0) + 1,
      version: before?.version,
      assignees: before?.assignees,
    });
    expect(snapshot.plans.find((p) => p.id === plan.id)?.document).toEqual({
      tabs: [
        { ...tab, eventIds: [other.id], standaloneIndex: 0 },
        { ...second, eventIds: [] },
      ],
      rows: [{ rowId: 'first', tabId: 'main', title: item.title, fileUrl: item.fileUrl }, extra],
    });
    expect(snapshot.plans.find((p) => p.id === legacy.id)?.document).toEqual({
      rows: [{ rowId: 'old' }],
    });
    expect(snapshot.plans.find((p) => p.id === untouched.id)?.version).toBe(1);
    const history = await planHistory(db, plan.id ?? 0, owner);
    expect(history).toHaveLength(2);
    expect(history[1].document).toEqual(original);
    expect(
      sqlite.prepare("SELECT entity_id FROM activity_log WHERE action='deleteEvent'").all(),
    ).toEqual([{ entity_id: id }]);
    await expect(act(owner, 'deleteEvent', input)).rejects.toMatchObject({ status: 404 });
  });
  it('rolls back a plan save if an event was deleted between validation and the write', async () => {
    const { sqlite } = fixture;
    const { id } = await act(owner, 'saveEvent', { ...event, projectId });
    const execute = sqlite.exec.bind(sqlite);
    vi.spyOn(sqlite, 'exec').mockImplementationOnce((statement) => {
      expect(statement).toBe('BEGIN');
      execute('DELETE FROM newsroom_project_events');
      execute(statement);
    });
    await expect(
      act(owner, 'savePlan', {
        ...draft,
        projectId,
        document: { rows: [{ rowId: 'one', eventId: id }] },
      }),
    ).rejects.toThrow();
    expect(sqlite.prepare('SELECT id FROM newsroom_plans').all()).toEqual([]);
    expect(sqlite.prepare('SELECT id FROM newsroom_versions').all()).toEqual([]);
  });
  it('deletes empty groups, but never during Drive setup or from another project', async () => {
    const { id } = await act(owner, 'saveEvent', { ...event, projectId });
    const input = { id, projectId, previous: event };
    const tab = { id: 'tab', name: 'Empty', eventIds: [id] };
    const plan = await act(owner, 'savePlan', {
      ...draft,
      projectId,
      document: { tabs: [tab], rows: [] },
    });
    await expect(
      act(owner, 'deleteEvent', { ...input, projectId: projectId + 1 }),
    ).rejects.toThrow();
    fixture.sqlite
      .prepare('UPDATE newsroom_project_events SET drive_pending_until=? WHERE id=?')
      .run(Date.now() + 60000, id ?? 0);
    await expect(act(owner, 'deleteEvent', input)).rejects.toMatchObject({ status: 409 });
    fixture.sqlite.exec('UPDATE newsroom_project_events SET drive_pending_until=NULL');
    await act(owner, 'deleteEvent', input);
    expect((await planHistory(fixture.db, plan.id ?? 0, owner))[0].document).toEqual({
      tabs: [{ ...tab, eventIds: [] }],
      rows: [],
    });
  });
  it('accepts the original tag definition in a settings concurrency check without requiring new tags', async () => {
    const fields = [
      { id: 'title', name: 'Title', kind: 'title' },
      { id: 'status', name: 'Status', kind: 'status' },
    ];
    const legacy = [...fields, { id: 'tags', name: 'Tags', kind: 'tags', required: true }];
    await act(owner, 'saveFields', { projectId, fields: legacy });
    await act(owner, 'saveTicket', { projectId, title: 'Independent ticket' });
    await act(owner, 'saveFields', { projectId, fields, previousFields: legacy });
    expect((await newsroomSnapshot(fixture.db, owner)).projects[0].fields).toEqual(fields);
  });

  it('reassigns only the ticket event, preserving review checks and guarding concurrent edits', async () => {
    const { id: eventId } = await act(owner, 'saveEvent', { ...event, projectId });
    const { id } = await act(owner, 'saveTicket', { ...row, projectId, stage: 'review' });
    if (!id) throw Error('Missing ticket');
    await act(reviewer, 'checkTicket', { id, version: 1, checked: true });
    const read = () => getNewsroomTicket(fixture.db, id);
    const original = await read();
    const edit = { id, eventId, revision: original?.revision };
    await expect(act(staff, 'assignTicketEvent', edit)).rejects.toMatchObject({ status: 403 });
    await act(owner, 'assignTicketEvent', edit);
    await expect(act(owner, 'assignTicketEvent', edit)).rejects.toMatchObject({ status: 409 });
    const changed = await read();
    expect(changed).toMatchObject({
      eventId,
      stage: 'review',
      checks: original?.checks,
      version: 1,
      assignees: original?.assignees,
    });
    await act(owner, 'assignTicketEvent', { id, eventId: null, revision: changed?.revision });
    const standalone = await read();
    expect(standalone?.eventId).toBeNull();
    fixture.sqlite.prepare("UPDATE newsroom_tickets SET stage='published' WHERE id=?").run(id);
    await expect(
      act(owner, 'assignTicketEvent', { ...edit, revision: standalone?.revision }),
    ).rejects.toThrow(/published/i);
  });

  it('requires ticket permissions and valid date ranges, and preserves manual completion', async () => {
    const { db, sqlite } = fixture;
    const input = { ...event, projectId };
    await expect(act(staff, 'saveEvent', input)).rejects.toMatchObject({ status: 403 });
    for (const invalid of [
      { name: '   ' },
      { endDate: '2027-01-01' },
      { startDate: null },
      { driveFolderUrl: 'https://example.test/' },
    ]) {
      expect(newsroomAction.safeParse({ action: 'saveEvent', ...input, ...invalid }).success).toBe(
        false,
      );
    }
    const { id } = await act(owner, 'saveEvent', input);
    const ticket = await act(owner, 'saveTicket', {
      ...row,
      projectId,
      eventId: id,
      tags: ['legacy'],
    });
    await act(owner, 'saveTicket', { ...row, id: ticket.id, projectId });
    expect((await newsroomSnapshot(db, staff)).tickets[0]).toMatchObject({
      eventId: id,
      tags: ['legacy'],
    });
    sqlite.prepare("UPDATE newsroom_tickets SET stage='published' WHERE id=?").run(ticket.id ?? 0);
    expect((await newsroomSnapshot(db, staff)).projectEvents).toEqual([
      { ...input, id, ticketCount: 1, publishedCount: 1, driveFolderUrl: null },
    ]);
    await act(owner, 'saveEvent', { ...input, id, previous: event, completed: true });
    await act(owner, 'saveTicket', { ...row, projectId, eventId: id });
    expect((await newsroomSnapshot(db, staff)).projectEvents?.[0]).toMatchObject({
      id,
      ticketCount: 2,
      publishedCount: 1,
      completed: true,
    });
  });
  it('rejects event links across projects on edits, plan tabs, rows, standalone and bulk tickets', async () => {
    const { db } = fixture;
    const project = (await newsroomSnapshot(db, owner)).projects[0];
    const other = await act(owner, 'saveProject', {
      ...project,
      id: undefined,
      name: 'Other',
      prefix: 'OTH',
    });
    const { id: eventId } = await act(owner, 'saveEvent', { ...event, projectId: other.id });
    const { id } = await act(owner, 'saveTicket', { ...row, projectId });
    const planned = { ...row, rowId: '1', eventId };
    const tab = { id: 'main', name: 'Main', eventIds: [eventId] };
    for (const request of [
      () => act(owner, 'saveEvent', { ...event, previous: event, id: eventId, projectId }),
      () => act(owner, 'saveTicket', { ...row, projectId, eventId }),
      () => act(owner, 'saveTicket', { ...row, projectId, eventId, id }),
      () => act(owner, 'assignTicketEvent', { id, eventId, revision: 1 }),
      () => act(owner, 'savePlan', { ...draft, projectId, document: { rows: [planned] } }),
      () => act(owner, 'savePlan', { ...draft, projectId, document: { rows: [], tabs: [tab] } }),
    ])
      await expect(request()).rejects.toThrow(/event/i);
    const own = await act(owner, 'saveEvent', { ...event, projectId });
    const document = {
      rows: [{ ...planned, eventId: own.id }],
      tabs: [{ ...tab, eventIds: [own.id] }],
    };
    const plan = await act(owner, 'savePlan', { ...draft, projectId, document });
    const batch = { projectId, planId: plan.id, version: plan.version };
    await expect(act(owner, 'createTickets', { ...batch, rows: [planned] })).rejects.toThrow(
      /event/i,
    );
    const result = await act(owner, 'createTickets', {
      ...batch,
      rows: [{ ...planned, eventId: undefined }],
    });
    expect((await planHistory(db, plan.id ?? 0, owner))[0].document).toEqual(document);
    expect(await getNewsroomTicket(db, result.ids?.[0] ?? 0)).toMatchObject({ eventId: own.id });
  });
  it('requires previous values only when editing and checks every field, including null dates', async () => {
    const { db, sqlite } = fixture;
    const original = { ...event, startDate: null, endDate: null };
    const input = { ...original, projectId, action: 'saveEvent' };
    expect(newsroomAction.safeParse({ ...input, previous: original }).success).toBe(false);
    const { id } = await act(owner, 'saveEvent', input);
    expect(newsroomAction.safeParse({ ...input, id }).success).toBe(false);
    expect(
      newsroomAction.safeParse({ ...input, id, previous: { name: original.name } }).success,
    ).toBe(false);
    for (const stale of [
      { name: 'Old' },
      { description: 'Old' },
      { completed: true },
      { startDate: event.startDate },
    ]) {
      await expect(
        act(owner, 'saveEvent', {
          ...input,
          id,
          previous: { ...original, ...stale },
          name: 'Stale',
        }),
      ).rejects.toMatchObject({ status: 409 });
    }
    await act(owner, 'saveEvent', { ...event, id, projectId, previous: original });
    await expect(
      act(owner, 'saveEvent', { ...input, id, previous: { ...event, endDate: null } }),
    ).rejects.toMatchObject({ status: 409 });
    expect((await newsroomSnapshot(db, owner)).projectEvents?.[0]).toMatchObject(event);
    expect(
      sqlite.prepare("SELECT id FROM activity_log WHERE action='saveEvent'").all(),
    ).toHaveLength(2);
  });
  it('rejects a write that becomes stale immediately before the event edit batch, without logging it', async () => {
    const { db, sqlite } = fixture;
    const { id } = await act(owner, 'saveEvent', { ...event, projectId });
    const execute = sqlite.exec.bind(sqlite);
    vi.spyOn(sqlite, 'exec').mockImplementationOnce((statement) => {
      expect(statement).toBe('BEGIN');
      execute("UPDATE newsroom_project_events SET name='Concurrent edit'");
      execute(statement);
    });
    await expect(
      act(owner, 'saveEvent', { ...event, id, projectId, previous: event, completed: true }),
    ).rejects.toMatchObject({ status: 409 });
    expect((await newsroomSnapshot(db, owner)).projectEvents?.[0]).toMatchObject({
      name: 'Concurrent edit',
      completed: false,
    });
    expect(
      sqlite.prepare("SELECT id FROM activity_log WHERE action='saveEvent'").all(),
    ).toHaveLength(1);
  });
  it('protects event folder links and keeps existing ticket folders on reassignment', async () => {
    const { db } = fixture;
    const { id } = await act(owner, 'saveEvent', { ...event, projectId });
    const { id: ticketId } = await act(owner, 'saveTicket', { ...row, projectId, eventId: id });
    if (!id || !ticketId) throw new Error('Missing saved event or ticket.');
    const url = 'https://drive.google.com/drive/folders/event';
    await expect(setEventDriveFolder(db, staff, projectId, id, url)).rejects.toMatchObject({
      status: 403,
    });
    await setEventDriveFolder(db, staff, projectId, id, url, ticketId);
    await setEventDriveFolder(db, owner, projectId, id, url);
    await expect(setEventDriveFolder(db, owner, projectId, id, `${url}2`)).rejects.toMatchObject({
      status: 409,
    });
    expect((await newsroomSnapshot(db, staff)).projectEvents?.[0].driveFolderUrl).toBeNull();
    expect((await newsroomSnapshot(db, owner)).projectEvents?.[0].driveFolderUrl).toBe(url);
    await setDriveFolder(db, owner, ticketId, `${url}ticket`);
    await act(owner, 'saveTicket', { ...row, projectId, id: ticketId, eventId: null });
    expect(await getNewsroomTicket(db, ticketId)).toMatchObject({
      eventId: null,
      driveFolderUrl: `${url}ticket`,
    });
    await expect(setEventDriveFolder(db, staff, projectId, id, url, ticketId)).rejects.toThrow();
  });
});
