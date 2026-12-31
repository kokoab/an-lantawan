import { z } from 'zod';
import { filterRows } from './display';

/** A published historical record. Never use these figures as live placements. */
export const URUGYAS = {
  year: 2026,
  name: 'URUGYAS Normalista 2026',
  theme: 'Kaurusa, Kusog, Bisog',
  startsOn: '2026-11-16',
  endsOn: '2026-11-19',
  status: 'final' as const,
};

/** Keep year selection identical in menus, archives and the tournament editor. */
export const ARCHIVES = [URUGYAS];
export const ARCHIVE_YEARS = ARCHIVES.map((a) => a.year);
export const archiveForYear = (year: number) => ARCHIVES.find((a) => a.year === year);
export function latestArchive(year?: number) {
  return ARCHIVES.filter((a) => year === undefined || a.year >= year)
    .sort((a, b) => b.year - a.year)
    .at(0);
}

export const SSC_TALLY =
  'https://www.facebook.com/supremestudentcouncillnu/posts/pfbid02es24C3T7WcPmYYuCVoudmwQdMYNdLnFUMcZEj6DuXwTsbjvFE1aDmn5fYVJJJVdEl';
export const GUIDE = {
  label: 'An Lantawan’s event guide',
  url: 'https://www.facebook.com/AnLantawanLNU/posts/pfbid0mHyMwNmdKhqZUNDGVRoznfXr4etgdc3progYscM75Go75RpiNZBMWSbWK5xegYTzl',
};
const BA_COMM = {
  label: 'BA Comm UNITY results',
  url: 'https://www.facebook.com/media/set/?set=pcb.1569859338507975&type=3',
};
const APSS = {
  label: 'Association of Political Science Students report',
  url: 'https://www.facebook.com/lnuapss/posts/pfbid02zbYKz15CpgKqwBM2zth74Sr3gGpba6aBP9kTdHQgkPuNNfNkRzzLJxrnEcEA9XhLl',
};
const FUTSAL = {
  label: 'APSS mixed futsal report',
  url: 'https://www.facebook.com/lnuapss/posts/pfbid02xg39aK8QoD6xMRQJhRPwG9iorRdB3V7kRw9mapjxkiQ5Q27s87vYugoDYjvZEvmEl',
};
const VOLLEYBALL = {
  label: 'An Lantawan semifinal report',
  url: 'https://www.facebook.com/AnLantawanLNU/posts/pfbid02wKjZYEd6zfiBxk7azJfRumj4kntfkgZMyvqpCVA1uwVQ2QN1ePAkwMrNHevi31RLl',
};
const SEMIFINAL = {
  label: 'APSS semifinal report',
  url: 'https://www.facebook.com/photo/?fbid=1169864632237194&set=a.223826836840983',
};
const HOK = {
  label: 'APSS Honor of Kings report',
  url: 'https://www.facebook.com/lnuapss/posts/pfbid02DLMA8GkigCajpoLHTq62Dx5N32QVFUSaMeosgUNs9C3r6aGvksFK6wcEAwUQtHnRl',
};
const BANNER = {
  label: 'An Lantawan banner raising report',
  url: 'https://www.facebook.com/photo/?fbid=1701173708687346&set=a.434604165344313',
};
const HRC = {
  label: 'Hoteliers and Restaurateurs’ Circle report',
  url: 'https://www.facebook.com/photo/?fbid=1154146183658805&set=pcb.1154150503658373',
};
const EA = {
  label: 'Entrepreneurs’ Association results',
  url: 'https://www.facebook.com/lnuentrepassociation/posts/pfbid0XTH7m17DePUK2C9HZ6C4TYMPh1UQgZy8cD7HwYG2ykTiFTjdLyZ84tKUUNrBhmCpl',
};
const DAY_ONE = {
  label: 'LNU Day 1 report',
  url: 'https://www.lnu.edu.ph/2026/11/17/urugyas-2026-day-1-unleashes-normalistas-kaurusa-kusog-and-bisog/',
};
const TRYOUTS = {
  label: 'SSC announcement',
  url: 'https://www.facebook.com/supremestudentcouncillnu/posts/pfbid02nYbZUAQh6W8gNFbKcNh63Mu2Bxipxdt4ghDagCWmjt3rCUPfqtUU2nCakHF5HjfGl',
};
const DANCESPORT = {
  label: 'An Lantawan dancesport report',
  url: 'https://www.facebook.com/AnLantawanLNU/posts/pfbid02VFB2ppGKPzZxUCC2xpfhVYMfGtsdWbZhFzkexw5vtbjHNvRX1tdqp8qKBnmRoZhyl',
};
const ESPORTS = {
  label: 'An Lantawan esports report',
  url: 'https://www.facebook.com/AnLantawanLNU/posts/pfbid0b646a9kFQ8uZ7cVskw8Ca1VWCDgpS8BoysPbzpjGZ89pmxTAr3AfpBVF1FKz86vol',
};
const PAGEANT = {
  label: 'LNU pageant report',
  url: 'https://www.lnu.edu.ph/2026/11/23/tribu-mapulon-representatives-crowned-mr-and-ms-lnu-sportsfest-2026/',
};

