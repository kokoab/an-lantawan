<script lang="ts">
import type { Editor } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { onDestroy, onMount, untrack } from 'svelte';
import TrashIcon from '../../../assets/icons/admin/trash.svg?raw';
import Icon from '../../newsroom/Icon.svelte';
import { dragBlock } from '../../newsroom/projects/board-drag';

let {
  editor,
  getPos,
  initial,
}: {
  editor: Editor;
  getPos: () => number | undefined;
  initial: Node;
} = $props();

const id = $props.id();
const LABEL: Record<string, string> = {
  image: 'Photo',
  infoBox: 'Info box',
  chart: 'Chart',
  embed: 'Video',
  horizontalRule: 'Divider',
};
let node = $state.raw(untrack(() => initial));
const n = $derived({ type: node.type.name, attrs: node.attrs });
let i = $state(0);
let count = $state(1);
export function update(next: Node) {
  node = next;
}

function refresh() {
  const pos = getPos();
  if (pos === undefined) return;
  const resolved = editor.state.doc.resolve(pos);
  i = resolved.index();
  count = resolved.parent.childCount;
}

onMount(() => {
  refresh();
  editor.on('update', refresh);
  return () => {
    editor.off('update', refresh);
  };
});

function move(to: number) {
  const pos = getPos();
  if (pos === undefined || to === i || to < 0 || to >= count) return;
  const dest = editor.state.doc.resolve(pos).posAtIndex(to > i ? to + 1 : to);
  const tr = editor.state.tr.delete(pos, pos + node.nodeSize);
  const target = tr.mapping.map(dest);
  editor.view.dispatch(tr.insert(target, node));
  const element = editor.view.nodeDOM(target);
  if (element instanceof HTMLElement) element.querySelector<HTMLElement>('.grip')?.focus();
}

let cancelDrag: (() => void) | undefined;
onDestroy(() => cancelDrag?.());
function startDrag(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || count < 2) return;
  const block = (event.currentTarget as HTMLElement).closest<HTMLElement>('.block');
  if (!block) return;
  cancelDrag?.();
  cancelDrag = dragBlock(event, block, move);
}

function remove() {
  const pos = getPos();
  if (pos !== undefined) editor.view.dispatch(editor.state.tr.delete(pos, pos + node.nodeSize));
}

function setAttr(name: string, value: unknown) {
  const pos = getPos();
  if (pos !== undefined) editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, name, value));
}

function setRow(r: number, field: string, value: unknown) {
  const rows = [...node.attrs.rows];
  rows[r] = { ...rows[r], [field]: value };
  setAttr('rows', rows);
}
const addRow = (blank: Record<string, unknown>) => setAttr('rows', [...node.attrs.rows, blank]);
const removeRow = (r: number) =>
  setAttr(
    'rows',
    node.attrs.rows.filter((_: unknown, n: number) => n !== r),
  );
</script>

