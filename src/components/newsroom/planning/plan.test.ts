import { describe, expect, it } from 'vitest';
import { projectFields } from '../../../core/newsroom-fields';
import { newsroomAction } from '../../../core/newsroom-rules';
import { getTicketTypes } from '../ticketTypes';
import { DraftImages, imageRefs } from './draftImages';
import {
  clearPlanEvent,
  duplicateRow,
  duplicateTab,
  groupRows,
  includeEvent,
  newRow,
  newTab,
  planFieldText,
  planMonths,
  readPlan,
  ticketFields,
  toggleColumn,
  validateSelection,
  visible,
} from './plan';

describe('Monthly plan rows', () => {
  it('allows incomplete drafts but blocks invalid tickets and duplicate or unsafe links', () => {
    const row = { ...newRow(), title: 'Idea' };
    expect(readPlan({ rows: [row] }).rows).toHaveLength(1);
    expect(validateSelection([row], projectFields({}))).toBe('');
    expect(validateSelection([newRow()])).toMatch(/title/i);
    row.postAt = '2027-01-02T10:00:00Z';
    expect(validateSelection([row, row])).toMatch(/duplicate/i);
    expect(validateSelection([{ ...row, fileUrl: 'javascript:bad' }])).toMatch(/https/i);
    expect(validateSelection([row])).toBe('');
  });
  it('keeps drafts incomplete and validates only chosen rows and project requirements', () => {
    const fields = projectFields({});
    fields.push({ id: 'brief', kind: 'text', name: 'Brief', required: true, hidden: true });
    const row = {
      ...newRow(),
      title: 'Film the show',
      eventDate: '2027-01-02',
      eventEnd: '2027-01-01',
    };
    expect(validateSelection([row], fields)).toMatch(/end date/i);
    row.eventEnd = '2027-01-04';
    expect(validateSelection([row], fields)).toMatch(/brief/i);
    const selected = { ...row, values: { brief: 'Start early' } };
    expect(validateSelection([selected], fields)).toBe('');
    expect(validateSelection([selected, newRow()], fields)).toMatch(/title/i);
    expect(validateSelection(Array.from({ length: 51 }, () => newRow()))).toMatch(/50/);
  });
  it('preserves planned ticket fields and omits plan-only details', () => {
    const row = {
      ...newRow([1], 'News', 'theme'),
      title: 'Film the show',
      eventDate: '2027-01-02',
      eventEnd: '2027-01-05',
      tags: ['Dance Dayo'],
      output: 'WATCH',
      values: { length: 40, links: ['A', 'B'], approved: false },
      assignees: [{ personId: 1, duty: 'creatives' }],
    };
    const fields = ticketFields(row);
    expect(fields).toMatchObject({
      rowId: row.rowId,
      stage: 'todo',
      type: 'News',
      values: row.values,
      assignees: row.assignees,
      output: 'WATCH',
      tags: row.tags,
      eventDate: row.eventDate,
      eventEnd: row.eventEnd,
    });
    for (const key of ['tabId', 'fileUrl', 'fileName', 'createFolder', 'createDocument'])
      expect(fields).not.toHaveProperty(key);
  });
  it('keeps local image references editable and excludes pending images from independent copies', async () => {
    const row = newRow();
    const images = new DraftImages('test');
    const drafts = await images.forRow(row);
    const file = new File(['abc'], 'local.png', { type: 'image/png' });
    const [node] = drafts.insert([file], 0);
    row.requirementsRich = JSON.stringify({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Photo brief' }, node] }],
    });
    expect(imageRefs(row)).toEqual([node.attrs.ref]);
    expect((await images.forRow(row)).drafts.get(node.attrs.ref)?.file).toBe(file);
    const copy = duplicateRow(row, 'copy');
    expect(copy.rowId).not.toBe(row.rowId);
    expect(copy.tabId).toBe('copy');
    expect(copy.requirementsRich).toContain('Photo brief');
    expect(imageRefs(copy)).toEqual([]);
    expect(imageRefs(row)).toHaveLength(1);
  });
  it('displays a legacy posting day in Manila without changing reminders', () => {
    const field = projectFields({}).find((f) => f.id === 'date');
    if (!field) throw Error('Missing date');
    const row = { ...newRow(), postAt: '2027-01-01T18:00:00Z' };
    expect(planFieldText(field, row, [])).toBe('2 Jan 2027');
    expect(ticketFields(row)).not.toHaveProperty('eventDate');
    expect(planFieldText(field, { ...row, eventDate: '2027-01-04' }, [])).toBe('4 Jan 2027');
  });
  it('retains saved coverage, backlog and files when editing a draft', () => {
    const saved = {
      ...newRow(),
      title: 'Idea',
      location: 'Campus',
      coverageAt: '2027-01-02T10:00:00Z',
      backlog: true,
      fileUrl: 'https://example.org',
      fileName: 'Source',
      createFolder: true,
    };
    const [row] = readPlan({ rows: [saved] }).rows;
    expect(row).toEqual(saved);
    expect(validateSelection([row])).toBe('');
    expect(ticketFields(row)).toMatchObject({
      location: saved.location,
      coverageAt: saved.coverageAt,
      backlog: true,
    });
    expect(ticketFields(row)).not.toHaveProperty('fileUrl');
  });
  it('refuses to overwrite a malformed document', () => {
    expect(() => readPlan({ rows: [{ title: 123 }] })).toThrow();
    expect(() => readPlan({ before: { type: 'doc', content: [{ type: 'script' }] } })).toThrow();
  });
});

