<script lang="ts">
import type { Snippet } from 'svelte';
import type { ProjectEvent, Ticket, WorkspaceProps } from '../../../core/newsroom';
import { eventLabel } from '../../../core/newsroom-fields';
import Icon from '../Icon.svelte';
import Stage from '../Stage.svelte';
import Popover from './Popover.svelte';

let {
  grip,
  dragHeader,
  event,
  eventId,
  tickets,
  openTicket,
  editable,
  canEdit,
  open,
  count,
  drafts,
  selected,
  full,
  toggle,
  add,
  edit,
  deleteEvent,
  remove,
}: {
  grip?: Snippet<[string]>;
  dragHeader?: (e: PointerEvent, title: string) => void;
  event?: ProjectEvent;
  eventId: number | null;
  tickets: Ticket[];
  openTicket: WorkspaceProps['openTicket'];
  editable: boolean;
  canEdit: boolean;
  open: boolean;
  count: number;
  drafts: number;
  selected: number;
  full: boolean;
  toggle: () => void;
  add: () => void;
  edit: (event: ProjectEvent) => void;
  deleteEvent: (event: ProjectEvent) => void;
  remove: () => void;
} = $props();

const title = $derived(event?.name ?? (eventId ? 'Unavailable event' : 'Standalone tickets'));
const dates = $derived(
  event ? eventLabel({ eventDate: event.startDate, eventEnd: event.endDate }) : '',
);
</script>

<div class="group" class:standalone={!eventId}>
  {@render grip?.(title)}
  <button type="button" class="summary" class:movable={!!dragHeader} aria-expanded={open} onclick={toggle}
    onpointerdown={e=>{if(e.pointerType!=='touch')dragHeader?.(e,title)}}>
    <span class="chevron" class:open><Icon name="chevron-right" size={16}/></span>
    <strong>{title}</strong>
    {#if dates}<span class="date"><Icon name="calendar-days" size={14}/>{dates}</span>{/if}
    {#if event}
      <span class="state" class:done={event.completed}>
        <Icon name={event.completed?'circle-check':'circle'} size={13}/>{event.completed?'Completed':'Open'}
      </span>
      <span>{event.publishedCount} of {event.ticketCount} published</span>
    {/if}
    {#if drafts}<span>{drafts} {drafts===1?'draft':'drafts'}</span>{/if}
    {#if selected}<span class="selected">{selected} selected</span>{/if}
  </button>
  {#if eventId && (editable || event?.ticketCount || event?.driveFolderUrl)}
    <div class="buttons">
      {#if event}
        {#if event.ticketCount}
          <Popover icon="list" caption="Tickets" label={'View tickets for '+title}>
            {#snippet children(close)}
              <strong>{title}</strong>
              {#each tickets as ticket (ticket.id)}
                <button type="button" onclick={()=>{close();openTicket({id:ticket.id})}}>
                  <span class="entry"><span>{ticket.key} · {ticket.title}</span><Stage stage={ticket.stage}/></span>
                </button>
              {/each}
              {#if tickets.length<event.ticketCount}<p class="nr-muted">Load older tickets in List to see the full history.</p>{/if}
            {/snippet}
          </Popover>
        {/if}
        {#if event.driveFolderUrl}<a class="nr-icon-button" href={event.driveFolderUrl} target="_blank" rel="noopener" aria-label={'Open Drive folder for '+title} title="Open event folder"><Icon name="folder" size={16}/></a>{/if}
        {#if editable && canEdit}
          <button type="button" class="nr-icon-button" aria-label={'Edit event '+title} title="Edit event" onclick={()=>edit(event!)}><Icon name="pencil" size={15}/></button>
          <button type="button" class="nr-icon-button delete" aria-label={'Delete event '+title} title="Delete event" onclick={()=>deleteEvent(event!)}><Icon name="trash-2" size={16}/></button>
        {/if}
        {#if editable}<button type="button" class="nr-button quiet add" disabled={full} aria-label={'Add draft to '+title} onclick={add}><Icon name="plus" size={16}/>Add draft</button>{/if}
      {/if}
      {#if editable && !count}
        <button type="button" class="nr-icon-button" aria-label={'Remove '+title+' from this tab'} title="Remove from this tab" onclick={remove}><Icon name="x" size={16}/></button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .group{display:flex;align-items:center;gap:6px;padding:5px 10px;width:100cqw;position:sticky;left:0}
  .summary,.buttons,.state,.date{display:flex;align-items:center}
  .summary{min-width:0;flex:1;flex-wrap:wrap;gap:6px 14px;justify-content:flex-start;text-align:left;min-height:36px;color:var(--nr-muted);font-size:13px;font-weight:400;padding:4px}
  .summary.movable{cursor:grab}
  .summary:hover strong{color:var(--nr-link)}
  strong{font-size:15px;font-weight:600;color:var(--nr-dark);overflow-wrap:anywhere}
  .chevron{display:flex;transition:transform var(--t-hover) var(--settle);margin-right:-6px}
  .chevron.open{transform:rotate(90deg)}
  .state,.date{gap:5px}
  .state,.selected{border-radius:5px;padding:2px 6px;font-size:12px;font-weight:500;background:var(--nr-column);color:var(--nr-dark)}
  .done{background:var(--nr-published-bg,#e1f1e9);color:var(--nr-published-text,#22634b)}
  .selected{background:var(--nr-selection)}
  .entry{display:grid;justify-items:start;gap:4px;min-width:0}
  .buttons{flex:none;gap:4px;flex-wrap:wrap;justify-content:flex-end;max-width:100%}
  .delete:hover,.delete:focus-visible{color:var(--red)}
  .buttons .nr-button{font-size:13px;min-height:32px}
  .standalone .summary strong{font-size:14px}
  @container(max-width:680px){
    .group{padding:5px 8px;flex-wrap:wrap;gap:0}
    .summary{flex-basis:calc(100% - 40px);min-height:44px;gap:5px 10px}
    .buttons{margin-left:auto}
    .buttons .nr-button,.buttons .nr-icon-button{min-height:44px}
  }
</style>
