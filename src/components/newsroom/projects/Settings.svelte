<script lang="ts">
import { untrack } from 'svelte';
import type { Project, WorkspaceProps } from '../../../core/newsroom';
import { schoolYearOf } from '../../../core/people';
import { request } from '../api';
import { confirmDiscard } from '../discard';
import Icon from '../Icon.svelte';
import { slidingHighlight } from '../slidingHighlight';
import Drawer from '../tickets/Drawer.svelte';
import { failure } from '../tickets/editorial';
import { defaultColumns } from './display';
import FieldSettings from './FieldSettings.svelte';
import MemberPicker from './MemberPicker.svelte';
import ProjectDetails from './ProjectDetails.svelte';
import Workflow from './Workflow.svelte';

let {
  project,
  data,
  mutate,
  navigate,
  setDirty,
  onclose,
}: WorkspaceProps & { onclose?: () => void } = $props();
let tab = $state('General');
let busy = $state(false);
let dirty = $state(false);
let error = $state('');
let status = $state('');
let file = $state.raw<File>();
let connected = $state<boolean>();
let previousFields = $state.raw(untrack(() => project?.fields ?? null));
let draft = $state(untrack(initial));
function initial(): Omit<Project, 'id'> {
  if (!project)
    return {
      name: '',
      prefix: '',
      year: schoolYearOf(new Date()),
      logo: 'initials',
      logoUrl: null,
      defaultTime: '18:00',
      reminderTime: '09:00',
      defaultFolder: true,
      defaultDocument: false,
      archived: false,
      columns: defaultColumns.map((c) => ({ ...c })),
      memberIds: [data.me.id],
      reviewerIds: [],
      ticketTypes: [],
    };
  const board = new Set(data.people.filter((p) => p.roleId === 3).map((p) => p.id));
  const {
    name,
    prefix,
    year,
    logo,
    logoUrl,
    defaultTime,
    archived,
    columns,
    memberIds,
    reviewerIds,
  } = project;
  return {
    name,
    prefix,
    year,
    logo,
    logoUrl,
    defaultTime,
    archived,
    fields: project.fields,
    reminderTime: project.reminderTime ?? '09:00',
    defaultFolder: project.defaultFolder ?? true,
    defaultDocument: project.defaultDocument ?? false,
    ticketTypes: [...(project.ticketTypes ?? [])],
    columns: columns.map((c) => ({ ...c })),
    memberIds: [...memberIds],
    reviewerIds: reviewerIds.filter((id) => !board.has(id)),
  };
}
function changed() {
  dirty = true;
  setDirty(true);
  status = '';
  error = '';
}
async function cancel() {
  if (busy || (dirty && !(await confirmDiscard()))) return;
  dirty = false;
  setDirty(false);
  error = status = '';
  file = undefined;
  previousFields = project?.fields ?? null;
  draft = initial();
  onclose?.();
}
async function save(event: SubmitEvent) {
  event.preventDefault();
  if (busy) return;
  if (!draft.name.trim() || !draft.prefix.trim() || draft.year.trim().length < 4) {
    tab = 'General';
    error = 'Enter the project name, ticket prefix and academic year.';
    return;
  }
  if (draft.columns.some((c) => !c.name.trim())) {
    tab = 'Workflow';
    error = 'Name each stage.';
    return;
  }
  if (!draft.reminderTime) {
    if (project) tab = 'Fields and templates';
    error = 'Choose a reminder time.';
    return;
  }
  error = status = '';
  busy = true;
  try {
    if (file) {
      const body = new FormData();
      body.append('file', file);
      const result = await request<{ ok: true; url: string }>(
        { method: 'POST', body },
        '/api/admin/newsroom/logo',
      );
      if (!result.url) throw Error('The logo upload failed. Choose the image again.');
      draft.logoUrl = result.url;
      file = undefined;
    }
    const result = await mutate('saveProject', { ...draft, id: project?.id, previousFields });
    dirty = false;
    setDirty(false);
    if (!project) {
      onclose?.();
      if (result.id) navigate('summary', result.id);
    } else {
      status = 'Project settings saved.';
      previousFields = project?.fields ?? null;
      draft = initial();
    }
  } catch (reason) {
    error = failure(reason);
  } finally {
    busy = false;
  }
}
async function archive() {
  if (!project || busy || dirty) return;
  const archived = !project.archived;
  if (
    !(await confirmDiscard({
      title: (archived ? 'Archive ' : 'Restore ') + project.name + '?',
      message: archived
        ? 'The project will remain available in the archive.'
        : 'The team will be able to edit this project again.',
      confirm: archived ? 'Archive project' : 'Restore project',
      cancel: 'Cancel',
      destructive: archived,
    }))
  )
    return;
  error = status = '';
  busy = true;
  try {
    await mutate('archiveProject', { id: project.id, archived });
    navigate(archived ? 'projects' : 'summary', project.id);
  } catch (reason) {
    error = failure(reason);
  } finally {
    busy = false;
  }
}
async function select(name: string) {
  if (name === 'Notifications') {
    navigate('notifications');
    return;
  }
  tab = name;
  if (tab !== 'Google Drive') return;
  connected = undefined;
  error = '';
  try {
    connected = (
      await request<{ ok: true; configured: boolean }>(undefined, '/api/admin/newsroom/drive')
    ).configured;
  } catch (reason) {
    error = failure(reason);
  }
}
</script>
{#snippet actions()}
  {#if error}<p class="nr-error" role="alert">{error}</p>{/if}
  {#if status}<p role="status" class="nr-muted">{status}</p>{/if}
  <button type="button" class="nr-button" class:quiet={!!project} disabled={busy} onclick={cancel}>Cancel</button>
  <button type="submit" class="nr-button primary" form="project-settings" disabled={busy||!dirty||project?.archived}>{busy?(file?'Uploading…':'Saving…'):project?'Save changes':'Create project'}</button>
{/snippet}
{#if !project}
  <Drawer label="Create project" onclose={cancel}>
    <form id="project-settings" onsubmit={save}>
      <fieldset disabled={busy} class="nr-stack">
        <ProjectDetails bind:draft bind:file creating {changed}/>
        <label>Reminder time in Manila · Day before event<input class="nr-field" type="time" required bind:value={draft.reminderTime} oninput={changed}/></label>
        <MemberPicker people={data.people} bind:ids={draft.memberIds} {changed} label="Project members"/>
        <p class="nr-muted">New tickets include the current Editorial Board as reviewers. You can add reviewers in Workflow.</p>
      </fieldset>
    </form>
    {#snippet footer()}{@render actions()}{/snippet}
  </Drawer>
{:else}
  <form class="nr-stack" id="project-settings" onsubmit={save}>
    <header class="nr-row"><h2>Project settings</h2>{#if !project.archived}{@render actions()}{/if}</header>
    {#if project.archived}
      <div class="nr-panel nr-row archive">Restore this project to change its settings.<button type="button" class="nr-button" disabled={busy} onclick={archive}>Restore project</button>{#if error}<span class="nr-error" role="alert">{error}</span>{/if}</div>
    {:else}
      <div class="layout">
        <nav aria-label="Project settings" class="nr-highlight-strip" use:slidingHighlight>
          {#each ['General','Fields and templates','Workflow','People','Google Drive','Notifications'] as item}
            <button type="button" aria-current={tab===item?'page':undefined} onclick={()=>select(item)}>{item}</button>
          {/each}
        </nav>
        <fieldset class="content" class:workflow={tab==='Workflow'} disabled={busy}>
          {#if tab==='General'}
            <ProjectDetails bind:draft bind:file creating={false} {changed}/>
            <div class="nr-row archive">
              <button type="button" class="nr-button" disabled={dirty} onclick={archive}><Icon name="archive"/>Archive project</button>
              {#if dirty}<small>Save or discard your changes first.</small>{/if}
            </div>
          {:else if tab==='Fields and templates'}
            <FieldSettings bind:draft {project} {data} {mutate} {changed}/>
          {:else if tab==='Workflow'}
            <Workflow bind:draft people={data.people} {changed}/>
          {:else if tab==='People'}
            <div class="nr-panel nr-stack panel">
              <MemberPicker people={data.people} bind:ids={draft.memberIds} {changed} label="Project members"/>
              <p class="nr-muted">Membership doesn’t change workspace permissions or Drive access.</p>
            </div>
          {:else}
            <div class="nr-panel nr-stack panel">
              <h2>Google Drive</h2>
              {#if error}<button type="button" class="nr-button" onclick={()=>select(tab)}>Retry connection check</button>
              {:else if connected===undefined}<p role="status">Checking Drive…</p>
              {:else}<p>{connected?'Drive is connected. Open Files to manage working material.':'Drive isn’t connected. You can still add links to tickets.'}</p>{/if}
              <p class="nr-muted">Drive sharing settings still apply. Website media is managed separately.</p>
              <button type="button" class="nr-button" onclick={()=>navigate('files',project?.id)}>Open project files <Icon name="arrow-right"/></button>
            </div>
          {/if}
        </fieldset>
      </div>
    {/if}
  </form>
{/if}
<style>
  fieldset{margin:0;padding:0;border:0;min-width:0}
  header{min-height:44px}
  header h2{margin-right:auto;font-size:24px;line-height:30px}
  .layout,.content{display:grid;grid-template-columns:184px minmax(0,1fr);gap:20px;align-items:start}
  .content{grid-template-columns:minmax(0,1.56fr) minmax(0,1fr)}
  .workflow{grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:16px}
  nav{display:flex;flex-direction:column;gap:4px}
  nav button{min-height:44px;padding:12px 14px;border-radius:6px;justify-content:flex-start}
  nav button:hover:not([aria-current]){background:var(--nr-column)}
  [aria-current]{font-weight:600}
  .panel,.archive.nr-panel{padding:20px}
  .archive{grid-column:1/-1}
  p,small{font-size:14px;overflow-wrap:anywhere}
  .nr-field{margin-top:6px}
  @media(max-width:1220px){.layout{grid-template-columns:minmax(0,1fr)}nav{flex-direction:row;overflow:auto}nav button{flex:none}nav button:focus-visible{outline-offset:-2px}}
  @media(max-width:1010px){.content{grid-template-columns:minmax(0,1fr)}}
  @media(max-width:600px){header h2{width:100%}header{justify-content:flex-end}.nr-error{width:100%}.layout{gap:12px}}
</style>