describe('Plan events', () => {
  it('clears a deleted event across tabs and preserves the other groups and drafts', () => {
    const tabs = [
      { ...newTab('A', 'a'), eventIds: [2, 3], standaloneIndex: 1 },
      { ...newTab('B', 'b'), eventIds: [3, 2], archived: true },
    ];
    const rows = [
      { ...newRow([], '', 'a'), title: 'Keep', eventId: 2 },
      { ...newRow([], '', 'b'), eventId: 3 },
    ];
    clearPlanEvent({ tabs, rows }, 2);
    expect(tabs.map((tab) => tab.eventIds)).toEqual([[3], [3]]);
    expect(tabs[0].standaloneIndex).toBe(0);
    expect(rows[0].eventId).toBeUndefined();
    expect(rows[0].title).toBe('Keep');
    expect(rows[1].eventId).toBe(3);
  });
  it('keeps new empty groups and their IDs in a tab, including copied plans', () => {
    const tab = newTab('Features', 'one');
    expect(tab.table).toBe(false);
    includeEvent(tab, 7);
    includeEvent(tab, 7);
    includeEvent(tab, 12);
    const plan = readPlan({ tabs: [{ ...tab, table: false }], rows: [] });
    expect(plan.tabs[0].table).toBe(true);
    expect(plan.tabs[0].eventIds).toEqual([7, 12]);
    const saved = newsroomAction.parse({
      action: 'savePlan',
      projectId: 2,
      title: 'Films',
      month: '2027-01',
      version: 0,
      document: plan,
    });
    if (saved.action !== 'savePlan') throw Error('Unknown action');
    expect(saved.document.tabs?.[0].eventIds).toEqual([7, 12]);
    const copy = duplicateTab(plan.tabs[0]);
    includeEvent(copy, 20);
    expect(plan.tabs[0].eventIds).toEqual([7, 12]);
    expect(groupRows([], copy.eventIds).map((group) => group.eventId)).toEqual([7, 12, 20]);
  });
  it('groups linked and standalone tickets without changing their saved assignments or order', () => {
    const assigned = { ...newRow(), eventId: 5 };
    const independent = newRow();
    const joined = { ...newRow(), eventId: 6 };
    const rows = [assigned, independent, joined];
    const groups = groupRows(rows, [6, 6, 8]);
    expect(groups.map((g) => [g.eventId, g.offset, g.rows.length])).toEqual([
      [6, 0, 1],
      [8, 1, 0],
      [5, 1, 1],
      [null, 2, 1],
    ]);
    const live = groupRows(
      rows,
      [6, 8],
      new Map([
        [assigned.rowId, null],
        [joined.rowId, 10],
      ]),
    );
    expect(live.map((g) => g.eventId)).toEqual([6, 8, 10, null]);
    expect(live[3].rows).toEqual([assigned, independent]);
    expect(assigned.eventId).toBe(5);
    expect(joined.eventId).toBe(6);
    expect(ticketFields(assigned).eventId).toBe(5);
    expect(duplicateRow(assigned, 'other').eventId).toBe(5);
  });
  it('keeps optional event links when converting a document with legacy references', () => {
    const [row] = readPlan({
      rows: [{ rowId: 'one', fileName: 'Source', fileUrl: 'https://example.org', eventId: 42 }],
    }).rows;
    expect(row).toMatchObject({ fileName: 'Source', fileUrl: 'https://example.org', eventId: 42 });
    expect(ticketFields(row)).toMatchObject({ eventId: 42 });
    expect(ticketFields(row)).not.toHaveProperty('fileUrl');
    expect(() => readPlan({ rows: [{ rowId: 'two', eventId: -1 }] })).toThrow();
  });
});

