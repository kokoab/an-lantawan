<script lang="ts">
import type { Editor } from '@tiptap/core';
import { onDestroy, onMount, tick, untrack } from 'svelte';
import { toDateTimeInput } from '../../../core/forms';
import type { Plan, ProjectEvent, WorkspaceProps } from '../../../core/newsroom';
import { projectFields } from '../../../core/newsroom-fields';
import { formatClock, formatWhen } from '../../../core/when';
import { request } from '../api';
import { confirmDiscard } from '../discard';
import EventEditor from '../EventEditor.svelte';
import Icon from '../Icon.svelte';
import Select from '../Select.svelte';
import { driveDefaults, failure } from '../tickets/editorial';
import { addFiles, fileFailureMessage, missingFiles, type PendingFile } from './attachments';
import { DraftImages, expireImages } from './draftImages';
import Notes from './Notes.svelte';
import PlanArchive from './PlanArchive.svelte';
import PlanTable from './PlanTable.svelte';
import PlanTabs from './PlanTabs.svelte';
import {
  applyDriveDefaults,
  clearPlanEvent,
  includeEvent,
  isMonth,
  monthName,
  type PlanDocument,
  planMonths,
  readPlan,
  ticketFields,
  validateSelection,
} from './plan';
import Toolbar from './Toolbar.svelte';

let { data, project, mutate, refresh, setDirty, openTicket, navigate }: WorkspaceProps = $props();
const current = toDateTimeInput(new Date()).slice(0, 7);
let month = $state(current);
const title = $derived(monthName(month));
const available = $derived(data.plans.filter((p) => p.projectId === project?.id));
const months = $derived(
  planMonths(project?.year ?? '', current, [month, ...available.map((p) => p.month)]),
);
let doc = $state<PlanDocument>(readPlan({}));
let loaded = $state.raw<Plan>();
let viewing = $state.raw<Plan>();
let linked = $state<Record<string, number>>({});
let selected = $state<string[]>([]);
let editor = $state.raw<Editor>();
let generation = $state(0);
let revision = 0;
let saving = $state(false);
let writing: Promise<void> | undefined;
let dirty = $state(false);
let busy = $state(false);
let invalidDoc = $state(false);
let error = $state('');
let success = $state('');
let eventNotice = $state('');
let panel = $state<'history' | 'archive'>();
let tabId = $state('main');
let driveConnected = $state<boolean>();
let driveUnavailable = $state(false);
let driveReady = Promise.resolve();
let images = $state.raw<DraftImages>(new DraftImages(''));
let reviewing = $state(false);
let editingEvent = $state.raw<ProjectEvent | null>();
let tab = $derived(
  doc.tabs.find((t) => t.id === tabId && !t.archived) ??
    doc.tabs.find((t) => !t.archived) ??
    doc.tabs[0],
);
const fields = $derived(project ? projectFields(project, data.sectionNames) : []);
onMount(() => {
  const controller = new AbortController();
  void expireImages().catch(() => {});
  if (data.permissions.includes('tickets')) {
    driveReady = request<{ ok: true; configured: boolean }>(
      { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) },
      '/api/admin/newsroom/drive',
    )
      .then((result) => result.configured)
      .catch(() => {
        driveUnavailable = true;
        return false;
      })
      .then((connected) => {
        if (controller.signal.aborted || !project) return;
        driveConnected = connected;
        const defaults = driveDefaults(project);
        for (const row of doc.rows) {
          if (row.pendingDriveDefaults) applyDriveDefaults(row, connected, defaults);
        }
      });
  } else driveConnected = false;
  return () => controller.abort();
});
function selectTab(id: string) {
  if (tabId === id) return;
  tabId = id;
  selected = [];
  editor = undefined;
  generation++;
}

let table = $state<PlanTable>();
let timer: ReturnType<typeof setTimeout>;
let alive = true;
const editable = $derived(
  !viewing &&
    !invalidDoc &&
    !busy &&
    !!project &&
    !project.archived &&
    data.permissions.includes('plan'),
);
const chosen = $derived(
  doc.rows.filter(
    (row) => row.tabId === tab.id && selected.includes(row.rowId) && !linked[row.rowId],
  ),
);
const invalid = $derived(validateSelection(chosen, fields));
const pending = $derived(missingFiles(doc.rows, linked, data.tickets));

