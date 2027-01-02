<script lang="ts">
import { type Stage, stageNames } from '../../core/newsroom';
import Icon from './Icon.svelte';

let { stage, label }: { stage: Stage; label?: string } = $props();
const icons = { todo: 'circle', review: 'eye', ready: 'circle-check', published: 'check-check' };
</script>

<span class="stage" data-stage={stage}><Icon name={icons[stage]} size={16} />{label ?? stageNames[stage]}</span>

<style>
  .stage { display: inline-flex; align-items: center; gap: 6px; border-radius: 5px; background: var(--nr-stage-bg); color: var(--nr-stage); padding: 3px 8px; font-size: 13px; line-height: 18px; font-weight: 600; white-space: nowrap; }
</style>