// Colours approximate the SSC's name bars. No changes to other years' tribu branding.
export const OFFICIAL_ROWS = [
  { name: 'Lakapati', color: '#1F57D6', rank: 1, gold: 45, silver: 47, bronze: 13 },
  { name: 'Dayea', color: '#DB2926', rank: 2, gold: 41, silver: 46, bronze: 28 },
  { name: 'Mapulon', color: '#178F4D', rank: 3, gold: 37, silver: 15, bronze: 61 },
  { name: 'Idiyanale', color: '#FFD400', rank: 4, gold: 27, silver: 42, bronze: 44 },
];

export function historicalTribus(existing: { id: number; slug: string; logoKey: string | null }[]) {
  return OFFICIAL_ROWS.map(({ name, color, rank }) => {
    const slug = name.toLowerCase();
    const team = existing.find((t) => t.slug === slug);
    return { name, slug, color, id: team?.id ?? -rank, logoKey: team?.logoKey ?? null };
  });
}

export function publishedStandings(teams: ReturnType<typeof historicalTribus>) {
  return OFFICIAL_ROWS.map(({ name, rank, gold, silver, bronze }) => {
    const tribu = teams.find((t) => t.name === name);
    if (!tribu) throw new Error('Missing tribu in historical standings');
    return { rank, gold, silver, bronze, total: gold + silver + bronze, tribu, tribuId: tribu.id };
  });
}

export function overallMedals(
  rows: Pick<(typeof OFFICIAL_ROWS)[number], 'gold' | 'silver' | 'bronze'>[],
) {
  const sums = { gold: 0, silver: 0, bronze: 0 };
  for (const row of rows) {
    sums.gold += row.gold;
    sums.silver += row.silver;
    sums.bronze += row.bronze;
  }
  return { ...sums, total: sums.gold + sums.silver + sums.bronze };
}

export const ARCHIVE_TEAMS = OFFICIAL_ROWS.flatMap(({ name }) => [name, `${name} 1`, `${name} 2`]);
export const archiveRecord = z.object({
  // An empty slot means unknown. Repeated tribus are valid, including two entrants in one event.
  places: z.array(z.enum(['', ...ARCHIVE_TEAMS])).length(4),
  report: z.string().trim().max(1000),
  inference: z.string().trim().max(500),
  sources: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(100),
        url: z.url({ protocol: /^https$/ }).max(500),
      }),
    )
    .min(1)
    .max(6),
});

export type ArchiveRecord = z.infer<typeof archiveRecord>;
export interface ArchiveRow extends ArchiveRecord {
  id: number;
  slug: string;
  event: string;
  category: string;
  format: string;
}

/** Show gaps on a partial podium without assuming a fourth-place award or a bracket. */
export function reportedPlaces({ places }: ArchiveRecord) {
  return places.some(Boolean) ? places.slice(0, places[3] ? 4 : 3) : [];
}

export function hasEventReport({ places, report }: ArchiveRecord) {
  return places.some(Boolean) || Boolean(report);
}

const roundRobin = 'Double round robin';
const knockout = 'Single elimination';

function entry(
  id: number,
  slug: string,
  event: string,
  category: string,
  format: string,
  sources: ArchiveRecord['sources'],
  places: string[] = [],
  report = '',
  inference = '',
): ArchiveRow {
  return {
    id,
    slug,
    event,
    category,
    format,
    sources,
    places: [...places, ...Array(4 - places.length).fill('')],
    report,
    inference,
  };
}

