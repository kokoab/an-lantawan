import { describe, expect, it } from 'vitest';
import {
  type FieldRow,
  fieldAssignees,
  fieldError,
  fieldText,
  type ProjectField,
  projectFields,
} from './newsroom-fields';

const empty: FieldRow = { title: '', type: '', assignees: [] };
const fields = projectFields({}, ['Sports', 'Culture']);
describe('Shared ticket and plan fields', () => {
  it('requires only a title by default and separates the output from the website section', () => {
    expect(fields.filter((f) => fieldError(f, empty)).map((f) => f.id)).toEqual(['title']);
    expect(fields.filter((f) => !f.hidden).map((f) => f.id)).toEqual([
      'title',
      'date',
      'output',
      'correspondent',
      'creatives',
      'status',
    ]);
    expect(fields.find((f) => f.id === 'section')?.options).toEqual(['Sports', 'Culture']);
    expect(fields.find((f) => f.id === 'output')?.options).toContain('MOJO');
    expect(fields.every((f) => !fieldError(f, { ...empty, title: 'One story' }))).toBe(true);
  });
  it('keeps legacy roles and two simultaneous assignments in separate people columns', () => {
    const row = {
      ...empty,
      assignees: [
        { personId: 1, duty: 'Write' },
        { personId: 1, duty: 'Layout' },
        { personId: 2, duty: 'custom-extra' },
      ],
    };
    expect(fieldAssignees(fields[3], row)).toEqual([row.assignees[0]]);
    expect(fieldAssignees(fields[4], row)).toEqual([row.assignees[1]]);
    expect(fieldAssignees({ ...fields[4], id: 'custom-extra' }, row)).toEqual([row.assignees[2]]);
  });
  it('preserves values across header renames and handles zero, false, and rich text', () => {
    const custom: ProjectField = { id: 'custom-a', kind: 'number', name: 'Pages', required: true };
    const value = (v: number | string | boolean) => ({ ...empty, values: { [custom.id]: v } });
    expect(fieldError(custom, value(0))).toBe('');
    expect(fieldError({ ...custom, kind: 'checkbox' }, value(false))).toBe('');
    expect(fieldText({ ...custom, name: 'Page count' }, value(3), [])).toBe('3');
    const rich = { ...custom, kind: 'rich' as const };
    expect(fieldError(rich, value('{"type":"doc","content":[{"type":"paragraph"}]}'))).toBeTruthy();
    expect(
      fieldText(
        rich,
        value(
          '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Reference"}]}]}',
        ),
        [],
      ),
    ).toBe('Reference');
  });
  it('rejects an end before the first day, and a range without a start', () => {
    const row = { ...empty, eventEnd: '2027-01-04' };
    expect(fieldError(fields[1], row)).toBeTruthy();
    expect(fieldError(fields[1], { ...row, eventDate: '2027-01-05' })).toBeTruthy();
    expect(fieldError(fields[1], { ...row, eventDate: '2027-01-02' })).toBe('');
  });
});
