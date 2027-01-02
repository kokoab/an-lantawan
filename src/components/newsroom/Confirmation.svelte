<script lang="ts">
import { onMount } from 'svelte';

let {
  title = 'Discard unsaved changes?',
  message = 'If you leave now, your unsaved changes will be lost.',
  confirm = 'Discard changes',
  cancel = 'Keep editing',
  destructive = true,
  finish,
}: {
  title?: string;
  message?: string;
  confirm?: string;
  cancel?: string;
  destructive?: boolean;
  finish: (accepted: boolean) => void;
} = $props();
let dialog: HTMLDialogElement;
const id = $props.id();
onMount(() => dialog.showModal());
</script>

<dialog bind:this={dialog} aria-labelledby={id} aria-describedby={id+'-message'}
  onclose={()=>finish(dialog.returnValue==='accept')}
  onpointerdown={e=>{
    if(e.target!==dialog || e.button!==0)return;
    const rect=dialog.getBoundingClientRect();
    if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)dialog.close();
  }}>
  <h2 {id}>{title}</h2>
  <p id={id+'-message'}>{message}</p>
  <form method="dialog">
    <button class="nr-button" value="cancel">{cancel}</button>
    <button class="nr-button" class:danger={destructive} class:primary={!destructive} value="accept">{confirm}</button>
  </form>
</dialog>

<style>
  dialog{width:min(424px,calc(100vw - 32px));max-width:none;padding:24px;border:0;border-radius:12px;color:var(--nr-dark);box-shadow:0 12px 40px #11182726;animation:nr-enter var(--t-exit) var(--settle)}
  dialog::backdrop{background:#10172259}
  p{margin-top:10px;color:var(--nr-muted);line-height:1.5}
  form{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:24px}
  @media(max-width:376px){dialog{padding:18px}form button{flex:1;padding-inline:8px}}
</style>
