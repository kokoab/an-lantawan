import { describe, expect, it } from 'vitest';
import { articleCover } from './article-cover';
import type { Image, Paragraph } from './doc';

const cartoon: Image = {
  type: 'image',
  attrs: {
    key: 'wp/3187/wordpress.jpg',
    mediaId: null,
    caption: 'Cartoon by Kenneth Almiano',
    alt: 'A cartoon',
  },
};
const text: Paragraph = {
  type: 'paragraph',
  content: [{ type: 'text', text: 'The opening sentence.' }],
};
const cover = { key: 'wp/3187/img-6996-1.jpg', caption: null, creditText: null, alt: null };

describe('articleCover', () => {
  it('keeps the caption and alt of the re-encoded opening cartoon without editing the story', () => {
    const blocks = [cartoon, text];
    const result = articleCover(cover, blocks);
    expect(result.blocks).toEqual([text]);
    expect(result.caption).toBe(cartoon.attrs.caption);
    expect(result.alt).toBe(cartoon.attrs.alt);
    expect(blocks).toEqual([cartoon, text]);
  });

  it('recognizes the two imports of the same concert photo after a blank paragraph', () => {
    const photo = { ...cartoon, attrs: { ...cartoon.attrs, key: 'wp/2118/mamanwa.jpg' } };
    expect(
      articleCover({ ...cover, key: 'wp/2118/mamanwa-1.jpg' }, [{ type: 'paragraph' }, photo, text])
        .blocks,
    ).toEqual([text]);
  });

  it('merges identical keys and keeps distinct metadata once', () => {
    const result = articleCover(
      {
        key: 'wp/3187/wordpress.jpg',
        caption: 'Resilience',
        creditText: cartoon.attrs.caption,
        alt: 'Cover',
      },
      [cartoon, text],
    );
    expect(result).toEqual({
      blocks: [text],
      caption: 'Resilience Cartoon by Kenneth Almiano',
      alt: 'Cover',
    });
  });

  it('keeps distinct openers, later images and images when the cover is hidden', () => {
    expect(articleCover(null, [cartoon]).blocks).toEqual([cartoon]);
    expect(articleCover({ ...cover, key: 'wp/3187/other.jpg' }, [cartoon]).blocks).toEqual([
      cartoon,
    ]);
    expect(articleCover(cover, [text, cartoon]).blocks).toEqual([text, cartoon]);
  });
});
