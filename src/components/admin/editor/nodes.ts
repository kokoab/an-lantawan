import { Node, type NodeViewRenderer } from '@tiptap/core';

// Keep the stored story schema. Only non-text blocks need custom editing controls.
const defaults = {
  image: { mediaId: null, key: null, alt: '', caption: '' },
  embed: { provider: 'youtube', url: '' },
  infoBox: { title: '', rows: [{ label: '', text: '' }] },
  chart: {
    title: '',
    kind: 'bars',
    rows: [{ label: '', value: '', highlight: false }],
    source: '',
  },
  horizontalRule: {},
};

export function storyNodes(view: NodeViewRenderer) {
  return Object.entries(defaults).map(([name, attrs]) =>
    Node.create({
      name,
      group: 'block',
      atom: true,
      addAttributes() {
        return Object.fromEntries(
          Object.entries(attrs).map(([key, value]) => [key, { default: value, rendered: false }]),
        );
      },
      renderHTML() {
        return ['div', { 'data-story-block': name }];
      },
      addNodeView() {
        return view;
      },
    }),
  );
}
