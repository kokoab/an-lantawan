<script lang="ts">
import { onMount, type Snippet } from 'svelte';
import Icon from './Icon.svelte';

let {
  label,
  onclose,
  compact = false,
  heading,
  children,
  footer,
}: {
  label: string;
  onclose: () => void;
  compact?: boolean;
  heading?: Snippet;
  children: Snippet;
  footer?: Snippet;
} = $props();

let dialog: HTMLDialogElement;
onMount(() => {
  const trigger = document.activeElement;
  dialog.showModal();
  return () => {
    dialog.close();
    if (trigger instanceof HTMLElement && trigger.isConnected)
      trigger.focus({ preventScroll: true });
  };
});

function dismiss(event: Event) {
  event.preventDefault();
  onclose();
}
function backdrop(event: PointerEvent) {
  if (event.target !== dialog || event.button !== 0) return;
  const box = dialog.getBoundingClientRect();
  if (
    event.clientX < box.left ||
    event.clientX > box.right ||
    event.clientY < box.top ||
    event.clientY > box.bottom
  )
    dismiss(event);
}
</script>

<dialog class:compact bind:this={dialog} aria-label={label} oncancel={dismiss} onpointerdown={backdrop}>
  <header>
    {#if heading}{@render heading()}{:else}<h2>{label}</h2>{/if}
    <button class="nr-icon-button close" type="button" aria-label="Close ticket" title="Close ticket" onclick={onclose}><Icon name="x" size={20} /></button>
  </header>
  <div class="content">{@render children()}</div>
  {#if footer}<footer>{@render footer()}</footer>{/if}
</dialog>

<style>
  dialog {
    width: 84.444444vw; height: 90dvh; max-width: none; max-height: none;
    border: 0; border-radius: 12px; padding: 0 clamp(24px, 2.6vw, 44px); color: var(--nr-dark);
    background: var(--nr-surface); box-shadow: 0 24px 60px #1017222b; overflow: hidden;
  }
  dialog[open] { display: grid; grid-template-columns: minmax(0,1fr); grid-template-rows: auto minmax(0,1fr) auto; animation: nr-enter var(--t-enter) var(--settle); }
  dialog::backdrop { background: var(--nr-backdrop); }
  header { display: flex; min-width: 0; gap: 12px; align-items: center; min-height: 66px; padding-block: 12px 8px; }
  .close { margin-left: auto; }
  .content { overflow: auto; overscroll-behavior: contain; padding-block: 4px 32px; }
  footer { padding-block: 12px; border-top: 1px solid var(--nr-line); }
  @media (min-width: 768px) {
    dialog.compact { grid-template-rows: auto minmax(0, auto) auto; width: min(920px, calc(100vw - 64px)); height: auto; max-height: 90dvh; padding-inline: 28px; }
    .compact header { min-height: 76px; }
    .compact .content { padding: 4px 4px 22px; margin-inline: -4px; }
    .compact footer { padding-block: 16px; }
  }
  @media (max-width: 767px) {
    dialog { width: 100vw; height: 100dvh; border-radius: 0; padding: env(safe-area-inset-top) 16px env(safe-area-inset-bottom); }
    header { min-height: 56px; padding-block: 8px; gap: 8px; flex-wrap: wrap; }
    .content { padding-block: 4px 20px; }
  }
</style>
