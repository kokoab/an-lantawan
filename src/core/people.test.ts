import { describe, expect, it } from 'vitest';
import { boardOrder, boardYear, initials, isYearStart, positionRank, schoolYearOf } from './people';

describe('initials', () => {
  it('matches the admin frames', () => {
    expect(initials('Francis Angelo Batiancela')).toBe('FA');
    expect(initials('Mark Villanueva')).toBe('MV');
    expect(initials('Juan dela Cruz')).toBe('JC');
    expect(initials('Chyska L. Rojas')).toBe('CR');
  });

  it('copes with one word and empty names', () => {
    expect(initials('Photo')).toBe('P');
    expect(initials('  ')).toBe('?');
    expect(initials('Ñino Álvarez')).toBe('ÑÁ');
  });
});

describe('school years', () => {
  it('turn over in August, by the Philippine calendar', () => {
    expect(schoolYearOf(new Date('2026-07-31T15:00:00Z'))).toBe('2025–2026');
    expect(schoolYearOf(new Date('2026-07-31T16:30:00Z'))).toBe('2026–2027');
    expect(schoolYearOf(new Date('2027-03-12T00:00:00Z'))).toBe('2026–2027');
  });

  it('show the new-year checklist from June to September', () => {
    expect(isYearStart(new Date('2026-06-01T00:00:00Z'))).toBe(true);
    expect(isYearStart(new Date('2026-09-30T00:00:00Z'))).toBe(true);
    expect(isYearStart(new Date('2026-11-03T00:00:00Z'))).toBe(false);
    expect(isYearStart(new Date('2027-03-12T00:00:00Z'))).toBe(false);
  });
});

describe('positionRank', () => {
  it('puts the top editors in their usual order', () => {
    expect(positionRank('Editor-in-chief')).toBe(1);
    expect(positionRank('Editor in Chief')).toBe(1);
    expect(positionRank('Editor–in–chief')).toBe(1);
    expect(positionRank('Associate editor')).toBe(2);
    expect(positionRank('Managing Editor')).toBe(3);
  });

  it('groups other editors, then directors, then staff', () => {
    expect(positionRank('News editor')).toBe(4);
    expect(positionRank('Creatives and Multimedia Director')).toBe(5);
    expect(positionRank('Sports writer')).toBe(6);
    expect(positionRank('Columnist, Margins')).toBe(6);
  });

  it('always lists advisers last, even ones with “editor” in the title', () => {
    expect(positionRank('Adviser')).toBe(7);
    expect(positionRank('Technical adviser')).toBe(7);
    expect(positionRank('Editorial advisor')).toBe(7);
  });
});

describe('boardOrder', () => {
  it('orders by rank, then name, when editors gave no order', () => {
    const rows = [
      { name: 'Ana', position: 'Adviser' },
      { name: 'Mark', position: 'Sports writer' },
      { name: 'Juan', position: 'Columnist' },
      { name: 'Lea', position: 'Editor-in-chief' },
      { name: 'Bea', position: 'News editor' },
      { name: 'Cy', position: 'Features editor' },
    ];
    expect(boardOrder(rows).map((r) => r.name)).toEqual([
      'Lea',
      'Bea',
      'Cy',
      'Juan',
      'Mark',
      'Ana',
    ]);
  });

  it('follows the order editors gave over the position', () => {
    const rows = [
      { name: 'Online', position: 'Online manager', sort: 6 },
      { name: 'News', position: 'News editor', sort: 5 },
      { name: 'Director', position: 'Creative and multimedia director', sort: 4 },
      { name: 'Circulation', position: 'Circulation manager', sort: 3 },
      { name: 'Associate', position: 'Associate editor', sort: 2 },
      { name: 'Chief', position: 'Editor-in-chief', sort: 1 },
    ];
    expect(boardOrder(rows).map((r) => r.name)).toEqual([
      'Chief',
      'Associate',
      'Circulation',
      'Director',
      'News',
      'Online',
    ]);
  });

  it('keeps the given order between people with the same position', () => {
    const rows = [
      { name: 'Ana Cruz', position: 'News editor', sort: 8 },
      { name: 'Zed Villa', position: 'News editor', sort: 7 },
    ];
    expect(boardOrder(rows).map((r) => r.name)).toEqual(['Zed Villa', 'Ana Cruz']);
  });

  it('lists people without an order after those with one, by position', () => {
    const rows = [
      { name: 'Adviser', position: 'Adviser' },
      { name: 'Writer', position: 'Sports writer', sort: 0 },
      { name: 'Chief', position: 'Editor-in-chief' },
      { name: 'Ordered', position: 'Online manager', sort: 1 },
    ];
    expect(boardOrder(rows).map((r) => r.name)).toEqual(['Ordered', 'Chief', 'Writer', 'Adviser']);
  });

  it('leaves the input alone', () => {
    const rows = [
      { name: 'B', position: 'Adviser' },
      { name: 'A', position: 'Editor-in-chief' },
    ];
    boardOrder(rows);
    expect(rows[0].name).toBe('B');
  });
});

describe('boardYear', () => {
  const years = ['2027–2028', '2026–2027', '2025–2026', '2024–2025'];

  it('shows the current school year, and lists the earlier ones', () => {
    expect(boardYear(years, '2026–2027', null)).toEqual({
      year: '2026–2027',
      others: ['2025–2026', '2024–2025'],
    });
  });

  it('keeps next year’s board hidden until its school year starts', () => {
    expect(boardYear(years, '2026–2027', '2027–2028').year).toBe('2026–2027');
  });

  it('falls back to the last board when this year’s isn’t added yet', () => {
    expect(boardYear(['2025–2026', '2024–2025'], '2026–2027', null)).toEqual({
      year: '2025–2026',
      others: ['2024–2025'],
    });
  });

  it('shows an earlier board when asked, listing the others', () => {
    expect(boardYear(years, '2026–2027', '2024–2025')).toEqual({
      year: '2024–2025',
      others: ['2026–2027', '2025–2026'],
    });
  });

  it('ignores a year with no board', () => {
    expect(boardYear(years, '2026–2027', '1999–2000').year).toBe('2026–2027');
  });

  it('has nothing to show without a board', () => {
    expect(boardYear([], '2026–2027', null)).toEqual({ year: null, others: [] });
    expect(boardYear(['2027–2028'], '2026–2027', null)).toEqual({ year: null, others: [] });
  });
});
