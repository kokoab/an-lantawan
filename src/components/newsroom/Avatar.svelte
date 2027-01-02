<script lang="ts">
import type { Person } from '../../core/newsroom';

let { person, size = 28 }: { person: Pick<Person, 'name' | 'avatarUrl'>; size?: number } = $props();
let failed = $state('');
const initials = $derived(
  person.name
    .trim()
    .split(/\s+/)
    .filter((_, i, a) => !i || i === a.length - 1)
    .map((word) => word[0])
    .join('')
    .toUpperCase(),
);
</script>

<span class="face" title={person.name}>
  {#if person.avatarUrl && person.avatarUrl !== failed}
    <img alt={person.name} src={person.avatarUrl} width={size} height={size} referrerpolicy="no-referrer" onerror={() => failed = person.avatarUrl ?? ''} />
  {:else}
    <svg role="img" aria-label={person.name} width={size} height={size} viewBox="0 0 28 28">
      <text x="14" y="18" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">{initials}</text>
    </svg>
  {/if}
</span>

<style>
  .face { display: inline-flex; flex: none; border-radius: 50%; overflow: hidden; background: var(--nr-avatar); color: var(--nr-dark); box-shadow: 0 0 0 1.5px var(--nr-surface); }
  img { object-fit: cover; }
</style>
