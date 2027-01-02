<script lang="ts">
import { tick } from 'svelte';
import DatePicker from '../DatePicker.svelte';
import Icon from '../Icon.svelte';
import Select from '../Select.svelte';
import { slidingHighlight } from '../slidingHighlight';
import { defaultFilters, type Filters, type ProjectProps, tomorrow } from './display';

let {
  project,
  view,
  data,
  tickets,
  grouped,
  toggleGrouping,
  filters = $bindable(),
  today,
}: ProjectProps & { filters: Filters; grouped: boolean; toggleGrouping: () => void } = $props();
let dialog: HTMLDialogElement;
let section = $state('Filter tickets');
const types = $derived([...new Set(tickets.map((t) => t.type).filter(Boolean))].sort());
const outputs = $derived([...new Set(tickets.flatMap((t) => (t.output ? [t.output] : [])))].sort());
const events = $derived(
  (data.projectEvents ?? [])
    .filter((event) => event.projectId === project.id)
    .sort((a, b) => a.name.localeCompare(b.name)),
);
const selectedEvent = $derived(
  filters.eventId === -1 ? 'No event' : events.find((event) => event.id === filters.eventId)?.name,
);
const list = $derived(view === 'list');
const backlogCount = $derived(tickets.filter((t) => t.backlog).length);
const active = $derived(
  Object.keys(defaultFilters).some((key) => key !== 'backlog' && filters[key as keyof Filters]),
);
const assignee = $derived(
  filters.person === -1
    ? 'Unassigned'
    : filters.person === data.me.id
      ? 'Assigned to me'
      : (data.people.find((p) => p.id === filters.person)?.name ?? 'All assignees'),
);
const status = $derived(project.columns.find((c) => c.stage === filters.stage)?.name ?? 'Status');
const posting = $derived(
  filters.date === today
    ? 'Today'
    : filters.date === tomorrow(today)
      ? 'Tomorrow'
      : filters.date === 'nextTwo'
        ? 'Today and tomorrow'
        : filters.date === 'unscheduled'
          ? 'Unscheduled'
          : filters.date || 'Date',
);
async function show(label: string) {
  section = label;
  await tick();
  dialog.showModal();
  dialog.querySelector<HTMLElement>('input,select')?.focus();
}
function reset() {
  filters = { ...defaultFilters, backlog: filters.backlog };
}
</script>

