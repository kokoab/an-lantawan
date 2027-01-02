<script lang="ts">
import { onDestroy, tick } from 'svelte';
import { cubicOut } from 'svelte/easing';
import type { Project, ProjectEvent, WorkspaceProps } from '../../../core/newsroom';
import { fieldAssignees, fieldValue, type ProjectField } from '../../../core/newsroom-fields';
import Avatar from '../Avatar.svelte';
import { confirmDiscard } from '../discard';
import FieldCell from '../FieldCell.svelte';
import FieldMenu from '../FieldMenu.svelte';
import Icon from '../Icon.svelte';
import PersonRow from '../PersonRow.svelte';
import { dragElement } from '../projects/board-drag';
import { defaults, driveDefaults, extraAssignments, failure } from '../tickets/editorial';
import RichContent from '../tickets/RichContent.svelte';
import type { DraftImages } from './draftImages';
import EventHeader from './EventHeader.svelte';
import {
  type Destination,
  dropTarget,
  eventOrder,
  keyboardTarget,
  type Move,
  moveEvent,
  moveRows,
} from './moves';
import Popover from './Popover.svelte';
import {
  applyDriveDefaults,
  duplicateRow,
  groupRows,
  includeEvent,
  newRow,
  type PlanTab,
  planFieldText,
  type Row,
  rowErrors,
  toggleColumn,
  visible,
} from './plan';
import RowEditor from './RowEditor.svelte';

let {
  data,
  project,
  openTicket,
  editEvent,
  removeTable,
  deleteEvent,
  mutate,
  rows = $bindable(),
  selected = $bindable(),
  linked,
  editable,
  change,
  preview,
  invalid,
  archivedVersion,
  fields,
  tab = $bindable(),
  images,
  driveConnected,
  working,
}: Pick<WorkspaceProps, 'data' | 'openTicket' | 'mutate'> & {
  project: Project;
  editEvent: (event: ProjectEvent) => void;
  removeTable: () => void;
  deleteEvent: (event: ProjectEvent) => void;
  rows: Row[];
  selected: string[];
  linked: Record<string, number>;
  editable: boolean;
  change: () => void;
  preview: () => void;
  invalid: string;
  archivedVersion: boolean;
  fields: ProjectField[];
  tab: PlanTab;
  images: DraftImages;
  driveConnected: boolean | undefined;
  working: boolean;
} = $props();
let frame: HTMLDivElement;
let expanded = $state<string[]>([]);
let collapsed = $state<number[]>([]);
let reverting = '';
const active = $derived(rows.filter((row) => row.tabId === tab.id));
const rowIndexes = $derived(new Map(rows.map((r, i) => [r.rowId, i])));
const drafts = $derived(active.filter((row) => !linked[row.rowId]));
const tickets = $derived(new Map(data.tickets.map((t) => [t.id, t])));
const events = $derived(
  new Map(
    (data.projectEvents ?? []).filter((e) => e.projectId === project.id).map((e) => [e.id, e]),
  ),
);
const eventTickets = $derived.by(() => {
  const grouped = new Map<number, typeof data.tickets>();
  for (const ticket of data.tickets) {
    if (ticket.projectId !== project.id || !ticket.eventId) continue;
    const group = grouped.get(ticket.eventId) ?? [];
    group.push(ticket);
    grouped.set(ticket.eventId, group);
  }
  return grouped;
});
const groups = $derived.by(() => {
  const updated = new Map<string, number | null>();
  if (!archivedVersion) {
    for (const row of active) {
      const ticket = tickets.get(linked[row.rowId]);
      if (ticket?.eventId !== undefined) updated.set(row.rowId, ticket.eventId);
    }
  }
  return groupRows(active, tab.eventIds, updated, tab.standaloneIndex);
});
const people = $derived(new Map(data.people.map((p) => [p.id, p])));
const canCreate = $derived(editable && data.permissions.includes('tickets'));
const canManage = $derived(editable && data.permissions.includes('projects'));
const planFields = $derived(fields.filter((field) => field.kind !== 'status'));
const columns = $derived(planFields.filter((field) => visible(tab, field)));
const hidden = $derived(planFields.filter((field) => !visible(tab, field)));
let scroll: HTMLDivElement;
let previewNode: HTMLDivElement;
let moving = $state(false);
let drag = $state.raw<{ from: Move; ids: Set<string>; label: string }>();
let target = $state.raw<Destination>();
let moveError = $state('');
let announcement = $state('');
let cancelDrag: (() => void) | undefined;
const canMove = $derived(editable && !working && !moving && !archivedVersion);
const sortable = $derived(groups.length > 1);
const showStandaloneDrop = $derived(!!drag?.from.rowId && !groups.some((g) => g.eventId === null));
const previewText = $derived.by(() => {
  if (!drag || !target) return drag?.label;
  if (drag.from.rowId) return blocked(drag.from, target) || drag.label;
  const name = events.get(target.eventId ?? 0)?.name ?? 'Standalone tickets';
  return `${target.after ? 'After' : 'Before'} ${name}`;
});
onDestroy(() => cancelDrag?.());

