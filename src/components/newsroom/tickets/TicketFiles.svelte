<script lang="ts">
import {
  canAccessDrive,
  canEditTicketFiles,
  isDriveFile,
} from '../../../lib/newsroom-integrations/access';
import DriveRecovery from '../DriveRecovery.svelte';
import Icon from '../Icon.svelte';
import { uploadImage } from '../imageUpload';
import AttachedImages from './AttachedImages.svelte';
import type { TicketActions } from './actions';
import { drive, https } from './editorial';
import { previewOf, readRich, separateImages } from './richText';

let {
  ticket,
  data,
  mutate,
  refresh,
  busy,
  run,
  mark,
  active,
}: TicketActions & { active: boolean } = $props();
let adding = $state(false);
let url = $state('');
let name = $state('');
let chooser = $state<HTMLInputElement>();
let uploads = $state.raw<File[]>([]);
const allowed = $derived(canAccessDrive(ticket, data.me.id, data.permissions));
const editable = $derived(active && canEditTicketFiles(ticket, data.me.id, data.permissions));
const work = $derived(ticket.files.filter((file) => !file.kind.endsWith('-comment-image')));
const images = $derived(
  separateImages(
    work.filter((file) => allowed && active && previewOf(file)),
    readRich(ticket.requirementsRich),
  ).others,
);
const links = $derived(
  work.filter((file) => (allowed || !isDriveFile(file)) && !(allowed && active && previewOf(file))),
);
const folder = $derived(allowed ? ticket.driveFolderUrl : null);
const doc = $derived(ticket.files.find((file) => file.kind === 'drive-document'));
let previewVersion = $state(0);
async function repair(save: () => Promise<string>) {
  let problem: unknown;
  await run(async () => {
    try {
      await save();
    } catch (error) {
      problem = error;
      return;
    }
    previewVersion++;
    await refresh();
  });
  if (problem) throw problem;
}
function clear() {
  adding = false;
  url = '';
  name = '';
  mark('link', false);
}
async function attach(e: SubmitEvent) {
  e.preventDefault();
  if (!editable || busy) return;
  if (
    await run(() =>
      mutate('addFile', {
        id: ticket.id,
        url: url.trim(),
        name: name.trim() || new URL(url).hostname,
        kind: 'link',
      }),
    )
  )
    clear();
}
async function setup(action: 'folder' | 'document') {
  if (!editable || busy) return;
  await run(async () => {
    await drive(ticket.id, action);
    await refresh();
  });
}
async function upload() {
  if (!editable || busy || !uploads.length) return;
  mark('upload', true);
  await run(async () => {
    try {
      while (editable && uploads.length) {
        const file = uploads[0];
        if (file.type.startsWith('image/') && file.size <= 10 * 1024 * 1024)
          await uploadImage(ticket.id, file, 'ticket');
        else await drive(ticket.id, 'upload', file);
        uploads = uploads.slice(1);
      }
    } finally {
      mark('upload', !!uploads.length);
      await refresh();
    }
  });
}
</script>
<div class="head nr-row">
  <h2>Files and links</h2>
  {#if editable}
  <button disabled={busy} aria-expanded={adding} onclick={()=>adding=!adding}><Icon name="link-2" size={16}/>Add link</button>
  <button disabled={busy||!!uploads.length} onclick={()=>chooser?.click()}><Icon name="upload" size={16}/>Upload files</button>
  <input hidden bind:this={chooser} type="file" multiple onchange={event=>{uploads=Array.from(event.currentTarget.files??[]);event.currentTarget.value='';void upload()}}/>
  {/if}
</div>
{#if adding&&editable}
  <form class="nr-stack" oninput={()=>mark('link',true)} onsubmit={attach}>
    <label>Link name<input class="nr-field" maxlength="250" bind:value={name} disabled={busy}/></label>
    <label>URL<input class="nr-field" type="url" placeholder="https://" required maxlength="2048" bind:value={url} disabled={busy}/></label>
    <div class="nr-row">
      <button class="nr-button" disabled={busy} type="button" onclick={clear}>Cancel</button>
      <button class="nr-button primary" type="submit" disabled={busy||!https(url)}>Save link</button>
    </div>
  </form>
{/if}
{#if uploads.length}
  <div class="setup nr-row" role="status">
    {busy?'Uploading':'Pending'} {uploads[0].name} ({uploads.length} left)
    {#if !busy}
      {#if editable}<button class="nr-button" onclick={upload}>Retry upload</button>{/if}
      <button class="nr-button quiet" onclick={()=>{uploads=[];mark('upload',false)}}>Cancel</button>
    {/if}
  </div>
{/if}
{#if folder&&https(folder)}
  {#if active}
    {#key [ticket.id,folder,doc?.url].join('|')}
      <DriveRecovery id={ticket.id} {folder} document={doc?.url} {editable} canLink={data.permissions.includes('tickets')} {busy} perform={repair} onrestore={()=>previewVersion++}/>
    {/key}
  {/if}
  <a class="file" href={folder} rel="noopener noreferrer" target="_blank">
    <Icon name="folder-open"/><span>{ticket.key} / {ticket.title}<small>Google Drive folder</small></span><Icon name="external-link" size={16}/>
  </a>
{/if}
{#each links as file (file.id)}
  {#if https(file.url)&&file.url!==folder}
    <a class="file" href={file.url} rel="noopener noreferrer" target="_blank">
      <Icon name={file.kind==='link'?'link-2':'file-text'}/><span>{file.name}<small>{file.kind==='drive-document'?'Google Docs':file.kind.startsWith('drive-')?'Google Drive':new URL(file.url).hostname}</small></span><Icon name="external-link" size={16}/>
    </a>
  {/if}
{/each}
{#key previewVersion}<AttachedImages files={images}/>{/key}
{#if editable&&(!folder||!doc)}
  <div class="nr-row setup">
    {#if !folder}<button disabled={busy} onclick={()=>setup('folder')}><Icon name="folder-plus" size={16}/>Create Drive folder</button>{/if}
    {#if !doc}<button disabled={busy} onclick={()=>setup('document')}><Icon name="file-text" size={16}/>New Google Doc</button>{/if}
  </div>
{/if}
<style>
  .head,.setup{gap:6px}
  .head{margin-top:28px;min-height:36px}
  h2{margin-right:auto;font-size:16px;line-height:24px}
  .setup{margin-top:6px;color:var(--nr-muted);overflow-wrap:anywhere}
  .head button,.setup button{font-size:14px;font-weight:500;min-height:32px;gap:6px;padding:4px 8px;border-radius:5px}
  .head button:hover,.setup button:hover,.file:hover{background:var(--nr-column)}
  .file{display:flex;align-items:center;gap:12px;padding:10px 12px;min-height:60px;border:1px solid var(--nr-line);border-radius:6px;margin-top:8px}
  .file span{flex:1;overflow-wrap:anywhere;font-weight:500}
  small{display:block;color:var(--nr-muted);font-size:13px;font-weight:400;margin-top:2px}
  form{padding-block:12px}
  @media(max-width:600px){.head h2{width:100%}.head button,.setup button{min-height:40px;padding-inline:4px}}
</style>
