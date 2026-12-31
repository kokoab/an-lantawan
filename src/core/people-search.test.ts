import { describe, expect, it } from 'vitest';
import {
  addNames,
  appendName,
  creditSuggestions,
  findPerson,
  matchesQuery,
  normalise,
  parseNames,
  resolveCreditText,
  SUGGESTION_LIMIT,
  searchPeople,
  settleText,
  suggest,
} from './people-search';

const staff = [
  'Francis Angelo C. Batiancela',
  'Francis Batiancela',
  'Frances Santos',
  'Mark Villanueva',
  'Juan dela Cruz',
  'José Rizal',
  'Ñino Álvarez',
  'Chyska L. Rojas',
];

describe('normalise', () => {
  it('drops accents and capitals and squeezes spaces', () => {
    expect(normalise('  José   RIZAL ')).toBe('jose rizal');
    expect(normalise('Ñino Álvarez')).toBe('nino alvarez');
    expect(normalise('Zoë\u00a0Cruz')).toBe('zoe cruz');
  });

  it('treats composed and decomposed accents alike', () => {
    expect(normalise('Jose\u0301')).toBe(normalise('José'));
  });
});

describe('matchesQuery', () => {
  it('needs every typed word to start some word of the name', () => {
    expect(matchesQuery('Francis Angelo C. Batiancela', 'fra bat')).toBe(true);
    expect(matchesQuery('Francis Angelo C. Batiancela', 'bat fra')).toBe(true);
    expect(matchesQuery('Francis Angelo C. Batiancela', 'c')).toBe(true);
    expect(matchesQuery('Francis Angelo C. Batiancela', 'fra zzz')).toBe(false);
  });

  it('only matches the start of a word, not the middle', () => {
    expect(matchesQuery('Mark Villanueva', 'lanu')).toBe(false);
    expect(matchesQuery('Mark Villanueva', 'vill')).toBe(true);
  });

  it('ignores case, accents and extra spaces on either side', () => {
    expect(matchesQuery('José Rizal', '  JOSE   riz ')).toBe(true);
    expect(matchesQuery('Jose Rizal', 'josé')).toBe(true);
  });

  it('matches everything for an empty query', () => {
    expect(matchesQuery('Mark Villanueva', '')).toBe(true);
    expect(matchesQuery('Mark Villanueva', '   ')).toBe(true);
  });
});

