<script lang="ts">
import { onMount, untrack } from 'svelte';
import type { Notification, Plan, Ticket, WorkspaceProps } from '../../../core/newsroom';
import { eventLabel } from '../../../core/newsroom-fields';
import { formatClock } from '../../../core/when';
import { request } from '../api';
import Icon from '../Icon.svelte';
import ProjectLogo from '../ProjectLogo.svelte';
import Select from '../Select.svelte';
import Stage from '../Stage.svelte';
import { slidingUnderline } from '../slidingUnderline';
import { failure, typeIcon } from '../tickets/editorial';
import Preferences from './Preferences.svelte';
import { byPosting, fullDate, planLink, readSaved, todayEvents, when } from './personal';
import './personal.css';

let { data, view, openTicket, navigate, mutate, setDirty }: WorkspaceProps = $props();
const mine = $derived(data.me.id);
const projects = $derived(new Map(data.projects.map((p) => [p.id, p])));
const active = $derived(
  data.tickets.filter(
    (t) => !t.backlog && t.stage !== 'published' && !projects.get(t.projectId)?.archived,
  ),
);
const assigned = $derived(
  active.filter((t) => t.assignees.some((a) => a.personId === mine)).sort(byPosting),
);
const reviews = $derived(
  active
    .filter(
      (t) =>
        t.stage === 'review' &&
        t.reviewerIds.includes(mine) &&
        !t.checks.some((c) => c.version === t.version && c.personId === mine),
    )
    .sort(byPosting),
);
let now = $state(new Date());
const events = $derived(todayEvents(assigned, now));
const tabs = ['My assignments', 'Review requests', 'Saved'];
let tab = $state(tabs[0]);
let saved = $state<number[]>(untrack(() => readSaved(mine)));
let saveError = $state('');
const tickets = $derived(
  tab === tabs[0]
    ? assigned
    : tab === tabs[1]
      ? reviews
      : data.tickets.filter((t) => saved.includes(t.id)),
);
const byId = $derived(new Map(data.tickets.map((t) => [t.id, t])));
const revision = $derived(
  data.notifications.find(
    (n) =>
      !n.read &&
      n.kind === 'returned' &&
      assigned.some((t) => t.id === n.ticketId && t.stage === 'todo'),
  ),
);
const returned = $derived(revision?.ticketId ? byId.get(revision.ticketId) : null);
let limit = $state(50);
let allPlans = $state(false);
const filters = ['All', 'Unread', 'Mentions', 'Assignments', 'Reviews', 'Reminders'];
let filter = $state(filters[0]);
let older = $state.raw<Notification[]>([]);
let hasMore = $state(true);
let busy = $state(false);
let error = $state('');
const inbox = $derived([
  ...data.notifications,
  ...older.filter((row) => !data.notifications.some((n) => n.id === row.id)),
]);
const unread = $derived(inbox.filter((n) => !n.read));
const filtered = $derived(
  inbox.filter(
    (n) =>
      filter === 'All' ||
      (filter === 'Unread'
        ? !n.read
        : filter === 'Assignments'
          ? ['assignment', 'returned'].includes(n.kind ?? '')
          : n.kind === filter.toLowerCase().slice(0, -1)),
  ),
);
let query = $state('');
let searchInput = $state<HTMLInputElement>();
let searchProject = $state(0);
let archive = $state.raw<Ticket[]>([]);
let pastPlans = $state.raw<Plan[]>([]);
let next = $state<number | null>();
let archiveBusy = $state(false);
let archiveError = $state('');
let controller: AbortController | undefined;
const words = $derived(query.trim().toLowerCase().split(/\s+/));
function matches(...fields: string[]) {
  const text = fields.join(' ').toLowerCase();
  return words.every((word) => text.includes(word));
}
const eventNames = $derived(new Map(data.projectEvents?.map((event) => [event.id, event.name])));
const results = $derived(
  [...data.tickets, ...archive.filter((t) => !byId.has(t.id))].filter((t) => {
    const project = projects.get(t.projectId);
    return (
      (!searchProject || t.projectId === searchProject) &&
      matches(
        t.title,
        t.key,
        t.type,
        t.output ?? '',
        eventNames.get(t.eventId ?? 0) ?? '',
        t.requirements,
        project?.name ?? '',
        project?.year ?? '',
      )
    );
  }),
);
const plans = $derived(
  [...data.plans, ...pastPlans.filter((row) => !data.plans.some((p) => p.id === row.id))].filter(
    (p) =>
      (!searchProject || p.projectId === searchProject) &&
      matches(
        p.title,
        p.month,
        projects.get(p.projectId)?.name ?? '',
        projects.get(p.projectId)?.year ?? '',
      ),
  ),
);
onMount(() => {
  const timer = setInterval(() => {
    now = new Date();
  }, 60000);
  return () => {
    clearInterval(timer);
    controller?.abort();
  };
});
$effect(() => {
  if (view === 'search') searchInput?.focus();
});
function toggleSaved(id: number) {
  saved = saved.includes(id) ? saved.filter((item) => item !== id) : [...saved, id];
  try {
    localStorage.setItem(`newsroom:saved:${mine}`, JSON.stringify(saved));
    saveError = '';
  } catch {
    saveError = 'This browser can only keep saved tickets until you leave this screen.';
  }
}
async function mark(rows: Notification[]) {
  if (busy || !rows.length) return;
  busy = true;
  error = '';
  try {
    const ids = rows.map((n) => n.id);
    for (let i = 0; i < ids.length; i += 300)
      await mutate('readNotifications', { ids: ids.slice(i, i + 300) });
    older = older.map((n) => (ids.includes(n.id) ? { ...n, read: true } : n));
  } catch (reason) {
    error = failure(reason);
  } finally {
    busy = false;
  }
}
function visit(row: Notification) {
  if (row.kind === 'assignment' && /^You were assigned \d+ tickets in /.test(row.text)) {
    tab = tabs[0];
    navigate('for-you');
  } else if (row.ticketId) openTicket({ id: row.ticketId });
  if (!row.read) void mark([row]);
}
async function earlier() {
  if (busy) return;
  busy = true;
  error = '';
  try {
    const result = await request<{ ok: true; notifications: Notification[]; more: boolean }>(
      undefined,
      `/api/admin/newsroom/notifications?before=${inbox.at(-1)?.id}`,
    );
    older = [...older, ...result.notifications];
    hasMore = result.more;
  } catch (reason) {
    error = failure(reason);
  } finally {
    busy = false;
  }
}
async function loadArchive(id: number, more = false) {
  controller?.abort();
  const current = new AbortController();
  controller = current;
  archiveError = '';
  archiveBusy = false;
  if (!more) {
    searchProject = id;
    archive = [];
    pastPlans = [];
    next = undefined;
    limit = 50;
  }
  if (!id) return;
  archiveBusy = true;
  const path = `/api/admin/newsroom/history?projectId=${id}`;
  const init = { signal: current.signal };
  try {
    const [page, history] = await Promise.all([
      data.incompleteProjectIds?.includes(id)
        ? request<{ ok: true; tickets: Ticket[]; next: number | null }>(
            init,
            `${path}&tickets=1${next ? `&before=${next}` : ''}`,
          )
        : null,
      more ? null : request<{ ok: true; plans: Plan[] }>(init, path),
    ]);
    if (current.signal.aborted) return;
    if (page) {
      archive = [...archive, ...page.tickets];
      next = page.next;
    }
    if (history) pastPlans = history.plans;
  } catch (reason) {
    if (!current.signal.aborted) archiveError = failure(reason);
  } finally {
    if (!current.signal.aborted) archiveBusy = false;
  }
}
</script>