const time = (iso: string) => formatClock(new Date(iso));
onDestroy(() => {
  alive = false;
  clearTimeout(timer);
});
function protect() {
  if (alive) setDirty(dirty || busy || saving);
}
function rememberMonth() {
  const url = new URL(location.href);
  if (loaded) url.searchParams.set('plan', String(loaded.id));
  else url.searchParams.delete('plan');
  url.searchParams.set('month', month);
  history.replaceState(history.state, '', url);
}
function load(plan?: Plan, archive = false, forMonth = current) {
  clearTimeout(timer);
  error = '';
  success = eventNotice = '';
  invalidDoc = false;
  selected = [];
  panel = undefined;
  editor = undefined;
  month = plan?.month ?? forMonth;
  if (!archive) {
    loaded = plan;
    rememberMonth();
    linked = { ...plan?.createdTickets };
  }
  viewing = archive ? plan : undefined;
  try {
    doc = readPlan(plan?.document ?? {});
  } catch (reason) {
    error = failure(reason);
    invalidDoc = true;
    doc = readPlan({});
  }
  tabId = doc.tabs.find((t) => !t.archived)?.id ?? 'main';
  images = new DraftImages(`${data.me.id}:${project?.id}:${month}`);
  generation++;
  dirty = false;
  protect();
}
untrack(() => {
  const params = new URL(location.href).searchParams;
  const id = Number(params.get('plan'));
  const requested = params.get('month') ?? '';
  const initialMonth = isMonth(requested) ? requested : current;
  const linkedPlan =
    id > 0 ? available.find((p) => p.id === id) : available.find((p) => p.month === initialMonth);
  if (!linkedPlan && project && (id > 0 || data.plans.length === 100)) {
    invalidDoc = true;
    busy = true;
    request<{ ok: true; plans: Plan[] }>(
      undefined,
      `/api/admin/newsroom/history?projectId=${project.id}`,
    )
      .then(({ plans }) => {
        if (!alive) return;
        const selected = plans.find(
          (p) => p.projectId === project?.id && (id > 0 ? p.id === id : p.month === initialMonth),
        );
        if (id > 0 && !selected) throw Error('Open the plan archive to choose an available plan.');
        load(
          selected ?? (project?.archived && !requested ? plans[0] : undefined),
          false,
          initialMonth,
        );
      })
      .catch((reason) => {
        if (alive) {
          invalidDoc = true;
          error = failure(reason);
        }
      })
      .finally(() => {
        busy = false;
        protect();
      });
  } else {
    load(
      linkedPlan ?? (project?.archived && !requested ? available[0] : undefined),
      false,
      initialMonth,
    );
  }
});
async function addEvent(id: number | null) {
  editingEvent = undefined;
  if (!editable || !id) return;
  const currentTab = tab;
  if (!tab.table || tab.tableHidden || !tab.eventIds?.includes(id)) {
    includeEvent(tab, id);
    change();
  }
  await tick();
  if (alive && tab === currentTab) table?.showEvent(id);
}
async function deleteEvent(event: ProjectEvent) {
  if (!editable || !project || reviewing || !data.permissions.includes('tickets')) return;
  const confirmed = await confirmDiscard({
    title: `Delete “${event.name}”?`,
    message: `This removes the event from every plan in ${project.name}. Its tickets and drafts will become standalone. Files and Google Drive folders will stay where they are.`,
    confirm: 'Delete event',
    cancel: 'Keep event',
  });
  if (!confirmed || !alive || !editable) return;
  // Flush edits before the server creates a new version for each affected plan.
  if (writing) await writing;
  if (dirty && alive) await save();
  if (!alive || dirty || !editable) return;
  busy = true;
  protect();
  error = success = eventNotice = '';
  try {
    const { id, name, description, startDate, endDate, completed } = event;
    const result = await mutate('deleteEvent', {
      id,
      projectId: project.id,
      previous: { name, description, startDate, endDate, completed },
    });
    if (!alive) return;
    clearPlanEvent(doc, id);
    if (loaded && result.ids?.includes(loaded.id)) {
      loaded = {
        ...loaded,
        version: loaded.version + 1,
        updatedAt: new Date().toISOString(),
        document: $state.snapshot(doc),
      };
    }
    eventNotice = `Deleted “${name}”.`;
  } catch (reason) {
    error = failure(reason);
  } finally {
    busy = false;
    protect();
  }
}
function removeTable() {
  if (!editable || reviewing || !tab.table || tab.tableHidden) return;
  selected = [];
  tab.tableHidden = true;
  change();
}
async function addToPlan() {
  if (!editable) return;
  if (tab.tableHidden) {
    delete tab.tableHidden;
    change();
    return;
  }
  if (!tab.table) {
    const currentTab = tab;
    tab.table = true;
    change();
    await tick();
    if (!alive || !editable || tab !== currentTab) return;
  }
  table?.add();
}
function change() {
  if (!editable) return;
  revision++;
  dirty = true;
  success = eventNotice = '';
  protect();
  clearTimeout(timer);
  timer = setTimeout(save, 1100);
}
function save() {
  writing ??= writePlan().finally(() => {
    writing = undefined;
  });
  return writing;
}
async function writePlan() {
  if (!dirty || !project || saving || !editable) return;
  clearTimeout(timer);
  // Keep the table editable during the lookup. Only wait when the document
  // would otherwise save an unresolved Drive preference as an explicit opt-out.
  if (doc.rows.some((row) => row.pendingDriveDefaults)) {
    await driveReady;
    if (!alive || !dirty || !editable) return;
  }
  const at = revision;
  saving = true;
  error = '';
  const document = $state.snapshot(doc);
  try {
    if (doc.rows.length > 500) throw Error('Keep each plan to 500 rows or fewer.');
    for (const row of document.rows) {
      if (!linked[row.rowId]) await images.prepare(row);
    }
    if (!alive) return;
    if (new TextEncoder().encode(JSON.stringify(document)).length > 384 * 1024)
      throw Error(
        'This plan is too large to save. Shorten the notes or move rows to another month.',
      );
    const result = await mutate('savePlan', {
      id: loaded?.id,
      projectId: project.id,
      month,
      title,
      document,
      version: loaded?.version ?? 0,
    });
    if (!alive) return;
    if (!result.id || !result.version)
      throw Error('Couldn’t verify the saved plan. Check the plan archive.');
    loaded = {
      id: result.id,
      version: result.version,
      title,
      month,
      projectId: project.id,
      document,
      updatedAt: new Date().toISOString(),
      createdTickets: { ...linked },
    };
    rememberMonth();
    dirty = at !== revision;
    if (dirty) timer = setTimeout(save, 1100);
  } catch (reason) {
    error = failure(reason);
  } finally {
    saving = false;
    protect();
  }
}
async function show(which: typeof panel) {
  if (saving || busy) return;
  if (dirty) {
    await save();
    if (dirty) return;
  }
  panel = which;
}
async function chooseMonth(next: string) {
  if (busy || !project || next === month || viewing) return;
  if (writing) await writing;
  if (dirty) {
    await save();
    if (dirty || !alive) return;
  }
  if (!alive || busy) return;
  busy = true;
  protect();
  error = '';
  try {
    const result = await request<{ ok: true; plans: Plan[] }>(
      undefined,
      `/api/admin/newsroom/history?projectId=${project.id}`,
    );
    if (alive)
      load(
        result.plans.find((plan) => plan.month === next),
        false,
        next,
      );
  } catch (reason) {
    error = failure(reason);
    panel = undefined;
  } finally {
    busy = false;
    protect();
  }
}
async function restore() {
  if (
    !viewing ||
    !loaded ||
    !(await confirmDiscard({
      title: 'Restore this version?',
      message: 'This becomes the current plan. Newer versions stay in history.',
      confirm: 'Restore version',
      cancel: 'Cancel',
      destructive: false,
    }))
  )
    return;
  // Historical documents may reference events that no longer exist.
  if (data.projectEvents) {
    const existing = new Set(data.projectEvents.map((event) => event.id));
    const referenced = new Set([
      ...doc.tabs.flatMap((tab) => tab.eventIds ?? []),
      ...doc.rows.map((row) => row.eventId),
    ]);
    for (const id of referenced) if (id && !existing.has(id)) clearPlanEvent(doc, id);
  }
  viewing = undefined;
  change();
  void save();
}
async function setupFiles(files: PendingFile[]) {
  if (!files.length) return;
  try {
    const failed = await addFiles(files, data.tickets, images);
    if (failed.length) error = fileFailureMessage(failed);
  } catch (reason) {
    error = `Tickets saved. File setup is incomplete. ${failure(reason)}`;
  } finally {
    await refresh();
  }
}
async function retryFiles() {
  if (busy) return;
  busy = true;
  protect();
  error = '';
  try {
    await setupFiles(pending);
  } finally {
    busy = false;
    protect();
  }
}
async function review() {
  if (reviewing || busy || invalid || !editable) return;
  reviewing = true;
  try {
    if (writing) await writing;
    if (dirty) await save();
    if (dirty || !alive || busy || !editable || invalid || !loaded) return;
    const count = chosen.length;
    const recipientCount = new Set(chosen.flatMap((row) => row.assignees.map((a) => a.personId)))
      .size;
    const documents = chosen.filter((row) => row.createDocument).length;
    const summary = [
      recipientCount
        ? 'Notify ' +
          recipientCount +
          ' ' +
          (recipientCount === 1 ? 'assignee' : 'assignees') +
          ' about their assignments.'
        : 'No assignees selected.',
      documents ? `Create ${documents} Google ${documents === 1 ? 'Doc.' : 'Docs.'}` : '',
      'Unselected drafts stay in the plan.',
    ]
      .filter(Boolean)
      .join(' ');
    const label = `Create ${count} ${count === 1 ? 'ticket' : 'tickets'}`;
    if (
      (await confirmDiscard({
        title: `${label}?`,
        message: summary,
        confirm: label,
        cancel: 'Cancel',
        destructive: false,
      })) &&
      alive
    )
      await create();
  } finally {
    reviewing = false;
  }
}
async function create() {
  if (!project || !loaded || busy || dirty || invalid || !editable) return;
  // The saved version contains verified content hashes in place of local image IDs.
  const savedRows = readPlan(loaded.document).rows;
  const rows = savedRows.filter(
    (row) => row.tabId === tab.id && selected.includes(row.rowId) && !linked[row.rowId],
  );
  if (rows.length !== chosen.length) {
    error = 'Save your changes before creating tickets.';
    return;
  }
  busy = true;
  protect();
  error = '';
  success = '';
  try {
    for (const row of rows) await images.check(row);
    if (!alive) return;
    const result = await mutate('createTickets', {
      projectId: project.id,
      planId: loaded.id,
      version: loaded.version,
      rows: rows.map(ticketFields),
    });
    const ids = result.ids;
    if (!ids || ids.length !== rows.length || !result.version)
      throw Error('Couldn’t verify the created tickets. Check the board before retrying.');
    // On retry another editor may have converted more than our selection.
    if (result.createdTickets) linked = { ...linked, ...result.createdTickets };
    rows.forEach((row, i) => {
      linked[row.rowId] = ids[i];
      const local = doc.rows.find((r) => r.rowId === row.rowId);
      if (local) local.requirementsRich = row.requirementsRich;
    });
    loaded = {
      ...loaded,
      version: result.version,
      createdTickets: { ...linked },
      updatedAt: new Date().toISOString(),
    };
    selected = [];
    panel = undefined;
    success = ids.length === 1 ? 'Created 1 ticket.' : `Created ${ids.length} tickets.`;
    const files = rows.flatMap((row, i) =>
      row.fileUrl || row.createDocument || row.createFolder || row.requirementsRich
        ? [{ row, id: ids[i] }]
        : [],
    );
    await setupFiles(files);
  } catch (reason) {
    error = failure(reason);
  } finally {
    busy = false;
    protect();
  }
}
function download() {
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(
    new Blob([JSON.stringify({ month, document: doc })], { type: 'application/json' }),
  );
  anchor.download = `plan-${month}.json`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}
