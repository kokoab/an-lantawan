<script lang="ts">
import { onMount, type Snippet } from 'svelte';
import Icon from '../Icon.svelte';

let {
  label,
  onclose,
  children,
  footer,
}: { label: string; onclose: () => void; children: Snippet; footer?: Snippet } = $props();
let drawer: HTMLDialogElement;
onMount(() => {
  const trigger = document.activeElement;
  drawer.showModal();
  return () => {
    drawer.close();
    if (trigger instanceof HTMLElement && trigger.isConnected)
      trigger.focus({ preventScroll: true });
  };
});
</script>

<dialog bind:this={drawer} aria-label={label} oncancel={e=>{e.preventDefault();onclose()}}
  onpointerdown={e=>{if(e.target===drawer && e.button===0 && e.clientX<drawer.getBoundingClientRect().left)onclose()}}>
  <header><h2>{label}</h2><button type="button" class="nr-icon-button" aria-label="Close" title="Close" onclick={onclose}><Icon name="x" size={20}/></button></header>
  <div class="fields">{@render children()}</div>
  {#if footer}<footer>{@render footer()}</footer>{/if}
</dialog>

<style>
  dialog {width:min(540px,100vw);height:100dvh;max-height:none;max-width:none;border:1px solid var(--ink);margin:0 0 0 auto;padding:0 26px;color:var(--ink);overflow:hidden}
  dialog[open]{display:grid;grid-template-rows:auto minmax(0,1fr) auto;animation:enter var(--t-enter) var(--settle)}
  dialog::backdrop{background:#0004}
  header,footer{display:flex;align-items:center;gap:8px}
  header{justify-content:space-between;padding:30px 0 22px;border-bottom:1px solid var(--grey-300)}
  header h2{font-size:24px;line-height:30px}
  header button{margin-right:-8px}
  .fields{overflow:auto;overscroll-behavior:contain;margin:0 -6px;padding:18px 6px}
  footer{justify-content:flex-end;flex-wrap:wrap;border-top:1px solid var(--grey-300);padding:20px 0 max(28px,env(safe-area-inset-bottom))}
  @keyframes enter{from{transform:translateX(100%)}}
  @media(max-width:540px){dialog{padding:0 16px;border:none}header{padding:12px 0}footer{padding-block:12px max(12px,env(safe-area-inset-bottom))}}
</style>