function rowSet(from: Move) {
  if (!from.rowId) return new Set<string>();
  return new Set(
    selected.includes(from.rowId)
      ? drafts.filter((r) => selected.includes(r.rowId)).map((r) => r.rowId)
      : [from.rowId],
  );
}
function blocked(from: Move, to: Destination) {
  if (!from.rowId || from.eventId === to.eventId) return '';
  if (to.eventId && !events.has(to.eventId)) return 'This event is unavailable.';
  const id = linked[from.rowId];
  if (!id) return '';
  const ticket = tickets.get(id);
  if (!canCreate) return 'Only ticket editors can change this ticket’s event.';
  if (!ticket?.revision) return 'Reload this ticket before changing its event.';
  return ticket.stage === 'published' ? 'Published tickets keep their original event.' : '';
}
async function move(from: Move, ids: Set<string>, to: Destination, keyboard = false) {
  if (!canMove) return;
  moveError = blocked(from, to);
  if (moveError) return;
  if (!from.rowId && from.eventId) {
    const order = moveEvent(groups, from.eventId, to);
    if (!order) return;
    tab.eventIds = order.eventIds;
    tab.standaloneIndex = order.standaloneIndex;
    const position = groups.findIndex((g) => g.eventId === from.eventId) + 1;
    announcement = `Event moved to position ${position}.`;
  } else if (from.rowId) {
    const order = eventOrder(groups);
    const ticket = tickets.get(linked[from.rowId]);
    const reassign = ticket && from.eventId !== to.eventId;
    if (reassign) {
      moving = true;
      try {
        await mutate('assignTicketEvent', {
          id: ticket.id,
          revision: ticket.revision,
          eventId: to.eventId,
        });
        if (!frame?.isConnected || !editable) return;
      } catch (reason) {
        moveError = failure(reason);
        return;
      } finally {
        moving = false;
      }
    }
    // Re-read the current rows after the ticket refresh so intervening edits survive.
    const next = moveRows(rows, groups, ids, to);
    if (!next && !reassign) return;
    if (next) rows = next;
    if (reassign) {
      const row = rows.find((r) => r.rowId === from.rowId);
      if (row) row.eventId = to.eventId;
    }
    tab.eventIds = order;
    if (collapsed.includes(to.eventId ?? 0)) toggleGroup(to.eventId ?? 0);
    const name = events.get(to.eventId ?? 0)?.name ?? 'Standalone tickets';
    announcement = `${ids.size} ${ids.size === 1 ? 'ticket' : 'tickets'} moved to ${name}.`;
  } else return;
  change();
  await tick();
  const selector = from.rowId ? `[data-row="${from.rowId}"]` : `[data-event="${from.eventId}"]`;
  const node = frame?.querySelector<HTMLElement>(selector);
  if (keyboard) node?.querySelector<HTMLButtonElement>('.grip')?.focus();
  node?.animate([{ backgroundColor: 'var(--nr-selection)' }, { backgroundColor: 'transparent' }], {
    duration: 420,
  });
}
function startDrag(e: PointerEvent, from: Move, label: string) {
  if (!canMove || !e.isPrimary || e.button !== 0) return;
  cancelDrag?.();
  const ids = rowSet(from);
  cancelDrag = dragElement(e, scroll, {
    preview: previewNode,
    start() {
      moveError = '';
      drag = { from, ids, label: ids.size > 1 ? `${ids.size} tickets` : label };
    },
    position(x, y) {
      const dest = dropTarget(frame, from, x, y);
      target = dest?.rowId && ids.has(dest.rowId) ? undefined : dest;
    },
    end(commit) {
      const dest = target;
      cancelDrag = drag = target = undefined;
      if (commit && dest) void move(from, ids, dest);
    },
  });
}
function moveKey(e: KeyboardEvent, from: Move) {
  if (!canMove || drag || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key))
    return;
  e.preventDefault();
  const ids = rowSet(from);
  const to = keyboardTarget(groups, from, ids, e.key);
  if (to) void move(from, ids, to, true);
}
function visibility(id: string, show: boolean) {
  toggleColumn(tab, id, show);
  change();
}
function focusTitle(id: string) {
  void tick().then(() =>
    frame?.querySelector<HTMLTextAreaElement>(`[data-row="${id}"] textarea`)?.focus(),
  );
}
function toggleGroup(id: number) {
  collapsed = collapsed.includes(id)
    ? collapsed.filter((current) => current !== id)
    : [...collapsed, id];
}
export function showEvent(id: number) {
  if (collapsed.includes(id)) toggleGroup(id);
  void tick().then(() => {
    const header = frame?.querySelector<HTMLElement>(`[data-event="${id}"] button[aria-expanded]`);
    header?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    header?.focus({ preventScroll: true });
  });
}
function detach(id: number | null) {
  if (!editable || !id || groups.some((g) => g.eventId === id && g.rows.length)) return;
  if (tab.standaloneIndex && groups.findIndex((g) => g.eventId === id) < tab.standaloneIndex)
    tab.standaloneIndex--;
  tab.eventIds = tab.eventIds?.filter((current) => current !== id);
  change();
}
function assignEvent(row: Row, id: number | null) {
  if (!editable || linked[row.rowId]) return;
  row.eventId = id;
  if (id) includeEvent(tab, id);
  if (collapsed.includes(id ?? 0)) toggleGroup(id ?? 0);
  change();
  void tick().then(() => {
    const control = frame?.querySelector<HTMLElement>(
      `[data-details="${row.rowId}"] .event-picker button`,
    );
    control?.focus();
  });
}
function chooseRow(row: Row, checked: boolean) {
  selected = checked ? [...selected, row.rowId] : selected.filter((id) => id !== row.rowId);
}
function nextDraft(row: Row) {
  const peers = drafts.filter((draft) => (draft.eventId ?? null) === (row.eventId ?? null));
  return peers[peers.indexOf(row) + 1];
}
export function add(source?: Row, eventId = source?.eventId ?? null) {
  if (!editable || rows.length >= 500) return;
  const row = source
    ? duplicateRow($state.snapshot(source), tab.id)
    : newRow(defaults(project, data), '', tab.id);
  row.eventId = eventId;
  if (collapsed.includes(eventId ?? 0)) toggleGroup(eventId ?? 0);
  if (!source) applyDriveDefaults(row, driveConnected, driveDefaults(project));
  rows.splice(source ? rows.indexOf(source) + 1 : rows.length, 0, row);
  change();
  focusTitle(row.rowId);
}
async function remove(row: Row) {
  if (
    !(await confirmDiscard({
      title: 'Delete this row?',
      message: 'This removes the draft from this plan.',
      confirm: 'Delete row',
      cancel: 'Keep row',
    })) ||
    !editable ||
    linked[row.rowId]
  )
    return;
  const index = active.indexOf(row);
  rows = rows.filter((r) => r.rowId !== row.rowId);
  selected = selected.filter((id) => id !== row.rowId);
  expanded = expanded.filter((id) => id !== row.rowId);
  void images.clear(row).catch(() => {});
  change();
  if (active[index] && !linked[active[index].rowId]) focusTitle(active[index].rowId);
  else frame.querySelector<HTMLButtonElement>('.add-row')?.focus();
}
function expand(id: string) {
  expanded = expanded.includes(id) ? expanded.filter((key) => key !== id) : [...expanded, id];
}
// Let the row follow the editor's natural size as its toolbar and images load.
function revealDetails(_node: HTMLElement) {
  return {
    duration: 200,
    easing: cubicOut,
    css: (t: number) => `grid-template-rows:minmax(0,${t}fr);opacity:${t}`,
  };
}
function keys(e: KeyboardEvent, row: Row) {
  if (e.isComposing) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    row.title = reverting;
    change();
    (e.currentTarget as HTMLTextAreaElement).blur();
  } else if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    const next = nextDraft(row);
    if (next) focusTitle(next.rowId);
    else add(undefined, row.eventId);
  }
}
function nextRow(e: KeyboardEvent, row: Row) {
  if (
    e.key !== 'Tab' ||
    e.shiftKey ||
    e.defaultPrevented ||
    e.altKey ||
    e.metaKey ||
    e.ctrlKey ||
    expanded.includes(row.rowId)
  )
    return;
  const el = e.target as HTMLElement;
  if (el.closest('[popover],.more,.plan-select-cell') || el.isContentEditable) return;
  const cells = (e.currentTarget as HTMLTableRowElement).querySelectorAll<HTMLElement>(
    'td[data-cell] :is(button,input,textarea):enabled:not([hidden],[tabindex="-1"])',
  );
  if (el !== cells[cells.length - 1]) return;
  const next = nextDraft(row);
  if (!next && (!row.title.trim() || rows.length >= 500)) return;
  e.preventDefault();
  if (next) focusTitle(next.rowId);
  else add(undefined, row.eventId);
}
function review() {
  if (!invalid) {
    preview();
    return;
  }
  const row = drafts.find((row) => selected.includes(row.rowId) && rowErrors(row, fields).size);
  if (!row) return;
  if (collapsed.includes(row.eventId ?? 0)) toggleGroup(row.eventId ?? 0);
  const errors = rowErrors(row, fields);
  if (
    [...errors.keys()].some((id) => !columns.some((col) => col.id === id)) &&
    !expanded.includes(row.rowId)
  )
    expand(row.rowId);
  void tick().then(() => {
    const cell = frame.querySelector<HTMLElement>(
      `[data-row="${row.rowId}"] td.invalid, [data-details="${row.rowId}"] .nr-error`,
    );
    cell?.scrollIntoView({ block: 'center', inline: 'nearest' });
    cell?.querySelector<HTMLElement>('textarea,input,button')?.focus({ preventScroll: true });
  });
}
</script>

