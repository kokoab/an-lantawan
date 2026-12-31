import { describe, expect, it } from 'vitest';
import { parsePage, STORIES_PER_PAGE, visiblePages } from './paging';

describe('parsePage', () => {
  it.each([
    [null, 1],
    ['', 1],
    ['1', 1],
    ['12', 12],
    ['0', null],
    ['-1', null],
    ['2.5', null],
    ['abc', null],
    ['1e3', null],
    ['999999', null],
  ])('%s → %s', (input, expected) => {
    expect(parsePage(input)).toBe(expected);
  });
});

describe('story pagination', () => {
  it('fills five three-column rows', () => {
    expect(STORIES_PER_PAGE).toBe(15);
  });
  it('shows five opening pages, then the final page', () => {
    expect(visiblePages(2, 22)).toEqual([1, 2, 3, 4, 5, 'gap', 22]);
    expect(visiblePages(1, 5)).toEqual([1, 2, 3, 4, 5]);
  });
  it('keeps the current page visible in long runs', () => {
    expect(visiblePages(10, 22)).toEqual([1, 'gap', 9, 10, 11, 'gap', 22]);
    expect(visiblePages(22, 22)).toEqual([1, 'gap', 18, 19, 20, 21, 22]);
  });
});
