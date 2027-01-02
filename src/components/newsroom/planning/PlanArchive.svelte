<script lang="ts">
import { onMount } from 'svelte';
import type { Plan, Project } from '../../../core/newsroom';
import { request } from '../api';
import ProjectLogo from '../ProjectLogo.svelte';
import Select from '../Select.svelte';
import Drawer from '../tickets/Drawer.svelte';
import { failure } from '../tickets/editorial';
import { monthName } from './plan';

let {
  project,
  id,
  close,
  open,
}: { project: Project; id?: number; close: () => void; open: (plan: Plan) => void } = $props();
let error = $state('');
let loading = $state(false);
let more = $state(false);
let plans = $state.raw<Plan[]>([]);
let filter = $state('');
const months = $derived([
  { value: '', label: 'All months' },
  ...[...new Set(plans.map((p) => p.month))]
    .sort()
    .reverse()
    .map((value) => ({ value, label: monthName(value) })),
]);
const dates = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'Asia/Manila',
  hour12: true,
});
const controller = new AbortController();
async function load() {
  loading = true;
  error = '';
  try {
    if (id) {
      const before = plans.at(-1)?.version;
      const result = await request<{ ok: true; versions: Plan[] }>(
        { signal: controller.signal },
        `/api/admin/newsroom/history?id=${id}${before ? `&before=${before}` : ''}`,
      );
      plans = [...plans, ...result.versions];
      more = result.versions.length === 30;
    } else {
      const result = await request<{ ok: true; plans: Plan[] }>(
        { signal: controller.signal },
        `/api/admin/newsroom/history?projectId=${project.id}`,
      );
      plans = result.plans;
    }
  } catch (reason) {
    if (!controller.signal.aborted) error = failure(reason);
  } finally {
    loading = false;
  }
}
onMount(() => {
  void load();
  return () => controller.abort();
});
</script>
<Drawer label={id?'Plan history':'Plan archive'} onclose={close}>
  <div class="nr-stack">
    <h3><ProjectLogo {project} size={20}/> {project.name} · {project.year}</h3>
    {#if !id}<Select label="Filter by month" options={months} bind:value={filter}/>{/if}
    {#each plans.filter(p=>!filter||p.month===filter) as item}
      <button class="entry" onclick={()=>open(item)}>
        <strong>{id?'Version '+item.version:monthName(item.month)}</strong>
        <span class="nr-muted">{dates.format(new Date(item.updatedAt))} in Manila</span>
      </button>
    {:else}{#if !loading&&!error}<p>No plans found.</p>{/if}{/each}
    {#if loading}<p role="status">Loading…</p>{/if}
    {#if error}<p role="alert" class="nr-error">{error}</p>{/if}
    {#if more||error}<button class="nr-button" disabled={loading} onclick={load}>{error?'Retry':'Earlier versions'}</button>{/if}
  </div>
</Drawer>
<style>
  .entry{display:flex;align-items:start;flex-direction:column;padding:12px;gap:4px;border-bottom:1px solid var(--nr-line)}
  .entry:hover{background:var(--nr-pale)}
</style>
