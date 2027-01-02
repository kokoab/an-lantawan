<script lang="ts">
import { onMount } from 'svelte';
import type { Ticket, WorkspaceProps } from '../../../core/newsroom';
import { manilaDay } from '../../../core/sportsfest/display';
import { request } from '../api';
import { failure } from '../tickets/editorial';
import Board from './Board.svelte';
import { defaultGrouping } from './board-groups';
import Calendar from './Calendar.svelte';
import { defaultFilters, type Filters, filterTickets } from './display';
import Files from './Files.svelte';
import FiltersBar from './FiltersBar.svelte';
import List from './List.svelte';
import People from './People.svelte';
import ProjectIndex from './ProjectIndex.svelte';
import Settings from './Settings.svelte';
import Summary from './Summary.svelte';

let props: WorkspaceProps = $props();
let today = $state(manilaDay(new Date()));
onMount(() => {
  const timer = setInterval(() => {
    today = manilaDay(new Date());
  }, 60000);
  return () => clearInterval(timer);
});
let groupChoice = $state<boolean>();
const grouped = $derived(
  groupChoice ?? defaultGrouping(props.data.me.roleId, props.data.permissions),
);
let filters = $state({ ...defaultFilters });
const people = $derived(new Map(props.data.people.map((p) => [p.id, p])));
const project = $derived(props.project);
let older = $state.raw<Ticket[]>([]);
let before = $state<number | null>();
let loading = $state(false);
let historyError = $state('');
const tickets = $derived.by(() => {
  if (!project) return props.data.tickets;
  const byId = new Map(older.map((ticket) => [ticket.id, ticket]));
  for (const ticket of props.data.tickets)
    if (ticket.projectId === project.id) byId.set(ticket.id, ticket);
  return [...byId.values()];
});
async function loadMore() {
  if (!project || loading) return;
  loading = true;
  historyError = '';
  try {
    const params = new URLSearchParams({ projectId: String(project.id), tickets: '1' });
    if (before) params.set('before', String(before));
    const result = await request<{ ok: true; tickets: Ticket[]; next: number | null }>(
      undefined,
      `/api/admin/newsroom/history?${params}`,
    );
    older = [...older, ...result.tickets];
    before = result.next;
  } catch (reason) {
    historyError = failure(reason);
  } finally {
    loading = false;
  }
}
const projectProps = $derived(project ? { ...props, project, tickets, today, people } : null);
const shown = $derived(
  filterTickets(
    tickets,
    { ...filters, backlog: props.view === 'list' && filters.backlog },
    today,
    props.data.projectEvents,
  ),
);

function showList(selection: Partial<Filters>) {
  filters = { ...defaultFilters, ...selection };
  props.navigate('list', project?.id);
}
</script>
{#if project&&before!==null&&props.data.incompleteProjectIds?.includes(project.id)&&props.view!=='settings'}
  <div class="nr-row history">
    <span>Showing part of this project’s history.</span>
    <button class="nr-button" disabled={loading} onclick={loadMore}>{loading?'Loading…':'Load older tickets'}</button>
    {#if historyError}<span role="alert" class="nr-error">{historyError}</span>{/if}
  </div>
{/if}
{#if props.view==='people' && props.data.permissions.includes('roles')}
  <People {...props}/>
{:else if props.view==='schedule'||props.view==='calendar'}
  <Calendar {...props} {tickets} {today}/>
{:else if !projectProps}
  <ProjectIndex {...props}/>
{:else if props.view==='settings' && props.data.permissions.includes('projects')}
  <Settings {...props}/>
{:else if props.view==='summary'}
  <Summary {...projectProps} {showList}/>
{:else if props.view==='files'}
  <Files {...projectProps}/>
{:else}
  <section class="nr-stack">
    <FiltersBar {...projectProps} bind:filters {grouped} toggleGrouping={()=>groupChoice=!grouped}/>
    {#if props.view==='list'}
      <List {...projectProps} tickets={shown} bind:filters/>
    {:else}
      <Board {grouped} {...projectProps} tickets={shown} {showList} bind:filters/>
    {/if}
  </section>
{/if}

<style>.history{margin-bottom:16px;font-size:14px}</style>
