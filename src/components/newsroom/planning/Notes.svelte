<script lang="ts">
import type { Editor, JSONContent } from '@tiptap/core';
import { onMount } from 'svelte';
import { failure, https } from '../tickets/editorial';

let {
  label,
  content,
  editable,
  activate,
  onchange,
  primary = false,
  full = false,
}: {
  label: string;
  content: JSONContent;
  editable: boolean;
  primary?: boolean;
  full?: boolean;
  activate: (editor: Editor) => void;
  onchange: (value: JSONContent) => void;
} = $props();
let root: HTMLDivElement;
let editor = $state.raw<Editor>();
let empty = $state(false);
let error = $state('');
onMount(() => {
  let alive = true;
  async function start() {
    try {
      const [{ Editor }, { default: StarterKit }] = await Promise.all([
        import('@tiptap/core'),
        import('@tiptap/starter-kit'),
      ]);
      if (!alive) return;
      editor = new Editor({
        element: root,
        injectCSS: false,
        editable,
        content: $state.snapshot(content),
        enableContentCheck: true,
        extensions: [
          StarterKit.configure({
            blockquote: false,
            codeBlock: false,
            code: false,
            horizontalRule: false,
            strike: false,
            heading: { levels: [2, 3] },
            link: {
              openOnClick: false,
              isAllowedUri: (href) => https(href),
              defaultProtocol: 'https',
              HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer' },
            },
          }),
        ],
        editorProps: {
          attributes: {
            class: 'plan-notes',
            role: 'textbox',
            'aria-label': label,
            'aria-multiline': 'true',
          },
        },
        onFocus: ({ editor }) => activate(editor),
        onContentError: () => {
          error = 'These notes couldn’t be opened. Check a previous version.';
        },
        onUpdate: ({ editor }) => {
          empty = editor.isEmpty;
          onchange(editor.getJSON());
        },
      });
      empty = editor.isEmpty;
      if (primary) activate(editor);
    } catch (reason) {
      error = failure(reason);
    }
  }
  void start();
  return () => {
    alive = false;
    editor?.destroy();
  };
});
$effect(() => {
  if (editor && editor.isEditable !== editable) editor.setEditable(editable, false);
});
</script>
{#if error}<p class="nr-error" role="alert">{error}</p>{/if}
<div class="notes" class:full bind:this={root} class:empty data-placeholder={label}></div>
<style>
 .notes{position:relative}
 .notes :global(.plan-notes){min-height:32px;padding:4px 0;font-size:16px;line-height:24px;white-space:pre-wrap;border-radius:6px;overflow-wrap:anywhere}
 .notes.full :global(.plan-notes){min-height:clamp(240px,42dvh,540px)}
 .notes :global(.plan-notes:focus){outline:none;box-shadow:none}
 .notes :global(.plan-notes> * + *){margin-top:4px}
 .notes :global(.plan-notes a){text-decoration:underline}
 .notes :global(.plan-notes ul),.notes :global(.plan-notes ol){padding-left:22px}
 .notes.empty::before{content:attr(data-placeholder);color:var(--nr-muted);position:absolute;inset:6px auto auto;pointer-events:none}
</style>