/** Stable category IDs for links. These are reports, not a set of medal allocations. */
export const ARCHIVE_ROWS = [
  entry(
    1,
    'badminton',
    'Badminton',
    'Men’s singles',
    roundRobin,
    [EA, GUIDE],
    [],
    'The Entrepreneurs’ Association reports second place for Idiyanale. The singles brackets are unconfirmed.',
  ),
  entry(
    23,
    'badminton',
    'Badminton',
    'Men’s doubles',
    roundRobin,
    [EA, BA_COMM, GUIDE],
    [],
    'The two reports disagree. BA Comm UNITY lists silver for Dayea. The Entrepreneurs’ Association lists second place for Idiyanale. The records do not establish whether these were separate brackets.',
  ),
  entry(
    24,
    'badminton',
    'Badminton',
    'Women’s singles',
    roundRobin,
    [EA, BA_COMM, GUIDE],
    [],
    'The Entrepreneurs’ Association lists Idiyanale in second place. BA Comm UNITY reports bronze for two Dayea players. The individual brackets are unconfirmed.',
  ),
  entry(
    25,
    'badminton',
    'Badminton',
    'Women’s doubles',
    roundRobin,
    [EA, BA_COMM, GUIDE],
    [],
    'The Entrepreneurs’ Association reports second place for Idiyanale. BA Comm UNITY reports bronze for Dayea. The brackets are unconfirmed.',
  ),
  entry(
    26,
    'badminton',
    'Badminton',
    'Mixed doubles',
    roundRobin,
    [EA, GUIDE],
    [],
    'The men’s and women’s cards both list Idiyanale in second place. The archive shows that result once.',
  ),
  entry(
    32,
    'badminton',
    'Badminton',
    'Singles awards',
    roundRobin,
    [BA_COMM, GUIDE],
    [],
    'BA Comm UNITY reports two individual singles golds for Dayea. The card does not identify the divisions or brackets.',
  ),
  entry(
    31,
    'banner-raising',
    'Banner raising',
    '',
    '',
    [BANNER],
    ['Dayea', 'Lakapati', 'Mapulon', 'Idiyanale'],
    'The competition took place on November 16.',
  ),
  entry(
    2,
    'basketball',
    'Basketball',
    'Men’s',
    knockout,
    [
      {
        label: 'An Lantawan basketball report',
        url: 'https://www.facebook.com/AnLantawanLNU/posts/pfbid0MMUYPti7sXV1ywucCtis5zY9Mqy8f6AHPrYUiPLPTiTqkNnQXCnRCH9Yza8fJ3qXl',
      },
      EA,
      GUIDE,
    ],
    ['', '', 'Idiyanale', 'Dayea'],
    'Idiyanale beat Dayea 45–41 for third place. Lakapati and Mapulon were scheduled to meet in the November 19 final. The winner is unconfirmed.',
    'In a four-team knockout, each finalist would have beaten one of the two teams in the third-place game. The semifinal pairings are unknown.',
  ),
  entry(3, 'basketball', 'Basketball', 'Women’s', knockout, [EA, GUIDE], ['Idiyanale']),
  entry(
    4,
    'cheerdance',
    'Cheerdance',
    '',
    'Judged',
    [
      {
        label: 'LNU closing report',
        url: 'https://www.lnu.edu.ph/2026/11/23/lnu-welcomes-christmas-season-caps-urugyas-normalista-2026-with-awarding-of-major-winners/',
      },
      EA,
    ],
    ['Lakapati', 'Dayea', 'Idiyanale', 'Mapulon'],
    'Lakapati also won Best in Yell on November 19.',
  ),
  entry(
    5,
    'chess',
    'Chess',
    'Blitz',
    roundRobin,
    [EA, GUIDE],
    ['Idiyanale'],
    'The Entrepreneurs’ Association reported gold in Blitz. The scoring rule is unconfirmed.',
  ),
  entry(
    27,
    'chess',
    'Chess',
    'Rapid',
    roundRobin,
    [EA, GUIDE],
    ['', 'Idiyanale'],
    'The Entrepreneurs’ Association reported silver in Rapid. The scoring rule is unconfirmed.',
  ),
  entry(
    28,
    'chess',
    'Chess',
    'Classical',
    roundRobin,
    [EA, GUIDE],
    ['', 'Idiyanale'],
    'The Entrepreneurs’ Association reported silver in Classical. The scoring rule is unconfirmed.',
  ),
  entry(
    6,
    'dancesport',
    'Dancesport',
    'Latin American',
    'Judged',
    [DANCESPORT],
    ['Lakapati', 'Dayea'],
    'Lakapati won gold in Cha Cha Cha, Jive and Samba. Dayea finished runner-up in the division and won Best Costume.',
  ),
  entry(
    7,
    'dancesport',
    'Dancesport',
    'Standard',
    'Judged',
    [DANCESPORT],
    ['Lakapati', 'Dayea'],
    'Lakapati won gold in Waltz, Tango and Quickstep. Dayea finished runner-up in the division. Lakapati also won Best Costume.',
  ),
  entry(
    8,
    'esports',
    'Esports',
    'CODM',
    roundRobin,
    [APSS, ESPORTS, GUIDE],
    ['Idiyanale 1', 'Idiyanale 2', 'Lakapati 2'],
    'Idiyanale 1 beat Idiyanale 2 in the Call of Duty Mobile final on November 17 at the HRDC Multipurpose Hall.',
  ),
  entry(
    9,
    'esports',
    'Esports',
    'HOK',
    roundRobin,
    [HOK, ESPORTS, EA, GUIDE],
    ['Idiyanale 1', 'Idiyanale 2', 'Mapulon 1'],
    'The guide announced a double round robin. The Association of Political Science Students reported a double-elimination playoff on November 17. Idiyanale 2 beat Idiyanale 1, who then beat Mapulon in the lower bracket and defeated Idiyanale 2 in the Honor of Kings final.',
  ),
  entry(
    10,
    'esports',
    'Esports',
    'MLBB',
    roundRobin,
    [ESPORTS, EA, GUIDE],
    ['Idiyanale 2', 'Idiyanale 1', 'Mapulon 1'],
  ),
  entry(
    11,
    'futsal',
    'Futsal',
    'Mixed',
    roundRobin,
    [FUTSAL, EA, DAY_ONE, GUIDE],
    ['Idiyanale', 'Mapulon', 'Lakapati'],
    'The Association of Political Science Students reports that Idiyanale beat Mapulon 6–1 on November 18 and finished unbeaten.',
    'If all four tribus entered one team and completed the competition, the three reported places leave Dayea fourth.',
  ),
  entry(
    12,
    'lalaparuza',
    'LalaParuza Drag Performance',
    '',
    '',
    [
      {
        label: 'LNU LalaParuza report',
        url: 'https://www.lnu.edu.ph/2026/11/18/lnu-students-dazzle-the-stage-with-creativity-and-self-expression-at-lalaparuza-drag-performance/',
      },
    ],
    ['Dayea', 'Dayea', 'Mapulon'],
  ),
  entry(13, 'laro-ng-lahi', 'Laro ng Lahi', 'Labay Tao', '', [EA], ['', '', 'Idiyanale']),
  entry(14, 'laro-ng-lahi', 'Laro ng Lahi', 'Luksong Bitik', '', [TRYOUTS]),
  entry(15, 'laro-ng-lahi', 'Laro ng Lahi', 'Patintero', '', [TRYOUTS]),
  entry(16, 'laro-ng-lahi', 'Laro ng Lahi', 'Sack Race', '', [TRYOUTS]),
  entry(
    17,
    'mr-and-ms-sportsfest',
    'Mr. and Ms. LNU Sportsfest',
    'Mr. LNU',
    '',
    [PAGEANT, HRC],
    ['Mapulon', 'Lakapati', 'Dayea', 'Idiyanale'],
  ),
  entry(
    18,
    'mr-and-ms-sportsfest',
    'Mr. and Ms. LNU Sportsfest',
    'Ms. LNU',
    '',
    [PAGEANT, HRC],
    ['Mapulon', 'Lakapati', 'Idiyanale', 'Dayea'],
  ),
  entry(
    19,
    'pickleball',
    'Pickleball',
    'Men’s doubles',
    roundRobin,
    [EA, BA_COMM, GUIDE],
    ['', 'Dayea', 'Idiyanale'],
  ),
  entry(
    29,
    'pickleball',
    'Pickleball',
    'Women’s doubles',
    roundRobin,
    [EA, BA_COMM, GUIDE],
    ['Dayea', 'Idiyanale'],
  ),
  entry(
    30,
    'pickleball',
    'Pickleball',
    'Mixed doubles',
    roundRobin,
    [EA, BA_COMM, GUIDE],
    ['', 'Dayea', 'Idiyanale'],
  ),
  entry(
    20,
    'table-tennis',
    'Table tennis',
    'Overall',
    knockout,
    [BA_COMM, GUIDE],
    ['', 'Dayea'],
    'BA Comm UNITY reports silver overall for Dayea in table tennis.',
  ),
  entry(
    33,
    'table-tennis',
    'Table tennis',
    'Men’s singles',
    knockout,
    [BA_COMM, GUIDE],
    [],
    'BA Comm UNITY lists two Dayea players under silver in men’s singles. The individual brackets are unconfirmed.',
  ),
  entry(
    34,
    'table-tennis',
    'Table tennis',
    'Women’s singles',
    knockout,
    [BA_COMM, GUIDE],
    [],
    'BA Comm UNITY lists two Dayea players under silver in women’s singles. The individual brackets are unconfirmed.',
  ),
  entry(
    35,
    'table-tennis',
    'Table tennis',
    'Mixed doubles',
    knockout,
    [BA_COMM, GUIDE],
    ['', 'Dayea'],
  ),
  entry(
    21,
    'volleyball',
    'Volleyball',
    'Men’s',
    knockout,
    [EA, GUIDE],
    ['', 'Idiyanale'],
    '',
    'Under the announced knockout format, second place would put Idiyanale in the final. The opponent is unconfirmed.',
  ),
  entry(
    22,
    'volleyball',
    'Volleyball',
    'Women’s',
    knockout,
    [VOLLEYBALL, SEMIFINAL, EA, GUIDE],
    ['', 'Idiyanale'],
    'An Lantawan and the Association of Political Science Students report that Idiyanale beat Mapulon 3–2 in the November 17 semifinal. Dayea and Lakapati were paired in the other semifinal.',
    'With Idiyanale second, the winner of Dayea against Lakapati would have taken the title. The other team would have met Mapulon for third place. Those results are unconfirmed.',
  ),
];

