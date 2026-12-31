import { describe, expect, it } from 'vitest';
import { cursorQuery, parseCursor } from './cursor';

const params = (query: string) => new URLSearchParams(query);

describe('parseCursor', () => {
  it('reads where an older or a newer page starts', () => {
    expect(parseCursor(params('before=1700000050-50'))).toEqual({
      dir: 'before',
      at: 1_700_000_050,
      id: 50,
    });
    expect(parseCursor(params('status=new&after=1700000001-1'))).toEqual({
      dir: 'after',
      at: 1_700_000_001,
      id: 1,
    });
  });

  it('gives the newest page for no cursor and for anything unreadable', () => {
    for (const q of [
      '',
      'before=',
      'before=abc',
      'before=1700000050',
      'before=1700000050-',
      'before=-5-5',
      'before=1.5-2',
      'before=1700000050-1e3',
      'before=123456789012-1',
      'before=1-1234567890',
      'before=1700000050-50-7',
      'after=%201-1',
    ]) {
      expect(parseCursor(params(q)), q).toBeNull();
    }
  });

  it('prefers before when both are given, and falls back when it is unreadable', () => {
    expect(parseCursor(params('before=5-1&after=9-9'))?.dir).toBe('before');
    expect(parseCursor(params('before=oops&after=9-9'))).toEqual({ dir: 'after', at: 9, id: 9 });
  });
});

describe('cursorQuery', () => {
  it('starts a page at a letter, and what it writes can be read back', () => {
    const letter = { id: 77, receivedAt: new Date(1_700_000_050_999) };
    expect(cursorQuery('before', letter)).toBe('before=1700000050-77');
    expect(parseCursor(params(cursorQuery('after', letter)))).toEqual({
      dir: 'after',
      at: 1_700_000_050,
      id: 77,
    });
  });
});
