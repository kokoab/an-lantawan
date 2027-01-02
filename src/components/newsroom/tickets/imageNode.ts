import { type Editor, Node } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import type { TicketFile } from '../../../core/newsroom';
import type { InlineImages } from './inlineImages';
import { previewOf } from './richText';

// Keep a paste or removal separate from adjacent typing in the undo stack.
export function historyBoundary(editor: Editor) {
  editor.view.dispatch(closeHistory(editor.state.tr));
}

export function imageNode(images: InlineImages | undefined, saved: Map<string, TicketFile>) {
  return Node.create({
    name: 'image',
    group: 'inline',
    inline: true,
    atom: true,
    addAttributes() {
      return { ref: { default: null, rendered: false } };
    },
    renderHTML() {
      return ['span', { class: 'ticket-image' }, '[Image]'];
    },
    addNodeView() {
      return ({ node, editor, getPos }) => {
        const dom = document.createElement('span');
        dom.className = 'ticket-image';
        dom.contentEditable = 'false';
        const img = document.createElement('img');
        const local = images?.drafts.get(node.attrs.ref)?.file;
        const attachment = saved.get(node.attrs.ref);
        const src = attachment && previewOf(attachment);
        img.alt = local?.name || attachment?.name || 'Image unavailable';
        const reader = new FileReader();
        if (local) {
          reader.onload = () => {
            if (typeof reader.result === 'string') img.src = reader.result;
          };
          reader.readAsDataURL(local);
        } else if (src) img.src = src;
        dom.appendChild(img);
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = '×';
        remove.setAttribute('aria-label', `Remove ${img.alt}`);
        remove.title = 'Remove image';
        remove.onmousedown = (e) => e.preventDefault();
        remove.onclick = () => {
          const from = getPos();
          if (editor.isEditable && from !== undefined) {
            historyBoundary(editor);
            editor
              .chain()
              .focus()
              .deleteRange({ from, to: from + node.nodeSize })
              .run();
            historyBoundary(editor);
          }
        };
        dom.appendChild(remove);
        return { dom, stopEvent: (e) => e.target === remove, destroy: () => reader.abort() };
      };
    },
  });
}
