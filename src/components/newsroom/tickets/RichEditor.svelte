<script lang="ts">
import type { Editor } from '@tiptap/core';
import { onMount, tick } from 'svelte';
import type { Person, TicketFile } from '../../../core/newsroom';
import Avatar from '../Avatar.svelte';
import { failure, https } from './editorial';
import type { InlineImages } from './inlineImages';
import RichToolbar from './RichToolbar.svelte';
import { editDocument, imageNodes, mentionAt, mentionedIds, separateImages } from './richText';

let {
  label,
  text = $bindable(),
  rich = $bindable(),
  disabled = false,
  placeholder,
  people = [],
  onchange,
  images,
  attachments = [],
  onsubmit,
  focus = false,
}: {
  label: string;
  text: string;
  rich?: string | null;
  disabled?: boolean;
  placeholder: string;
  people?: Person[];
  onchange: (ids: number[], count: number) => void;
  images?: InlineImages;
  attachments?: TicketFile[];
  onsubmit?: () => void;
  focus?: boolean;
} = $props();
const uid = $props.id();
let root: HTMLDivElement;
let historyBoundary: (editor: Editor) => void;
let picker = $state<HTMLInputElement>();
let hints = $state<HTMLDivElement>();
let editor = $state.raw<Editor>();
let error = $state('');
let empty = $state(false);
let query = $state<string | null>(null);
let hovered = $state(0);
let dragging = $state(false);
const choices = $derived(
  query === null
    ? []
    : people
        .filter((person) =>
          person.name.toLocaleLowerCase().includes(query?.toLocaleLowerCase() ?? ''),
        )
        .slice(0, 8),
);
function suggest(current: Editor) {
  const { empty, $from: caret } = current.state.selection;
  // Do not reopen a suggestion after an accepted mention when the next word starts.
  let start = Math.max(0, caret.parentOffset - 90);
  caret.parent.nodesBetween(start, caret.parentOffset, (node, pos) => {
    if (node.marks.some((mark) => mark.type.name === 'mention'))
      start = Math.min(caret.parentOffset, pos + node.nodeSize);
  });
  const before = caret.parent.textBetween(start, caret.parentOffset, '\n', '\n');
  const next = people.length && empty && current.isFocused ? mentionAt(before) : null;
  if (query !== next) {
    query = next;
    hovered = 0;
    if (next !== null) void tick().then(() => hints?.scrollIntoView({ block: 'nearest' }));
  }
}
function mention(person: Person) {
  if (!editor || query === null) return;
  const to = editor.state.selection.from;
  editor
    .chain()
    .focus()
    .insertContentAt({ from: to - query.length - 1, to }, [
      {
        type: 'text',
        text: `@${person.name}`,
        marks: [{ type: 'mention', attrs: { personId: person.id } }],
      },
      { type: 'text', text: ' ' },
    ])
    .run();
  query = null;
}
function keys(e: KeyboardEvent) {
  if (e.isComposing) return false;
  if (query !== null) {
    if (e.key === 'Escape') {
      query = null;
      e.preventDefault();
      e.stopPropagation();
      return true;
    }
    if (choices.length && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab'].includes(e.key) && !e.shiftKey) {
      e.preventDefault();
      if (e.key === 'Enter' || e.key === 'Tab') mention(choices[hovered] ?? choices[0]);
      else {
        hovered = (hovered + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
        hints?.children[hovered]?.scrollIntoView({ block: 'nearest' });
      }
      return true;
    }
  }
  // ProseMirror consumes Escape. Preserve the dialog's own unsaved-work guard.
  if (e.key === 'Escape') {
    const dialog = root.closest('dialog[open]');
    if (dialog) {
      e.preventDefault();
      e.stopPropagation();
      dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
      return true;
    }
  }
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && onsubmit) {
    e.preventDefault();
    onsubmit();
    return true;
  }
  return false;
}
function files(list?: FileList | null, position?: number) {
  if (!list?.length || !images || !editor || disabled) return false;
  error = '';
  try {
    const nodes = images.insert(Array.from(list), imageNodes(editor.getJSON()).length);
    historyBoundary(editor);
    const chain = editor.chain().focus();
    if (position !== undefined) chain.setTextSelection(position);
    chain.insertContent(nodes).run();
    historyBoundary(editor);
  } catch (reason) {
    error = failure(reason);
  }
  return true;
}
onMount(() => {
  let alive = true;
  async function start() {
    try {
      const [{ Editor, Mark }, { default: StarterKit }, imageExtension] = await Promise.all([
        import('@tiptap/core'),
        import('@tiptap/starter-kit'),
        import('./imageNode'),
      ]);
      if (!alive) return;
      historyBoundary = imageExtension.historyBoundary;
      const content = editDocument(text, rich);
      editor = new Editor({
        element: root,
        injectCSS: false,
        editable: !disabled,
        enableContentCheck: true,
        content,
        extensions: [
          StarterKit.configure({
            heading: { levels: [2, 3] },
            horizontalRule: false,
            codeBlock: false,
            link: {
              openOnClick: false,
              defaultProtocol: 'https',
              isAllowedUri: (href) => https(href),
              HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer' },
            },
          }),
          imageExtension.imageNode(images, separateImages(attachments, content).inline),
          Mark.create({
            name: 'mention',
            inclusive: false,
            addAttributes() {
              return { personId: { default: null, rendered: false } };
            },
            renderHTML() {
              return ['span', { class: 'tagged' }, 0];
            },
          }),
        ],
        editorProps: {
          attributes: {
            role: 'textbox',
            'aria-label': label,
            'aria-multiline': 'true',
            class: 'writing',
            spellcheck: 'true',
          },
          handleKeyDown: (_view, e) => keys(e),
          handlePaste: (_view, e) => files(e.clipboardData?.files),
          handleDOMEvents: {
            drop: (view, e) => {
              dragging = false;
              if (!e.dataTransfer?.files.length) return false;
              e.preventDefault();
              const position = view.posAtCoords({ left: e.clientX, top: e.clientY });
              files(e.dataTransfer.files, position?.pos);
              return true;
            },
            dragover: (_v, e) => {
              if (images && e.dataTransfer?.types.includes('Files')) {
                dragging = true;
                e.preventDefault();
              }
              return false;
            },
            dragleave: () => {
              dragging = false;
              return false;
            },
          },
        },
        onBlur: ({ editor }) => {
          queueMicrotask(() => {
            if (alive && !editor.isFocused) query = null;
          });
        },
        onFocus: ({ editor }) => suggest(editor),
        onSelectionUpdate: ({ editor }) => suggest(editor),
        onUpdate: ({ editor }) => {
          const doc = editor.getJSON();
          empty = editor.isEmpty;
          text = empty ? '' : editor.getText({ blockSeparator: '\n' });
          rich = empty ? null : JSON.stringify(doc);
          onchange(people.length ? mentionedIds(doc, people) : [], imageNodes(doc).length);
          suggest(editor);
        },
      });
      empty = editor.isEmpty;
      if (focus) editor.commands.focus('end');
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
  if (editor && editor.isEditable === disabled) editor.setEditable(!disabled, false);
});
$effect(() => {
  const box = editor?.view.dom;
  if (!box) return;
  if (query !== null && choices[hovered]) {
    box.setAttribute('aria-controls', uid);
    box.setAttribute('aria-activedescendant', `${uid}-${hovered}`);
  } else {
    box.removeAttribute('aria-controls');
    box.removeAttribute('aria-activedescendant');
  }
});
</script>
<div class="editor" class:dragging class:comment={!!people.length}>
  {#if editor}<RichToolbar {editor} {disabled} onattach={images?()=>picker?.click():undefined}/>{/if}
  {#if images}<input bind:this={picker} hidden type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple onchange={e=>{files(e.currentTarget.files);e.currentTarget.value=''}}/>{/if}
  <div class="area" bind:this={root} class:empty data-placeholder={dragging?'Drop images here':placeholder}></div>
  {#if error}<p class="nr-error error" role="alert">{error}</p>{/if}
  {#if query!==null}
    <div class="mentions" role="listbox" aria-label="Mention a teammate" bind:this={hints} id={uid}>
      {#each choices as person,index (person.id)}
        <button type="button" role="option" id={uid+'-'+index} aria-label={person.name} aria-selected={index===hovered} tabindex="-1"
          onpointerdown={e=>e.preventDefault()} onclick={()=>mention(person)}><Avatar {person} size={24}/>{person.name}{#if person.position}<small>{person.position}</small>{/if}</button>
      {:else}<p class="nr-muted">No matching staff.</p>{/each}
    </div>
  {/if}
</div>
<style>
  .editor{position:relative;border:1px solid var(--nr-field-border);border-radius:6px;background:var(--nr-surface);min-width:0;color:var(--nr-dark);font-weight:400;font-size:15px;line-height:1.5}
  .editor:focus-within,.editor.dragging{border-color:var(--nr-field-focus)}
  .area{position:relative;min-height:var(--editor-min-height,104px)}
  .comment .area{min-height:72px}
  .area :global(.writing){min-height:inherit;padding:12px;white-space:pre-wrap;overflow-wrap:anywhere;outline-offset:-2px}
  .area :global(.writing:focus){outline:none}
  .area :global(.ticket-image){display:inline-block;position:relative;vertical-align:middle;min-width:36px;min-height:36px;max-width:calc(100% - 12px);margin:4px 6px}
  .area :global(.ticket-image img){display:block;max-width:100%;max-height:300px;border-radius:5px}
  .area :global(.ticket-image.ProseMirror-selectednode){outline:2px solid var(--nr-focus)}
  .area :global(.ticket-image button){position:absolute;top:4px;right:4px;width:28px;height:28px;border-radius:50%;color:var(--fixed-white);background:#19212bd9;font-size:20px;line-height:1;transition:transform 120ms}
  .area :global(.ticket-image button:active){transform:scale(.9)}
  .area :global(.writing[contenteditable=false] .ticket-image button){display:none}
  .area.empty:before{position:absolute;top:12px;left:12px;right:10px;content:attr(data-placeholder);pointer-events:none;color:var(--nr-muted)}
  .dragging .area{background:var(--nr-pale)}
  .area :global(.writing > * + *){margin-top:8px}
  .area :global(.writing ul),.area :global(.writing ol){padding-inline-start:24px}
  .area :global(.writing ul){list-style:disc}.area :global(.writing ul ul){list-style:circle}
  .area :global(.writing li){display:list-item;margin:4px 0}
  .area :global(.writing a){text-decoration:underline;color:var(--nr-link)}
  .area :global(.writing blockquote){margin:8px 0;padding-left:12px;border-left:3px solid var(--nr-border)}
  .area :global(.tagged){background:var(--nr-mention-bg);color:var(--nr-mention);border-radius:4px;font-weight:500}
  .area :global(.writing h2){font-size:18px}
  .mentions{position:absolute;bottom:calc(100% - 36px);left:0;z-index:3;background:var(--nr-surface);width:min(360px,100%);border-radius:6px;border:1px solid var(--nr-line);padding:4px;max-height:184px;overflow:auto;overscroll-behavior:contain;box-shadow:0 4px 12px #19212b0b}
  .mentions button{display:flex;justify-content:flex-start;min-height:40px;padding:4px 8px;width:100%;border-radius:4px;font-size:14px;text-align:left}
  .mentions button[aria-selected=true]{background:var(--nr-mention-bg)}
  .mentions button:hover{background:var(--nr-column)}
  .mentions small{color:var(--nr-muted);margin-left:auto}
  .mentions p,.error{padding:8px}
  @media(max-width:600px){.editor{font-size:16px}.mentions button{min-height:44px}}
</style>
