<script lang="ts">
import { onMount } from 'svelte';
import type { TicketFile } from '../../../core/newsroom';
import {
  canAccessDrive,
  canEditTicketFiles,
  isDriveFile,
} from '../../../lib/newsroom-integrations/access';
import { request } from '../api';
import { confirmDiscard } from '../discard';
import Icon from '../Icon.svelte';
import ProjectLogo from '../ProjectLogo.svelte';
import Select from '../Select.svelte';
import Drawer from '../tickets/Drawer.svelte';
import { drive, failure, https } from '../tickets/editorial';
import { type ProjectProps, postingLabel } from './display';

let { data, tickets, project, today, people, openTicket, mutate, refresh, setDirty }: ProjectProps =
  $props();
let query = $state('');
let ticketId = $state(0);
let filter = $state('');
let options = $state(false);
let configured = $state<boolean>();
let connectionError = $state('');
let reverse = $state(false);
let page = $state(0);
let adding = $state<'link' | 'upload'>();
let destination = $state(0);
let link = $state('');
let name = $state('');
let busy = $state(false);
let error = $state('');
let pending = $state.raw<File[]>([]);
let completed = $state(0);
let preview = $state<TicketFile>();
let image: HTMLDialogElement;
const folder = $derived(tickets.find((t) => t.id === ticketId));
const destinations = $derived(
  project.archived
    ? []
    : tickets.filter((ticket) => canEditTicketFiles(ticket, data.me.id, data.permissions)),
);
const validDestination = $derived(destinations.some((t) => t.id === destination));
const all = $derived(
  tickets.flatMap((ticket) =>
    ticket.files
      .filter(
        (file) =>
          !file.kind.endsWith('-comment-image') &&
          (https(file.url) ||
            (file.kind === 'private-image' &&
              file.url.startsWith('/api/admin/newsroom/images?'))) &&
          (!isDriveFile(file) || canAccessDrive(ticket, data.me.id, data.permissions)),
      )
      .map((file) => ({ ticket, file })),
  ),
);
const kinds = $derived([...new Set(all.map((row) => row.file.kind))]);
const filtered = $derived(
  all
    .filter(
      ({ ticket, file }) =>
        (!ticketId || ticket.id === ticketId) &&
        (!filter || filter === file.kind) &&
        [ticket.title, ticket.key, file.name, file.kind]
          .join(' ')
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => (reverse ? a.file.id - b.file.id : b.file.id - a.file.id)),
);
const pages = $derived(Math.max(1, Math.ceil(filtered.length / 10)));
const current = $derived(Math.min(page, pages - 1));
const ready = $derived(
  ticketId ? destinations.some((t) => t.id === ticketId) : destinations.length > 0,
);
const updated = $derived(link !== '' || name !== '' || pending.length > 0);
$effect(() => {
  setDirty(updated || busy);
});
onMount(() => {
  void check();
});
async function check() {
  connectionError = '';
  configured = undefined;
  try {
    configured = (
      await request<{ ok: true; configured: boolean }>(undefined, '/api/admin/newsroom/drive')
    ).configured;
  } catch (reason) {
    connectionError = failure(reason);
  }
}
function begin(mode: 'link' | 'upload') {
  if (!ready) return;
  adding = mode;
  destination =
    destinations.find((ticket) => ticket.id === ticketId)?.id ?? destinations[0]?.id ?? 0;
  error = '';
}
async function close() {
  if (busy || (updated && !(await confirmDiscard()))) return;
  adding = undefined;
  pending = [];
  name = link = error = '';
  completed = 0;
  setDirty(false);
}
async function save(event: SubmitEvent) {
  event.preventDefault();
  if (busy || !validDestination) return;
  error = '';
  busy = true;
  try {
    if (adding === 'link') {
      if (!https(link.trim())) throw Error('Enter an HTTPS link.');
      await mutate('addFile', {
        id: destination,
        name: name.trim() || new URL(link).hostname,
        url: link.trim(),
        kind: 'link',
      });
      name = link = '';
    } else {
      if (!pending.length) throw Error('Select at least one file.');
      try {
        while (pending.length) {
          if (!validDestination) throw Error('This ticket no longer accepts files.');
          await drive(destination, 'upload', pending[0]);
          completed++;
          pending = pending.slice(1);
        }
      } finally {
        await refresh();
      }
    }
    ticketId = destination;
    page = 0;
    filter = query = '';
    adding = undefined;
    completed = 0;
  } catch (reason) {
    error = failure(reason);
  } finally {
    busy = false;
  }
}
function fileKind(kind: string) {
  if (kind === 'private-image') return 'Image';
  return kind === 'drive-document'
    ? 'Google Docs'
    : kind.replace(/^drive-/, 'Drive ').replaceAll('-', ' ');
}
</script>
<section class="nr-stack">
  <header class="nr-row">
    <div><h2>Project files</h2><p class="nr-muted">Files in the publication’s Google Drive keep their sharing settings.</p></div>
    {#if ready}
      <button class="nr-button" onclick={()=>begin('link')}>Add link</button>
      <button class="nr-button primary" disabled={!configured} onclick={()=>begin('upload')}>Upload files</button>
    {/if}
  </header>
  <div class="search">
    <label><Icon name="search"/><input type="search" aria-label="Search files, links and ticket folders" placeholder="Search files and links" bind:value={query} oninput={()=>page=0}/></label>
    <button class="nr-button" aria-expanded={options} onclick={()=>options=!options}>Filters</button>
  </div>
  {#if options}
    <div class="nr-row">
      <Select label="File type" options={[{value:'',label:'All files'},...kinds.map(kind=>({value:kind,label:fileKind(kind)}))]} bind:value={filter} onchange={()=>page=0}/>
      <button class="nr-button quiet" onclick={()=>{filter=query='';ticketId=page=0}}>Clear filters</button>
    </div>
  {/if}
  <div class="nr-row path">
    <button onclick={()=>{ticketId=page=0}}><ProjectLogo {project}/>{project.name}</button><Icon name="chevron-right" size={14}/>
    <Select label="Ticket folder" compact hideLabel options={[{value:0,label:'All ticket folders'},...tickets.map(t=>({value:t.id,label:t.key+' '+t.title}))]} bind:value={ticketId} onchange={()=>page=0}/>
    {#if folder?.driveFolderUrl&&canAccessDrive(folder,data.me.id,data.permissions)&&https(folder.driveFolderUrl)}<a target="_blank" rel="noopener noreferrer" href={folder.driveFolderUrl}>Open in Drive <Icon name="external-link" size={16}/></a>{/if}
  </div>
  <div class="grid">
    <div class="table">
      <div class="row heading"><span>Name</span><span>Added by</span><button onclick={()=>reverse=!reverse}>Updated {reverse?'↑':'↓'}</button></div>
      {#each filtered.slice(current*10,current*10+10) as {ticket,file} (file.id)}
        <div class="row">
          <div class="identity">
            <Icon name={file.kind==='link'?'link-2':['drive-image','private-image'].includes(file.kind)?'file-image':'file-text'}/>
            <span><a href={file.url} target="_blank" rel="noopener noreferrer">{file.name}</a>
              <small>{fileKind(file.kind)} / <button onclick={()=>openTicket({id:ticket.id})}>{ticket.key}</button></small>
            </span>
          </div>
          <span>{people.get(file.personId??0)?.name??'—'}</span>
          <span>{file.at?postingLabel(file.at,today):'—'}</span>
          <div class="actions">
            {#if !project.archived&&file.previewUrl?.startsWith('/api/admin/newsroom/')&&['drive-image','private-image'].includes(file.kind)}
              <button aria-label={'Preview '+file.name} title="Preview" class="nr-icon-button" onclick={()=>{preview=file;image.showModal()}}><Icon name="eye"/></button>
            {:else}
              <a href={file.url} target="_blank" rel="noopener noreferrer" class="nr-icon-button" title="Open file" aria-label={'Open '+file.name}><Icon name="external-link" size={16}/></a>
            {/if}
            <button class="nr-icon-button" title="Open ticket" aria-label={'Open '+ticket.key} onclick={()=>openTicket({id:ticket.id})}><Icon name="chevron-right"/></button>
          </div>
        </div>
      {:else}
        <p class="empty nr-muted">{!tickets.length?'Create a ticket to start adding files.':filter||query?'No matching files.':'No files or links here yet.'}</p>
      {/each}
      <footer class="nr-row">
        <span>{filtered.length} {filtered.length===1?'item':'items'}</span>
        <button class="nr-icon-button" disabled={!current} aria-label="Previous page" title="Previous page" onclick={()=>page=current-1}><Icon name="chevron-left"/></button>
        Page {current+1} of {pages}
        <button class="nr-icon-button" disabled={current+1===pages} aria-label="Next page" title="Next page" onclick={()=>page=current+1}><Icon name="chevron-right"/></button>
      </footer>
    </div>
    <aside class="nr-stack">
      <h3 class="nr-row"><Icon name="lock-keyhole"/>Drive access</h3>
      {#if connectionError}<p role="alert" class="nr-error">{connectionError}</p><button class="nr-button" onclick={check}>Retry connection check</button>
      {:else if configured===undefined}<p role="status">Checking Drive…</p>
      {:else if !configured}<p>Drive isn’t connected.{ready?' You can still add links to tickets.':''}</p>
      {:else}<p>People who can see {folder?.key??'a ticket'} still need permission to open its files.</p>{/if}
      {#if folder}<button class="nr-button" onclick={()=>openTicket({id:folder?.id})}>Open {folder.key}<Icon name="arrow-right"/></button>{/if}
    </aside>
  </div>
</section>
{#if adding}
  <Drawer label={adding==='link'?'Add link':'Upload files'} onclose={close}>
    <form id="new-file" class="nr-stack" onsubmit={save}>
      <Select label="Ticket" options={destinations.map(t=>({value:t.id,label:t.key+' '+t.title}))} bind:value={destination} disabled={busy||completed>0}/>
      {#if adding==='link'}
        <label>Link name<input class="nr-field" bind:value={name} maxlength="250" disabled={busy}/></label>
        <label>URL<input type="url" class="nr-field" bind:value={link} required maxlength="2048" placeholder="https://" disabled={busy}/></label>
      {:else}
        <label>Files<input type="file" multiple class="nr-field" disabled={busy} onchange={event=>{pending=Array.from(event.currentTarget.files??[]);error='';completed=0}}/></label>
        <p class="nr-muted">Up to 20 MB per file. For larger files, upload directly in Drive and add a link.</p>
        {#if pending.length||completed}
          <div role="status" class="nr-stack">
            <h3>Uploads</h3><span>{completed} of {pending.length+completed} complete</span>
            <progress max={pending.length+completed} value={completed}></progress>
            {#each pending as file,i}<span class="nr-row"><Icon name="cloud-upload"/>{file.name} {i===0&&busy?'— Uploading…':''}</span>{/each}
          </div>
        {/if}
      {/if}
      {#if !validDestination}<p role="alert" class="nr-error">This ticket no longer accepts files. Close the form or select an editable ticket.</p>
      {:else if error}<p role="alert" class="nr-error">{error}</p>{/if}
    </form>
    {#snippet footer()}
      <button class="nr-button" disabled={busy} onclick={close}>Cancel</button>
      <button class="nr-button primary" form="new-file" disabled={busy||!validDestination||adding==='upload'&&!pending.length}>{busy?'Saving…':adding==='link'?'Add link':error?'Retry upload':'Upload files'}</button>
    {/snippet}
  </Drawer>
{/if}
<dialog bind:this={image} aria-label="File preview" onclose={()=>preview=undefined}>
  {#if preview}<div class="nr-row"><h3>{preview.name}</h3><button class="nr-icon-button" title="Close" aria-label="Close" onclick={()=>image.close()}><Icon name="x"/></button></div>
    <img alt={preview.name} src={preview.previewUrl}/><a href={preview.url} rel="noopener noreferrer" target="_blank">Open original <Icon name="external-link"/></a>{/if}
</dialog>
<style>
  header{min-height:60px;gap:10px}
  header div,footer span{margin-right:auto}
  h2{font-size:24px;line-height:30px;margin-bottom:4px}
  .search,.search label,.identity,.actions,.path a{display:flex;align-items:center;gap:12px;min-width:0}
  .search label{border-radius:6px;flex:1;min-height:42px;padding:8px 14px;border:1px solid var(--grey-600);background:var(--nr-surface);color:var(--nr-muted)}
  .search input{flex:1;padding:0;border:0}
  .search input:focus{outline:none}
  .search label:focus-within{border-color:var(--nr-dark)}
  .path{min-height:32px;gap:10px;font-weight:500;font-size:14px}
  .path :global(.nr-select){flex:1;max-width:100%;font-size:15px;font-weight:600;border:none;background:none;min-height:32px}
  .path a{margin-left:auto}
  .grid{display:grid;grid-template-columns:minmax(0,1.95fr) minmax(0,1fr);gap:16px;align-items:start}
  .table,aside{border-radius:8px;background:var(--nr-surface);border:1px solid var(--grey-300);font-size:14px;overflow-wrap:anywhere}
  aside,.empty{padding:18px}
  .row{display:grid;grid-template-columns:minmax(0,2.3fr) 1fr 1fr 76px;align-items:center;padding:8px 18px;gap:14px;min-height:68px;border-bottom:1px solid var(--grey-300)}
  .heading{border-radius:7px 7px 0 0;background:var(--grey-100);font-size:13px;font-weight:600;min-height:42px;border:0}
  .heading button{justify-content:flex-start}
  .identity a{font-weight:600;font-size:15px}
  a:hover,small button:hover{text-decoration:underline}
  small{display:block;color:var(--nr-muted);font-size:13px;margin-top:2px}
  .actions{gap:4px}
  footer{padding:8px 16px;color:var(--nr-muted)}
  .nr-field{margin-top:6px}
  dialog{width:min(800px,96vw);border:0;border-radius:10px}
  dialog img{width:100%;object-fit:contain;max-height:70dvh;margin:12px 0}
  dialog .nr-row{justify-content:space-between}
  dialog::backdrop{background:var(--nr-backdrop)}
  progress{width:100%;accent-color:var(--ink)}
  form{overflow-wrap:anywhere}
  @media(max-width:1150px){.grid{grid-template-columns:minmax(0,1fr)}}
  @media(max-width:850px){
    .row{grid-template-columns:minmax(0,1fr) auto;gap:4px 8px;padding:12px}
    .row>span{font-size:13px;color:var(--nr-muted)}
    .actions{grid-row:1;grid-column:2}
    .heading{display:flex;justify-content:space-between}
    .heading span:nth-child(2){display:none}
    .path :global(.nr-select){flex-basis:60%}
    .search label{padding:8px;gap:6px}
    .search input{font-size:16px}
  }
</style>
