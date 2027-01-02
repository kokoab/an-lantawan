<script lang="ts">
import { Editor, Extension, type JSONContent } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { mount, onMount, unmount } from 'svelte';
import { validStoryLink } from '../../../core/content/validate';
import { storyNodes } from './nodes';
import StoryBlock from './StoryBlock.svelte';

let {
  body = $bindable(),
  editor = $bindable(),
  onlink,
  onimages,
}: {
  body: JSONContent;
  editor: Editor | undefined;
  onlink: () => void;
  onimages?: (position: number, files: File[]) => void;
} = $props();

let element: HTMLDivElement;
let empty = $state(true);

const keys = Extension.create({
  name: 'storyKeys',
  addKeyboardShortcuts() {
    return {
      'Mod-k': () => {
        onlink();
        return true;
      },
    };
  },
});

function insertImages(data: DataTransfer | null, pos?: number) {
  if (!editor || !onimages || !data?.files.length) return false;
  const images = Array.from(data.files).filter((file) => file.type.startsWith('image/'));
  if (!images.length) return false;
  const anchor = editor.state.doc.resolve(pos ?? editor.state.selection.from);
  onimages(anchor.depth ? anchor.after(1) : anchor.pos, images);
  return true;
}

onMount(() => {
  const instance = new Editor({
    element,
    injectCSS: false,
    extensions: [
      StarterKit.configure({
        trailingNode: false,
        code: false,
        codeBlock: false,
        strike: false,
        horizontalRule: false,
        heading: { levels: [2, 3, 4] },
        link: {
          openOnClick: false,
          autolink: true,
          defaultProtocol: 'https',
          isAllowedUri: validStoryLink,
          protocols: ['https', 'mailto'],
          HTMLAttributes: { rel: 'noopener noreferrer', target: null },
        },
      }),
      keys,
      ...storyNodes(({ node, getPos, editor }) => {
        const dom = document.createElement('div');
        dom.contentEditable = 'false';
        dom.dataset.block = node.type.name;
        const component = mount(StoryBlock, {
          target: dom,
          props: { editor, getPos, initial: node },
        });
        return {
          dom,
          update(next) {
            if (next.type !== node.type) return false;
            component.update(next);
            return true;
          },
          stopEvent: () => true,
          ignoreMutation: () => true,
          destroy: () => {
            void unmount(component);
          },
        };
      }),
    ],
    content: body,
    editorProps: {
      handlePaste: (_, event) => {
        const data = event.clipboardData;
        // Preserve formatted text in a mixed clipboard, including Google Docs.
        if (data?.getData('text/plain')) return false;
        return insertImages(data);
      },
      handleDrop: (view, event) =>
        insertImages(
          event.dataTransfer,
          view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos,
        ),
      attributes: () => ({
        class: 'rt',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': 'Story body',
      }),
    },
    onUpdate: ({ editor: e }) => {
      empty = e.isEmpty;
      body = e.getJSON();
    },
  });
  editor = instance;
  empty = instance.isEmpty;
  return () => instance.destroy();
});
</script>

<div class="rt-frame" class:empty data-placeholder="Write the story or paste from Google Docs…" bind:this={element}></div>

<style>
  .rt-frame { padding: 12px; position: relative; }
  .rt-frame :global(.rt) {
    min-height: 120px;
    scroll-margin-top: 120px;
    outline: none;
    font-size: 16px;
    line-height: 26px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .rt-frame :global(.rt p) {
    margin: 0;
  }
  .rt-frame :global(.rt ul),
  .rt-frame :global(.rt ol) {
    margin: 0;
    padding-left: 22px;
  }
  .rt-frame :global(.rt ul) { list-style: disc; }
  .rt-frame :global(.rt ol) { list-style: decimal; }
  .rt-frame :global(.rt li) { display: list-item; }
  .rt-frame :global(.rt blockquote) {
    margin: 0;
    padding-left: 12px;
    border-left: 3px solid var(--nr-border);
    font-size: 19px;
    font-weight: 600;
  }
  .rt-frame :global(.rt a) {
    color: var(--nr-link);
    text-decoration: underline;
    text-underline-offset: var(--underline-offset);
  }
  .rt-frame :global(.rt h2),
  .rt-frame :global(.rt h3),
  .rt-frame :global(.rt h4) {
    margin: 0;
    font-size: 20px;
    font-weight: 700;
  }
  .rt-frame :global(.rt > :first-child ~ *) { margin-top: 12px; }
  .rt-frame.empty::before {
    position: absolute;
    inset: 12px;
    line-height: 26px;
    content: attr(data-placeholder);
    color: var(--grey-600);
    pointer-events: none;
  }
</style>