describe('Monthly tabs', () => {
  it('removes a table from view without losing drafts or event groups on save', () => {
    const tab = { ...newTab('Films', 'films'), table: true, tableHidden: true, eventIds: [7] };
    const row = { ...newRow([], '', tab.id), eventId: 7, title: 'Dance Dayo' };
    const saved = newsroomAction.parse({
      action: 'savePlan',
      title: 'January',
      month: '2027-01',
      version: 0,
      projectId: 1,
      document: { tabs: [tab], rows: [row] },
    });
    if (saved.action !== 'savePlan') throw Error('Unknown action');
    const doc = readPlan(saved.document);
    expect(doc.tabs[0].tableHidden).toBe(true);
    expect(doc.rows).toMatchObject([{ title: 'Dance Dayo', eventId: 7 }]);
    includeEvent(doc.tabs[0], 7);
    expect(doc.tabs[0].tableHidden).toBeFalsy();
    expect(doc.tabs[0].eventIds).toEqual([7]);
  });
  it('starts with a ticket table for Beats and restores existing tabs with no table flag', () => {
    expect(readPlan({}).tabs[0]).toMatchObject({ name: 'Beats', table: true });
    expect(readPlan({ tabs: [{ id: 'music', name: 'Music' }] }).tabs[0].table).toBe(true);
  });
  it('saves notes-only tabs and preserves notes when a table is added or duplicated', () => {
    const tab = newTab('Films', 'films');
    expect(tab.table).toBe(false);
    tab.before = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Documentary shortlist' }] }],
    };
    const save = (table: boolean) => {
      const action = newsroomAction.parse({
        action: 'savePlan',
        title: 'January',
        month: '2027-01',
        version: 0,
        projectId: 1,
        document: { tabs: [{ ...tab, table }], rows: [] },
      });
      if (action.action !== 'savePlan') throw Error('Unknown action');
      return readPlan(action.document).tabs[0];
    };
    for (const hasTable of [false, true]) {
      const stored = save(hasTable);
      expect(stored.table).toBe(hasTable);
      expect(stored.before).toEqual(tab.before);
      const copy = duplicateTab(stored);
      expect(copy.id).not.toBe(stored.id);
      expect(copy.table).toBe(hasTable);
      expect(copy.before).toEqual(tab.before);
      expect(copy.before).not.toBe(stored.before);
    }
  });
  it('does not hide rows or following notes if a stale tab flag is false', () => {
    const tab = newTab('Films', 'films');
    const doc = readPlan({ tabs: [tab], rows: [newRow([], '', tab.id)] });
    expect(doc.tabs[0].table).toBe(true);
    tab.after = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Next meeting' }] }],
    };
    expect(readPlan({ tabs: [tab] }).tabs[0].table).toBe(true);
  });
  it('loads saved notes and partially filled rows from older plans', () => {
    const before = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Legacy' }] }],
    };
    const plan = readPlan({ before, rows: [{ rowId: 'legacy', title: 'Saved idea' }] });
    expect(plan.tabs).toHaveLength(1);
    expect(plan.tabs[0].before).toEqual(before);
    expect(plan.rows[0]).toMatchObject({
      rowId: 'legacy',
      title: 'Saved idea',
      tabId: 'main',
      assignees: [],
      postAt: null,
      stage: 'todo',
      fileName: '',
    });
  });
  it('places rows without a tab in the first saved tab and supplies missing notes', () => {
    const plan = readPlan({
      tabs: [{ id: 'films', name: 'Films', before: { type: 'doc' } }],
      rows: [{ rowId: 'abc' }],
    });
    expect(plan.rows[0].tabId).toBe('films');
    expect(plan.tabs[0].before.content).toEqual([{ type: 'paragraph' }]);
    expect(plan.tabs[0].after).toEqual(plan.tabs[0].before);
  });
  it('persists separate visibility overrides and archived tabs without dropping rows', () => {
    const one = newTab('Films', 'one');
    const two = { ...newTab('Music', 'two'), archived: true };
    const fields = projectFields({});
    const [title, date] = fields;
    const section = fields.find((field) => field.id === 'section');
    if (!section) throw Error('Missing section');
    toggleColumn(one, 'date', false);
    toggleColumn(one, 'section', true);
    toggleColumn(one, 'title', false);
    const plan = readPlan({ tabs: [one, two], rows: [{ tabId: 'two', rowId: 'b', title: '' }] });
    expect(visible(plan.tabs[0], title)).toBe(true);
    expect(visible(plan.tabs[0], date)).toBe(false);
    expect(visible(plan.tabs[0], section)).toBe(true);
    expect(visible(plan.tabs[1], date)).toBe(true);
    expect(visible(plan.tabs[1], section)).toBe(false);
    expect(plan.rows[0].tabId).toBe('two');
    expect(plan.tabs[1].archived).toBe(true);
  });
  it('rejects orphans, repeated IDs and plans with no active tab', () => {
    const tab = newTab('Films', 'one');
    const row = newRow([], '', 'one');
    expect(() => readPlan({ tabs: [tab, tab] })).toThrow();
    expect(() => readPlan({ tabs: [tab], rows: [row, row] })).toThrow();
    expect(() => readPlan({ tabs: [tab], rows: [newRow()] })).toThrow();
    expect(() => readPlan({ tabs: [{ ...tab, archived: true }] })).toThrow();
  });
});

