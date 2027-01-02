<script lang="ts">
import type { Project } from '../../core/newsroom';
import Icon from './Icon.svelte';

let {
  project,
  size = 18,
}: { project: Pick<Project, 'prefix' | 'logo' | 'logoUrl'>; size?: number } = $props();
let failed = $state('');
</script>

<span class="logo" data-logo={project.logo} aria-hidden="true">
  {#if project.logoUrl && failed !== project.logoUrl}
    <img src={project.logoUrl} width={size} height={size} alt="" onerror={() => failed = project.logoUrl ?? ''} />
  {:else if project.logo === 'torch'}
    <img src="/favicon.svg" width={size} height={size} alt="" class="torch" />
  {:else if project.logo === 'initials'}
    <svg width={size} height={size} viewBox="0 0 28 28">
      <text x="14" y="19" text-anchor="middle" font-size={project.prefix.length > 2 ? 11 : 15} fill="currentColor" font-weight="700">{project.prefix.slice(0, 3)}</text>
    </svg>
  {:else}
    <svg width={size} height={size} viewBox="0 0 24 24"></svg>
    <Icon name={project.logo} size={Math.round(size * 0.67)} />
  {/if}
</span>

<style>
  .logo { display: inline-grid; vertical-align: middle; flex: none; place-items: center; border-radius: 22%; overflow: hidden; background: #191d24; color: var(--fixed-white); }
  .logo > :global(*) { grid-area: 1 / 1; }
  .logo[data-logo="initials"] { background: var(--nr-selection); color: var(--nr-dark); }
  .logo[data-logo="trophy"] { background: #234674; }
  .logo[data-logo="bookmark"] { background: #7a3940; }
  img { object-fit: cover; }
  .torch { object-fit: contain; transform: scale(.78); }
</style>
