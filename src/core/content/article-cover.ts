import { type Block, inlineText } from './doc';

// These WordPress featured images were also uploaded under different filenames.
// Only match verified pairs. Other stories open with a distinct, credited photo.
const openingCopies = new Map([
  ['wp/3187/img-6996-1.jpg', 'wp/3187/wordpress.jpg'],
  ['wp/2118/mamanwa-1.jpg', 'wp/2118/mamanwa.jpg'],
]);

interface Cover {
  key: string;
  caption: string | null;
  creditText: string | null;
  alt: string | null;
}

/** Merge only a repeated opening image into a visible cover, preserving editor content. */
export function articleCover(cover: Cover | null, blocks: Block[]) {
  const first = blocks.findIndex(
    (b) => b.type !== 'paragraph' || inlineText(b.content).trim() !== '',
  );
  const opener = blocks[first];
  const image = opener?.type === 'image' ? opener.attrs : null;
  const copy =
    cover && image?.key && (image.key === cover.key || image.key === openingCopies.get(cover.key))
      ? image
      : null;
  const captions = [cover?.caption, copy?.caption, cover?.creditText]
    .map((s) => s?.trim())
    .filter(Boolean);
  return {
    blocks: copy ? blocks.slice(first + 1) : blocks,
    caption: [...new Set(captions)].join(' '),
    alt: cover?.alt?.trim() || copy?.alt.trim(),
  };
}
