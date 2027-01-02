<script lang="ts">
import type { ProjectEvent } from '../../../core/newsroom';
import Icon from '../Icon.svelte';

let { event }: { event: ProjectEvent } = $props();
</script>

<span class="badge" title={event.name}>
  <Icon name="calendar-range" size={14}/>
  <span class="name">{event.name}</span>
</span>
<style>
  .badge{display:inline-flex;align-items:center;gap:5px;align-self:flex-start;max-width:100%;min-width:0;padding:3px 7px;border-radius:5px;background:var(--nr-column);color:var(--nr-dark);font-size:12px;line-height:18px;font-weight:500;vertical-align:middle}
  .name{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
</style>
