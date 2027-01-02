import type { JSONContent } from '@tiptap/core';
import type { Person, TicketFile } from '../../../core/newsroom';
import { https } from './editorial';

const blocks: Record<string, string[]> = {
  doc: ['paragraph', 'heading', 'bulletList', 'orderedList', 'blockquote'],
  paragraph: ['text', 'hardBreak', 'image'],
  heading: ['text', 'hardBreak', 'image'],
  bulletList: ['listItem'],
  orderedList: ['listItem'],
  listItem: ['paragraph', 'bulletList', 'orderedList', 'blockquote'],
  blockquote: ['paragraph', 'heading', 'bulletList', 'orderedList', 'blockquote'],
};

// Rebuild a narrow JSON document for both editing and display. Do not pass through
// arbitrary stored attributes, HTML, CSS, link targets or extension names.
function clean(node: JSONContent, parent: string, depth: number): JSONContent {
  const type = node?.type;
  if (depth > 24 || !type || !(parent ? blocks[parent]?.includes(type) : type === 'doc'))
    throw Error();
  if (type === 'image') {
    const ref = node.attrs?.ref;
    if (typeof ref !== 'string' || !/^[a-f0-9]{32}$/.test(ref)) throw Error();
    return { type, attrs: { ref } };
  }
  if (type === 'hardBreak') return { type };
  if (type === 'text') {
    if (typeof node.text !== 'string' || !node.text) throw Error();
    const marks = (node.marks ?? []).map((mark) => {
      if (['bold', 'italic', 'underline', 'strike', 'code'].includes(mark.type))
        return { type: mark.type };
      if (mark.type === 'link' && typeof mark.attrs?.href === 'string' && https(mark.attrs.href))
        return { type: 'link', attrs: { href: mark.attrs.href } };
      if (mark.type === 'mention' && Number.isSafeInteger(mark.attrs?.personId))
        return { type: 'mention', attrs: { personId: mark.attrs?.personId } };
      throw Error();
    });
    if (marks.length > 7) throw Error();
    return { type, text: node.text, marks };
  }
  const content = (node.content ?? []).map((child) => clean(child, type, depth + 1));
  if (!content.length && type !== 'paragraph' && type !== 'heading') throw Error();
  if (type === 'listItem' && content[0]?.type !== 'paragraph') throw Error();
  if (type === 'heading')
    return { type, content, attrs: { level: node.attrs?.level === 3 ? 3 : 2 } };
  if (type === 'orderedList')
    return {
      type,
      content,
      attrs: { start: Number.isSafeInteger(node.attrs?.start) ? node.attrs?.start : 1 },
    };
  return { type, content };
}
export function readRich(raw?: string | null) {
  if (!raw || raw.length > 131072) return null;
  try {
    return clean(JSON.parse(raw), '', 0);
  } catch {
    return null;
  }
}
export function editDocument(plain: string, raw?: string | null): JSONContent {
  return (
    readRich(raw) ?? {
      type: 'doc',
      content: plain
        .split(/\r?\n/)
        .map((text) => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] })),
    }
  );
}

export function mentionAt(before: string) {
  return (
    before.match(/(?:^|[\s(])@([\p{L}\p{N}\p{M}.'’-]*(?: [\p{L}\p{N}\p{M}.'’-]+){0,4})$/u)?.[1] ??
    null
  );
}
export function mentionedIds(doc: JSONContent, people: Person[]) {
  const ids = new Set<number>();
  const names = new Map(people.map((p) => [p.id, p.name]));
  function visit(node: JSONContent) {
    const id = node.marks?.find((m) => m.type === 'mention')?.attrs?.personId;
    if (id && names.has(id) && node.text === `@${names.get(id)}`) ids.add(id);
    node.content?.forEach(visit);
  }
  visit(doc);
  return [...ids];
}

export function previewOf(file: TicketFile) {
  const url = file.previewUrl;
  return url?.startsWith('/api/admin/newsroom/drive?') ||
    url?.startsWith('/api/admin/newsroom/images?')
    ? url
    : null;
}
export function validLength(text: string, rich?: string | null) {
  if (text.length > 20000) throw Error('Shorten the text to 20,000 characters or fewer.');
  if (rich && rich.length > 131072) throw Error('Remove some formatting and try again.');
}

// Both storage backends already key previews by SHA-256. Keep only a short
// identifier in rich text, never the preview URL, full key or private filename.
export function imageRef(file: TicketFile) {
  return previewOf(file)?.match(/[?&]preview=([a-f0-9]{32})[a-f0-9]{32}$/)?.[1];
}
export function imageNodes(doc?: JSONContent | null) {
  const images: JSONContent[] = [];
  function visit(node: JSONContent) {
    if (node.type === 'image') images.push(node);
    else node.content?.forEach(visit);
  }
  if (doc) visit(doc);
  return images;
}
export function separateImages(files: TicketFile[], doc?: JSONContent | null) {
  const refs = new Set(imageNodes(doc).map((n) => n.attrs?.ref));
  const inline = new Map<string, TicketFile>();
  const others = files.filter((file) => {
    const ref = imageRef(file);
    if (!ref || !refs.has(ref)) return true;
    inline.set(ref, file);
    return false;
  });
  return { inline, others };
}
