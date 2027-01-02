<script lang="ts">
import { onMount } from 'svelte';
import { request } from '../api';
import { failure } from './editorial';

let {
  folder = $bindable(),
  document = $bindable(),
  onchange,
  auto,
  canConnect = false,
  checking = $bindable(false),
}: {
  folder: boolean;
  document: boolean;
  onchange: () => void;
  auto?: { folder: boolean; document: boolean };
  canConnect?: boolean;
  checking?: boolean;
} = $props();
let configured = $state<boolean>();
let error = $state('');
let controller: AbortController;
async function check() {
  const current = new AbortController();
  controller = current;
  error = '';
  checking = true;
  try {
    const result = await request<{ ok: true; configured: boolean }>(
      { signal: current.signal },
      '/api/admin/newsroom/drive',
    );
    if (current.signal.aborted) return;
    configured = result.configured;
    if (auto && configured) {
      folder = auto.folder;
      document = auto.document;
    }
  } catch (reason) {
    if (!current.signal.aborted) error = failure(reason);
  } finally {
    if (!current.signal.aborted) checking = false;
  }
}
onMount(() => {
  void check();
  return () => controller.abort();
});
</script>

<fieldset>
  <legend>Google Drive</legend>
  <label><input type="checkbox" bind:checked={folder} disabled={checking||document||(!configured&&!folder)} {onchange}/>Create a ticket folder</label>
  <label><input type="checkbox" bind:checked={document} disabled={checking||(!configured&&!document)} onchange={event=>{if(event.currentTarget.checked)folder=true;onchange()}}/>Create a Google Doc with the ticket title</label>
  {#if checking}
    <p class="nr-muted" role="status">Checking Drive…</p>
  {:else if !configured}
    <div class="status">
      {#if error}<p class="nr-error" role="alert">Can’t check Drive. {error}</p>
      {:else}<p class="nr-muted">Drive isn’t connected.</p>{/if}
      {#if canConnect}<a href="/admin/connections" rel="noopener noreferrer" target="_blank">Connect Drive</a>{/if}
      <button type="button" onclick={check}>Check again</button>
    </div>
  {/if}
</fieldset>
<style>
  fieldset{display:grid;gap:4px;border:0;margin:0;padding:0;min-inline-size:0;font-size:14px}
  legend{font-weight:500;padding:0;margin-bottom:5px}
  label{display:flex;align-items:center;gap:9px;min-height:30px;cursor:pointer}
  label:has(:disabled){color:var(--nr-muted);cursor:default}
  input{width:16px;height:16px;flex:none}
  p,.status{font-size:13px}
  .status{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px}
  button,a{display:inline-flex;align-items:center;min-height:32px;font-weight:500;color:var(--nr-link)}
  button:hover,a:hover{text-decoration:underline;text-underline-offset:3px}
  @media(max-width:767px){label,button,a{min-height:40px}}
</style>