describe('Plan choices', () => {
  it('spans the school year and retains saved months from outside it', () => {
    const months = planMonths('2026–2027', '2027-01', ['2026-06', '2027-01', '2027-01']);
    expect(months).toHaveLength(13);
    expect(months[0]).toEqual({ value: '2026-06', label: 'June 2026' });
    expect(months[1].value).toBe('2026-08');
    expect(months.at(-1)?.value).toBe('2027-07');
  });
  it('uses the Manila school year for a coverage project with a custom year name', () => {
    expect(planMonths('SCUAA', '2027-07', [])[0].value).toBe('2026-08');
    expect(planMonths('SCUAA', '2027-08', [])[0].value).toBe('2027-08');
  });
  it('leaves sections optional and keeps historic types available', () => {
    expect(newRow().type).toBe('');
    const data = { sectionNames: ['Science', 'Culture'] };
    expect(getTicketTypes(undefined, data, 'Essay')).toEqual(['Science', 'Culture', 'Essay']);
    const types = getTicketTypes({ ticketTypes: ['Feature', 'Report'] }, data, 'Feature');
    expect(types).toEqual(['Feature', 'Report']);
    expect(newRow([], types[0]).type).toBe('Feature');
    const draft = { ...newRow(), assignees: [{ personId: 6 }] };
    expect(readPlan({ rows: [draft] }).rows[0].assignees[0].personId).toBe(6);
  });
});