describe('searchPeople', () => {
  it('finds the full name from the first letters of each word', () => {
    expect(searchPeople('fra bat', staff)).toEqual([
      'Francis Angelo C. Batiancela',
      'Francis Batiancela',
    ]);
  });

  it('puts names that start with the query first, then the rest, each alphabetical', () => {
    const list = ['Anna Marie', 'Marie Curie', 'Maria Lopez', 'Mariel Ann', 'Ann Marie'];
    expect(searchPeople('mari', list)).toEqual([
      'Maria Lopez',
      'Marie Curie',
      'Mariel Ann',
      'Ann Marie',
      'Anna Marie',
    ]);
  });

  it('puts the exact name before longer names that start with it', () => {
    const list = ['Ann Lee Cruz', 'Ann Leeds', 'ann lee', 'Annabel Lee'];
    expect(searchPeople('Ann Lee', list)[0]).toBe('ann lee');
  });

  it('finds accented names without accents and the other way round', () => {
    expect(searchPeople('jose', staff)).toEqual(['José Rizal']);
    expect(searchPeople('nino alv', staff)).toEqual(['Ñino Álvarez']);
    expect(searchPeople('ÁLVAREZ', staff)).toEqual(['Ñino Álvarez']);
    expect(searchPeople('josé', ['Jose Rizal'])).toEqual(['Jose Rizal']);
  });

  it('copes with extra spaces in the query and in the list', () => {
    expect(searchPeople('  francis    bat  ', ['Francis    Batiancela'])).toEqual([
      'Francis    Batiancela',
    ]);
  });

  it('lists nobody twice, whatever the capitals or spacing', () => {
    const list = ['Ana Cruz', 'ana cruz', 'Ana  Cruz', 'Ana Reyes'];
    expect(searchPeople('ana', list)).toEqual(['Ana Cruz', 'Ana Reyes']);
  });

  it('keeps accent variants apart, since the server treats them as different people', () => {
    expect(searchPeople('jose', ['José Rizal', 'Jose Rizal'])).toEqual([
      'Jose Rizal',
      'José Rizal',
    ]);
  });

  it('leaves out people already chosen', () => {
    expect(searchPeople('fra', staff, ['Francis Batiancela'])).toEqual([
      'Frances Santos',
      'Francis Angelo C. Batiancela',
    ]);
    expect(searchPeople('fra', staff, ['  francis   batiancela '])).toEqual([
      'Frances Santos',
      'Francis Angelo C. Batiancela',
    ]);
  });

  it('lists the first few alphabetically for an empty query', () => {
    expect(searchPeople('', staff)).toEqual([
      'Chyska L. Rojas',
      'Frances Santos',
      'Francis Angelo C. Batiancela',
      'Francis Batiancela',
      'José Rizal',
      'Juan dela Cruz',
      'Mark Villanueva',
      'Ñino Álvarez',
    ]);
    expect(searchPeople('   ', staff, ['Mark Villanueva'])).not.toContain('Mark Villanueva');
  });

  it('returns nothing when no one matches or the list is empty', () => {
    expect(searchPeople('zzz', staff)).toEqual([]);
    expect(searchPeople('fra', [])).toEqual([]);
    expect(searchPeople('fra', ['', '   '])).toEqual([]);
  });

  it('shows at most eight, or as many as asked for', () => {
    const many = Array.from({ length: 30 }, (_, i) => `Writer ${String(i).padStart(2, '0')}`);
    expect(searchPeople('writer', many)).toHaveLength(SUGGESTION_LIMIT);
    expect(searchPeople('writer', many, [], 3)).toEqual(['Writer 00', 'Writer 01', 'Writer 02']);
  });

  it('stays correct with more than two hundred people', () => {
    const first = ['Ana', 'Ben', 'Carla', 'Dante', 'Elena', 'Felix', 'Gina', 'Hugo', 'Ines', 'Jun'];
    const last = ['Abad', 'Bautista', 'Cruz', 'Diaz', 'Estrada', 'Flores', 'Garcia', 'Hernandez'];
    const big = first.flatMap((f) => last.map((l) => `${f} ${l}`));
    for (let i = 0; i < 150; i++) big.push(`Student ${i} Sample`);
    expect(big.length).toBeGreaterThan(200);
    big.push('Francis Angelo C. Batiancela');

    expect(searchPeople('fra bat', big)).toEqual(['Francis Angelo C. Batiancela']);
    expect(searchPeople('ben', big)).toHaveLength(SUGGESTION_LIMIT);
    expect(searchPeople('ben', big)[0]).toBe('Ben Abad');
    expect(searchPeople('student 149', big)).toEqual(['Student 149 Sample']);
    expect(searchPeople('', big)).toHaveLength(SUGGESTION_LIMIT);
    expect(searchPeople('cruz', big, ['Ana Cruz', 'Ben Cruz'])).not.toContain('Ana Cruz');
    expect(suggest('Francis Angelo C. Batiancela', big).newName).toBeNull();
    expect(suggest('Francis Angelo Batiancela', big).newName).toBe('Francis Angelo Batiancela');
  });
});

describe('findPerson', () => {
  it('finds someone whatever the capitals, spacing or accents', () => {
    expect(findPerson('mark   VILLANUEVA', staff)).toBe('Mark Villanueva');
    expect(findPerson('jose rizal', staff)).toBe('José Rizal');
    expect(findPerson('Jose Rizal', ['José Rizal'])).toBe('José Rizal');
  });

  it('prefers the same spelling when accent variants both exist', () => {
    expect(findPerson('Jose Rizal', ['José Rizal', 'Jose Rizal'])).toBe('Jose Rizal');
    expect(findPerson('josé rizal', ['Jose Rizal', 'José Rizal'])).toBe('José Rizal');
  });

  it('finds no one for a partial or blank name', () => {
    expect(findPerson('Mark', staff)).toBeNull();
    expect(findPerson('   ', staff)).toBeNull();
    expect(findPerson('', staff)).toBeNull();
  });
});

