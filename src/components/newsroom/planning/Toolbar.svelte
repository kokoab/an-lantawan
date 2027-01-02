<script lang="ts">
import type { Editor } from '@tiptap/core';
import type { WorkspaceProps } from '../../../core/newsroom';
import EventPicker from '../EventPicker.svelte';
import Icon from '../Icon.svelte';
import RichToolbar from '../tickets/RichToolbar.svelte';

let {
  editor,
  add,
  hasTable,
  tableHidden = false,
  data,
  projectId,
  mutate,
  createEvent,
  addEvent,
}: Pick<WorkspaceProps, 'data' | 'mutate'> & {
  editor?: Editor;
  add: () => void;
  hasTable: boolean;
  tableHidden?: boolean;
  projectId: number;
  createEvent: () => void;
  addEvent: (id: number | null) => void;
} = $props();
</script>

<div class="bar" role="group" aria-label="Format plan notes">
  {#if editor}<RichToolbar {editor} headingChoices/>{/if}
  <div class="actions">
    {#if data.projectEvents?.some(event=>event.projectId===projectId)}
      <div class="pick">
        <EventPicker {data} {projectId} {mutate} hideLabel compact picker allowCreate={false} value={null} label="Add existing event" placeholder="Add existing event" onchange={addEvent}/>
      </div>
    {/if}
    {#if data.permissions.includes('tickets')}
      <button type="button" class="nr-button quiet" onclick={createEvent}>
        <Icon name="calendar-days" size={16}/>Create event
      </button>
    {/if}
    <button type="button" class="nr-button quiet" onclick={add}>
      <Icon name={hasTable&&!tableHidden?'plus':'table-2'} size={16}/>{tableHidden?'Restore ticket table':hasTable?'Add ticket row':'Insert ticket table'}
    </button>
  </div>
</div>
<style>
  .bar{border-radius:8px 8px 0 0;display:flex;align-items:center;gap:4px;flex-wrap:wrap;min-height:48px;padding:3px 6px;background:var(--nr-pale);border-bottom:1px solid var(--grey-300)}
  .bar :global(.tools){border-bottom:0;padding-block:0}
  .bar :global(.link){flex-basis:100%;order:2}
  .actions{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-left:auto;min-width:0}
  .pick{width:180px;max-width:100%}
  .pick :global(.trigger){min-height:34px;font-size:14px;padding:6px 10px}
  @media(max-width:767px){.actions{width:100%}.pick{width:100%}.pick :global(.trigger){min-height:44px}}
  .actions .nr-button{padding-inline:8px}
</style>