{#snippet ticketRows(list:Ticket[],empty:string)}
 {#each list.slice(0,limit) as t (t.id)}
  {@const project=projects.get(t.projectId)}
  {@const bookmarked=saved.includes(t.id)}
  <div class="work-row">
   <button class="work" onclick={()=>openTicket({id:t.id})}>
    <span class="type"><Icon name={t.type==='Layout'?'map-pin':typeIcon(t.type)}/></span>
    <span class="phone-key">{t.key}</span>
    <span class="work-title">{t.title}</span>
    <span class="meta"><span class="meta-key">{t.key}   /</span>{#if project}<ProjectLogo {project} size={16}/> {project.name}{/if}{view==='search'?' '+(project?.year??''):''}{#if t.output||t.type}   /   {t.output||t.type}{/if}</span>
    <span class="due">{eventLabel(t)||(t.postAt?when(t.postAt,now):'Unscheduled')}</span>
    <span class="status"><Stage stage={t.stage} label={project?.columns.find(c=>c.stage===t.stage)?.name}/></span>
   </button>
   <button class="save" class:bookmarked aria-label={(bookmarked?'Remove from saved':'Save ticket')+' '+t.key} title={bookmarked?'Remove from saved':'Save on this device'} aria-pressed={bookmarked} onclick={()=>toggleSaved(t.id)}>
    <span class="chevron"><Icon name="chevron-right" size={16}/></span><span class="bookmark"><Icon name="bookmark" size={16}/></span>
   </button>
  </div>
 {:else}<p class="empty">{empty}</p>{/each}
 {#if list.length>limit}<button class="more" onclick={()=>limit+=50}>Show more tickets</button>{/if}
{/snippet}

{#snippet planRows(list:Plan[])}
 {#each list as plan (plan.id)}
  {@const project=projects.get(plan.projectId)}
  <a class="plan" href={planLink(plan,project)}><Icon name="file-text"/><span>{plan.title}<small>{#if project}<ProjectLogo {project} size={16}/> {project.name}{/if}{view==='search'?' '+(project?.year??''):''}</small></span><Icon name="chevron-right" size={16}/></a>
 {:else}<p class="empty">{view==='search'?'No matching plans.':'No monthly plans yet.'}</p>{/each}
{/snippet}

<div class="nr-personal nr-stack">
 {#if view==='notifications'}
  <Preferences {data} {mutate} {navigate} {setDirty}/>
 {:else if view==='for-you'}
  <header><h1>For you</h1><p>{fullDate.format(now)}</p></header>
  <nav use:slidingUnderline aria-label="Personal views">
   {#each tabs as label}<button aria-pressed={tab===label} onclick={()=>{tab=label;limit=50}}>{label}</button>{/each}
   <button class="calendar" onclick={()=>navigate('schedule')}><Icon name="calendar-days" size={16}/>View calendar</button>
  </nav>
  {#if error||saveError}<p class="nr-error" role="alert">{error||saveError}</p>{/if}
  <div class="personal-grid">
   <div class="nr-stack">
    {#if revision&&returned&&tab===tabs[0]}
     <article class="revision">
      <div><Icon name="message-square"/><strong>{revision.text.split('\n')[0]}</strong><small>{fullDate.format(new Date(revision.at))===fullDate.format(now)?formatClock(new Date(revision.at)):when(revision.at,now)}</small></div>
      {#if revision.text.includes('\n')}<p>{revision.text.slice(revision.text.indexOf('\n')+1)}</p>{/if}
      <div><span>{returned.key}   {returned.title}</span><button class="nr-button primary" onclick={()=>revision&&visit(revision)}>Open ticket</button></div>
     </article>
    {/if}
    <section class="sheet">
     <div class="bar"><h2>{tab===tabs[0]?'Upcoming assignments':tab}</h2><small>{tickets.length} {tab===tabs[0]?'assignment':'ticket'}{tickets.length===1?'':'s'}</small></div>
     {@render ticketRows(tickets,tab==='Saved'?'Use the bookmark on a ticket to save it on this device.':tab===tabs[1]?'You have no outstanding review requests.':'No upcoming assignments. New work will appear here.')}
    </section>
   </div>
   <aside class="nr-stack">
    <section class="sheet">
     <div class="bar"><h2>Today</h2><small>Manila time</small></div>
     {#each events as {ticket,at,kind}}
      {@const project=projects.get(ticket.projectId)}
      <button class="event" onclick={()=>openTicket({id:ticket.id})}>
       <small>{kind==='Event'?'All day':formatClock(new Date(at))}    {kind}</small><strong>{ticket.title}</strong>
       <span>{#if kind==='Coverage'&&ticket.location}{ticket.location}{:else}{#if kind!=='Coverage'&&(ticket.output||ticket.type)}{ticket.output||ticket.type} · {/if}{#if project}<ProjectLogo {project} size={16}/> {project.name}{/if}{/if}</span>
      </button>
     {:else}<p class="empty">No coverage or posts scheduled today.</p>{/each}
    </section>
    <section class="sheet">
     <div class="bar"><h2>{allPlans?'Plans':'Recent plans'}</h2><button aria-expanded={allPlans} onclick={()=>allPlans=!allPlans}>{allPlans?'Recent plans':'All plans'}</button></div>
     {@render planRows(allPlans?data.plans:data.plans.slice(0,3))}
    </section>
   </aside>
  </div>
 {:else if view==='inbox'}
  <div class="actions nr-row">
   <header><h1>Inbox</h1><p>{unread.length} unread notification{unread.length===1?'':'s'}</p></header>
   <button class="nr-button" disabled={busy||!unread.length} onclick={()=>mark(unread)}>{hasMore&&inbox.length>=300?'Mark loaded as read':'Mark all as read'}</button>
   <button class="nr-button" onclick={()=>navigate('notifications')}><Icon name="settings"/>Notification settings</button>
  </div>
  <nav use:slidingUnderline aria-label="Inbox filters">
   {#each filters as label}<button aria-pressed={filter===label} onclick={()=>filter=label}>{label}</button>{/each}
  </nav>
  {#if error}<p class="nr-error" role="alert">{error}</p>{/if}
  <section class="sheet">
   {#each filtered as item (item.id)}
    {@const linked=item.ticketId?byId.get(item.ticketId):null}
    <button class="notice" class:unread={!item.read} disabled={busy||(!item.ticketId&&item.read)} onclick={()=>visit(item)}>
     <span class="dot"></span>
     <Icon name={item.kind==='mention'?'at-sign':item.kind==='reminder'?'bell-ring':item.kind==='review'?'eye':item.kind==='returned'?'message-square':'clipboard-list'} size={22}/>
     <span class="notice-body">
      <span>{#if !item.read}<span class="sr-only">Unread. </span>{/if}{item.text.split('\n')[0]}</span>
      {#if linked}<small>{linked.key}   {linked.title}</small>{/if}
      {#if item.text.includes('\n')}<span>{item.text.slice(item.text.indexOf('\n')+1)}</span>{/if}
     </span>
     <small>{when(item.at,now)}</small><Icon name="chevron-right" size={16}/>
    </button>
   {:else}<p class="empty">{filter==='All'?'Your inbox is empty.':'No matching updates.'}</p>{/each}
   {#if hasMore&&inbox.length>=300}<button class="more" disabled={busy} onclick={earlier}>Show older updates</button>{/if}
  </section>
 {:else if view==='search'}
  <h1>Search tickets and plans</h1>
  <div class="search-fields">
   <label>Search<input type="search" class="nr-field" bind:this={searchInput} bind:value={query} oninput={()=>limit=50} placeholder="Title, ticket key or academic year"/></label>
   <Select label="Project" value={searchProject} onchange={next=>loadArchive(next)} options={[{value:0,label:'All projects'},...data.projects.map(p=>({value:p.id,project:p,label:p.name+' '+p.year+(p.archived?' (archived)':'')}))]}/>
  </div>
  {#if archiveError}<p class="nr-error" role="alert">{archiveError} <button class="nr-button" onclick={()=>loadArchive(searchProject,!!next)}>Retry</button></p>{/if}
  {#if saveError}<p class="nr-error" role="alert">{saveError}</p>{/if}
  {#if archiveBusy}<p role="status">Loading the project archive…</p>
  {:else if next}<button class="nr-button" onclick={()=>loadArchive(searchProject,true)}>Search older tickets in this project</button>
  {:else if !searchProject&&(data.incompleteProjectIds?.length||data.plans.length===100)}<p class="nr-muted">Showing recent work. Choose a project to search its archive.</p>{/if}
  <div class="personal-grid">
   <section class="sheet"><div class="bar"><h2>Tickets</h2><small>{results.length} found</small></div>{@render ticketRows(results,'No matching tickets. Try a different project or keyword.')}</section>
   <section class="sheet"><div class="bar"><h2>Plans</h2><small>{plans.length} found</small></div>{@render planRows(plans)}</section>
  </div>
 {/if}
</div>
