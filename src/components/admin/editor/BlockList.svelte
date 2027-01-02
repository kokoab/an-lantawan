<script lang="ts">
import type { Editor, JSONContent } from '@tiptap/core';
import { validStoryLink } from '../../../core/content/validate';
import RichToolbar from '../../newsroom/tickets/RichToolbar.svelte';
import RichText from './RichText.svelte';

let {
  body = $bindable(),
  onaddphoto,
  onimages,
}: {
  body: JSONContent;
  onaddphoto?: (position: number) => void;
  onimages?: (position: number, files: File[]) => void;
} = $props();

let editor = $state.raw<Editor>();
let toolbar = $state.raw<RichToolbar>();

// Insert between top-level nodes, even when the cursor is inside a list or quote.
export function addPhoto(at: number, attrs: Record<string, unknown>) {
  if (!editor) return 0;
  const { doc, schema, tr } = editor.state;
  const anchor = doc.resolve(Math.min(at, doc.content.size));
  const pos = anchor.depth ? anchor.after(1) : anchor.pos;
  const node = schema.nodes.image.create(attrs);
  editor.view.dispatch(tr.insert(pos, node).scrollIntoView());
  const element = editor.view.nodeDOM(pos);
  if (element instanceof HTMLElement) element.querySelector('input')?.focus();
  return pos + node.nodeSize;
}
</script>

<div class="blocks">
  {#if editor}
    <div class="body-tools">
      <RichToolbar bind:this={toolbar} {editor} validLink={validStoryLink}
        linkError="Enter a web address, a site path starting with / or a mailto link."
        onattach={onaddphoto ? () => {
          const from = editor?.state.selection.$from;
          if (from) onaddphoto?.(from.depth ? from.after(1) : from.pos);
        } : undefined} />
    </div>
  {/if}
  <RichText bind:editor bind:body {onimages} onlink={() => toolbar?.toggleLink()} />
</div>
<style>
  .blocks {
    border: 1px solid var(--nr-field-border);
    border-radius: 6px;
    min-width: 0;
  }
  .blocks:focus-within { border-color: var(--nr-field-focus); }
  .body-tools {
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--nr-surface);
    border-radius: 6px 6px 0 0;
  }
  .body-tools :global(.tools) { border-radius: inherit; }
</style>