<section class="block" class:wide={n.type === 'image' || n.type === 'infoBox' || n.type === 'chart'} aria-label={LABEL[n.type] ?? 'Block'}>
  <header class="block-head">
    <span class="block-label">
      {#if count > 1}
        <button type="button" class="grip" title="Drag to reorder or use the arrow keys"
          aria-label={`Move ${LABEL[n.type] ?? 'block'} ${i + 1}`} aria-keyshortcuts="ArrowUp ArrowDown"
          onpointerdown={(e) => startDrag(e)}
          onkeydown={(e) => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              move(i + (e.key === 'ArrowUp' ? -1 : 1));
            }
          }}><Icon name="grip-vertical" size={17} /></button>
      {/if}
      {LABEL[n.type] ?? 'Block'}
    </span>
    <span class="block-actions">
      <button type="button" class="nr-icon-button up" title="Move up" aria-label="Move up" onclick={() => move(i - 1)} disabled={i === 0}><Icon name="chevron-down" size={17}/></button>
      <button type="button" class="nr-icon-button" title="Move down" aria-label="Move down" onclick={() => move(i + 1)} disabled={i === count - 1}><Icon name="chevron-down" size={17}/></button>
      <button type="button" class="nr-icon-button danger" aria-label="Remove block" title="Remove block" onclick={() => remove()}><Icon name="trash-2" size={16}/></button>
    </span>
  </header>

  {#if n.type === 'image'}
    {#if n.attrs?.key}<img class="photo" src={`/media/${n.attrs.key}`} alt="" />{/if}
    <input type="text" aria-label="Caption" placeholder="Caption" maxlength="500" value={n.attrs?.caption ?? ''} oninput={(e) => setAttr('caption', e.currentTarget.value)} />
    <input type="text" aria-label="Describe the photo" placeholder="Describe the photo for people who can’t see it" maxlength="300" value={n.attrs?.alt ?? ''} oninput={(e) => setAttr('alt', e.currentTarget.value)} />
  {:else if n.type === 'infoBox'}
    <div class="field">
      <label for={`box-${id}`}>Box title</label>
      <input id={`box-${id}`} type="text" maxlength="120" value={n.attrs.title} oninput={(e) => setAttr('title', e.currentTarget.value)} />
    </div>
    {#each n.attrs.rows as row, r}
      <div class="box-row">
        <input type="text" aria-label={`Row ${r + 1} label`} maxlength="80" value={row.label} oninput={(e) => setRow(r, 'label', e.currentTarget.value)} />
        <textarea rows="2" aria-label={`Row ${r + 1} text`} maxlength="600" value={row.text} oninput={(e) => setRow(r, 'text', e.currentTarget.value)}></textarea>
        <button type="button" class="link-button danger" onclick={() => removeRow(r)}>{@html TrashIcon} Remove</button>
      </div>
    {/each}
    <button type="button" class="link-button" onclick={() => addRow({ label: '', text: '' })}>Add a row</button>
  {:else if n.type === 'chart'}
    <div class="field">
      <label for={`chart-${id}`}>Chart title</label>
      <input id={`chart-${id}`} type="text" maxlength="120" value={n.attrs.title} oninput={(e) => setAttr('title', e.currentTarget.value)} />
    </div>
    <div class="field">
      <span class="label">Show as</span>
      <div class="segmented" role="radiogroup" aria-label="Show as">
        {#each [['bars', 'Bars'], ['line', 'Line'], ['table', 'Table']] as [value, label]}
          <button type="button" role="radio" aria-checked={n.attrs.kind === value} class:on={n.attrs.kind === value} onclick={() => setAttr('kind', value)}>{label}</button>
        {/each}
      </div>
    </div>
    <div class="chart-rows">
      <span class="label">Label</span><span class="label">Value</span><span class="label">Highlight</span><span></span>
      {#each n.attrs.rows as row, r}
        <input type="text" aria-label={`Row ${r + 1} label`} maxlength="60" value={row.label} oninput={(e) => setRow(r, 'label', e.currentTarget.value)} />
        <input type="text" inputmode="decimal" aria-label={`Row ${r + 1} value`} value={row.value} oninput={(e) => setRow(r, 'value', e.currentTarget.value)} />
        <label class="switch"><input type="checkbox" checked={row.highlight} onchange={(e) => setRow(r, 'highlight', e.currentTarget.checked)} /><span class="visually-hidden">Highlight row {r + 1}</span></label>
        <button type="button" class="link-button danger" aria-label={`Remove row ${r + 1}`} onclick={() => removeRow(r)}>{@html TrashIcon}</button>
      {/each}
    </div>
    <button type="button" class="link-button" onclick={() => addRow({ label: '', value: '', highlight: false })}>Add a row</button>
    <div class="field">
      <label for={`source-${id}`}>Source</label>
      <textarea id={`source-${id}`} rows="2" maxlength="300" value={n.attrs.source} oninput={(e) => setAttr('source', e.currentTarget.value)}></textarea>
    </div>
    <p class="hint">Highlighted rows use the yellow fill on the site.</p>
  {:else if n.type === 'embed'}
    <input type="url" aria-label="YouTube or Google Drive link" value={n.attrs?.url ?? ''} oninput={(e) => setAttr('url', e.currentTarget.value)} />
  {:else if n.type === 'horizontalRule'}
    <hr />
  {/if}
</section>

<style>
  .block {
    white-space: normal;
    scroll-margin-top: 104px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px;
    border: 1px solid var(--grey-300);
    background: var(--white);
  }
  .block, .segmented {
    border-radius: 6px;
    min-width: 0;
  }
  .block:focus-within {
    border-color: var(--nr-field-focus);
  }
  .block-label {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .grip {
    width: 30px;
    height: 30px;
    margin: -5px 0 -5px -7px;
    color: var(--nr-muted);
    cursor: grab;
    touch-action: none;
    user-select: none;
    border-radius: 4px;
  }
  .grip:hover { background: var(--nr-pale); }
  .block:global(.is-dragging) {
    position: fixed;
    z-index: 100;
    inset: 0 auto auto 0;
    pointer-events: none;
    overflow: hidden;
    border-color: var(--nr-drag-border);
    background: var(--nr-drag-bg);
    box-shadow: 0 8px 20px #141c2e29;
  }
  .block-head {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
  }
  .block-label,
  .label {
    font-size: 13px;
    font-weight: 500;
    line-height: 16px;
    color: var(--grey-600);
  }
  .block-actions {
    display: flex;
    gap: 2px;
    opacity: 0;
  }
  .block-actions button { width: 32px; min-height: 32px; }
  .up :global(svg) { transform: rotate(180deg); }
  .block-actions .danger:hover { color: var(--red); }
  .block:hover .block-actions,
  .block:focus-within .block-actions {
    opacity: 1;
  }
  @media (hover: none), (max-width: 767px) {
    .block-actions { opacity: 1; }
    .block-actions button { width: 36px; min-height: 36px; }
    .grip { width: 40px; height: 40px; }
  }
  .box-row :global(svg),
  .chart-rows :global(svg) {
    width: 13px;
    height: 13px;
    vertical-align: -2px;
  }
  .block-actions button:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .photo {
    width: 100%;
    max-height: 380px;
    object-fit: cover;
    border: 1px solid var(--grey-300);
  }
  .box-row {
    display: grid;
    grid-template-columns: 1fr;
    gap: 8px;
  }
  .segmented {
    overflow: hidden;
    display: inline-flex;
    align-self: flex-start;
    border: 1px solid var(--grey-300);
  }
  .segmented button {
    padding: 8px 14px;
    border: 0;
    border-left: 1px solid var(--grey-300);
    background: var(--white);
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
  }
  .segmented button:first-child {
    border-left: 0;
  }
  .segmented .on {
    background: var(--ink);
    color: var(--white);
  }
  .chart-rows {
    display: grid;
    grid-template-columns: 1fr 1fr auto auto;
    align-items: center;
    gap: 8px 10px;
  }
  hr {
    width: 100%;
    margin: 4px 0;
    border: 0;
    border-top: 1px solid var(--grey-300);
  }
  @media (min-width: 768px) {
    .box-row {
      grid-template-columns: 140px 1fr auto;
      align-items: start;
    }
  }
</style>
