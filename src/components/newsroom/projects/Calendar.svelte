<script lang="ts">
import { onDestroy, tick, untrack } from 'svelte';
import type { Ticket, WorkspaceProps } from '../../../core/newsroom';
import { formatClock } from '../../../core/when';
import DatePicker from '../DatePicker.svelte';
import Icon from '../Icon.svelte';
import ProjectLogo from '../ProjectLogo.svelte';
import Select from '../Select.svelte';
import { failure } from '../tickets/editorial';
import { dragElement } from './board-drag';
import { rescheduledTime } from './board-groups';
import { byPosting, calendarDays, shortDate, ticketDate } from './display';

let {
  project,
  data,
  openTicket,
  mutate,
  tickets,
  today,
}: WorkspaceProps & { tickets: Ticket[]; today: string } = $props();
let month = $state(untrack(() => today.slice(0, 7)));
let mine = $state(false);
let projectId = $state(0);
let agenda = $state(
  typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches,
);
let grid = $state<HTMLDivElement>();
let dialog: HTMLDialogElement;
let editing = $state.raw<Ticket>();
let target = $state('');
let addDate = $state('');
let destination = $state('');
let saving = $state(false);
let error = $state('');
let status = $state('');
let cancel: (() => void) | undefined;
onDestroy(() => cancel?.());
const active = $derived(new Map(data.projects.filter((p) => !p.archived).map((p) => [p.id, p])));
const selected = $derived(project ?? active.get(projectId));
const days = $derived(calendarDays(month));
const items = $derived.by(() => {
  const calendar = new Map<string, Ticket[]>();
  for (const ticket of tickets
    .filter(
      (t) =>
        !t.backlog &&
        (t.eventDate || t.postAt) &&
        (selected ? t.projectId === selected.id : active.has(t.projectId)) &&
        (!mine || t.assignees.some((a) => a.personId === data.me.id)),
    )
    .sort(byPosting)) {
    const start = ticketDate(ticket);
    // Bound expansion to the visible month even for multi-year events.
    for (const date of days) {
      if (date < start || date > (ticket.eventEnd || start)) continue;
      const rows = calendar.get(date) ?? [];
      rows.push(ticket);
      calendar.set(date, rows);
    }
  }
  return calendar;
});
const headline = new Intl.DateTimeFormat('en-GB', {
  month: 'long',
  year: 'numeric',
  timeZone: 'Asia/Manila',
});
const monthDays = $derived(days.filter((d) => d.startsWith(month) && items.has(d)));
const canAdd = $derived(
  data.permissions.includes('tickets') && !selected?.archived && active.size > 0,
);
function shift(direction: number) {
  const next = new Date(`${month}-01T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + direction);
  month = next.toISOString().slice(0, 7);
}
function create(date: string) {
  const p = selected ?? active.values().next().value;
  if (p) openTicket({ projectId: p.id, eventDate: date });
}
function editable(ticket: Ticket) {
  return (
    data.permissions.includes('tickets') &&
    !!ticketDate(ticket) &&
    ticket.stage !== 'published' &&
    active.has(ticket.projectId)
  );
}

async function reschedule(ticket: Ticket, date: string) {
  if (saving || !editable(ticket) || !date || date === ticketDate(ticket)) return;
  saving = true;
  error = status = '';
  try {
    await mutate('rescheduleTicket', {
      id: ticket.id,
      revision: ticket.revision,
      ...(ticket.eventDate
        ? { eventDate: date }
        : ticket.postAt
          ? { postAt: rescheduledTime(ticket.postAt, date) }
          : {}),
    });
    month = date.slice(0, 7);
    status = ticket.key + ' moved to ' + shortDate(date) + '.';
    if (dialog.open) dialog.close();
  } catch (reason) {
    error = failure(reason);
  } finally {
    saving = false;
    await tick();
    if (!dialog.open) document.querySelector<HTMLElement>(`[data-event="${ticket.id}"]`)?.focus();
  }
}

async function chooseDate(ticket: Ticket) {
  if (!ticketDate(ticket) || saving) return;
  error = status = '';
  editing = ticket;
  destination = ticketDate(ticket);
  await tick();
  dialog.showModal();
}

function drag(event: PointerEvent, ticket: Ticket) {
  if (!grid || agenda || saving || event.button !== 0 || !event.isPrimary || !editable(ticket))
    return;
  if (event.pointerType === 'touch' && !(event.target as Element).closest('.grip')) return;
  cancel?.();
  const card = event.currentTarget as HTMLButtonElement;
  const spacer = document.createElement('div');
  spacer.className = 'calendar-gap';
  cancel = dragElement(event, grid, {
    start(height) {
      card.parentNode?.insertBefore(spacer, card);
      spacer.animate([{ height }, { height }], { duration: 0, fill: 'both' });
    },
    position(x, y) {
      const cell = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-date]');
      target = cell && grid?.contains(cell) ? (cell.dataset.date ?? '') : '';
    },
    end(drop) {
      spacer.remove();
      cancel = undefined;
      const date = target;
      target = '';
      if (drop && date) void reschedule(ticket, date);
    },
  });
}
</script>
{#snippet entry(ticket:Ticket)}
  {@const source=active.get(ticket.projectId)}
  {@const enabled=editable(ticket)}
  <div class="slot" data-stage={ticket.stage}>
    <button class="event" data-event={ticket.id} data-movable={enabled&&!agenda&&!saving}
      onclick={()=>openTicket({id:ticket.id})} title={ticket.title}
      ondragstart={e=>e.preventDefault()} onpointerdown={e=>drag(e,ticket)}>
      <strong>{ticket.eventDate?'All day':ticket.postAt?formatClock(new Date(ticket.postAt)):''}</strong>
      {#if enabled&&!agenda}<span class="grip" aria-hidden="true"><Icon name="grip-vertical" size={16}/></span>{/if}
      <span class="title">{#if !project&&source}<ProjectLogo project={source} size={15}/> {source.name} / {/if}{ticket.key} {ticket.title}</span>
    </button>
    {#if enabled}
      <button class="change" disabled={saving} aria-label={'Reschedule '+ticket.key} title={'Reschedule '+ticket.key} onclick={()=>chooseDate(ticket)}>
        <Icon name="calendar-clock" size={15}/>
      </button>
    {/if}
  </div>
{/snippet}
<section class="nr-stack">
  {#if !project}<h1>Calendar</h1>{/if}
  <div class="nr-row toolbar">
    <button class="nr-icon-button" title="Previous month" aria-label="Previous month" onclick={()=>shift(-1)}><Icon name="chevron-left"/></button>
    <h2 aria-live="polite">{headline.format(new Date(month+'-01'))}</h2>
    <button class="nr-icon-button" title="Next month" aria-label="Next month" onclick={()=>shift(1)}><Icon name="chevron-right"/></button>
    <button class="nr-button" onclick={()=>month=today.slice(0,7)}>Today</button>
    {#if !project}
      <Select label="Project" compact hideLabel bind:value={projectId} options={[{value:0,label:'All active projects'},...[...active.values()].map(p=>({value:p.id,project:p,label:p.name+' '+p.year}))]}/>
    {/if}
    <button class="nr-button" aria-pressed={mine} onclick={()=>mine=!mine}><Icon name="user-round" size={16}/>Assigned to me</button>
    <div class="switch">
      <button aria-pressed={!agenda} onclick={()=>agenda=false}><Icon name="calendar-days" size={16}/>Month</button>
      <button aria-pressed={agenda} onclick={()=>agenda=true}><Icon name="list" size={16}/>Agenda</button>
    </div>
    <small class="nr-muted"><Icon name="clock-3" size={16}/> Manila time</small>
  </div>
  {#if !monthDays.length}<p class="nr-muted" role="status">No {mine?'assigned ':''}tickets this month.</p>{/if}
  {#if error&&!editing}<p class="nr-error" role="alert">{error}</p>{/if}
  <div class="visually-hidden" role="status">{saving?'Rescheduling…':status}</div>
  {#if !agenda}
  <div class="nr-panel scroll" bind:this={grid} aria-busy={saving}>
  <div class="grid">
    {#each ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'] as name}<strong>{name}</strong>{/each}
    {#each days as date}
      <div data-date={date} class:target={target===date} class:outside={!date.startsWith(month)} class:current={date===today}>
        <header><span>{Number(date.slice(-2))}</span>
          {#if canAdd}<button aria-label={'Add ticket on '+date} title={'Add ticket on '+date} onclick={()=>create(date)}><Icon name="plus" size={15}/></button>{/if}
        </header>
        {#each items.get(date)??[] as t}{@render entry(t)}{/each}
      </div>
    {/each}
  </div>
  </div>
  {:else}
  <div class="nr-stack dates">
    {#if canAdd}<DatePicker label="Add a ticket on" bind:value={addDate} onchange={date=>{if(date)create(date);addDate=''}}/>{/if}
    {#each monthDays as date}
      <section class="nr-panel nr-stack"><h3>{date===today?'Today, ':''}{shortDate(date)}</h3>{#each items.get(date)??[] as t}{@render entry(t)}{/each}</section>
    {/each}
  </div>
  {/if}
</section>
<dialog bind:this={dialog} aria-label="Reschedule ticket" oncancel={e=>{if(saving)e.preventDefault()}} onclose={()=>{editing=undefined;error=''}}>
  {#if editing}
    {@const ticket=editing}
    <form class="nr-stack" onsubmit={e=>{e.preventDefault();void reschedule(ticket,destination)}}>
      <h2>Reschedule {ticket.key}</h2>
      <p>{ticket.title}</p>
      <DatePicker label={editing.eventDate?'Event start date':'Posting date'} required disabled={saving} bind:value={destination}/>
      {#if editing.eventEnd}<p class="nr-muted">The end date moves with the start date.</p>
      {:else if editing.postAt&&!editing.eventDate}<p class="nr-muted">Posting time stays at {formatClock(new Date(editing.postAt))} in Manila.</p>{/if}
      {#if error}<p role="alert" class="nr-error">{error}</p>{/if}
      <div class="nr-row">
        <button type="button" class="nr-button" disabled={saving} onclick={()=>dialog.close()}>Cancel</button>
        <button class="nr-button primary" disabled={saving||!destination||destination===ticketDate(editing)}>{saving?'Rescheduling…':'Reschedule'}</button>
      </div>
    </form>
  {/if}
</dialog>
<style>
  .toolbar{gap:6px}
  h2{min-width:168px;text-align:center}
  .toolbar :global(.nr-select){max-width:min(250px,100%)}
  [aria-pressed=true]{background:var(--nr-selection)}
  small{margin-left:auto}
  .switch{display:flex;padding:3px;background:var(--grey-100);border:1px solid var(--grey-300);border-radius:7px}
  .switch button{padding:5px 10px;font-size:14px;font-weight:500;border-radius:4px}
  .switch button:hover{background:var(--nr-selection)}
  .switch button:active,.change:active{scale:.95}
  .switch button[aria-pressed=true]{background:var(--sunrise);color:var(--on-sunrise)}
  .scroll{overflow:auto}
  .grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));min-width:854px}
  .grid>strong{background:var(--grey-50);color:var(--nr-muted);font-size:14px;font-weight:500;padding:10px 14px}
  .grid>div{min-height:122px;padding:6px;border-top:1px solid var(--nr-line);border-right:1px solid var(--nr-line);transition:background-color var(--t-hover)}
  .grid>div:nth-child(7n){border-right:0}
  .outside{background:var(--grey-50);color:var(--nr-muted)}
  header{display:flex;align-items:center;justify-content:space-between;font-size:14px}
  header span,header button{display:grid;place-items:center;width:28px;height:28px;border-radius:6px}
  .current{background:var(--nr-today)}
  .current header span{background:var(--sunrise);color:var(--on-sunrise);font-weight:650}
  .target{background:var(--nr-selection);box-shadow:inset 0 0 0 1px var(--nr-drag-border)}
  header button:hover,.change:hover{background:var(--nr-selection);color:var(--ink)}
  .slot{position:relative;margin-top:5px}
  .event{display:flex;flex-direction:column;align-items:flex-start;text-align:left;font-size:13px;line-height:17px;gap:5px;width:100%;padding:7px 8px;border-radius:5px;background:var(--nr-stage-bg);color:var(--nr-dark);overflow-wrap:anywhere;transition:background-color var(--t-hover),scale var(--t-hover) var(--settle)}
  .event strong{color:var(--nr-stage);font-size:12px;font-weight:600}
  .event[data-movable=true]{cursor:grab;user-select:none;-webkit-user-select:none}
  .event:hover{background:var(--nr-event-hover)}
  .event:active:not(.is-dragging){scale:.975}
  .event:global(.is-dragging){position:fixed;inset:0 auto auto 0;pointer-events:none;z-index:100;background:var(--nr-drag-bg);box-shadow:0 6px 18px #141c2e26;outline:1px solid var(--nr-drag-border)}
  .grid :global(.calendar-gap){border-radius:5px;background:var(--nr-selection)}
  .change,.grip{position:absolute;top:2px;right:2px;width:26px;height:26px;color:var(--nr-stage);border-radius:4px}
  .grip{display:none;touch-action:none}
  .scroll[aria-busy=true]{opacity:.72}
  .dates section{padding:14px;gap:6px}
  .dates .event{padding:12px 48px 12px 12px;font-size:15px;line-height:20px}
  .dates .change{width:40px;height:40px;top:6px;right:6px}
  dialog{width:min(420px,96vw);border:1px solid var(--nr-line);border-radius:12px;padding:20px;overflow-wrap:anywhere}
  dialog::backdrop{background:var(--nr-backdrop)}
  dialog h2{text-align:left}
  dialog .nr-row{justify-content:flex-end}
  @media(any-pointer:coarse){
    .grip{display:grid;place-items:center;right:0;top:0;width:32px;height:32px}
    .grid .change{position:static;width:100%;height:32px;background:var(--nr-stage-bg)}
    .grid .event{padding-top:8px;gap:8px}
  }
  @media(max-width:767px){.switch button{min-height:36px}.toolbar{gap:6px}.toolbar .nr-button{padding-inline:8px}.toolbar .nr-icon-button{width:36px}}
  @media(max-width:420px){h2{font-size:17px;min-width:130px}.toolbar{gap:4px}}
</style>