describe('suggest', () => {
  it('offers the typed name as a new person when nobody has it', () => {
    const s = suggest('Francis Angelo Batiancela', staff);
    expect(s.newName).toBe('Francis Angelo Batiancela');
    expect(s.people).toEqual(['Francis Angelo C. Batiancela']);
  });

  it('offers a new person even when there are no matches at all', () => {
    expect(suggest('Zelda Quill', staff)).toEqual({
      people: [],
      newName: 'Zelda Quill',
      added: null,
    });
  });

  it('offers no new person when the name exists in other capitals', () => {
    for (const typed of ['mark villanueva', 'MARK VILLANUEVA', '  Mark   Villanueva  ']) {
      const s = suggest(typed, staff);
      expect(s.newName).toBeNull();
      expect(s.people[0]).toBe('Mark Villanueva');
    }
  });

  it('offers no new person when the name exists without its accents', () => {
    expect(suggest('jose rizal', staff).newName).toBeNull();
    expect(suggest('Nino Alvarez', staff).newName).toBeNull();
  });

  it('offers a longer name as new when only a shorter one exists', () => {
    expect(suggest('Mark', staff).newName).toBe('Mark');
    expect(suggest('Mark Villanueva Jr.', staff).newName).toBe('Mark Villanueva Jr.');
  });

  it('offers nothing for an empty query', () => {
    const s = suggest('   ', staff);
    expect(s.newName).toBeNull();
    expect(s.added).toBeNull();
    expect(s.people).toHaveLength(SUGGESTION_LIMIT);
  });

  it('does not offer someone already chosen as a new person', () => {
    const s = suggest('mark villanueva', staff, ['Mark Villanueva']);
    expect(s.people).toEqual([]);
    expect(s.newName).toBeNull();
    expect(s.added).toBe('Mark Villanueva');
  });

  it('does not offer a chosen name that Staff no longer lists', () => {
    const s = suggest('Old Hand', staff, ['Old Hand']);
    expect(s.newName).toBeNull();
    expect(s.added).toBe('Old Hand');
  });

  it('counts a duplicate name in the list as one person', () => {
    const s = suggest('ana cruz', ['Ana Cruz', 'Ana Cruz']);
    expect(s.people).toEqual(['Ana Cruz']);
    expect(s.newName).toBeNull();
  });
});

describe('parseNames', () => {
  it('splits a comma-separated list and tidies each name', () => {
    expect(parseNames('Ana Cruz,  Ben   Diaz ,Carla Abad')).toEqual([
      'Ana Cruz',
      'Ben Diaz',
      'Carla Abad',
    ]);
  });

  it('drops blanks, stray commas and repeats', () => {
    expect(parseNames(' , ,Ana Cruz,, ana  cruz , ,')).toEqual(['Ana Cruz']);
    expect(parseNames('')).toEqual([]);
    expect(parseNames(' , ')).toEqual([]);
  });

  it('keeps one name whole', () => {
    expect(parseNames('Francis Angelo C. Batiancela')).toEqual(['Francis Angelo C. Batiancela']);
  });
});

describe('appendName', () => {
  it('adds to the end and keeps the order', () => {
    expect(appendName(['Ana Cruz'], 'Ben Diaz')).toEqual(['Ana Cruz', 'Ben Diaz']);
  });

  it('ignores a person who is already there, and blanks', () => {
    const chosen = ['Ana Cruz'];
    expect(appendName(chosen, ' ana   CRUZ ')).toBe(chosen);
    expect(appendName(chosen, '   ')).toBe(chosen);
  });

  it('does not change the list it is given', () => {
    const chosen = ['Ana Cruz'];
    appendName(chosen, 'Ben Diaz');
    expect(chosen).toEqual(['Ana Cruz']);
  });
});

describe('addNames', () => {
  it('matches existing people so capitals never make a second person', () => {
    expect(addNames([], 'mark villanueva, JOSE RIZAL', staff)).toEqual([
      'Mark Villanueva',
      'José Rizal',
    ]);
  });

  it('adds names Staff does not have exactly as typed', () => {
    expect(addNames([], 'Zelda  Quill, Mark Villanueva', staff)).toEqual([
      'Zelda Quill',
      'Mark Villanueva',
    ]);
  });

  it('keeps the chosen order and skips people already chosen', () => {
    expect(
      addNames(['Mark Villanueva'], 'Zelda Quill, mark villanueva, Juan dela Cruz', staff),
    ).toEqual(['Mark Villanueva', 'Zelda Quill', 'Juan dela Cruz']);
  });

  it('skips blanks and repeats in the list', () => {
    expect(addNames([], ',, Ana Cruz ,  , ANA CRUZ,', ['Ana Cruz'])).toEqual(['Ana Cruz']);
    expect(addNames(['Ana Cruz'], ' , ', staff)).toEqual(['Ana Cruz']);
  });

  it('does not match partial names, so a typo is added as typed rather than guessed', () => {
    expect(addNames([], 'Mark', staff)).toEqual(['Mark']);
  });
});

describe('addNames with people no longer on Staff', () => {
  it('keeps a chosen name as it is when the same name is typed again', () => {
    expect(addNames(['José Rizal'], 'jose RIZAL', [])).toEqual(['José Rizal']);
    expect(addNames(['Old Hand'], ' old   hand, New Hand', staff)).toEqual([
      'Old Hand',
      'New Hand',
    ]);
  });
});

