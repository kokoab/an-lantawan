import type { JSONContent } from '@tiptap/core';
import { checkUpload, MAX_BYTES } from '../../../core/media';
import { uploadImage } from '../imageUpload';
import { imageNodes, validLength } from './richText';

type Draft = { file: File; ref?: string; id?: number };

// Keep files available for undo. Only nodes still in the document are submitted.
export class InlineImages {
  drafts = new Map<string, Draft>();
  private serial = 0;
  private pending: Draft[] = [];

  insert(files: File[], count: number) {
    if (count + files.length > 8) throw Error('Insert up to eight images at a time.');
    for (const file of files) {
      if (
        !/^image\/(png|jpeg|gif|webp)$/.test(file.type) ||
        file.size > MAX_BYTES.image ||
        !file.size
      )
        throw Error('Choose a JPEG, PNG, GIF or WebP image up to 10 MB.');
    }
    return files.map((file) => {
      const ref = `local-${++this.serial}`;
      this.drafts.set(ref, { file });
      return { type: 'image', attrs: { ref } };
    });
  }

  async prepare(text: string, rich?: string | null) {
    validLength(text, rich);
    this.pending = [];
    if (!rich || !this.drafts.size) return rich;
    const doc: JSONContent = JSON.parse(rich);
    const nodes = imageNodes(doc);
    if (nodes.length > 8) throw Error('Insert up to eight images at a time.');
    for (const node of nodes) {
      const item = this.drafts.get(node.attrs?.ref);
      if (!item) continue;
      if (!item.ref) {
        const bytes = new Uint8Array(await item.file.arrayBuffer());
        const check = checkUpload(bytes, 'image');
        if (!check.ok) throw Error(check.error);
        const name = item.file.name.trim();
        const ext = name
          .slice(name.lastIndexOf('.') + 1)
          .toLowerCase()
          .replace(/^jpeg$/, 'jpg');
        if (
          !name.includes('.') ||
          name.length > 250 ||
          /[/\\\p{Cc}\p{Cf}]/u.test(name) ||
          ext !== check.type.ext
        )
          throw Error('Choose an image with a valid filename and matching extension.');
        const hash = await crypto.subtle.digest('SHA-256', bytes);
        item.ref = Array.from(new Uint8Array(hash, 0, 16), (n) =>
          n.toString(16).padStart(2, '0'),
        ).join('');
      }
      node.attrs = { ref: item.ref };
      this.pending.push(item);
    }
    const result = JSON.stringify(doc);
    validLength(text, result);
    return result;
  }

  async upload(ticketId: number, purpose: 'ticket' | 'comment') {
    const ids = new Set<number>();
    for (const item of this.pending) {
      item.id ??= (await uploadImage(ticketId, item.file, purpose)).id;
      ids.add(item.id);
    }
    return [...ids];
  }
}