export const archiveKey = (id: number) => `sportsfest.${URUGYAS.year}.record.${id}`;

export function archiveSearch(rows: ArchiveRow[], q: string, tribu?: string) {
  return filterRows(
    rows.map((row) => ({
      event: row.event,
      category: `${row.category} ${row.report}`,
      state: 'final' as const,
      day: null,
      medalists: [],
      row,
    })),
    { q: q.replaceAll("'", '’'), state: null, day: null, tribuId: null },
  )
    .map((r) => r.row)
    .filter(
      (row) =>
        !tribu ||
        row.report.includes(tribu) ||
        row.places.some((team) => team.split(' ')[0] === tribu),
    );
}

const correction = z.object({
  revision: z.uuid(),
  before: archiveRecord.partial(),
  changes: archiveRecord.partial(),
});
const fields = Object.keys(archiveRecord.shape) as (keyof ArchiveRecord)[];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Keep only changed fields, with their previous source values for conflict detection. */
export function archiveCorrection(base: ArchiveRow, edit: ArchiveRecord | null) {
  const keys = edit ? fields.filter((key) => !same(edit[key], base[key])) : [];
  return {
    revision: crypto.randomUUID(),
    before: Object.fromEntries(keys.map((key) => [key, base[key]])),
    changes: Object.fromEntries(keys.map((key) => [key, edit?.[key]])),
  };
}

export function applyCorrection(base: ArchiveRow, value: unknown) {
  const saved = value ? correction.safeParse(value).data : undefined;
  const edited = fields.filter((key) => saved?.changes[key] !== undefined);
  const stale = edited.some((key) => !same(saved?.before[key], base[key]));
  return {
    ...base,
    ...saved?.changes,
    revision: saved?.revision ?? '',
    edited: edited.length > 0,
    stale,
  };
}