describe('text left in the box when the story is saved', () => {
  it('becomes an existing person first, else the name as typed', () => {
    expect(addNames([], 'chyska l. rojas', staff)).toEqual(['Chyska L. Rojas']);
    expect(addNames([], '  Zelda   Quill ', staff)).toEqual(['Zelda Quill']);
  });

  it('adds every name of a list the same way, after the ones already chosen', () => {
    expect(
      addNames(['Mark Villanueva'], 'jose rizal, Zelda Quill, MARK VILLANUEVA', staff),
    ).toEqual(['Mark Villanueva', 'José Rizal', 'Zelda Quill']);
  });

  it('adds nothing for blank text, stray commas or someone already chosen', () => {
    const chosen = ['Mark Villanueva'];
    expect(addNames(chosen, '', staff)).toEqual(chosen);
    expect(addNames(chosen, '   ', staff)).toEqual(chosen);
    expect(addNames(chosen, ' , ,', staff)).toEqual(chosen);
    expect(addNames(chosen, 'mark   villanueva', staff)).toEqual(chosen);
  });

  it('does not guess at a partial name, so Mark stays Mark', () => {
    expect(addNames([], 'Mark', staff)).toEqual(['Mark']);
  });
});

describe('settleText', () => {
  it('adds someone on Staff, whatever the capitals, spacing or accents, and leaves nothing', () => {
    expect(settleText([], 'CHYSKA  l. rojas', staff)).toEqual({
      chosen: ['Chyska L. Rojas'],
      left: '',
    });
    expect(settleText(['Mark Villanueva'], 'jose rizal', staff)).toEqual({
      chosen: ['Mark Villanueva', 'José Rizal'],
      left: '',
    });
  });

  it('clears someone who is already chosen without adding them twice', () => {
    const chosen = ['Mark Villanueva'];
    expect(settleText(chosen, 'mark villanueva', staff)).toEqual({ chosen, left: '' });
    expect(settleText(['Old Hand'], 'old hand', staff)).toEqual({ chosen: ['Old Hand'], left: '' });
  });

  it('keeps the text when it is not exactly someone on Staff', () => {
    const chosen = ['Mark Villanueva'];
    expect(settleText(chosen, 'Mark', staff)).toEqual({ chosen, left: 'Mark' });
    expect(settleText(chosen, ' Zelda  Quill', staff)).toEqual({ chosen, left: ' Zelda  Quill' });
    expect(settleText(chosen, 'fra bat', staff)).toEqual({ chosen, left: 'fra bat' });
  });

  it('adds a list only when every name in it is known', () => {
    expect(settleText([], 'mark villanueva, juan dela cruz', staff)).toEqual({
      chosen: ['Mark Villanueva', 'Juan dela Cruz'],
      left: '',
    });
    expect(settleText([], 'mark villanueva, Zelda Quill', staff)).toEqual({
      chosen: [],
      left: 'mark villanueva, Zelda Quill',
    });
  });

  it('clears blank text and stray commas', () => {
    expect(settleText(['Ana Cruz'], '   ', staff)).toEqual({ chosen: ['Ana Cruz'], left: '' });
    expect(settleText(['Ana Cruz'], ' , , ', staff)).toEqual({ chosen: ['Ana Cruz'], left: '' });
    expect(settleText([], '', [])).toEqual({ chosen: [], left: '' });
  });

  it('copes with a long list on Staff', () => {
    const big = Array.from({ length: 250 }, (_, i) => `Student ${i} Sample`);
    expect(settleText([], 'student 7 sample, STUDENT 249 SAMPLE', big)).toEqual({
      chosen: ['Student 7 Sample', 'Student 249 Sample'],
      left: '',
    });
  });
});

describe('credit selection by ID', () => {
  const people = [
    { id: 1, name: 'Alex Lim', slug: 'alex-lim' },
    { id: 2, name: 'Alex Lim', slug: 'alex-lim-2' },
    { id: 3, name: 'Maria Gomez', slug: 'maria-gomez' },
  ];

  it('keeps namesakes visible separately and never guesses on blur or paste', () => {
    expect(creditSuggestions('alex', people, []).matches).toEqual(people.slice(0, 2));
    expect(creditSuggestions('alex', people, [people[0]]).matches).toEqual([people[1]]);
    expect(resolveCreditText('Alex Lim', people, [], false)).toBeNull();
    expect(resolveCreditText('Alex Lim, New Person', people, [], true)).toBeNull();
  });

  it('preserves selected IDs and only marks new people as unresolved', () => {
    expect(resolveCreditText('maria gomez, New Person', people, [people[1]], true)).toEqual([
      people[1],
      { id: 3, name: 'Maria Gomez' },
      { id: null, name: 'New Person' },
    ]);
  });
});
