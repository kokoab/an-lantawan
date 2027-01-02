<script lang="ts">
import type { WorkspaceProps } from '../../../core/newsroom';
import Icon from '../Icon.svelte';
import ProjectLogo from '../ProjectLogo.svelte';
import Settings from './Settings.svelte';

let props: WorkspaceProps = $props();
let archived = $state(false);
let search = $state('');
let creating = $state(false);
const editable = $derived(props.data.permissions.includes('projects'));
const matches = $derived(
  props.data.projects.filter(
    (p) =>
      p.archived === archived &&
      [p.name, p.year, p.prefix].join(' ').toLowerCase().includes(search.trim().toLowerCase()),
  ),
);
</script>
<section class="nr-stack">
  <header class="nr-row">
    <h1>All projects</h1>
    {#if editable}<button class="nr-button primary" onclick={()=>creating=true}><Icon name="plus"/>Create project</button>{/if}
  </header>
  <div class="nr-row">
    <label><Icon name="search"/><input aria-label="Search projects" placeholder="Search by name, prefix or year" type="search" bind:value={search}/></label>
    <button class="nr-button" aria-pressed={!archived} onclick={()=>archived=false}>Active</button>
    <button class="nr-button" aria-pressed={archived} onclick={()=>archived=true}>Archived</button>
  </div>
  <div class="nr-panel">
    {#each matches as p (p.id)}
      <div class="project">
        <button class="details" onclick={()=>props.navigate('summary',p.id)}><ProjectLogo project={p} size={40}/><span><strong>{p.name}</strong><small>{p.prefix} / {p.year}</small></span></button>
        <button class="nr-button" onclick={()=>props.navigate('board',p.id)}><Icon name="columns-3"/>Board</button>
        {#if editable}<button class="nr-icon-button" aria-label={p.name+' settings'} title="Project settings" onclick={()=>props.navigate('settings',p.id)}><Icon name="settings"/></button>{/if}
      </div>
    {:else}
      <p class="nr-muted">{search?'No projects match your search.':archived?'No archived projects.':'No active projects yet.'}</p>
    {/each}
  </div>
</section>
{#if creating}<Settings {...props} onclose={()=>creating=false}/>{/if}
<style>
  header{justify-content:space-between;margin-bottom:8px}
  label,.project{display:flex;align-items:center;gap:12px;padding:14px 16px}
  label{color:var(--nr-muted);background:var(--nr-surface);border:1px solid var(--nr-border);border-radius:6px;flex:1;min-width:min(280px,100%);padding:8px 12px}
  input{border:0;flex:1;padding:0}
  [aria-pressed=true]{background:var(--nr-selection)}
  .project+.project{border-top:1px solid var(--nr-line)}
  .details{justify-content:flex-start;gap:14px;flex:1;text-align:left;overflow-wrap:anywhere;min-width:0}
  .details:hover strong{text-decoration:underline}
  strong{font-size:16px;font-weight:600}
  small{display:block;margin-top:3px;font-size:14px;color:var(--nr-muted)}
  p{padding:20px}
  @media(max-width:520px){.project{padding:12px 8px;gap:4px}.details{gap:6px}.project .nr-button{padding:6px}.project .nr-button :global(svg){display:none}}
</style>
