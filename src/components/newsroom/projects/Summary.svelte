<script lang="ts">
import { eventLabel } from '../../../core/newsroom-fields';
import { formatClock } from '../../../core/when';
import Avatar from '../Avatar.svelte';
import Icon from '../Icon.svelte';
import Stage from '../Stage.svelte';
import {
  byPosting,
  checkLabel,
  day,
  defaultFilters,
  type Filters,
  filterTickets,
  type ProjectProps,
  postingLabel,
  shortDate,
  ticketDate,
  tomorrow,
  workload,
} from './display';

let {
  data,
  project,
  today,
  people,
  tickets,
  navigate,
  openTicket,
  showList,
}: ProjectProps & { showList: (selection: Partial<Filters>) => void } = $props();
const board = $derived(tickets.filter((t) => !t.backlog).sort(byPosting));
const columns = $derived(
  project.columns.map((c) => ({ ...c, count: board.filter((t) => t.stage === c.stage).length })),
);
const soon = $derived(
  filterTickets(board, { ...defaultFilters, open: true, date: 'nextTwo' }, today),
);
const upcoming = $derived(
  board
    .filter((t) => t.stage !== 'published' && (t.eventEnd || ticketDate(t)) >= today)
    .slice(0, 4),
);
const reviews = $derived(board.filter((t) => t.stage === 'review'));
const counts = $derived([...workload(soon)].sort((a, b) => b[1] - a[1]));
const index = $derived(new Map(tickets.map((t) => [t.id, t])));
const activity = $derived(data.activity.filter((a) => index.has(a.ticketId)).slice(0, 4));
const heading = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Manila',
  weekday: 'long',
  month: 'long',
  day: 'numeric',
});
</script>
<div class="summary">
  <section class="nr-panel totals">
    <div><h2>{heading.format(new Date(today))}</h2><p class="nr-muted">{board.length} {board.length===1?'ticket':'tickets'} on the board</p></div>
    <div class="nr-stack">
      <div class="legend">
        {#each columns as column}
          <button data-stage={column.stage} onclick={()=>showList({stage:column.stage})}><i></i>{column.name}<strong>{column.count}</strong></button>
        {/each}
      </div>
      <div class="bar" aria-hidden="true">
        {#each columns as c}{#if c.count}<svg width={c.count/board.length*100+'%'} height="12" data-stage={c.stage}><rect width="100%" height="12" fill="currentColor"/></svg>{/if}{/each}
      </div>
    </div>
  </section>
  <section class="nr-panel">
    <header><h2>Upcoming assignments</h2><button onclick={()=>navigate('calendar',project.id)}>Calendar <Icon name="arrow-right" size={16}/></button></header>
    {#each upcoming as t,i}
      {#if ticketDate(t)}
        {@const date=ticketDate(t)}
        {#if !i||ticketDate(upcoming[i-1])!==date}<h3>{date===today?'Today, ':date===tomorrow(today)?'Tomorrow, ':''}{shortDate(date)}</h3>{/if}
        <button class="post item" onclick={()=>openTicket({id:t.id})}>
          <strong>{t.eventDate?'All day':t.postAt?formatClock(new Date(t.postAt)):''}</strong><small>{t.key}</small><strong>{t.title}</strong>
          <span><Stage stage={t.stage} label={columns.find(c=>c.stage===t.stage)?.name}/></span><Icon name="chevron-right" size={16}/>
        </button>
      {/if}
    {:else}<p class="empty">No upcoming assignments.</p>{/each}
  </section>
  <section class="nr-panel">
    <header><h2>{columns.find(c=>c.stage==='review')?.name}</h2><span>{reviews.length} {reviews.length===1?'ticket':'tickets'}</span></header>
    {#each reviews.slice(0,2) as t}
      <button class="review item" onclick={()=>openTicket({id:t.id})}>
        <span><small>{t.key}</small><small>{eventLabel(t)||postingLabel(t.postAt,today)}</small></span><strong>{t.title}</strong>
        <span class="check"><Icon name={t.checks.some(c=>c.version===t.version)?'circle-check':'circle-dashed'} size={16}/>{checkLabel(t,people)}</span>
        <Icon name="chevron-right" size={16}/>
      </button>
    {:else}<p class="empty">No tickets waiting for review.</p>{/each}
    <button class="queue" onclick={()=>showList({stage:'review'})}>View review queue <Icon name="arrow-right" size={16}/></button>
  </section>
  <section class="nr-panel">
    <header><h2>Work by assignee</h2><small>Today and tomorrow</small></header>
    <div class="work">
      {#each counts as [person,count]}
        {@const member=people.get(person)}
        {#if member}
          <button class="member" onclick={()=>showList({person,date:'nextTwo',open:true})}>
            <Avatar person={member}/><strong>{member.name}</strong>
            <span class="scale">{#each Array(4) as _,i}<i class:filled={i<count*4/Math.max(4,counts[0][1])}></i>{/each}</span>
            <span>{count} open</span><Icon name="chevron-right" size={16}/>
          </button>
        {/if}
      {:else}<p class="empty">No assignments due today or tomorrow.</p>{/each}
    </div>
    <footer><Icon name="users" size={16}/>{soon.length} open {soon.length===1?'ticket':'tickets'}. Shared tickets count once for each assignee.</footer>
  </section>
  <section class="nr-panel">
    <header><h2>Recent activity</h2></header>
    {#each activity as event}
      {@const person=people.get(event.personId)}
      {@const ticket=index.get(event.ticketId)}
      <button class="item event" onclick={()=>openTicket({id:event.ticketId})}>
        {#if person}<Avatar {person}/>{/if}
        <span>{person?.name.split(' ')[0]} {event.text}<small>{ticket?.key}　{ticket?.title}</small></span>
        <small>{day(event.at)===today?formatClock(new Date(event.at)):shortDate(event.at)}</small>
      </button>
    {:else}<p class="empty">No recent activity.</p>{/each}
  </section>
</div>
<style>
  .summary{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:16px}
  section{overflow:hidden}
  .totals{grid-column:1/-1;display:grid;grid-template-columns:28% 1fr;gap:18px;min-height:110px;align-items:center;padding:20px 22px}
  .totals h2{font-size:22px;line-height:30px;margin-bottom:4px}
  .legend,.bar,header,footer,.queue,.item,.member{display:flex;align-items:center;font-size:14px;font-weight:500}
  .legend,header{justify-content:space-between;gap:12px}
  .legend button{color:var(--nr-muted);overflow-wrap:anywhere}
  .legend strong{color:var(--nr-dark);font-size:16px}
  .legend i{width:10px;height:10px;border-radius:50%;flex:none;background:var(--mix)}
  .bar{border-radius:8px;overflow:hidden;background:var(--grey-100);height:12px}
  .bar svg{color:var(--mix)}
  .bar svg+svg{border-left:3px solid var(--nr-surface)}
  [data-stage=todo]{--mix:#a6b2c0}[data-stage=review]{--mix:#f6cb46}[data-stage=ready]{--mix:#7397c3}[data-stage=published]{--mix:#518d74}
  header,footer,.item,.queue,.member{min-height:48px;padding:8px 20px;width:100%;gap:12px;justify-content:flex-start;text-align:left}
  header,.item{border-bottom:1px solid var(--grey-300)}
  header{justify-content:space-between;color:var(--grey-600)}
  h2,header button{color:var(--ink)}
  h3{font-size:13px;letter-spacing:0;background:var(--nr-pale);padding:4px 20px;line-height:20px}
  small,footer,.check,.empty{font-size:13px;color:var(--grey-600);font-weight:400}
  .empty{padding:20px;font-size:14px}
  .item:hover,.queue:hover,.member:hover{background:var(--nr-pale)}
  button:focus-visible{outline-offset:-3px}
  strong{font-size:15px;font-weight:600;overflow-wrap:anywhere}
  .post{display:grid;grid-template-columns:80px 48px 1fr auto 16px;min-height:47px}
  .review{display:grid;grid-template-columns:1fr auto;gap:4px 12px;min-height:96px;padding-block:10px}
  .review span{display:flex;align-items:center;justify-content:space-between;gap:6px}
  .review .check{justify-content:flex-start;font-size:14px}
  .review strong{grid-column:1;font-size:16px}
  .review>:global(svg){grid-column:2;grid-row:1/4}
  .queue{min-height:52px;font-size:15px;font-weight:600}
  .member{min-height:47px;display:grid;grid-template-columns:28px 120px 1fr 100px 16px}
  .member span:last-of-type{text-align:right}
  .work{max-height:282px;overflow:auto}
  .scale{display:flex;gap:3px}
  .scale i{flex:1;background:var(--grey-100);height:12px;border-radius:3px}
  .scale .filled{background:var(--nr-scale-fill)}
  footer{min-height:46px;border-top:1px solid var(--grey-300)}
  .event{min-height:58px}
  .event span,.event span small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:block}
  .event>small{margin-left:auto;white-space:nowrap}
  .item:last-child{border-bottom:none}
  @media(max-width:1220px){
    .summary{grid-template-columns:minmax(0,1fr)}
    .totals{grid-template-columns:minmax(0,1fr)}
    .legend{flex-wrap:wrap}
  }
  @media(max-width:767px){
    header,footer,.item,.member,.queue,h3,.totals{padding-inline:12px}
    header{flex-wrap:wrap;gap:4px}
    header h2{font-size:18px}
    .post{grid-template-columns:1fr auto auto;gap:4px 8px}
    .post strong:nth-of-type(2){grid-row:2;grid-column:1/-1}
    .post small{grid-row:1;grid-column:2}
    .post span{grid-row:1;grid-column:3}
    .post>:global(svg),.scale{display:none}
    .member{grid-template-columns:28px 1fr auto 16px}
    .legend{display:grid;grid-template-columns:1fr 1fr;gap:10px}
    .legend button{justify-content:flex-start;font-size:13px;gap:4px;text-align:left}
  }
</style>
