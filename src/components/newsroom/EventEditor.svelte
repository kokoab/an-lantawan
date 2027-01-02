<script lang="ts">
import { onMount, untrack } from 'svelte';
import type { ProjectEvent, WorkspaceData, WorkspaceProps } from '../../core/newsroom';
import { request } from './api';
import DatePicker from './DatePicker.svelte';
import DriveRecovery from './DriveRecovery.svelte';
import Icon from './Icon.svelte';
import ProjectLogo from './ProjectLogo.svelte';
import { failure } from './tickets/editorial';

let {
  data,
  projectId,
  event,
  refresh,
  initialName = '',
  mutate,
  onsave,
  onclose,
}: {
  data: WorkspaceData;
  projectId: number;
  event?: ProjectEvent;
  refresh?: WorkspaceProps['refresh'];
  initialName?: string;
  mutate: WorkspaceProps['mutate'];
  onsave: (id: number) => void;
  onclose: () => void;
} = $props();
const uid = $props.id();
const original = untrack(() => event);
let dialog: HTMLDialogElement;
let name = $state(original?.name ?? untrack(() => initialName));
let description = $state(original?.description ?? '');
let start = $state(original?.startDate ?? '');
let end = $state(original?.endDate ?? '');
let completed = $state(original?.completed ?? false);
let folder = $state(!original);
let folderUrl = $state(original?.driveFolderUrl);
async function repair(save: () => Promise<string>) {
  busy = true;
  try {
    folderUrl = await save();
    await refresh?.();
  } finally {
    busy = false;
  }
}
let configured = $state<boolean>();
let savedId = $state<number>();
let error = $state('');
let busy = $state(false);
const project = $derived(data.projects.find((p) => p.id === projectId));
onMount(() => {
  dialog.showModal();
  dialog.querySelector('input')?.focus();
  const controller = new AbortController();
  if (!original?.driveFolderUrl) {
    request<{ ok: true; configured: boolean }>(
      { signal: controller.signal },
      '/api/admin/newsroom/drive',
    )
      .then((result) => (configured = result.configured))
      .catch(() => (configured = false));
  }
  return () => {
    controller.abort();
    dialog.close();
  };
});
function close() {
  if (busy) return;
  if (savedId) onsave(savedId);
  else onclose();
}
async function save() {
  if (busy || (!original?.driveFolderUrl && configured === undefined)) return;
  if (!name.trim()) {
    error = 'Enter an event name.';
    return;
  }
  if (end && (!start || end < start)) {
    error = 'Choose a start date on or before the end date.';
    return;
  }
  busy = true;
  error = '';
  try {
    if (!savedId) {
      const result = await mutate('saveEvent', {
        projectId,
        id: original?.id,
        previous: original && {
          name: original.name,
          description: original.description,
          startDate: original.startDate,
          endDate: original.endDate,
          completed: original.completed,
        },
        name: name.trim(),
        description: description.trim(),
        startDate: start || null,
        endDate: end || null,
        completed,
      });
      if (!result.id) throw Error('Refresh the plan to check this event.');
      savedId = result.id;
    }
    if (configured && folder) await mutate('createEventFolder', { projectId, id: savedId });
    onsave(savedId);
  } catch (reason) {
    error = (savedId ? 'Event saved. Folder setup failed. ' : '') + failure(reason);
  } finally {
    busy = false;
  }
}
</script>

<dialog bind:this={dialog} aria-labelledby={uid} oncancel={e=>{e.preventDefault();close()}}>
  <header>
    <div>
      {#if project}<p class="nr-muted"><ProjectLogo {project} size={18}/>{project.name}</p>{/if}
      <h2 id={uid}>{original ? 'Edit event' : 'Create event'}</h2>
    </div>
    <button type="button" class="nr-icon-button" aria-label="Close event" onclick={close} disabled={busy}><Icon name="x"/></button>
  </header>
  <fieldset class="nr-stack" disabled={busy||!!savedId}>
    <label>Event name
      <input class="nr-field" required maxlength="120" bind:value={name} onkeydown={e=>{
        if(e.key==='Enter'&&!e.isComposing){e.preventDefault();void save()}
      }}/>
    </label>
    <div class="dates">
      <DatePicker label="Start date" bind:value={start} onchange={day=>{if(!day||day>end)end=''}}/>
      <DatePicker label="End date" bind:value={end} min={start} disabled={!start}/>
    </div>
    <label>Description<textarea class="nr-field" rows="3" maxlength="5000" bind:value={description}></textarea></label>
    {#if original}
      <label class="choice"><input type="checkbox" bind:checked={completed}/>Mark event as complete</label>
    {/if}
    {#if original && folderUrl}
      {#key folderUrl}
        <DriveRecovery id={original.id} {projectId} folder={folderUrl} editable canLink {busy} perform={repair}/>
      {/key}
      <a href={folderUrl} target="_blank" rel="noopener"><Icon name="folder"/>Open event folder<Icon name="arrow-up-right" size={15}/></a>
    {:else if configured}
      <label class="choice"><input type="checkbox" bind:checked={folder}/>Create the event folder in Google Drive now</label>
    {:else}
      <p class="nr-muted">{configured===false?'Google Drive isn’t connected.':'Checking Google Drive…'}</p>
    {/if}
  </fieldset>
  {#if error}<p role="alert" class="nr-error">{error}</p>{/if}
  <footer>
    <button type="button" class="nr-button quiet" disabled={busy} onclick={close}>{savedId?'Done':'Cancel'}</button>
    <button type="button" class="nr-button primary" disabled={busy||(!original?.driveFolderUrl&&configured===undefined)}
      onclick={save}>{busy?'Saving…':savedId?'Retry folder':original?'Save changes':'Create event'}</button>
  </footer>
</dialog>

<style>
  dialog{margin:auto;width:min(472px,calc(100vw - 28px));max-width:none;max-height:calc(100dvh - 28px);padding:24px;border:0;border-radius:12px;box-shadow:0 16px 48px #11182726;color:var(--nr-dark);animation:nr-enter var(--t-enter) var(--settle)}
  dialog::backdrop{background:var(--nr-backdrop)}
  header,footer,.choice,a{display:flex;align-items:center;gap:8px}
  header{justify-content:space-between;margin-bottom:20px}
  header button{align-self:flex-start;margin:-6px -6px 0 0}
  header p{display:flex;align-items:center;gap:7px;margin-bottom:8px}
  fieldset{padding:0;border:0;margin:0}
  label,p,a{font-size:14px;line-height:20px}
  label,a{font-weight:500}
  .nr-field{margin-top:6px;font-weight:400;font-size:15px}
  textarea{resize:vertical}
  .dates{display:grid;grid-template-columns:1fr 1fr;gap:12px;min-width:0}
  .choice input{width:16px;height:16px}
  footer{justify-content:flex-end;margin-top:22px}
  .nr-error{margin-top:12px}
  @media(max-width:480px){dialog{padding:18px}.dates{grid-template-columns:1fr}.nr-field{font-size:16px}}
</style>
