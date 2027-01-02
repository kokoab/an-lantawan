<script lang="ts">
import { untrack } from 'svelte';
import type { Ticket, WorkspaceData, WorkspaceProps } from '../../../core/newsroom';
import { fieldValue, type ProjectField } from '../../../core/newsroom-fields';
import EventPicker from '../EventPicker.svelte';
import FieldCell from '../FieldCell.svelte';
import DriveOptions from '../tickets/DriveOptions.svelte';
import { failure, https } from '../tickets/editorial';
import PeopleFields from '../tickets/PeopleFields.svelte';
import RichContent from '../tickets/RichContent.svelte';
import RichEditor from '../tickets/RichEditor.svelte';
import { type DraftImages, imageRefs } from './draftImages';
import { planFieldText, type Row } from './plan';

let {
  row = $bindable(),
  fields,
  data,
  projectId,
  mutate,
  onEvent,
  change,
  images,
  readonly,
  ticket,
  errors,
}: {
  row: Row;
  fields: ProjectField[];
  data: WorkspaceData;
  projectId: number;
  mutate: WorkspaceProps['mutate'];
  onEvent: (id: number | null) => void;
  change: () => void;
  images: DraftImages;
  readonly: boolean;
  ticket?: Ticket;
  errors?: Map<string, string>;
} = $props();
const staged = $derived(readonly ? undefined : untrack(() => images.forRow(row)));
const canAttach = $derived(
  data.permissions.includes('tickets') || data.permissions.includes('publish'),
);
const shown = $derived(ticket ?? row);
</script>
<div class="details">
  <section class="requirements">
    <h3>Requirements</h3>
    {#if readonly}
      <RichContent text={shown.requirements||(!shown.requirementsRich?'No requirements yet.':'')} rich={shown.requirementsRich} files={ticket?.files}/>
    {:else}
      {#await staged}
        <p class="nr-muted">Opening editor…</p>
      {:then drafts}
        <RichEditor label="Requirements" placeholder="Write instructions, paste an image or add a link…" bind:text={row.requirements} bind:rich={row.requirementsRich} onchange={change} images={canAttach?drafts:undefined}/>
        {#if imageRefs(row).length}
          <small class="nr-muted">Draft images stay in this browser for up to 7 days. Create the ticket here to upload them.</small>
        {/if}
      {:catch error}
        <p class="nr-error">{failure(error)}</p>
      {/await}
      {#if errors?.get('details')}<span role="alert" class="nr-error">{errors?.get('details')}</span>{/if}
    {/if}
    {#if row.fileUrl && https(row.fileUrl)}
      <a href={row.fileUrl} target="_blank" rel="noreferrer">{row.fileName||row.fileUrl}</a>
    {:else if !readonly && (row.fileName||row.fileUrl)}
      <button class="nr-button quiet" onclick={()=>{row.fileName='';row.fileUrl='';change()}}>Remove incomplete reference</button>
    {/if}
  </section>
  <section>
    {#if !readonly}
      <div class="event-picker">
        <EventPicker {data} {projectId} {mutate} allowCreate={data.permissions.includes('tickets')} label="Event" placeholder="Standalone ticket" value={row.eventId} onchange={onEvent}/>
      </div>
    {/if}
    {#each fields as field (field.id)}
      {#if readonly}<div>
          <h3>{field.name}</h3>
          {#if field.kind==='rich'}
            <RichContent rich={String(fieldValue(field,shown))} text={planFieldText(field,shown,data.people)||'—'}/>
          {:else}{planFieldText(field,shown,data.people)||'—'}{/if}
        </div>
      {:else}
        <div>
          <FieldCell {field} bind:row {data} onchange={change}/>
          {#if errors?.get(field.id)}<span class="nr-error">{errors.get(field.id)}</span>{/if}
        </div>
      {/if}
    {/each}
    {#if !readonly}
      <PeopleFields reviewersOnly people={data.people} bind:assignees={row.assignees} bind:reviewerIds={row.reviewerIds} onchange={change}/>
      <DriveOptions canConnect={data.me.roleId===1} bind:folder={row.createFolder} bind:document={row.createDocument} onchange={()=>{delete row.pendingDriveDefaults;change()}}/>
    {/if}
  </section>
</div>
<style>
  .details{display:grid;grid-template-columns:minmax(0,1.8fr) minmax(220px,1fr);gap:24px;padding:18px;background:var(--nr-pale);width:100cqw;position:sticky;left:0}
  section{display:grid;align-content:start;min-width:0;gap:10px}
  .requirements{--editor-min-height:208px}
  h3{font-size:14px;font-weight:500;gap:6px}
  a{color:var(--nr-link);text-decoration:underline}
  @container(max-width:680px){.details{grid-template-columns:minmax(0,1fr);gap:12px}.details{padding:12px}}
</style>
