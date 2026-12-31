import { describe, expect, it } from 'vitest';
import { shareTargets } from './share';

const url = 'https://an-lantawan.example/news/a-story?ref=a&b=c#top';

describe('shareTargets', () => {
  it('offers Messenger and Facebook, in that order, each with a visible name', () => {
    expect(shareTargets(url).map((t) => [t.id, t.label])).toEqual([
      ['messenger', 'Messenger'],
      ['facebook', 'Facebook'],
    ]);
  });

  it('encodes the whole address into the link, so & ? and # cannot cut it short', () => {
    for (const target of shareTargets(url)) {
      expect(target.href).toContain(encodeURIComponent(url));
      expect(target.href).not.toContain('&b=c');
      expect(target.href).not.toContain('#top');
    }
  });

  it('opens Facebook in a new tab and hands Messenger to the app', () => {
    const [messenger, facebook] = shareTargets(url);
    expect(messenger.href.startsWith('fb-messenger://share/')).toBe(true);
    expect(messenger.newTab).toBe(false);
    expect(facebook.href.startsWith('https://www.facebook.com/sharer/sharer.php')).toBe(true);
    expect(facebook.newTab).toBe(true);
  });

  it('marks only Messenger as needing the app, so desktop browsers can leave it out', () => {
    expect(shareTargets(url).map((t) => [t.id, t.needsApp])).toEqual([
      ['messenger', true],
      ['facebook', false],
    ]);
  });

  it('keeps non-ASCII addresses intact', () => {
    const accented = 'https://an-lantawan.example/news/kanino-ituturo?t=Kaniño';
    expect(shareTargets(accented)[1].href).toContain(encodeURIComponent(accented));
  });
});
