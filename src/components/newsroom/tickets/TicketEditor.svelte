<script lang="ts">
import { onMount, tick, untrack } from 'svelte';
import type { Ticket, TicketTarget, WorkspaceProps } from '../../../core/newsroom';
import { type FieldRow, fieldError, projectFields } from '../../../core/newsroom-fields';
import { confirmDiscard } from '../discard';
import EventPicker from '../EventPicker.svelte';
import FieldCell from '../FieldCell.svelte';
import Icon from '../Icon.svelte';
import PersonRow from '../PersonRow.svelte';
import Select from '../Select.svelte';
import TicketDialog from '../TicketDialog.svelte';
import DriveOptions from './DriveOptions.svelte';
import {
  assigneeIds,
  defaults,
  drive,
  driveDefaults,
  editorValues,
  extraAssignments,
  failure,
  initialStage,
  newTicketRow,
} from './editorial';
import { InlineImages } from './inlineImages';
import PeopleFields from './PeopleFields.svelte';
import RichEditor from './RichEditor.svelte';

let {
  data,
  target,
  ticket,
  mutate,
  refresh,
  openTicket,
  setDirty,
  close,
}: Pick<WorkspaceProps, 'data' | 'mutate' | 'refresh' | 'openTicket' | 'setDirty'> & {
  target: TicketTarget;
  ticket?: Ticket;
  close: () => void;
} = $props();
const initialRevision = untrack(() => ticket?.revision);
const initial = untrack(() => (ticket ? editorValues(ticket) : undefined));
const start = untrack(() => target);
const active = $derived(data.projects.filter((p) => !p.archived));
let projectId = $state(untrack(() => initial?.projectId ?? start.projectId ?? active[0]?.id));
const project = $derived(active.find((p) => p.id === projectId));
const definitions = $derived(project ? projectFields(project, data.sectionNames) : []);
const titleField = $derived(definitions.find((f) => f.id === 'title'));
const editable = $derived(definitions.filter((f) => f.id !== 'title' && f.id !== 'status'));
let row = $state<FieldRow>(
  untrack(() => (initial ? { ...initial } : newTicketRow(project, start))),
);
const extra = $derived(extraAssignments(project, row.assignees));
let requirementsRich = $state(initial?.requirementsRich ?? null);
let images = $state.raw(new InlineImages());
let imageCount = $state(0);
let requirements = $state(initial?.requirements ?? '');
let reviewerIds = $state(
  untrack(() => initial?.reviewerIds ?? (project ? defaults(project, data) : [])),
);
let folder = $state(false);
let document = $state(false);
let checking = $state(!initial);
let busy = $state(false);
let error = $state('');
let savedId = $state<number>();
let pending = $state<'folder' | 'document'>();
let another = $state(false);
let notice = $state('');
let titleInput = $state<HTMLInputElement>();
let form = $state<HTMLFormElement>();
let attempted = $state(false);
const invalidTitle = $derived(attempted && !row.title.trim());
let projectEdited = $state(false);
const locked = $derived(busy || !!savedId);
onMount(() => {
  titleInput?.focus({ preventScroll: true });
});
function changed() {
  notice = '';
  setDirty(true);
}
function changeField() {
  projectEdited = true;
  changed();
}
async function changeProject(id: number) {
  if (id === projectId) return;
  const next = active.find((p) => p.id === id);
  if (!next) return;
  if (
    projectEdited &&
    !(await confirmDiscard({
      title: 'Switch project?',
      message: 'The title and requirements will stay. Assignments and project fields will reset.',
      confirm: 'Switch project',
      cancel: 'Keep editing',
    }))
  )
    return;
  projectId = id;
  reviewerIds = defaults(next, data);
  row = { ...newTicketRow(next, start), title: row.title, eventId: null };
  projectEdited = attempted = false;
  folder = document = false;
  checking = true;
  error = '';
  changed();
}
function finish() {
  setDirty(false);
  if (savedId && !initial) openTicket({ id: savedId });
  else close();
}
function reset() {
  setDirty(false);
  row = { ...newTicketRow(project, start), eventId: row.eventId };
  requirements = '';
  requirementsRich = null;
  images = new InlineImages();
  imageCount = 0;
  savedId = undefined;
  attempted = false;
  projectEdited = false;
  notice = 'Ticket created.';
  void tick().then(() => titleInput?.focus());
}
async function submit(event: SubmitEvent) {
  event.preventDefault();
  if (busy || checking || !project) return;
  attempted = true;
  if (!savedId && definitions.some((f) => fieldError(f, row))) {
    await tick();
    const invalid = form?.querySelector<HTMLElement>('[data-invalid="true"]');
    invalid?.scrollIntoView({ block: 'nearest' });
    invalid?.querySelector<HTMLElement>('input, button, textarea')?.focus();
    return;
  }
  busy = true;
  error = notice = '';
  changed();
  try {
    if (!savedId) {
      const prepared = await images.prepare(requirements, requirementsRich);
      const result = await mutate('saveTicket', {
        ...initial,
        ...row,
        revision: initialRevision,
        projectId,
        title: row.title.trim(),
        requirements,
        requirementsRich: prepared,
        caption: initial?.caption ?? '',
        stage: initial?.stage ?? initialStage(start, data),
        backlog: initial?.backlog ?? start.backlog ?? false,
        postAt: initial?.postAt ?? null,
        coverageAt: initial?.coverageAt ?? null,
        location: initial?.location ?? '',
        reviewerIds,
      });
      if (initial && !imageCount) {
        finish();
        return;
      }
      if (!result.id)
        throw Error('Check the project before trying again. No ticket ID was returned.');
      savedId = result.id;
      pending = folder ? 'folder' : document ? 'document' : undefined;
    }
    if (pending === 'folder') {
      await drive(savedId, 'folder');
      pending = document ? 'document' : undefined;
    }
    if (pending === 'document') {
      await drive(savedId, 'document');
      pending = undefined;
    }
    if (imageCount) await images.upload(savedId, 'ticket');
    if (folder || document || imageCount) await refresh();
    if (!initial && another) reset();
    else finish();
  } catch (reason) {
    error = (savedId ? 'Ticket saved. Some files still need to be added. ' : '') + failure(reason);
    if (savedId) {
      setDirty(!!imageCount);
      await refresh();
    }
  } finally {
    busy = false;
  }
}
</script>