<div class="nr-row toolbar" class:list>
  {#if list}
    <div class="tabs nr-highlight-strip" use:slidingHighlight>
      <button aria-pressed={!filters.backlog} onclick={()=>{filters.backlog=false}}>On board <span>{tickets.length-backlogCount}</span></button>
      <button aria-pressed={filters.backlog} onclick={()=>{filters.backlog=true}}>Backlog <span>{backlogCount}</span></button>
    </div>
    <label class="search"><Icon name="search" size={16}/><input type="search" bind:value={filters.query} placeholder="Search tickets" aria-label="Search tickets"/></label>
  {/if}
  {#each [{label:'All assignees',name:assignee,icon:'users',active:filters.person},{label:'Date',name:posting,icon:'calendar-days',active:filters.date},{label:'Status',name:status,icon:'circle-dashed',active:filters.stage}] as control}
    <button class="nr-button desk" class:chosen={!!control.active} onclick={()=>show(control.label)}>
      {#if !list}<Icon name={control.icon}/>{/if}<span>{control.name}</span>
    </button>
  {/each}
  {#if !list}
    <button class="nr-button desk" class:chosen={!!active} onclick={()=>show('Filter tickets')}><Icon name="sliders-horizontal"/>Filter</button>
    <button class="nr-button group" aria-pressed={grouped} onclick={toggleGrouping}><Icon name="users"/>Group by assignee</button>
    <span class="zone desk"><Icon name="clock-3"/>Manila time</span>
  {:else}
    <button class="nr-icon-button desk" class:chosen={!!active} aria-label="Filter tickets" title="Filter tickets" onclick={()=>show('Filter tickets')}><Icon name="sliders-horizontal"/></button>
  {/if}
  <button class="nr-button phone" class:chosen={!!active} onclick={()=>show('Filter tickets')}><Icon name="list-filter"/>Filters</button>
  <button class="nr-button phone" aria-pressed={filters.person===data.me.id} onclick={()=>{filters.person=filters.person===data.me.id?0:data.me.id}}><Icon name="user-round" size={16}/>Assigned to me</button>
  {#if !list}
    <button class="nr-button phone find" aria-label="Search tickets" title="Search tickets" onclick={()=>show('Search tickets')}><Icon name="search"/></button>
  {/if}
</div>
{#if active}
  <div class="nr-row applied" aria-live="polite">
    <span>{[filters.query,filters.date&&posting,filters.person?assignee:'',filters.stage&&status,filters.open?'Open tickets':'',filters.type,filters.output,selectedEvent,filters.missingLink?'Published without Facebook link':''].filter(Boolean).join(', ')}</span>
    <button onclick={reset}>Clear filters <Icon name="x" size={14}/></button>
  </div>
{/if}
<dialog bind:this={dialog} aria-label={section}>
  <form method="dialog" class="nr-stack">
    <div class="nr-row"><h2>{section}</h2><button class="nr-icon-button" title="Close" aria-label="Close"><Icon name="x"/></button></div>
    {#if section==='Search tickets'||section==='Filter tickets'}
      <label>Search tickets<input class="nr-field" type="search" bind:value={filters.query} placeholder="Title, key, output or event"/></label>
    {/if}
    {#if section==='All assignees'||section==='Filter tickets'}
      <Select label="Assignee" bind:value={filters.person} options={[{value:0,label:'All assignees'},{value:-1,label:'Unassigned'},...data.people.map(p=>({value:p.id,person:p,label:p.name+(p.id===data.me.id?' (me)':''),description:p.position||p.department}))]}/>
    {/if}
    {#if section==='Date'||section==='Filter tickets'}
      <DatePicker label="Date in Manila" value={filters.date.includes('-')?filters.date:''} onchange={next=>filters.date=next}/>
      <div class="nr-row">
        {#each [[today,'Today'],[tomorrow(today),'Tomorrow'],['nextTwo','Today and tomorrow'],['unscheduled','Unscheduled']] as [value,label]}
          <button type="button" class="nr-button" aria-pressed={filters.date===value} onclick={()=>filters.date=filters.date===value?'':value}>{label}</button>
        {/each}
      </div>
    {/if}
    {#if section==='Status'||section==='Filter tickets'}
      <Select label="Status" bind:value={filters.stage} options={[{value:'' as const,label:'All stages'},...project.columns.map(c=>({value:c.stage,label:c.name}))]} searchable={false}/>
      <label><input type="checkbox" bind:checked={filters.open}/> Open tickets only</label>
      <label><input type="checkbox" bind:checked={filters.missingLink}/> Published without Facebook link</label>
    {/if}
    {#if section==='Filter tickets'}
      <Select label="Section" bind:value={filters.type} options={[{value:'',label:'All sections'},...types]}/>
      <Select label="Output" bind:value={filters.output} options={[{value:'',label:'All outputs'},...outputs]}/>
      <Select label="Event" bind:value={filters.eventId} options={[{value:0,label:'All events'},{value:-1,label:'No event'},...events.map(event=>({value:event.id,label:event.name,description:event.completed?'Completed':undefined}))]}/>
    {/if}
    <div class="nr-row"><button type="button" class="nr-button quiet" onclick={reset}>Clear filters</button><button class="nr-button primary">Show tickets</button></div>
  </form>
</dialog>
<style>
  .toolbar,.applied{font-size:14px}
  .toolbar button span,.applied span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:15em}
  .zone,.search,.tabs{display:flex;align-items:center;gap:8px;color:var(--nr-muted)}
  .zone{margin-left:auto;font-size:13px}
  .zone :global(svg){color:var(--ink)}
  .tabs{background:var(--nr-hover);padding:3px;border-radius:7px;gap:2px}
  .tabs button{padding:5px 12px;border-radius:5px;font-weight:500}
  .tabs span{font-size:13px;color:var(--nr-muted)}
  .tabs [aria-pressed=true]{color:var(--nr-dark);font-weight:600}
  .tabs :global(.nr-sliding-highlight){background:var(--nr-surface);box-shadow:0 1px 3px #141c2e14}
  .list{gap:14px;padding:2px 0}
  .search{margin-right:auto;border:1px solid var(--nr-ticket-border);background:var(--nr-surface);width:250px;padding:7px 12px;border-radius:6px}
  .search input{border:none;background:none;flex:1;padding:0}
  .phone{display:none}
  .chosen,.nr-button[aria-pressed=true]{background:var(--nr-selection)}
  .applied{margin-top:-6px;color:var(--nr-muted)}
  .applied span{max-width:min(72%,48em)}
  .applied button{font-weight:600;color:var(--nr-dark)}
  dialog{border:1px solid var(--nr-line);border-radius:12px;width:min(420px,96vw);max-height:90dvh;padding:20px}
  dialog::backdrop{background:var(--nr-backdrop)}
  dialog .nr-row:first-child,dialog .nr-row:last-child{justify-content:space-between}
  dialog .nr-field{margin-top:6px}
  @media(max-width:767px){
    .group{order:2;width:100%}
    .phone{display:inline-flex;padding:6px 10px;border-radius:6px}
    .desk{display:none}
    .find{margin-left:auto;width:44px}
    .search{max-width:100%;width:100%;min-height:44px;font-size:16px}
    .list{gap:8px;padding:0}
    .tabs button{min-height:40px}
  }
  @media(max-width:360px){.phone{font-size:13px;padding:5px;gap:4px}.find{width:40px}}
</style>
