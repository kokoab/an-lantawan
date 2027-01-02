<script module lang="ts">
import type { Stage } from '../../../core/newsroom';
import type { FieldRow } from '../../../core/newsroom-fields';
export interface BoardDraft {
  stage: Stage;
  rowId: number;
  row: FieldRow;
  dirty?: boolean;
  busy?: boolean;
  error?: string;
  savedId?: number;
  pending?: 'folder' | 'document';
  expanded?: boolean;
}
</script>

<script lang="ts">
import { onMount, tick } from 'svelte';
import { fieldError, projectFields } from '../../../core/newsroom-fields';
import DriveOptions from '../tickets/DriveOptions.svelte';
import { confirmDiscard } from '../discard';
import EventPicker from '../EventPicker.svelte';
import FieldCell from '../FieldCell.svelte';
import Icon from '../Icon.svelte';
import { defaults, drive, driveDefaults, failure } from '../tickets/editorial';
import type { ProjectProps } from './display';

let {
  draft = $bindable(),
  project,
  data,
  mutate,
  refresh,
  setDirty,
  finish,
}: Pick<ProjectProps, 'project' | 'data' | 'mutate' | 'refresh' | 'setDirty'> & {
  draft: BoardDraft;
  finish: (savedId?: number) => void;
} = $props();
const fields = $derived(projectFields(project, data.sectionNames));
const editable = $derived(fields.filter((f) => f.kind !== 'title' && f.kind !== 'status'));
const title = $derived(fields.find((f) => f.kind === 'title')?.name ?? 'Ticket title');
const locked = $derived(!!(draft.busy || draft.savedId));
let titleInput: HTMLInputElement;
let form: HTMLFormElement;
let folder = $state(false);
let document = $state(false);
let checking = $state(true);
onMount(() => {
  titleInput.focus({ preventScroll: true });
  form.scrollIntoView({ block: 'nearest', inline: 'nearest' });
});
function changed() {
  draft.dirty = true;
  draft.error = '';
  setDirty(true);
}
async function cancel() {
  if (draft.busy || (draft.dirty && !draft.savedId && !(await confirmDiscard()))) return;
  finish(draft.savedId);
}
function handleEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || !(event.target instanceof Element)) return;
  if (!form.contains(event.target) || event.target.closest('dialog[open]')) return;
  event.preventDefault();
  void cancel();
}
async function save(event: SubmitEvent) {
  event.preventDefault();
  if (draft.busy || checking) return;
  draft.error = '';
  if (!draft.savedId) {
    const invalid = fields.find((f) => fieldError(f, draft.row));
    if (invalid) {
      draft.expanded = true;
      draft.error = fieldError(invalid, draft.row);
      await tick();
      form.querySelector<HTMLElement>('[data-invalid="true"] :is(input,button,textarea)')?.focus();
      return;
    }
  }
  draft.busy = true;
  const saving = draft;
  try {
    if (!draft.savedId) {
      const result = await mutate('saveTicket', {
        ...draft.row,
        title: draft.row.title.trim(),
        stage: draft.stage,
        projectId: project.id,
        requirements: '',
        caption: '',
        backlog: false,
        postAt: null,
        coverageAt: null,
        location: '',
        reviewerIds: defaults(project, data),
      });
      if (!result.id)
        throw Error('No ticket ID was returned. Check the board before trying again.');
      draft.savedId = result.id;
      if (folder) draft.pending = 'folder';
      setDirty(false);
    }
    if (draft.pending === 'folder') {
      await drive(draft.savedId, 'folder');
      draft.pending = document ? 'document' : undefined;
      if (!draft.pending) await refresh();
    }
    if (draft.pending === 'document') {
      await drive(draft.savedId, 'document');
      draft.pending = undefined;
      await refresh();
    }
    finish(draft.savedId);
  } catch (reason) {
    draft.error = (draft.savedId ? 'Ticket created. Drive setup failed. ' : '') + failure(reason);
  } finally {
    saving.busy = false;
  }
}
</script>

<svelte:window onkeydown={handleEscape}/>
<form bind:this={form} class="nr-panel" aria-label="Add ticket" onsubmit={save}>
  <label data-invalid={!!draft.error&&!draft.row.title.trim()}>
    <span class="visually-hidden">{title}</span>
    <input class="nr-field" bind:this={titleInput} bind:value={draft.row.title} placeholder="What needs to be done?" autocomplete="off" oninput={changed} maxlength="250" disabled={locked} required/>
  </label>
  <EventPicker label="Event" placeholder="Standalone ticket" {data} {mutate} projectId={project.id} value={draft.row.eventId} disabled={locked} onchange={id=>{draft.row.eventId=id;changed()}}/>
  <button class="expand" type="button" aria-expanded={!!draft.expanded} disabled={locked} onclick={()=>draft.expanded=!draft.expanded}>
      <Icon name="chevron-right" size={14}/> {draft.expanded?'Hide fields':'Add details'}
  </button>
  {#if draft.expanded}
    {#each editable as field (field.id)}
      <div data-invalid={!!draft.error&&!!fieldError(field,draft.row)}>
        <FieldCell {field} bind:row={draft.row} {data} onchange={changed} disabled={locked}/>
      </div>
    {/each}
  {:else if draft.row.assignees.length}
    <div class="summary nr-muted">{draft.row.assignees.map(a=>data.people.find(p=>p.id===a.personId)?.name).filter(Boolean).join(', ')}</div>
  {/if}
  <fieldset class="setup" hidden={!draft.expanded} disabled={locked}>
    <DriveOptions canConnect={data.me.roleId===1} bind:folder bind:document bind:checking onchange={changed} auto={driveDefaults(project)}/>
  </fieldset>
  {#if draft.error}<span class="nr-error" role="alert">{draft.error}</span>{/if}
  <div class="nr-row">
    <button type="button" class="nr-button quiet" disabled={draft.busy} onclick={cancel}>{draft.savedId?'Done':'Cancel'}</button>
    <button type="submit" class="nr-button primary" disabled={draft.busy||checking}>{draft.busy?'Saving…':draft.savedId?'Retry Drive':'Create'}</button>
  </div>
</form>
<style>
  form{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;padding:12px;border-color:var(--nr-drag-border);font-size:14px;animation:nr-enter var(--t-hover) var(--settle)}
  .setup{margin:0;padding:0;border:none;min-width:0}
  input{font-weight:500;padding:8px}
  .nr-row{justify-content:flex-end}
  .expand{justify-self:start;color:var(--nr-muted);font-weight:500;font-size:13px;min-height:30px}
  .expand:hover{color:var(--nr-dark)}
  .expand :global(svg){transition:rotate var(--t-hover) var(--settle)}
  .expand[aria-expanded=true] :global(svg){rotate:90deg}
  .summary,.nr-error{overflow-wrap:anywhere;font-size:13px}
  @media(max-width:767px){input{font-size:16px}.expand{min-height:40px}}
</style>
