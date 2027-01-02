import { describe, expect, it } from 'vitest';
import { canMoveTicket, canOpenAdmin, newsroomAction } from './newsroom-rules';

describe('newsroom authority', () => {
  it('defaults to denial even with access to the workspace', () => {
    for (const path of [
      '/admin/activity',
      '/admin/editors',
      '/admin/sumat/1',
      '/admin/stories',
      '/api/admin/media/42',
      '/admin/something-new',
    ])
      expect(canOpenAdmin(path, 'GET', [])).toBe(false);
    expect(canOpenAdmin('/admin', 'GET', [])).toBe(true);
    expect(canOpenAdmin('/api/admin/newsroom', 'POST', [])).toBe(true);
    expect(canOpenAdmin('/api/admin/stories/1/publish', 'POST', ['stories'])).toBe(false);
    expect(canOpenAdmin('/api/admin/stories/1/publish', 'POST', ['stories', 'publish'])).toBe(true);
    expect(canOpenAdmin('/admin/stories/1/versions', 'POST', ['stories'])).toBe(false);
  });
  it('allows assignees to submit, reserves ready for workflow and published for explicit confirmation', () => {
    expect(canMoveTicket([], true, 'todo', 'review')).toBe(true);
    expect(canMoveTicket([], false, 'todo', 'review')).toBe(false);
    expect(canMoveTicket(['tickets'], false, 'review', 'ready')).toBe(false);
    expect(canMoveTicket(['workflow'], false, 'review', 'ready')).toBe(true);
    expect(canMoveTicket(['publish', 'workflow'], false, 'ready', 'published')).toBe(false);
  });
  it('rejects unsafe URLs, malformed plan months and privilege injection', () => {
    for (const request of [
      { action: 'addFile', id: 2, url: 'javascript:bad', kind: 'link', name: 'link' },
      { action: 'linkFacebook', id: 1, url: 'https://facebook.com.example.com/post' },
      {
        action: 'savePlan',
        projectId: 1,
        title: 'Plan',
        month: '2027-13',
        document: { rows: [] },
        version: 0,
      },
      { action: 'saveRole', name: 'Manager', permissions: ['roles'] },
      { action: 'checkTicket', id: 1, checked: true, version: 1, personId: 2 },
    ])
      expect(newsroomAction.safeParse(request).success).toBe(false);
  });
});

describe('planning inputs', () => {
  it('rejects invalid ranges, duplicate or substituted field keys, unsafe custom values and dangling tabs', () => {
    const fresh = { action: 'saveTicket', projectId: 1, title: 'Coverage' };
    expect(newsroomAction.safeParse(fresh).success).toBe(true);
    const bulk = {
      action: 'createTickets',
      projectId: 1,
      planId: 1,
      version: 1,
      rows: [{ rowId: 'one', title: 'Only title' }],
    };
    expect(newsroomAction.parse(bulk)).toMatchObject({
      rows: [{ type: '', stage: 'todo', assignees: [], postAt: null }],
    });
    expect(newsroomAction.safeParse({ ...fresh, id: 1, revision: 1 }).success).toBe(false);
    const fields = [
      { id: 'title', name: 'Title', kind: 'title' },
      { id: 'status', name: 'Status', kind: 'status' },
    ];
    const saveFields = { action: 'saveFields', projectId: 1, fields };
    expect(newsroomAction.safeParse(saveFields).success).toBe(true);
    for (const bad of [
      { ...fresh, eventDate: '2027-02-29' },
      { ...fresh, eventEnd: '2027-03-01' },
      { ...fresh, eventDate: '2027-03-02', eventEnd: '2027-03-01' },
      { ...fresh, values: { constructor: 'x' } },
      { ...fresh, values: { injection: { a: 'b' } } },
      { ...saveFields, fields: [...fields, fields[0]] },
      { ...saveFields, fields: [...fields, { id: 'date', kind: 'text', name: 'Date' }] },
      { ...saveFields, fields: [fields[0]] },
      {
        action: 'rescheduleTicket',
        id: 1,
        revision: 1,
        eventDate: '2027-01-01',
        postAt: '2027-01-01T09:00:00.000Z',
      },
      {
        action: 'savePlan',
        projectId: 1,
        month: '2027-01',
        version: 0,
        title: 'A',
        document: {
          rows: [{ rowId: '1', tabId: 'missing' }],
          tabs: [{ id: 'tab', name: 'A', hidden: [] }],
        },
      },
    ])
      expect(newsroomAction.safeParse(bad).success).toBe(false);
  });
});
