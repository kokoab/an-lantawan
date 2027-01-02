<script lang="ts">
import { onMount } from 'svelte';
import { request } from './api';
import Icon from './Icon.svelte';
import { failure } from './tickets/editorial';

type Item = 'folder' | 'document' | 'event';
type Mode = 'check' | 'replace' | 'link';
let {
  id,
  projectId,
  folder,
  document,
  editable,
  canLink,
  busy,
  perform,
  onrestore,
}: {
  id: number;
  projectId?: number;
  folder: string;
  document?: string;
  editable: boolean;
  canLink: boolean;
  busy: boolean;
  onrestore?: () => void;
  perform: (save: () => Promise<string>) => Promise<void>;
} = $props();
let issue = $state<Item | null>(null);
let mode = $state<Mode>('check');
let checking = $state(false);
let problem = $state('');
let link = $state('');
let restored = $state(false);
const label = $derived(
  issue === 'document' ? 'Google Doc' : issue === 'event' ? 'Event folder' : 'Google Drive folder',
);
const controller = new AbortController();

function send(type: Mode) {
  const action =
    type === 'check'
      ? { type }
      : { type, item: issue, url: type === 'link' ? link.trim() : undefined };
  return request<{ ok: true; issue: Item | null; url?: string }>(
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, projectId, folder, document, action }),
      signal: type === 'check' ? controller.signal : undefined,
    },
    '/api/admin/newsroom/drive',
  );
}
function change(next: Mode) {
  mode = next;
  problem = '';
  link = '';
}
async function check(manual = false) {
  if (checking) return;
  checking = true;
  try {
    const result = await send('check');
    issue = result.issue;
    restored = manual && !issue;
    if (restored) onrestore?.();
    change('check');
  } catch (error) {
    issue = null;
    problem = failure(error);
  } finally {
    checking = false;
  }
}
async function save() {
  if (busy || checking || !editable || !issue || mode === 'check') return;
  problem = '';
  try {
    await perform(async () => {
      const result = await send(mode);
      if (!result.url) throw Error('Refresh to check the saved Drive link.');
      return result.url;
    });
  } catch (error) {
    problem = failure(error);
  }
}
onMount(() => {
  void check();
  return () => controller.abort();
});
</script>
{#if issue || problem}
  <section class="warning" aria-label="Drive recovery" aria-busy={checking||busy}>
    <Icon name="cloud-off" size={18}/>
    <div>
      <strong role="status">{issue ? label+' unavailable' : 'Couldn’t check Google Drive'}</strong>
      {#if mode==='replace'}
        <p>A replacement starts empty. It won’t recover the original contents. {issue==='event'?'Existing ticket folders stay where they are.':''}</p>
      {:else if mode==='link'}
        <label>{issue==='document'?'Google Docs link':'Google Drive folder link'}
          <input class="nr-field" type="url" placeholder="https://" maxlength="2048" bind:value={link} disabled={busy}/>
        </label>
        <p>{issue==='document'?'Choose a Doc in this ticket’s folder.':issue==='event'?'Choose a folder inside the publication folder.':'Choose a folder inside the event or publication folder.'} The workspace needs access to it.</p>
      {:else if issue}
        <p>Check sharing or restore the original from Drive Trash, then check again.</p>
      {/if}
      {#if problem}<p role="alert" class="nr-error">{problem}</p>{/if}
      <div class="actions">
        {#if mode==='check'}
          <button type="button" class="nr-button" disabled={checking||busy} onclick={()=>check(true)}><Icon name="refresh-cw" size={14}/>{checking?'Checking…':'Check again'}</button>
          {#if issue && editable}
            <button type="button" class="nr-button quiet" disabled={checking||busy} onclick={()=>change('replace')}>Create replacement</button>
            {#if canLink}<button type="button" class="nr-button quiet" disabled={checking||busy} onclick={()=>change('link')}><Icon name="link-2" size={14}/>Link existing {issue==='document'?'Doc':'folder'}</button>{/if}
          {/if}
        {:else}
          <button type="button" class="nr-button primary" disabled={busy||(mode==='link'&&!link.trim())} onclick={save}>{busy?'Saving…':mode==='link'?'Save link':issue==='document'?'Create new Doc':'Create new folder'}</button>
          <button type="button" class="nr-button quiet" disabled={busy} onclick={()=>change('check')}>Cancel</button>
        {/if}
      </div>
    </div>
  </section>
{:else if restored}
  <p class="nr-muted" role="status">Drive access restored.</p>
{/if}
<style>
  .warning{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:start;gap:9px;margin-top:8px;padding:12px;background:var(--nr-mine);border-radius:6px;color:var(--nr-review-text);font-size:14px;line-height:20px;animation:nr-enter var(--t-enter) var(--settle)}
  strong,label{display:block;font-weight:600}
  label{margin-top:10px;color:var(--nr-dark)}
  input{margin-top:4px;font-weight:400}
  p{margin-top:4px;overflow-wrap:anywhere}
  .actions{display:flex;flex-wrap:wrap;gap:4px;margin-top:10px}
  .actions button{padding:5px 9px;min-height:32px;font-size:13px;gap:6px}
  @media(max-width:600px){.actions button{min-height:40px}}
</style>
