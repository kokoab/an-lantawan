import { describe, expect, it } from 'vitest';
import type { Project, Ticket, WorkspaceData } from '../../../core/newsroom';
import { newsroomAction } from '../../../core/newsroom-rules';
import {
  defaults,
  driveDefaults,
  editorValues,
  extraAssignments,
  initialStage,
  newTicketRow,
} from './editorial';

const project: Project = {
  id: 1,
  name: 'Daily AL',
  prefix: 'AL',
  year: '2026–27',
  logo: 'torch',
  archived: false,
  defaultTime: '18:00',
  memberIds: [],
  reviewerIds: [8, 3],
  columns: [],
};
describe('ticket creation', () => {
  it('needs only a title in the current project, without inventing a date or section', () => {
    const row = newTicketRow(project, {});
    expect(row).toMatchObject({
      type: '',
      assignees: [],
      eventDate: null,
      eventEnd: null,
      output: '',
      eventId: null,
    });
    const checked = newsroomAction.parse({
      action: 'saveTicket',
      ...row,
      title: 'World AIDS Day',
      projectId: 1,
    });
    expect(checked).toMatchObject({ stage: 'todo', postAt: null, location: '' });
  });
  it('applies calendar and assignee lane context only to enabled fields', () => {
    const target = { eventDate: '2027-01-02' };
    expect(newTicketRow(project, target, 2)).toMatchObject({
      eventDate: '2027-01-02',
      assignees: [{ personId: 2, duty: 'correspondent' }],
    });
    const custom = {
      ...project,
      fields: [{ id: 'custom-a', name: 'Copy', kind: 'people' as const }],
    };
    expect(newTicketRow(custom, target, 2)).toMatchObject({
      eventDate: null,
      assignees: [{ personId: 2, duty: 'custom-a' }],
    });
    expect(newTicketRow(custom, target, -1).assignees).toEqual([]);
    expect(newTicketRow({ ...project, fields: [] }, target, 2).assignees).toEqual([]);
  });
  it('links the event only in its own project', () => {
    const target = { projectId: 1, eventId: 10 };
    expect(newTicketRow(project, target).eventId).toBe(10);
    expect(newTicketRow({ ...project, id: 2 }, target).eventId).toBeNull();
    expect(newTicketRow(undefined, target).eventId).toBeNull();
  });
  it('uses reviewer and Drive defaults, with a folder for Google Docs', () => {
    const data = {
      people: [
        { roleId: 3, id: 3 },
        { roleId: 3, id: 4 },
      ],
    } as WorkspaceData;
    expect(defaults(project, data)).toEqual([8, 3, 4]);
    expect(driveDefaults(project)).toEqual({ folder: true, document: false });
    expect(driveDefaults({ ...project, defaultFolder: false })).toEqual({
      folder: false,
      document: false,
    });
    expect(driveDefaults({ ...project, defaultFolder: false, defaultDocument: true })).toEqual({
      folder: true,
      document: true,
    });
  });
  it('never creates directly in Published and guards the Ready column', () => {
    const data = { permissions: ['tickets'] } as WorkspaceData;
    expect(initialStage({ stage: 'published' }, data)).toBe('todo');
    expect(initialStage({ stage: 'ready' }, data)).toBe('todo');
    expect(
      initialStage({ stage: 'ready' }, { ...data, permissions: ['tickets', 'workflow'] }),
    ).toBe('ready');
  });
  it('keeps roles, custom fields, the event and legacy dates on edits and publication links', () => {
    const saved = {
      postAt: '2027-01-01T09:45:00.000Z',
      eventDate: '2027-01-02',
      eventEnd: '2027-01-04',
      output: 'WATCH',
      eventId: 10,
      values: { 'custom-link': 'https://example.com' },
      assignees: [
        { personId: 1, duty: 'creatives' },
        { personId: 1, duty: 'correspondent' },
        { personId: 2, duty: 'custom-old' },
      ],
      reviewerIds: [3],
    };
    const ticket: Ticket = {
      ...saved,
      id: 42,
      projectId: 1,
      key: 'AL-42',
      title: 'Dance Dayo',
      type: '',
      requirements: '',
      stage: 'review',
      backlog: false,
      coverageAt: null,
      location: '',
      version: 2,
      checks: [],
      files: [],
      channels: [],
      facebookUrls: [],
      websiteUrl: null,
      updatedAt: '2027-01-01T06:00:00.000Z',
    };
    const edit = editorValues(ticket);
    expect(edit).toMatchObject(saved);
    expect(extraAssignments(project, edit.assignees)).toEqual([
      { personId: 2, duty: 'custom-old' },
    ]);
    edit.eventId = null;
    edit.assignees.pop();
    expect(saved.eventId).toBe(10);
    expect(saved.assignees).toHaveLength(3);
  });
});
