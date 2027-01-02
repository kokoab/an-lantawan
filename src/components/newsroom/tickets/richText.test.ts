import { describe, expect, it } from 'vitest';
import { assigneeIds } from './editorial';
import { editDocument, mentionAt, mentionedIds, readRich } from './richText';

describe('ticket editor documents', () => {
  it('shows one person once on legacy tickets with multiple duties', () => {
    expect(
      assigneeIds([
        { personId: 8, duty: 'Layout' },
        { personId: 4, duty: 'Photo' },
        { personId: 8, duty: 'Caption' },
      ]),
    ).toEqual([8, 4]);
  });
  it('opens literal plain text without parsing markup', () => {
    expect(editDocument('<b>Plain</b>\n\nNext').content?.map((n) => n.content?.[0]?.text)).toEqual([
      '<b>Plain</b>',
      undefined,
      'Next',
    ]);
  });
  it('permits nested lists and strips untrusted attributes from links', () => {
    const text = {
      type: 'text',
      text: 'Read',
      marks: [{ type: 'link', attrs: { href: 'https://example.org', onclick: 'bad' } }],
    };
    const list = {
      type: 'bulletList',
      content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [text] }] }],
    };
    const doc = JSON.stringify({ type: 'doc', content: [list] });
    expect(JSON.stringify(readRich(doc))).toContain('https://example.org');
    expect(JSON.stringify(readRich(doc))).not.toContain('onclick');
    expect(readRich(doc.replace('https://example.org', 'javascript:alert(1)'))).toBeNull();
    expect(readRich(doc.replace('bulletList', 'iframe'))).toBeNull();
    expect(readRich('[{}]')).toBeNull();
    expect(readRich('invalid')).toBeNull();
  });
  it('ignores emails and recognizes the text immediately before the caret', () => {
    expect(mentionAt('@')).toBe('');
    expect(mentionAt('Thanks, @Bea Li')).toBe('Bea Li');
    expect(mentionAt('me@work.test')).toBeNull();
    expect(mentionAt('Say @Bea and @Jo')).toBe('Jo');
  });
  it('only notifies selected, still present mentions', () => {
    const node = {
      type: 'text',
      text: '@Ada',
      marks: [{ type: 'mention', attrs: { personId: 4 } }],
    };
    expect(mentionedIds({ type: 'doc', content: [node, node] }, [{ id: 4, name: 'Ada' }])).toEqual([
      4,
    ]);
    expect(
      mentionedIds({ type: 'doc', content: [{ ...node, text: '@Other' }] }, [
        { id: 4, name: 'Ada' },
      ]),
    ).toEqual([]);
  });
});

describe('inline ticket images', () => {
  const ref = 'a'.repeat(32);
  const image = { type: 'image', attrs: { ref } };
  const doc = (attrs: object) =>
    JSON.stringify({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Before' },
            { type: 'image', attrs },
            { type: 'text', text: 'After' },
          ],
        },
      ],
    });
  it('preserves order but never accepts source URLs, filenames or temporary references', () => {
    const nodes = readRich(doc({ ref, src: 'https://example.org', name: 'private.jpg' }))
      ?.content?.[0].content;
    expect(nodes?.map((n) => n.text ?? n)).toEqual(['Before', image, 'After']);
    for (const bad of [null, 'local-1', '../bad', 'a'.repeat(64), 123])
      expect(readRich(doc({ ref: bad }))).toBeNull();
  });
});
