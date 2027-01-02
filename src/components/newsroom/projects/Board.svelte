<script lang="ts">
import { onDestroy, tick } from 'svelte';
import { compareBoardCards } from '../../../core/board-order';
import type { Activity, Stage, Ticket } from '../../../core/newsroom';
import { canMoveTicket } from '../../../core/newsroom-rules';
import Avatar from '../Avatar.svelte';
import Icon from '../Icon.svelte';
import Select from '../Select.svelte';
import { newTicketRow } from '../tickets/editorial';
import BoardComposer, { type BoardDraft } from './BoardComposer.svelte';
import { dragCard, type Placement } from './board-drag';
import { assigneeRows } from './board-groups';
import { byPosting, type Filters, type ProjectProps, stageIcons } from './display';
import TicketCard from './TicketCard.svelte';
import './board.css';

let {
  grouped,
  project,
  tickets,
  people,
  data,
  today,
  openTicket,
  mutate,
  setDirty,
  refresh,
  navigate,
  showList,
  filters = $bindable(),
}: ProjectProps & {
  grouped: boolean;
  showList: (selection: Partial<Filters>) => void;
  filters: Filters;
} = $props();
let position = $state(0);
let dragged = $state<Ticket>();
let board: HTMLDivElement;
let cancelDrag: (() => void) | undefined;
type Move = Placement & { ticket: Ticket };
let pending = $state.raw<Move>();
let menu = $state<Stage>();
const moving = $derived(!!pending);
let error = $state('');
let message = $state('');
let returning = $state.raw<Move>();
let note = $state('');
let dialog: HTMLDialogElement;
const visible = $derived(
  project.columns.filter((column) => !filters.stage || filters.stage === column.stage),
);
const current = $derived(Math.min(position, visible.length - 1));
const lanes = $derived(
  visible.map((column) => {
    const items = tickets
      .filter((t) => t.stage === column.stage && t.id !== pending?.ticket.id)
      .sort(column.stage === 'published' ? (a, b) => byPosting(b, a) : compareBoardCards);
    if (pending?.stage === column.stage) {
      const index = items.findIndex((t) => t.id === pending?.beforeId);
      items.splice(index < 0 ? items.length : index, 0, { ...pending.ticket, stage: column.stage });
    }
    return { ...column, items };
  }),
);
const rows = $derived(grouped ? assigneeRows(lanes, data.me, people, filters.person) : []);
let collapsed = $state<number[]>([]);
let sourceRow = $state(0);
function rowLanes(id: number) {
  return rows.find((row) => row.id === id)?.lanes ?? lanes;
}
const canCreate = $derived(!project.archived && data.permissions.includes('tickets'));
const workflow = $derived(data.permissions.includes('workflow'));
let draft = $state<BoardDraft>();
const hasLane = $derived(
  !!draft &&
    visible.some((c) => c.stage === draft?.stage) &&
    (grouped
      ? rows.some((r) => r.id === draft?.rowId && !collapsed.includes(r.id))
      : draft.rowId === 0),
);
function compose(stage: Stage, rowId: number) {
  if (draft) return;
  const person = grouped ? rowId : filters.person;
  const eventDate = /^\d{4}-\d{2}-\d{2}$/.test(filters.date) ? filters.date : undefined;
  const row = newTicketRow(project, { stage, eventDate }, person);
  if (filters.type) row.type = filters.type;
  if (filters.output) row.output = filters.output;
  if (filters.eventId > 0) row.eventId = filters.eventId;
  draft = { stage, rowId, row };
  error = message = '';
}
function done(id?: number) {
  if (!draft) return;
  const { rowId, stage } = draft;
  draft = undefined;
  setDirty(false);
  if (id) message = 'Ticket created.';
  void tick().then(() => {
    const lane = board?.querySelector(`[data-row="${rowId}"] [data-stage="${stage}"]`);
    const focus =
      lane?.querySelector<HTMLElement>(id ? `[data-ticket="${id}"]` : '.add') ??
      lane?.querySelector<HTMLElement>('.add');
    focus?.focus({ preventScroll: true });
    focus?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
}
const projectEvents = $derived(
  new Map(data.projectEvents?.filter((e) => e.projectId === project.id).map((e) => [e.id, e])),
);
const events = $derived.by(() => {
  const map = new Map<number, Activity[]>();
  for (const event of data.activity) {
    const rows = map.get(event.ticketId) ?? [];
    rows.push(event);
    map.set(event.ticketId, rows);
  }
  return map;
});
function allowed(ticket: Ticket, stage: Stage) {
  if (project.archived || moving || ticket.stage === 'published') return false;
  if (stage === ticket.stage) return canCreate || workflow;
  if (stage === 'published')
    return ticket.stage === 'ready' && data.permissions.includes('publish');
  return canMoveTicket(
    data.permissions,
    ticket.assignees.some((a) => a.personId === data.me.id),
    ticket.stage,
    stage,
  );
}

function start(event: PointerEvent, ticket: Ticket, rowId: number) {
  if (event.button !== 0 || !event.isPrimary || moving) return;
  if (event.pointerType === 'touch' && !(event.target as Element).closest('.grip')) return;
  cancelDrag?.();
  cancelDrag = dragCard(event, board, {
    start: () => {
      sourceRow = rowId;
      dragged = ticket;
      menu = undefined;
      error = message = '';
    },
    allowed: (stage) => allowed(ticket, stage),
    end: (target) => {
      cancelDrag = undefined;
      dragged = undefined;
      if (target) drop({ ticket, ...target });
    },
  });
}
onDestroy(() => cancelDrag?.());

function keyboard(event: KeyboardEvent, ticket: Ticket, rowId: number) {
  if (!event.altKey || !event.key.startsWith('Arrow')) return;
  event.preventDefault();
  sourceRow = rowId;
  const lanes = rowLanes(rowId);
  const index = lanes.findIndex((l) => l.stage === ticket.stage);
  const { items } = lanes[index];
  const row = items.findIndex((t) => t.id === ticket.id);
  const direction = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1;
  const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown';
  const lane = lanes[vertical ? index : index + direction];
  if (!lane || (vertical && !items[row + direction])) return;
  if (!allowed(ticket, lane.stage)) {
    message = 'This ticket cannot move there.';
    return;
  }
  if (!vertical && lane.stage !== 'published' && lane.stage !== 'todo')
    position = index + direction;
  const before = vertical ? items[row + (direction === 1 ? 2 : -1)] : lane.items[row];
  drop({ ticket, stage: lane.stage, beforeId: before?.id ?? null });
}

async function move(change: Move) {
  if (moving) return;
  const { ticket, stage, beforeId } = change;
  error = message = '';
  pending = change;
  try {
    await mutate('moveTicket', {
      id: ticket.id,
      stage,
      beforeId,
      revision: ticket.revision,
      ...(returning ? { note: note.trim() } : {}),
    });
    message = `${ticket.key} moved to ${project.columns.find((c) => c.stage === stage)?.name}.`;
    if (dialog.open) dialog.close();
    returning = undefined;
  } catch (reason) {
    error = reason instanceof Error ? reason.message : 'Couldn’t move this ticket. Try again.';
  } finally {
    pending = undefined;
  }
}
function drop(change: Move) {
  const { ticket, stage, beforeId } = change;
  if (!allowed(ticket, stage)) return;
  if (ticket.stage === stage) {
    const items = rowLanes(sourceRow).find((l) => l.stage === stage)?.items;
    if (!items || (items[items.findIndex((t) => t.id === ticket.id) + 1]?.id ?? null) === beforeId)
      return;
  }
  error = message = '';
  if (stage === 'published') {
    openTicket({ id: ticket.id });
    return;
  }
  if (stage === 'todo' && ticket.stage !== 'todo') {
    returning = change;
    note = '';
    dialog.showModal();
    return;
  }
  const selector = `[data-row="${sourceRow}"] [data-ticket="${ticket.id}"]`;
  const restore = board.querySelector(selector) === document.activeElement;
  void move(change);
  if (restore) void tick().then(() => board.querySelector<HTMLElement>(selector)?.focus());
}
</script>
<svelte:window onclick={event=>{if(!(event.target as Element).closest('.options'))menu=undefined}} onkeydown={event=>{if(event.key==='Escape')menu=undefined}}/>
{#if error&&!returning}<p role="alert" class="nr-error">{error}</p>{/if}
<div class="visually-hidden" role="status">{moving?'Moving ticket…':message}</div>
<div class="phone">
  <Select disabled={!!draft} label="Board column" hideLabel heading searchable={false} options={lanes.map((l,i)=>({value:i,label:l.name+' ('+l.items.length+')'}))} value={current} onchange={value=>position=value}/>
  <small>{current+1} of {lanes.length}</small>
  <button class="nr-button" aria-label="Previous column" title="Previous column" disabled={!!draft||!current} onclick={()=>position=current-1}><Icon name="chevron-left"/></button>
  <button class="nr-button" aria-label="Next column" title="Next column" disabled={!!draft||current===lanes.length-1} onclick={()=>position=current+1}><Icon name="chevron-right"/></button>
</div>
{#snippet heading(lane:typeof lanes[number])}
      <header>
        <Icon name={stageIcons[lane.stage]} size={17}/><strong>{lane.name}</strong><span>{lane.items.length}</span>
        <div class="options">
          <button class="nr-icon-button" aria-label={lane.name+' options'} title={lane.name+' options'} aria-expanded={menu===lane.stage} onclick={()=>menu=menu===lane.stage?undefined:lane.stage}><Icon name="ellipsis"/></button>
          {#if menu===lane.stage}
            <div class="nr-panel">
              <button onclick={()=>showList({...filters,stage:lane.stage,backlog:false})}><Icon name="list"/>View in List</button>
              <button onclick={()=>{filters.stage=filters.stage?'':lane.stage;menu=undefined}}><Icon name="columns-3"/>{filters.stage?'Show all columns':'Show only this column'}</button>
              {#if data.permissions.includes('projects')}<button onclick={()=>navigate('settings',project.id)}><Icon name="settings"/>Project settings</button>{/if}
            </div>
          {/if}
        </div>
      </header>
{/snippet}
{#snippet composer()}
  {#if draft}
    <BoardComposer bind:draft {project} {data} {mutate} {refresh} {setDirty} finish={done}/>
  {/if}
{/snippet}
{#snippet columnsFor(columns:typeof lanes,rowId:number)}
  <div class="columns" data-row={rowId} class:inactive={dragged&&rowId!==sourceRow}>
  {#each columns as lane,i (lane.stage)}
    {@const blocked=dragged && sourceRow===rowId && lane.stage!==dragged.stage && !allowed(dragged,lane.stage)}
    <section class="nr-lane" class:current={i===current} class:blocked data-stage={lane.stage} aria-label={lane.name}>
      {#if !grouped}{@render heading(lane)}{/if}
      {#each lane.items as ticket (ticket.id)}
        <TicketCard {ticket} projectEvent={ticket.eventId ? projectEvents.get(ticket.eventId) : undefined} {people} {today} events={events.get(ticket.id)??[]} open={()=>openTicket({id:ticket.id})} draggable={visible.some(c=>allowed(ticket,c.stage))} drag={event=>start(event,ticket,rowId)} keyboard={event=>keyboard(event,ticket,rowId)}/>
      {:else}
        {#if !grouped}<p class="empty nr-muted">No tickets in {lane.name}.</p>{/if}
      {/each}
      {#if draft?.rowId===rowId && draft?.stage===lane.stage}
        {@render composer()}
      {:else if canCreate&&lane.stage!=='published'&&(lane.stage==='todo'||workflow)}
        <button class="add" disabled={!!draft} onclick={()=>compose(lane.stage,rowId)}><Icon name="plus"/>Add ticket</button>
      {/if}
      {#if blocked}
        <div class="nr-blocked" aria-hidden="true">
          <div><strong>Can’t move here</strong>
            {#if lane.stage==='published'}Only a publisher can record a ready ticket as published.
            {:else}Your role can’t move this ticket to {lane.name}.{/if}
          </div>
        </div>
      {/if}
    </section>
  {/each}
  </div>
{/snippet}
{#if draft && !hasLane}
  <div class="outside"><strong>{project.columns.find(c=>c.stage===draft?.stage)?.name}</strong>{@render composer()}</div>
{/if}
<div class="nr-board live" class:grouped class:single={lanes.length===1} bind:this={board} class:dragging={!!dragged} aria-busy={moving}>
  {#if grouped}
    <div class="columns headings">
      {#each lanes as lane}
        <div class="nr-lane" data-stage={lane.stage}>{@render heading(lane)}</div>
      {/each}
    </div>
    {#each rows as row (row.id)}
      {@const closed=collapsed.includes(row.id)}
      <div class="member" class:mine={row.id===data.me.id} class:phoneEmpty={!canCreate&&!row.lanes[current]?.items.length&&row.count>0&&row.id!==data.me.id}>
        <button aria-expanded={!closed} onclick={()=>collapsed=closed?collapsed.filter(id=>id!==row.id):[...collapsed,row.id]}>
          <Icon name="chevron-down" size={16}/>
          {#if row.person}<span aria-hidden="true"><Avatar person={row.person} size={28}/></span>{:else}<Icon name="user-round"/>{/if}
          <strong>{row.name}</strong>{#if row.id===data.me.id}<span>You</span>{/if}
          <small class="total">{row.count} {row.count===1?'ticket':'tickets'}</small>
          <small class="mobile-count">{row.lanes[current]?.items.length??0} {row.lanes[current]?.items.length===1?'ticket':'tickets'}</small>
        </button>
      </div>
      {#if !closed && !row.count && !canCreate}
        <p class="empty nr-muted">{row.id===-1?'No unassigned tickets.':'No tickets for this assignee.'}</p>
      {:else if !closed}
        {#if row.id===data.me.id&&!row.lanes[current]?.items.length}
          <p class="empty nr-muted mobile-count">No tickets in {lanes[current]?.name}.</p>
        {/if}
        {@render columnsFor(row.lanes,row.id)}
      {/if}
    {/each}
  {:else}
    {@render columnsFor(lanes,0)}
  {/if}
</div>
<dialog bind:this={dialog} aria-label="Return ticket" oncancel={event=>{if(moving)event.preventDefault()}} onclose={()=>{returning=undefined;error=''}}>
  <form class="nr-stack" onsubmit={event=>{event.preventDefault();if(returning)void move(returning)}}>
    <h2>Return {returning?.ticket.key} to {project.columns.find(c=>c.stage==='todo')?.name}?</h2>
    <label>Note for assignees (optional)<textarea class="nr-field" rows="4" maxlength="2000" bind:value={note}></textarea></label>
    {#if error&&returning}<p class="nr-error" role="alert">{error}</p>{/if}
    <div class="nr-row"><button type="button" class="nr-button" disabled={moving} onclick={()=>dialog.close()}>Cancel</button><button class="nr-button primary" disabled={moving}>{moving?'Returning…':'Return ticket'}</button></div>
  </form>
</dialog>
<style>
  .outside{display:grid;gap:8px;max-width:420px}
  .live{display:flex;flex-direction:column;gap:0}
  .columns{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));min-width:1056px;gap:16px;flex:1}
  .single .columns{grid-template-columns:1fr;min-width:0}
  .grouped .columns{flex:none}
  .grouped .nr-lane{min-height:78px;padding:9px}
  .headings .nr-lane{min-height:0;padding:4px 9px}
  .headings{position:relative;z-index:2}
  .grouped{min-height:250px}
  .member{min-width:1056px;border-bottom:1px solid var(--nr-line);margin:6px 0}
  .single .member{min-width:0}
  .member button{position:sticky;left:0;justify-content:flex-start;max-width:100%;padding:8px;min-height:44px;font-size:14px;border-radius:6px}
  .member button:hover{background:var(--grey-100)}
  .member button:active{scale:.98}
  .member button :global(svg:first-child){transition:transform var(--t-hover) var(--settle)}
  .member button[aria-expanded=false] :global(>svg:first-child){transform:rotate(-90deg)}
  .mine button{background:var(--nr-mine)}
  .member strong{overflow-wrap:anywhere;font-weight:600}
  .member small{white-space:nowrap;color:var(--nr-muted);font-size:13px}
  .member span{display:flex}
  .mine span:last-of-type{font-weight:600;background:var(--sunrise);font-size:12px;padding:0 6px;color:var(--on-sunrise);border-radius:4px}
  .inactive{opacity:.52;cursor:not-allowed}
  .grouped .nr-blocked{inset:4px;padding:8px}
  .mobile-count,.phone{display:none}
  .empty{font-size:14px;text-align:center;padding:16px 4px;overflow-wrap:anywhere}
  .add{justify-content:flex-start;font-size:14px;font-weight:500;padding:12px 8px;border-radius:6px;color:var(--ink)}
  .grouped .add{font-size:13px;min-height:32px;padding:6px 8px}
  .add:hover,.options .nr-icon-button:hover{background:var(--nr-selection)}
  .options{position:relative}
  .options .nr-icon-button{width:32px;min-height:32px}
  .options .nr-panel{position:absolute;top:100%;right:0;z-index:1;width:214px;padding:6px;box-shadow:0 4px 16px #141c2e20}
  .options .nr-panel button{width:100%;justify-content:flex-start;padding:10px;font-size:14px;font-weight:500;border-radius:6px}
  .options .nr-panel button:hover{background:var(--nr-pale)}
  dialog{width:min(420px,96vw);border:1px solid var(--nr-line);border-radius:12px;padding:20px}
  dialog::backdrop{background:var(--nr-backdrop)}
  textarea{margin-top:8px;resize:vertical}
  dialog .nr-row{justify-content:flex-end}
  @media(max-width:767px){
    .member,.columns{display:block;min-width:0}
    .headings{display:none}
    .grouped .nr-lane{min-height:0;padding:0}
    .member .total,.phoneEmpty{display:none}
    .mobile-count{display:block}
    .grouped .nr-lane.current:empty{display:none}
    .phone{display:flex;align-items:center;gap:8px;margin:-4px 0}
    .phone small{color:var(--nr-muted);margin-left:auto;white-space:nowrap}
    .phone button{flex:none;width:44px;border-radius:6px}
    .add{border:1px solid var(--grey-300);border-radius:6px;padding:11px 12px;background:var(--nr-surface)}
  }
</style>