{#snippet actions()}
  <div class="nr-row actions">
    {#if error}<p class="nr-error" role="alert">{error}</p>{/if}
    {#if !initial && !savedId && project}
      <label class="another"><input type="checkbox" bind:checked={another} disabled={busy}/>Create another</label>
    {/if}
    {#if notice}<small role="status">{notice}</small>{/if}
    <button type="button" class="nr-button quiet" disabled={busy} onclick={()=>savedId?finish():close()}>{savedId?'Open ticket':'Cancel'}</button>
    <button type="submit" form="nr-ticket-form" class="nr-button primary" disabled={busy||checking||!project}>{busy?'Saving…':savedId?'Retry uploads':initial?'Save changes':'Create ticket'}</button>
  </div>
{/snippet}
{#snippet fields()}
  {#if !active.length}
    <p>Create or reopen a project before adding a ticket.</p>
  {:else}
    <form id="nr-ticket-form" bind:this={form} onsubmit={submit}>
      <fieldset disabled={locked} class="main">
        <label data-invalid={invalidTitle}>{titleField?.name ?? 'Ticket title'}
          <input class="nr-field" required maxlength="250" bind:this={titleInput} bind:value={row.title} aria-invalid={invalidTitle} placeholder="What needs to be done?" oninput={changed}/>
          {#if invalidTitle}<span class="nr-error" role="alert">Enter a title.</span>{/if}
        </label>
        <div class="description">
          <span>Requirements</span>
          {#key images}
            <RichEditor label="Requirements" placeholder="Describe the work, paste an image or drop it here…" bind:text={requirements} bind:rich={requirementsRich} onchange={(_,count)=>{imageCount=count;changed()}} {images} attachments={ticket?.files} disabled={locked}/>
          {/key}
        </div>
        {#if !initial && project}
          {#key project.id}
            <DriveOptions canConnect={data.me.roleId===1} bind:folder bind:document bind:checking onchange={changeField} auto={driveDefaults(project)}/>
          {/key}
        {/if}
      </fieldset>
      <fieldset disabled={locked} class="details">
        <Select label="Project" picker value={projectId} options={active.map(p=>({value:p.id,project:p,label:p.name+' ('+p.year+')'}))} onchange={changeProject} disabled={!!initial||locked} required/>
        {#if project}
          {#key row}
          <EventPicker label="Event" placeholder="Standalone ticket" {data} projectId={project.id} {mutate} value={row.eventId} disabled={locked} onchange={id=>{row.eventId=id;changeField()}}/>
          {#each editable as field (field.id)}
            {@const problem=attempted?fieldError(field,row):''}
            <div class="field" data-invalid={!!problem}>
              <FieldCell {field} bind:row {data} disabled={locked} onchange={changeField}/>
              {#if problem}<span class="nr-error" role="alert">{problem}</span>{/if}
            </div>
          {/each}
          {/key}
          {#if extra.length}
            <section class="orphaned">
              <span>Other assignees</span>
              {#each assigneeIds(extra) as personId (personId)}
                <PersonRow role="assignee" disabled={locked} person={data.people.find(person=>person.id===personId)} onremove={()=>{
                  row.assignees=row.assignees.filter(a=>a.personId!==personId||!extra.includes(a));
                  changeField();
                }}/>
              {/each}
            </section>
          {/if}
          <details open={!!initial}>
            <summary><Icon name="chevron-right" size={16}/>More options</summary>
            <div class="extra">
              <PeopleFields reviewersOnly people={data.people} assignees={row.assignees} bind:reviewerIds onchange={changeField} disabled={locked}/>
            </div>
          </details>
        {/if}
      </fieldset>
    </form>
  {/if}
{/snippet}

{#if initial}
  <div class="edit nr-stack"><h2>Edit ticket</h2>{@render fields()}{@render actions()}</div>
{:else}
  <TicketDialog label="Create ticket" compact onclose={()=>{if(!busy)close()}}>
    {@render fields()}
    {#snippet footer()}{@render actions()}{/snippet}
  </TicketDialog>
{/if}

<style>
  form{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(284px,1fr);gap:28px}
  fieldset{display:flex;flex-direction:column;gap:16px;min-inline-size:0;padding:0;border:0;margin:0}
  .details{padding-left:24px;border-left:1px solid var(--nr-line);gap:14px}
  .field{min-width:0}
  .orphaned,.description,label:not(.another){display:grid;gap:6px;min-width:0;font-size:14px;font-weight:500}
  label .nr-field{font-size:15px;font-weight:400}
  .description{--editor-min-height:clamp(208px,28dvh,320px)}
  .actions{justify-content:flex-end}
  .another,summary{display:flex;align-items:center;gap:8px;min-height:36px;cursor:pointer;font-size:14px;font-weight:500}
  .another{margin-right:auto}
  .another input{width:16px;height:16px}
  details{border-top:1px solid var(--nr-line);padding-top:8px}
  summary{list-style:none}
  summary::-webkit-details-marker{display:none}
  summary :global(svg){transition:rotate var(--t-hover) var(--settle)}
  details[open] summary :global(svg){rotate:90deg}
  .extra{display:grid;gap:12px;margin-top:10px;font-size:14px}
  .nr-error{display:block;font-size:14px;margin-top:4px;flex:1 1 100%}
  .edit{max-width:1000px;margin:auto;padding-inline:4px}
  @media(max-width:767px){
    form{grid-template-columns:minmax(0,1fr);gap:18px}
    .details{padding:0;border:none}
    label .nr-field{font-size:16px}
    .description{--editor-min-height:208px}
    .another{min-height:44px;font-size:13px}
    .actions{gap:6px}
    .actions button{padding-inline:10px}
  }
</style>
