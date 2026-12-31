import { describe, expect, it } from 'vitest';
import { isLive, nextState, readCredits, readTags } from './stories';

const now = new Date('2026-11-03T04:00:00Z');
const past = new Date('2026-10-01T00:00:00Z');
const future = new Date('2026-11-10T00:00:00Z');
const draft = { status: 'draft' as const, publishedAt: null };
const live = { status: 'published' as const, publishedAt: past };

const state = (r: ReturnType<typeof nextState>) => r;

describe('nextState', () => {
  it('publishes a new story now', () => {
    expect(state(nextState(draft, 'publish', null, now))).toEqual({
      status: 'published',
      publishedAt: now,
    });
  });

  it('schedules when the chosen date is in the future', () => {
    expect(state(nextState(draft, 'publish', future, now))).toEqual({
      status: 'scheduled',
      publishedAt: future,
    });
  });

  it('backdates when the chosen date is in the past', () => {
    expect(state(nextState(draft, 'publish', past, now))).toEqual({
      status: 'published',
      publishedAt: past,
    });
  });

  it('keeps the first publication date when republished', () => {
    const unpublished = state(nextState(live, 'unpublish', null, now));
    expect(unpublished).toEqual({ status: 'draft', publishedAt: past });
    expect(state(nextState(unpublished, 'publish', null, now))).toEqual(live);
  });

  it('moves a live story to scheduled when its date is set in the future, and back', () => {
    expect(state(nextState(live, 'save', future, now))).toEqual({
      status: 'scheduled',
      publishedAt: future,
    });
    const scheduled = { status: 'scheduled' as const, publishedAt: future };
    expect(state(nextState(scheduled, 'save', past, now))).toEqual({
      status: 'published',
      publishedAt: past,
    });
    expect(state(nextState(draft, 'save', future, now))).toEqual({
      status: 'draft',
      publishedAt: future,
    });
  });

  it('saving keeps the status, and a scheduled story can move to another future time', () => {
    expect(state(nextState(live, 'save', null, now))).toEqual(live);
    const scheduled = { status: 'scheduled' as const, publishedAt: future };
    const later = new Date('2026-12-01T00:00:00Z');
    expect(state(nextState(scheduled, 'save', later, now))).toEqual({
      status: 'scheduled',
      publishedAt: later,
    });
  });

  it('archives and restores to a draft', () => {
    const archived = state(nextState(live, 'archive', null, now));
    expect(archived).toEqual({ status: 'archived', publishedAt: past });
    expect(state(nextState(archived, 'restore', null, now))).toEqual({
      status: 'draft',
      publishedAt: past,
    });
  });
});

describe('isLive', () => {
  it('shows published stories and scheduled ones whose time has come', () => {
    expect(isLive(live, now)).toBe(true);
    expect(isLive({ status: 'scheduled', publishedAt: past }, now)).toBe(true);
    expect(isLive({ status: 'scheduled', publishedAt: future }, now)).toBe(false);
    expect(isLive(draft, now)).toBe(false);
    expect(isLive({ status: 'archived', publishedAt: past }, now)).toBe(false);
  });
});

describe('readCredits', () => {
  const writer = { id: 4, role: 'writer', name: 'Sam' };
  const namesakes = [
    { id: 4, name: 'Sam' },
    { id: 7, name: 'Sam' },
  ];

  it('keeps distinct namesakes and lets one person hold several roles', () => {
    const result = readCredits(
      [writer, { ...writer, id: 7 }, { ...writer, role: 'editor' }],
      namesakes,
    );
    expect(result.ok && result.credits.map((c) => [c.personId, c.role])).toEqual([
      [4, 'writer'],
      [7, 'writer'],
      [4, 'editor'],
    ]);
  });

  it('only resolves an unambiguous name and leaves new staff for insertion', () => {
    const typed = { ...writer, id: null };
    expect(readCredits([typed], namesakes).ok).toBe(false);
    expect(readCredits([typed], namesakes.slice(0, 1))).toMatchObject({
      ok: true,
      credits: [{ personId: 4 }],
    });
    expect(readCredits([typed], [])).toMatchObject({
      ok: true,
      credits: [{ personId: null, name: 'Sam' }],
    });
    expect(readCredits([writer, typed], namesakes.slice(0, 1)).ok).toBe(false);
    expect(readCredits([typed, { ...typed, name: ' SAM ' }]).ok).toBe(false);
  });

  it('refuses invalid people and roles', () => {
    expect(readCredits([{ ...writer, id: -1 }])).toEqual({
      ok: false,
      error: 'Credit 1: choose someone from the list.',
    });
    expect(readCredits([{ ...writer, role: 'boss' }])).toEqual({
      ok: false,
      error: 'Credit 1: choose what they did.',
    });
  });

  it('limits the total to 20 and lets longer legacy bylines stay intact', () => {
    const group = Array.from({ length: 21 }, (_, i) => ({ ...writer, id: i + 1 }));
    expect(readCredits(group.slice(0, 20)).ok).toBe(true);
    expect(readCredits(group)).toEqual({ ok: false, error: 'Keep it to 20 credits.' });
    const prior = group.map((p) => ({ personId: p.id, role: 'writer' as const }));
    expect(readCredits(group, [], prior).ok).toBe(true);
  });
});

describe('readTags', () => {
  it('splits, trims and removes repeats regardless of case', () => {
    expect(readTags(' Sportsfest, basketball ,, sportsfest , SSC  elections')).toEqual({
      ok: true,
      tags: ['Sportsfest', 'basketball', 'SSC elections'],
    });
  });

  it('limits length and count', () => {
    expect(readTags('x'.repeat(41)).ok).toBe(false);
    expect(readTags(Array.from({ length: 11 }, (_, i) => `t${i}`).join(',')).ok).toBe(false);
  });
});
