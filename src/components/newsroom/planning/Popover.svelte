<script lang="ts">
import { type Snippet } from 'svelte';
import { anchorPicker } from '../anchorPicker';
import Icon from '../Icon.svelte';

let {
  label,
  icon = 'ellipsis',
  caption,
  children,
  disabled = false,
}: {
  label: string;
  icon?: string;
  caption?: string;
  children: Snippet<[() => void]>;
  disabled?: boolean;
} = $props();
let button: HTMLButtonElement;
let panel = $state.raw<HTMLDivElement>();
let open = $state(false);
function close() {
  open = false;
  button?.focus({ preventScroll: true });
}
$effect(() => {
  if (!open || !panel) return;
  const unanchor = anchorPicker(button, panel, () => (open = false), 236);
  panel.querySelector<HTMLElement>('button:enabled, input:enabled')?.focus({ preventScroll: true });
  function handleEscape(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    close();
  }
  panel.addEventListener('keydown', handleEscape);
  const current = panel;
  return () => {
    current.removeEventListener('keydown', handleEscape);
    unanchor();
  };
});
</script>
<button type="button" bind:this={button} {disabled} aria-label={label} title={label} aria-expanded={open} class={caption?'nr-button quiet':'nr-icon-button'} onclick={()=>open=!open}>
  <Icon name={icon} size={16}/>{caption??''}
</button>
{#if open}
  <div bind:this={panel} class="choices" popover="manual" role="group" aria-label={label}>
    {@render children(close)}
  </div>
{/if}

<style>
  .choices{position:fixed;inset:auto;overflow:auto;overscroll-behavior:contain;background:var(--nr-surface);border:1px solid var(--nr-border);border-radius:8px;padding:4px;margin:0;color:var(--nr-dark);box-shadow:0 6px 18px #19212b21;font:400 14px/20px var(--font);animation:nr-enter var(--t-hover) var(--settle)}
  .choices :global(button),.choices :global(label){display:flex;align-items:center;justify-content:flex-start;width:100%;min-height:36px;text-align:left;padding:6px 10px;border-radius:5px;gap:8px;overflow-wrap:anywhere;cursor:pointer}
  .choices :global(button:hover:not(:disabled)),.choices :global(label:hover){background:var(--nr-pale)}
  .choices :global(input[type=checkbox]){margin:0;width:16px;height:16px;flex:none}
  .choices :global(strong){display:block;font-size:13px;color:var(--nr-muted);font-weight:500;padding:6px 10px}
  .nr-icon-button{width:32px;min-height:32px}
  @media(max-width:767px){.choices :global(button),.choices :global(label),.nr-icon-button{min-height:44px}.nr-icon-button{width:44px}}
</style>
