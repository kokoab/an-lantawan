import { describe, expect, it } from 'vitest';
import {
  ARCHIVE_ROWS,
  archiveRecord,
  archiveSearch,
  hasEventReport,
  historicalTribus,
  overallMedals,
  publishedStandings,
  reportedPlaces,
} from './archive';

describe('URUGYAS historical record', () => {
  it('preserves the SSC gold-first order and totals, independently of event reports', () => {
    const tally = publishedStandings(historicalTribus([]));
    expect(tally.map((r) => [r.tribu.name, r.rank, r.gold, r.silver, r.bronze, r.total])).toEqual([
      ['Lakapati', 1, 45, 47, 13, 105],
      ['Dayea', 2, 41, 46, 28, 115],
      ['Mapulon', 3, 37, 15, 61, 113],
      ['Idiyanale', 4, 27, 42, 44, 113],
    ]);
    expect(overallMedals(tally)).toEqual({ gold: 150, silver: 150, bronze: 146, total: 446 });
  });
  it('keeps podium gaps visible and requires evidence before linking to results', () => {
    const [men, women] = archiveSearch(ARCHIVE_ROWS, 'basketball');
    expect(reportedPlaces(men)).toEqual(['', '', 'Idiyanale', 'Dayea']);
    expect(reportedPlaces(women)).toEqual(['Idiyanale', '', '']);
    const [badminton] = archiveSearch(ARCHIVE_ROWS, 'badminton');
    expect(reportedPlaces(badminton)).toEqual([]);
    expect(hasEventReport(badminton)).toBe(true);
    const [announcement] = archiveSearch(ARCHIVE_ROWS, 'patintero');
    expect(hasEventReport({ ...announcement, inference: 'An unverified projection' })).toBe(false);
    expect(hasEventReport({ ...announcement, report: 'A confirmed update' })).toBe(true);
    const corrected = { ...men, report: '', places: ['', '', '', ''] };
    expect(hasEventReport(corrected)).toBe(false);
    expect(archiveSearch([corrected], '', 'Lakapati')).toHaveLength(0);
  });
  it('keeps individual awards and conflicting reports separate from absolute rankings', () => {
    const conflict = archiveSearch(ARCHIVE_ROWS, 'badminton', 'Dayea').find((r) => r.id === 23);
    expect(conflict?.report).toContain('Idiyanale');
    expect(conflict?.places.some(Boolean)).toBe(false);
    expect(
      archiveSearch(ARCHIVE_ROWS, 'badminton', 'Dayea')
        .find((r) => r.id === 32)
        ?.places.some(Boolean),
    ).toBe(false);
    expect(archiveSearch(ARCHIVE_ROWS, 'table tennis', 'Dayea')).toHaveLength(4);
    expect(
      archiveSearch(ARCHIVE_ROWS, 'pickleball', 'Dayea').map((r) => r.places.indexOf('Dayea')),
    ).toEqual([1, 0, 1]);
  });
  it('keeps projected outcomes separate from reported matchups', () => {
    const [hok] = archiveSearch(ARCHIVE_ROWS, 'HOK');
    expect(hok.report).toContain('double-elimination playoff');
    expect(hok.format).toBe('Double round robin');
    const [futsal] = archiveSearch(ARCHIVE_ROWS, 'futsal');
    expect(futsal.places).toEqual(['Idiyanale', 'Mapulon', 'Lakapati', '']);
    expect(futsal.inference).toContain('Dayea');
    const [volleyball] = archiveSearch(ARCHIVE_ROWS, 'volleyball', 'Mapulon');
    expect(volleyball.report).toContain('3–2');
    expect(volleyball.places).toEqual(['', 'Idiyanale', '', '']);
    expect(volleyball.inference).toContain('Dayea');
  });
  it('has stable links and a source for every result, without inventing winners', () => {
    expect(new Set(ARCHIVE_ROWS.map((r) => r.id)).size).toBe(ARCHIVE_ROWS.length);
    for (const row of ARCHIVE_ROWS) expect(archiveRecord.safeParse(row).success).toBe(true);
    expect(archiveSearch(ARCHIVE_ROWS, 'basketball', 'Lakapati')[0].places).toEqual([
      '',
      '',
      'Idiyanale',
      'Dayea',
    ]);
    expect(archiveSearch(ARCHIVE_ROWS, 'CODM')[0].places).toEqual([
      'Idiyanale 1',
      'Idiyanale 2',
      'Lakapati 2',
      '',
    ]);
    expect(archiveSearch(ARCHIVE_ROWS, 'CODM')[0].sources.map((s) => s.url)).toContain(
      'https://www.facebook.com/lnuapss/posts/pfbid02zbYKz15CpgKqwBM2zth74Sr3gGpba6aBP9kTdHQgkPuNNfNkRzzLJxrnEcEA9XhLl',
    );
    expect(archiveSearch(ARCHIVE_ROWS, 'banner')[0].places).toEqual([
      'Dayea',
      'Lakapati',
      'Mapulon',
      'Idiyanale',
    ]);
    expect(archiveSearch(ARCHIVE_ROWS, 'Jive', 'Dayea')).toHaveLength(1);
    expect(archiveSearch(ARCHIVE_ROWS, 'lalaparuza')[0].places.slice(0, 2)).toEqual([
      'Dayea',
      'Dayea',
    ]);
    expect(archiveSearch(ARCHIVE_ROWS, 'Laro ng Lahi', 'Idiyanale').map((r) => r.category)).toEqual(
      ['Labay Tao'],
    );
    expect(archiveSearch(ARCHIVE_ROWS, 'badminton mixed doubles')).toHaveLength(1);
    expect(archiveSearch(ARCHIVE_ROWS, 'chess')).toHaveLength(3);
    expect(archiveSearch(ARCHIVE_ROWS, 'volleyball').map((r) => r.places[1])).toEqual([
      'Idiyanale',
      'Idiyanale',
    ]);
    expect(
      archiveRecord.safeParse({
        ...ARCHIVE_ROWS[0],
        sources: [{ label: 'Invalid', url: 'javascript:alert(1)' }],
      }).success,
    ).toBe(false);
  });
});
