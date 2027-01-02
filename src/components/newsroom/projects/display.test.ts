import { describe, expect, it } from 'vitest';
import type { Ticket } from '../../../core/newsroom';
import {
  calendarDays,
  checkLabel,
  defaultFilters,
  filterTickets,
  postingLabel,
  workload,
} from './display';

const today = '2027-01-01';
const one = {
  id: 1,
  projectId: 1,
  key: 'AL-1',
  title: 'Library hours',
  type: 'Advisory',
  stage: 'review',
  backlog: false,
  assignees: [
    { personId: 1, duty: 'Photos' },
    { personId: 1, duty: 'Copy' },
    { personId: 2, duty: 'Graphics' },
  ],
  version: 2,
  checks: [{ personId: 1, version: 1, at: '2026-12-31T16:00:00Z' }],
  postAt: '2026-12-31T16:00:00Z',
  files: [],
  facebookUrls: [],
  channels: [],
  requirements: '',
  location: '',
  reviewerIds: [],
  websiteUrl: null,
  coverageAt: null,
  updatedAt: '2027-01-01T00:00:00Z',
} satisfies Ticket;
const two = {
  ...one,
  id: 2,
  key: 'AL-2',
  title: 'Hours',
  postAt: '2027-01-02T16:00:00Z',
  assignees: [],
};
const tickets: Ticket[] = [
  one,
  two,
  { ...two, id: 3, backlog: true, postAt: null },
  { ...two, id: 4, stage: 'published' },
  { ...two, id: 5, stage: 'published', facebookUrls: ['https://facebook.com/example'] },
];
describe('Project displays', () => {
  it('keeps backlog out of board and matches ticket key or title, stage, assignee and date together', () => {
    expect(
      filterTickets(
        tickets,
        { ...defaultFilters, query: 'al-1', person: 2, stage: 'review', date: today },
        today,
      ),
    ).toEqual([one]);
    expect(filterTickets(tickets, { ...defaultFilters, query: 'hours' }, today)).toHaveLength(4);
    expect(filterTickets(tickets, { ...defaultFilters, backlog: true }, today)).toEqual([
      tickets[2],
    ]);
    expect(filterTickets(tickets, { ...defaultFilters, missingLink: true }, today)).toEqual([
      tickets[3],
    ]);
  });
  it('counts one ticket once per person, even with two duties, excluding backlog and published', () => {
    expect([...workload([one, tickets[2], { ...one, stage: 'published' }])]).toEqual([
      [1, 1],
      [2, 1],
    ]);
  });
  it('limits the summary workload to today and tomorrow in Manila', () => {
    expect(
      filterTickets(tickets, { ...defaultFilters, date: 'nextTwo', open: true }, today),
    ).toEqual([one]);
    expect(postingLabel(one.postAt, today)).toBe('Today, 12:00 AM');
    expect(postingLabel('2027-01-01T16:00:00Z', today)).toBe('Tomorrow, 12:00 AM');
    expect(postingLabel(null, today)).toBe('Unscheduled');
  });
  it('only shows checks for the current version', () => {
    expect(checkLabel(one, new Map())).toBe('No checks on version 2');
    expect(checkLabel({ ...one, version: 1 }, new Map([[1, { id: 1, name: 'Test Author' }]]))).toBe(
      'Test checked version 1',
    );
  });
  it('pads full Sunday to Saturday weeks and includes leap day across timezones', () => {
    const days = calendarDays('2028-02');
    expect(days[0]).toBe('2028-01-30');
    expect(days.at(-1)).toBe('2028-03-04');
    expect(days).toContain('2028-02-29');
    expect(days).toHaveLength(35);
    expect(calendarDays('2027-01')[0]).toBe('2026-12-27');
  });
});

it('filters by event range, output, shared event and undated tickets independently', () => {
  const dated = {
    ...one,
    eventDate: '2027-02-03',
    eventEnd: '2027-02-06',
    eventId: 19,
    output: 'WATCH',
  };
  const undated = { ...two, postAt: null };
  const all = [dated, undated];
  expect(
    filterTickets(
      all,
      { ...defaultFilters, date: '2027-02-04', eventId: 19, output: 'WATCH' },
      today,
    ),
  ).toEqual([dated]);
  const event = { id: 19, name: 'Dance Dayo', projectId: 1 };
  expect(filterTickets(all, { ...defaultFilters, query: 'dayo' }, today, [event])).toEqual([dated]);
  expect(
    filterTickets(all, { ...defaultFilters, query: 'dayo' }, today, [{ ...event, projectId: 2 }]),
  ).toEqual([]);
  expect(filterTickets(all, { ...defaultFilters, eventId: -1 }, today)).toEqual([undated]);
  expect(filterTickets(all, { ...defaultFilters, eventId: 20 }, today)).toEqual([]);
  expect(filterTickets(all, { ...defaultFilters, date: 'unscheduled' }, today)).toEqual([undated]);
  expect(filterTickets(all, { ...defaultFilters, date: today }, today)).toEqual([]);
});
