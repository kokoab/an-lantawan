<script lang="ts">
import type { Activity, Person, ProjectEvent, Ticket } from '../../../core/newsroom';
import { eventLabel } from '../../../core/newsroom-fields';
import Avatar from '../Avatar.svelte';
import Icon from '../Icon.svelte';
import EventBadge from '../tickets/EventBadge.svelte';
import { typeIcon } from '../tickets/editorial';
import { checkLabel, day, postingLabel } from './display';

let {
  ticket,
  people,
  events,
  projectEvent,
  today,
  open,
  drag,
  keyboard,
  draggable,
}: {
  ticket: Ticket;
  people: Map<number, Person>;
  events: Activity[];
  projectEvent?: ProjectEvent;
  today: string;
  open: () => void;
  drag: (event: PointerEvent) => void;
  keyboard: (event: KeyboardEvent) => void;
  draggable: boolean;
} = $props();
const workFiles = $derived(ticket.files.filter((f) => !f.kind.endsWith('-comment-image')));
const preview = $derived(
  workFiles.find(
    (file) => file.previewUrl?.startsWith('/api/admin/newsroom/') && /image|photo/i.test(file.kind),
  )?.previewUrl,
);
let failed = $state('');
const assignees = $derived([...new Set(ticket.assignees.map((a) => a.personId))]);
const kind = $derived(ticket.output || ticket.type);
const date = $derived(
  eventLabel(ticket) || (ticket.postAt ? postingLabel(ticket.postAt, today) : ''),
);
const due = $derived(
  ticket.eventDate ? ticket.eventDate === today : !!ticket.postAt && day(ticket.postAt) === today,
);
const comments = $derived(events.filter((event) => event.kind === 'comment').length);
const returned = $derived(
  ticket.stage === 'todo' &&
    events.find((event) => ['returned', 'moved'].includes(event.kind))?.kind === 'returned',
);
const checked = $derived(ticket.checks.some((check) => check.version === ticket.version));
const channels = $derived(
  ticket.channels.map((channel) => (channel === 'facebook' ? 'Facebook' : channel)).join(' and '),
);
</script>
<button class="nr-board-card" data-ticket={ticket.id} data-movable={draggable} ondragstart={e=>e.preventDefault()}
  aria-keyshortcuts={draggable?'Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight':undefined}
  onpointerdown={e=>{if(draggable)drag(e)}} onkeydown={e=>{if(draggable)keyboard(e)}} onclick={open}>
  {#if draggable}<span class="grip" aria-hidden="true"><Icon name="grip-vertical" size={18}/></span>{/if}
  {#if preview && failed!==preview}
    <img src={preview} alt="" loading="lazy" draggable="false" referrerpolicy="no-referrer" onerror={()=>failed=preview}/>
  {/if}
  <span class="details">
    <span class="meta"><Icon name={typeIcon(kind)} size={15}/><strong>{ticket.key}</strong>
      {#if workFiles.length||comments}
        {#if workFiles.length}<Icon name="paperclip" size={14}/>{workFiles.length}{/if}
        {#if comments}<Icon name="message-square" size={14}/>{comments}{/if}
      {:else if kind}<span>{kind}</span>{/if}
    </span>
    <strong class="title">{ticket.title}</strong>
    {#if projectEvent}<EventBadge event={projectEvent}/>{/if}
    {#if returned||ticket.stage==='review'||ticket.stage==='published'||ticket.requirements}
    <span class="info" class:returned>
      {#if returned}<Icon name="undo-2" size={14}/>Back in To do
      {:else if ticket.stage==='review'}<Icon name={checked?'circle-check':'circle-dashed'} size={14}/>{checkLabel(ticket,people)}
      {:else if ticket.stage==='published'}<Icon name="globe" size={14}/>{channels||'Published'}
      {:else}<span>{ticket.requirements}</span>{/if}
    </span>
    {/if}
    {#if date||assignees.length}
    <span class="foot">
      {#if date}<span class="date" class:due={ticket.stage!=='published'&&due}><Icon name={ticket.eventDate?'calendar-days':'calendar-clock'} size={14}/>{date}</span>{/if}
      <span class="faces">
        {#each assignees.slice(0,3) as id}{@const person=people.get(id)}{#if person}<span><Avatar {person} size={26}/></span>{/if}{/each}
        {#if assignees.length>3}<small>+{assignees.length-3}</small>{/if}
      </span>
    </span>
    {/if}
  </span>
</button>
<style>
  .nr-board-card{justify-content:flex-start;text-align:left;transition:border-color var(--t-hover),box-shadow var(--t-hover),scale var(--t-hover) var(--settle)}
  .nr-board-card:not(.is-dragging):active{scale:.985}
  .nr-board-card:not(.is-dragging):hover{border-color:var(--nr-card-hover-border);box-shadow:0 2px 6px #141c2e1a}
  .grip{display:none}
  @media (any-pointer:coarse){
    .grip{display:grid;place-items:center;position:absolute;top:0;right:0;width:40px;height:44px;color:var(--nr-muted);background:var(--nr-surface);border-bottom-left-radius:6px;touch-action:none}
    .grip~.details .meta{padding-right:32px}
  }
  img{width:100%;height:88px;object-fit:cover;pointer-events:none}
  .details{display:flex;flex-direction:column;gap:8px;padding:12px 13px 14px;color:var(--nr-muted);font-size:13px;line-height:18px}
  .meta,.info,.foot,.faces,.date{display:flex;align-items:center;gap:5px;min-width:0}
  .meta{min-height:20px;font-weight:500}
  strong{font-weight:600}
  .meta strong{margin-right:auto}
  .meta span,.date{font-size:12px;font-weight:500}
  .title{font-size:16px;line-height:22px;color:var(--nr-dark);overflow-wrap:anywhere}
  .info{min-height:20px}
  .info span,.meta span{white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
  .returned{color:var(--nr-review-text);font-weight:500}
  .foot{justify-content:space-between;min-height:26px;gap:10px}
  .due{padding:3px 6px;background:var(--nr-due-bg);color:var(--nr-due-text);border-radius:5px}
  .faces{gap:0;flex:none;margin-left:auto}
  .faces span{display:flex;margin-left:-5px}
  small{font-size:12px;margin-left:3px}
  @media(max-width:767px){img{height:58px}.details{gap:6px;padding:8px 13px 10px}.title{line-height:20px}.info{min-height:18px}}
</style>