{#snippet handle(from:Move, label:string)}
  {@const hint=from.rowId?'Drag to move. Use ↑ ↓ to reorder and ← → to change event.':'Drag to reorder events or use ↑ ↓.'}
  <button type="button" class="grip" disabled={!canMove} aria-label={'Move '+label} aria-keyshortcuts={from.rowId?'ArrowUp ArrowDown ArrowLeft ArrowRight':'ArrowUp ArrowDown'} title={hint}
    onpointerdown={e=>startDrag(e,from,label)} onkeydown={e=>moveKey(e,from)}>
    <Icon name="grip-vertical" size={16}/>
  </button>
{/snippet}
<div bind:this={previewNode} popover="manual" class="preview" aria-hidden="true">
  {#if drag}<Icon name="grip-vertical" size={16}/><span>{previewText}</span>{/if}
</div>
<div class="announce" role="status">{announcement}</div>
{#if moveError}<p class="nr-error" role="alert">{moveError}</p>{/if}
<div class="frame" bind:this={frame} class:dragging={!!drag}>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard users scroll the wide table on small screens) -->
  <div class="scroll" bind:this={scroll} role="region" aria-label="Ticket table" tabindex="0">
    <table>
      <thead>
        <tr>
          <th class="plan-select-cell">
            {#if canCreate&&drafts.length}
              <input type="checkbox" aria-label="Select all draft rows" checked={selected.length===drafts.length} indeterminate={selected.length>0&&selected.length<drafts.length} onchange={e=>selected=e.currentTarget.checked?drafts.map(row=>row.rowId):[]}/>
            {/if}
          </th>
          {#each columns as field (field.id)}
            <th scope="col" class={field.kind}>
              <div class="heading">
                <span>{field.name}{field.required&&field.kind!=='title'?' *':''}</span>
                {#if editable && (canManage||field.kind!=='title')}
                  <FieldMenu {field} {fields} {project} {mutate} {canManage} hide={()=>visibility(field.id,false)}/>
                {/if}
              </div>
            </th>
          {/each}
          <th class="more">
            <div class="actions">
              {#if editable}
                {#if canManage}<FieldMenu {fields} {project} {mutate} {canManage}/>{:else}Actions{/if}
              {:else}<span>Details</span>{/if}
            </div>
          </th>
        </tr>
      </thead>
      {#each groups as group (group.eventId??0)}
        {@const eventId=group.eventId}
        {@const openGroup=!collapsed.includes(eventId??0)}
        {@const over=target && target.eventId===eventId}
        <tbody data-group={eventId??0} class:source={drag && !drag.from.rowId && drag.from.eventId===eventId}
          class:before={over && !drag?.from.rowId && !target?.after}
          class:after={over && !drag?.from.rowId && target?.after}>
        {#if eventId || groups.length>1}
          <tr data-event={eventId??0} class:destination={over && drag?.from.rowId && !target?.rowId}>
            <th class="event-header" scope="rowgroup" colspan={columns.length+2}>
              <EventHeader {openTicket} tickets={eventTickets.get(eventId??0)??[]} canEdit={canCreate && !moving && !working} {deleteEvent} {eventId} event={eventId?events.get(eventId):undefined} {editable}
                dragHeader={editable && eventId && sortable ? (e,title)=>startDrag(e,{eventId},title) : undefined}
                open={openGroup} count={group.rows.length} drafts={group.rows.filter(r=>!linked[r.rowId]).length}
                selected={group.rows.filter(r=>selected.includes(r.rowId)).length} full={rows.length>=500}
                toggle={()=>toggleGroup(eventId??0)} edit={editEvent}
                add={()=>add(undefined,eventId)} remove={()=>detach(eventId)}>
                {#snippet grip(title:string)}
                  {#if editable && eventId && sortable}{@render handle({ eventId },'event '+title)}{/if}
                {/snippet}
              </EventHeader>
            </th>
          </tr>
        {/if}
        {#if openGroup || (!eventId && groups.length===1)}
        {#each group.rows as row,index (row.rowId)}
          {@const i=group.offset+index}
          {@const ticketId=linked[row.rowId]}
          {@const ticket=ticketId?tickets.get(ticketId):undefined}
          {@const shown=(!archivedVersion&&ticket)||row}
          {@const readonly=!!ticketId||!editable}
          {@const errors=selected.includes(row.rowId)?rowErrors(row,fields):undefined}
          {@const open=expanded.includes(row.rowId)}
          {@const previous=extraAssignments(project,shown.assignees)}
          {@const marker=target?.rowId===row.rowId}
          <tr class:source={drag?.ids.has(row.rowId)} class:before={marker&&!target?.after} class:after={marker&&target?.after&&!open} class:selected={selected.includes(row.rowId)} data-row={row.rowId} onkeydown={e=>{if(!readonly)nextRow(e,row)}}>
            <td class="plan-select-cell">
              <div class="actions">
                {#if editable}{@render handle({eventId,rowId:row.rowId}, shown.title||'row '+(i+1))}{/if}
                <button class="nr-icon-button disclosure" aria-expanded={open} title={open?'Hide details':'Show details'} aria-label={(open?'Hide details':'Show details')+', row '+(i+1)} onclick={()=>expand(row.rowId)}><Icon name="chevron-right" size={16}/></button>
              {#if ticketId}<Icon name="circle-check" size={16}/>
              {:else if canCreate}<input type="checkbox" aria-label={'Select row '+(i+1)} checked={selected.includes(row.rowId)} onchange={e=>chooseRow(row,e.currentTarget.checked)} value={row.rowId}/>{/if}
              </div>
            </td>
            {#each columns as field (field.id)}
              {@const error=errors?.get(field.id)}
              <td class={field.kind} data-cell={field.id} class:invalid={!!error}>
                {#if field.kind==='title'}
                  {#if ticketId}
                    <button class="linked" onclick={()=>openTicket({id:ticketId})}>{ticket?.key??'Open ticket'}<Icon name="arrow-up-right" size={15}/></button>
                    {shown.title}
                  {:else if readonly}{shown.title}
                  {:else}
                    <textarea rows="1" aria-label={field.name+', row '+(i+1)} aria-invalid={!!error} placeholder={field.name} maxlength="250" bind:value={row.title} onfocus={()=>reverting=row.title} oninput={change} onkeydown={e=>keys(e,row)}></textarea>
                  {/if}
                  {#if previous.length}
                    <small>Other assignees</small>
                    {#each previous as person}
                      {#if readonly}<span class="member">{people.get(person.personId)?.name??'Former member'}</span>
                      {:else}
                        <PersonRow person={people.get(person.personId)} role="assignee" onremove={()=>{
                          row.assignees=row.assignees.filter(a=>a!==person);
                          change();
                        }}/>
                      {/if}
                    {/each}
                  {/if}
                {:else if !readonly}
                  <FieldCell {field} bind:row={rows[rowIndexes.get(row.rowId)!]} {data} compact onchange={change}/>
                {:else if field.kind==='people'}
                  {#each fieldAssignees(field,shown) as assignment}
                    {@const member=people.get(assignment.personId)}
                    <span class="member">{#if member}<Avatar person={member} size={22}/>{/if}{member?.name??'Former member'}</span>
                  {:else}<span class="nr-muted">—</span>{/each}
                {:else if field.kind==='rich'}
                  <RichContent rich={String(fieldValue(field, shown))} text={planFieldText(field,shown,people)||'—'}/>
                {:else}
                  {planFieldText(field,shown,people)||'—'}
                {/if}
                {#if error}<small class="nr-error">{error}</small>{/if}
              </td>
            {/each}
            <td class="more">
              <div class="actions">
                {#if !readonly}
                  <button class="nr-icon-button delete" aria-label={'Delete row '+(i+1)} title="Delete row" onclick={()=>remove(row)}><Icon name="trash-2" size={16}/></button>
                  <Popover label={'More actions, row '+(i+1)}>
                    {#snippet children(close)}
                      <button disabled={rows.length>=500} onclick={()=>{close();add(row)}}><Icon name="copy" size={16}/>Duplicate row</button>
                      <button onclick={()=>{close();focusTitle(row.rowId)}}><Icon name="pencil" size={16}/>Edit title</button>
                    {/snippet}
                  </Popover>
                {:else if ticketId}<button class="nr-icon-button" aria-label={'Open ticket, row '+(i+1)} title="Open ticket" onclick={()=>openTicket({id:ticketId})}><Icon name="arrow-up-right"/></button>{/if}
              </div>
              {#if !open&&errors&&[...errors.keys()].some(id=>!columns.some(field=>field.id===id))}
                <button class="nr-error" onclick={()=>expand(row.rowId)}>Check details</button>
              {/if}
            </td>
          </tr>
          {#if open}
            <tr data-details={row.rowId} class:source={drag?.ids.has(row.rowId)} class:after={marker&&target?.after}>
              <td class="expanded" colspan={columns.length+2}>
                <div class="reveal" transition:revealDetails>
                  <div>
                    <RowEditor bind:row={rows[rowIndexes.get(row.rowId)!]} fields={hidden} {data} {mutate} projectId={project.id} onEvent={id=>assignEvent(row,id)} {images} {readonly} {change} {errors} ticket={archivedVersion?undefined:ticket}/>
                  </div>
                </div>
              </td>
            </tr>
          {/if}
        {/each}
        {/if}
        </tbody>
      {:else}
        <tbody><tr><td colspan={columns.length+2} class="empty">No planned tickets yet.</td></tr></tbody>
      {/each}
    </table>
  </div>
  {#if editable}
    <div class="bottom" data-standalone={showStandaloneDrop || undefined} class:destination={showStandaloneDrop && target?.eventId===null}>
      {#if showStandaloneDrop}
        <span class="ungroup"><Icon name="undo-2" size={16}/>Move to standalone tickets</span>
      {:else}
      <button class="add-row" disabled={rows.length>=500} onclick={()=>add()}><Icon name="plus" size={16}/>Add row</button>
      {#if rows.length>=500}<small>Plan limit reached (500 rows).</small>{/if}
      <div class="table-actions">
        <Popover label="Choose columns" icon="columns-3" caption="Columns">
          {#snippet children()}
            <strong>Show on this tab</strong>
            {#each planFields as field (field.id)}
              <label><input type="checkbox" disabled={field.kind==='title'} checked={visible(tab,field)} onchange={e=>visibility(field.id,e.currentTarget.checked)}/>{field.name}</label>
            {/each}
          {/snippet}
        </Popover>
        <button type="button" class="nr-icon-button" aria-label="Remove table from this tab" title="Remove ticket table" disabled={working||moving} onclick={removeTable}><Icon name="trash-2" size={16}/></button>
      </div>
      {/if}
    </div>
  {/if}
</div>
{#if canCreate&&selected.length}
  <div class="selection nr-row" aria-label="Selected drafts" role="group">
    <strong>{selected.length} selected</strong>
    <button onclick={()=>selected=[]}>Clear selection</button>
    {#if invalid}<span role="alert" class="nr-error">{invalid}</span>{/if}
    <button class="nr-button primary" disabled={working||selected.length>50} onclick={review}>Create {selected.length} {selected.length===1?'ticket':'tickets'}</button>
  </div>
{/if}
<style>
  .table-actions{display:flex;align-items:center;gap:4px}
  .announce{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
  .preview{position:fixed;inset:0 auto auto 0;margin:0;pointer-events:none;background:var(--nr-drag-bg);box-shadow:0 6px 18px #141c2e26;border:1px solid var(--nr-drag-border);border-radius:7px;padding:8px 12px;font-size:14px;font-weight:600;color:var(--nr-dark)}
  .preview:popover-open,.ungroup{display:flex;align-items:center;gap:6px}
  .preview span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .preview{max-width:min(320px,80vw)}
  .ungroup{font-size:14px;font-weight:500}
  .grip,.actions > .grip{display:inline-flex;align-items:center;justify-content:center;flex:none;width:24px;min-height:32px;padding:0;color:var(--nr-muted);cursor:grab;touch-action:none;border-radius:5px}
  .grip:hover,.grip:focus-visible{background:var(--nr-selection);color:var(--nr-dark)}
  .dragging,.dragging :global(*){cursor:grabbing;user-select:none}
  .source{opacity:.45}
  .destination .event-header,.bottom.destination{background:var(--nr-selection)}
  tr.before > td,tbody.before > tr:first-child > *{box-shadow:inset 0 3px var(--nr-drop-border)}
  tr.after > td,tbody.after > tr:last-child > *{box-shadow:inset 0 -3px var(--nr-drop-border)}
  .selection{gap:12px;position:sticky;bottom:8px;z-index:3;background:var(--nr-surface);border:1px solid var(--nr-border);border-radius:8px;padding:8px 12px;box-shadow:0 3px 12px #19212b14;margin-top:10px}
  .selection .primary{margin-left:auto}
  .selection button,.bottom button{font-weight:500;font-size:14px;min-height:36px}
  strong{font-weight:600}
  .frame{container-type:inline-size;min-width:0;border-radius:8px;overflow:hidden;border:1px solid var(--grey-300)}
  .scroll{overflow:auto;outline-offset:-3px}
  table{width:100%;border-collapse:collapse;font-size:14px;line-height:20px;overflow-wrap:anywhere}
  td,th{border-right:1px solid var(--grey-300);border-bottom:1px solid var(--grey-300);padding:6px 8px;text-align:left}
  th{height:42px;font-weight:600;background:var(--grey-100);font-size:13px;min-width:128px}
  th.event-header{padding:0;border-right:0;background:var(--nr-pale)}
  .heading{display:flex;align-items:center;justify-content:space-between;gap:4px;padding-left:4px}
  .heading span{flex:1}
  td{height:58px;max-width:320px}
  .plan-select-cell,.more{width:42px;min-width:42px;text-align:center;padding:0}
  .plan-select-cell{display:table-cell;vertical-align:middle;width:92px;min-width:92px}
  th.plan-select-cell{padding-left:60px}
  .more{width:76px;min-width:76px;border-right:none}
  .actions{display:flex;align-items:center;justify-content:center;gap:2px}
  .actions > button{width:32px;min-height:32px}
  .actions .delete:hover{color:var(--red)}
  .title{min-width:184px;font-weight:600}
  td.title{padding-inline:12px;font-size:15px}
  .date{min-width:154px}
  .people{min-width:166px}
  .rich{min-width:300px}
  .disclosure :global(svg){transition:transform 200ms var(--settle)}
  .disclosure[aria-expanded=true] :global(svg){transform:rotate(90deg)}
  .expanded{height:0;padding:0;border-right:0}
  .reveal{display:grid;grid-template-rows:minmax(0,1fr)}
  .reveal > div{min-height:0;overflow:clip}
  .empty{padding-inline:16px;color:var(--nr-muted)}
  .linked{display:flex;color:var(--nr-linked-ticket);min-height:26px;font-size:13px;gap:6px;text-decoration:underline}
  .member{display:flex;gap:7px;align-items:center;min-height:28px;padding-inline:4px}
  small{color:var(--nr-muted);font-size:13px;font-weight:400}
  tr.selected{background:color-mix(in srgb,var(--nr-selection) 30%,transparent)}
  textarea{display:block;width:100%;min-height:32px;max-height:240px;field-sizing:content;overflow-wrap:anywhere;border:none;background:transparent;padding:6px 0;resize:none}
  textarea:focus{outline:none}
  td.invalid{box-shadow:inset 0 -2px var(--red)}
  small.nr-error{display:block;color:var(--red);padding:4px}
  input{width:16px;height:16px;vertical-align:middle;cursor:pointer}
  .bottom{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:44px;padding-inline:12px}
  @media(max-width:767px){
    .grip,.actions > .grip{width:34px;min-height:44px}
    .plan-select-cell{width:112px;min-width:112px}th.plan-select-cell{padding-left:80px}.more{width:100px;min-width:100px}.actions > button{width:44px;min-height:44px}
    .selection{gap:6px}.selection .nr-error{width:100%;order:3}
    .selection button,.bottom button{min-height:44px}
    .scroll{max-height:65dvh}
    textarea{font-size:16px}}
</style>