</script>

{#if project}
  <div class="top nr-row">
    <div class="month"><Select label="Plan month" heading hideLabel disabled={busy||!!viewing} options={months}
      bind:value={()=>month,(value:string)=>void chooseMonth(value)}/></div>
    <span class="status nr-row nr-muted" role="status">
      {#if viewing}Version {viewing.version}
      {:else if busy}Working…
      {:else if saving}Saving…
      {:else if dirty}<button class="nr-button" onclick={save}>Save now</button>
      {:else if loaded}<Icon name="cloud-check"/>Saved at {time(loaded.updatedAt)}
      {:else if editable}New monthly plan{:else}Read only{/if}
    </span>
    <button class="nr-button quiet" disabled={busy||saving||!loaded} onclick={()=>show('history')}><Icon name="history" size={16}/>Plan history</button>
    <button class="nr-button" disabled={busy||saving} onclick={()=>show('archive')}>Plan archive</button>
  </div>
  {#if driveUnavailable&&editable}
    <p class="notice nr-muted" role="status">Drive settings couldn’t be checked. Review Drive options on new drafts before creating tickets.</p>
  {/if}
  {#if error}
    <div class="notice nr-row">
      <p class="nr-error" role="alert">{error}</p>
      {#if dirty}<button class="nr-button" onclick={download}>Download draft</button>
        <button class="nr-button" onclick={async()=>{if(await confirmDiscard({message:'The last saved version of this plan will reopen.'}))load(loaded,false,month)}}>Discard edits</button>{/if}
    </div>
  {/if}
  {#if viewing}
    <div class="notice nr-row"><p>Viewing version {viewing.version} from {formatWhen(new Date(viewing.updatedAt),new Date())}.</p>
      <button class="nr-button" onclick={()=>load(loaded)}>Back to current plan</button>
      {#if data.permissions.includes('plan')&&!project.archived&&!invalidDoc}<button class="nr-button" onclick={restore}>Restore version</button>{/if}
    </div>
  {/if}
  {#if eventNotice}<p class="notice nr-muted" role="status">{eventNotice}</p>{/if}
  {#if success}<div class="notice nr-row"><p role="status">{success}</p><button class="nr-button" onclick={()=>navigate('board',project?.id)}>Open board</button></div>{/if}
  {#if pending.length&&editable&&data.permissions.includes('tickets')}
    <div class="notice nr-row"><p>File setup is incomplete for {pending.length} {pending.length===1?'ticket':'tickets'}.</p>
      <button class="nr-button" disabled={saving} onclick={retryFiles}>Retry file setup</button>
    </div>
  {/if}
  {#if !invalidDoc}
    <PlanTabs bind:doc active={tab} {removeTable} {editable} {change} select={selectTab}/>
    <section class="document" aria-label="Monthly plan">
      {#if editable}
        <Toolbar {editor} hasTable={tab.table} tableHidden={tab.tableHidden} add={addToPlan} {data} projectId={project.id} {mutate} createEvent={()=>editingEvent=null} {addEvent}/>
      {/if}
      {#key generation}
        <div class="body nr-stack">
          <Notes label="Write your plan here" content={tab.before} {editable} full={!tab.table || !!tab.tableHidden} primary activate={e=>editor=e} onchange={value=>{tab.before=value;change()}}/>
          {#if tab.table && !tab.tableHidden}
            <div>
              <PlanTable bind:this={table} {removeTable} {deleteEvent} editEvent={event=>editingEvent=event} {project} {data} {mutate} {openTicket} bind:rows={doc.rows} bind:selected {linked} {editable} {change} preview={review} {invalid} {fields} bind:tab {images} {driveConnected} working={reviewing} archivedVersion={!!viewing}/>
            </div>
          {/if}
          {#if tab.table}
            <Notes label="Add discussion notes" content={tab.after} {editable} activate={e=>editor=e} onchange={value=>{tab.after=value;change()}}/>
          {/if}
        </div>
      {/key}
    </section>
  {/if}
  {#if editingEvent!==undefined && data.permissions.includes('tickets')}
    <EventEditor {data} {refresh} projectId={project.id} {mutate} event={editingEvent??undefined} onsave={id=>{
      if (editingEvent) editingEvent=undefined;
      else void addEvent(id);
    }} onclose={()=>editingEvent=undefined}/>
  {/if}
  {#if panel==='archive'||panel==='history'}
    <PlanArchive {project} id={panel==='history'?loaded?.id:undefined} close={()=>panel=undefined} open={value=>load(value,panel==='history')}/>
  {/if}
{/if}

<style>
  .top{min-height:40px;margin-bottom:16px}
  .month{margin-left:-7px;max-width:100%;min-width:0}
  .status{margin-left:auto;font-size:13px}
  .notice{border-radius:8px;padding:10px 12px;background:var(--nr-surface);border:1px solid var(--nr-line);margin-block:10px}
  .document{min-width:0;border-radius:8px;background:var(--nr-surface);border:1px solid var(--grey-300)}
  .body{padding:18px 24px;gap:18px}
  .body>div{min-width:0}
  @media(max-width:767px){.body{padding:12px}.top{gap:4px}.status{font-size:12px}.top .nr-button{padding-inline:8px}}
</style>
