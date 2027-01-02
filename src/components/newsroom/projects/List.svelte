<script lang="ts">
import { eventLabel } from '../../../core/newsroom-fields';
import Avatar from '../Avatar.svelte';
import Icon from '../Icon.svelte';
import Stage from '../Stage.svelte';
import EventBadge from '../tickets/EventBadge.svelte';
import { failure } from '../tickets/editorial';
import { byPosting, type Filters, type ProjectProps, postingLabel } from './display';

let {
  tickets,
  project,
  people,
  openTicket,
  today,
  filters = $bindable(),
  data,
  mutate,
}: ProjectProps & { filters: Filters } = $props();
let page = $state(0);
let reverse = $state(false);
let selected = $state<number[]>([]);
let busy = $state(false);
let error = $state('');
const events = $derived(
  new Map(data.projectEvents?.filter((e) => e.projectId === project.id).map((e) => [e.id, e])),
);
const editable = $derived(
  !project.archived && data.permissions.includes('tickets') && filters.backlog,
);
const start = $derived(Math.min(page, Math.max(0, Math.ceil(tickets.length / 10) - 1)) * 10);
const rows = $derived(
  [...tickets]
    .sort((a, b) => (reverse ? byPosting(b, a) : byPosting(a, b)))
    .slice(start, start + 10),
);
const ids = $derived(rows.filter((t) => selected.includes(t.id)).map((t) => t.id));
$effect(() => {
  JSON.stringify(filters);
  page = 0;
  selected = [];
});
async function move() {
  if (!ids.length || busy) return;
  error = '';
  busy = true;
  try {
    await mutate('moveToBoard', { ids });
    selected = [];
  } catch (reason) {
    error = failure(reason);
  } finally {
    busy = false;
  }
}
</script>
{#if editable}
  <div class="nr-row">
    <button class="nr-button" onclick={()=>openTicket({projectId:project.id,backlog:true,eventId:filters.eventId>0?filters.eventId:null})}><Icon name="plus"/>Add idea</button>
    <button class="nr-button primary" disabled={!ids.length||busy} onclick={move}>{busy?'Moving…':'Move to board'} {ids.length||''}</button>
  </div>
{/if}
{#if error}<p role="alert" class="nr-error">{error}</p>{/if}
<div class="nr-panel">
  <div class="row heading">
    <span>Key</span><span>Ticket</span><span>Assignees</span>
    <button onclick={()=>reverse=!reverse}>Date <span class:reverse>{reverse?'↓':'↑'}</span></button><span>Status</span>
  </div>
  {#each rows as ticket (ticket.id)}
    {@const event=ticket.eventId?events.get(ticket.eventId):undefined}
    {@const assigned=[...new Set(ticket.assignees.map(a=>a.personId))].flatMap(id=>people.get(id)??[])}
    <div class="entry">
      {#if editable}<input type="checkbox" bind:group={selected} value={ticket.id} aria-label={'Select '+ticket.key}/>{/if}
      <button class="row ticket" onclick={()=>openTicket({id:ticket.id})}>
        <span class="key">{ticket.key}</span><span class="identity"><strong>{ticket.title}</strong>{#if event}<EventBadge {event}/>{/if}</span>
        <span class="assigned">
          {#each assigned.slice(0,3) as person}<Avatar {person}/>{/each}
          <span>{assigned.map(p=>p.name.split(' ')[0]).join(', ')||'Unassigned'}</span>
        </span>
        <span class="date">{eventLabel(ticket)||postingLabel(ticket.postAt,today)}</span>
        <span class="stage"><Stage stage={ticket.stage} label={project.columns.find(c=>c.stage===ticket.stage)?.name}/></span>
        <span class="arrow"><Icon name="chevron-right" size={16}/></span>
      </button>
    </div>
  {:else}
    <p role="status" class="nr-muted">{filters.query||filters.stage||filters.date||filters.type||filters.output||filters.eventId||filters.person||filters.open||filters.missingLink?'No tickets match these filters.':filters.backlog?'No ideas in the backlog yet.':'No tickets on the board yet.'}</p>
  {/each}
  <footer class="nr-row">
    <span>{tickets.length?start+1:0}–{start+rows.length} of {tickets.length} tickets</span>
    <button class="nr-button" disabled={!start} onclick={()=>{page=start/10-1;selected=[]}}>Previous</button>
    <button class="nr-button" disabled={start+10>=tickets.length} onclick={()=>{page=start/10+1;selected=[]}}>Next</button>
  </footer>
</div>
<style>
  .nr-panel{overflow:hidden;border-color:var(--grey-300);font-size:14px}
  .row{display:grid;grid-template-columns:76px minmax(0,1.4fr) minmax(0,1fr) minmax(0,.9fr) minmax(0,1.1fr) 18px;align-items:center;gap:8px;padding:8px 16px;width:100%;font-weight:500;text-align:left;min-width:0}
  .heading{min-height:49px;color:var(--grey-600);background:var(--grey-100)}
  .heading button{justify-content:flex-start}
  .entry{border-top:1px solid var(--grey-300);display:flex;align-items:center}
  .entry input{margin-left:12px;width:16px;height:16px;flex:none}
  .ticket{min-height:56px}
  .ticket:hover{background:var(--nr-pale)}
  .ticket:focus-visible{outline-offset:-3px}
  .key,.arrow{color:var(--grey-600);font-size:13px;font-weight:600}
  .assigned{display:flex;align-items:center;gap:4px;min-width:0}
  .assigned span,.stage{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .identity{display:flex;flex-direction:column;gap:4px;min-width:0}
  strong{font-weight:600;font-size:15px;overflow-wrap:anywhere}
  footer{min-height:54px;border-top:1px solid var(--grey-300);padding:8px 16px;gap:12px;color:var(--grey-600)}
  footer span{margin-right:auto}
  p{padding:24px 16px}
  @media(max-width:1160px){
    .heading{display:flex;justify-content:flex-end;min-height:40px}
    .heading>span,.arrow{display:none}
    .ticket{grid-template-columns:auto 1fr;gap:6px 8px;padding:12px}
    .identity,.assigned{grid-column:1/-1}
    .stage{grid-column:2;grid-row:1;justify-self:end;max-width:100%}
    .date{grid-column:1/-1;color:var(--nr-muted);font-size:13px}
    footer{gap:6px;font-size:13px;padding:8px 10px}
    footer button{padding:6px 8px}
  }
</style>
