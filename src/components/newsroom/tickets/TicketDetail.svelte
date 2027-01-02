<script lang="ts">
import { onDestroy } from 'svelte';
import {
  type Activity,
  type Stage as StageKey,
  stageNames,
  type Ticket,
  type TicketTarget,
  type WorkspaceProps,
} from '../../../core/newsroom';
import { fieldAssignees, fieldText, projectFields } from '../../../core/newsroom-fields';
import { canMoveTicket } from '../../../core/newsroom-rules';
import { formatClock, formatWhen } from '../../../core/when';
import Avatar from '../Avatar.svelte';
import { confirmDiscard } from '../discard';
import Icon from '../Icon.svelte';
import Stage from '../Stage.svelte';
import TicketDialog from '../TicketDialog.svelte';
import Discussion from './Discussion.svelte';
import EventBadge from './EventBadge.svelte';
import { assigneeIds, extraAssignments, failure, https, typeIcon } from './editorial';
import FacebookLinks from './FacebookLinks.svelte';
import Publishing from './Publishing.svelte';
import RichContent from './RichContent.svelte';
import TicketEditor from './TicketEditor.svelte';
import TicketFiles from './TicketFiles.svelte';

let {
  ticket,
  data,
  target,
  mutate,
  refresh,
  openTicket,
  close,
  setDirty,
  detailError,
  retryDetail,
}: WorkspaceProps & {
  ticket: Ticket;
  target: TicketTarget;
  close: () => void;
  detailError: string;
  retryDetail: () => void;
} = $props();
let mode = $state<'detail' | 'edit' | 'publish'>('detail');
let flags = $state<Record<string, boolean>>({});
let busy = $state(false);
let error = $state('');
let message = $state('');
let note = $state('');
let returning = $state(false);
let history = $state<Activity[]>([]);
let urls = $state<string[]>([]);
let timer: ReturnType<typeof setTimeout>;
let alive = true;
onDestroy(() => {
  alive = false;
  clearTimeout(timer);
});
const project = $derived(data.projects.find((p) => p.id === ticket.projectId));
const projectEvent = $derived(
  data.projectEvents?.find((e) => e.projectId === ticket.projectId && e.id === ticket.eventId),
);
const fields = $derived(
  projectFields(project ?? {}, data.sectionNames).filter(
    (field) => field.kind !== 'title' && field.kind !== 'status',
  ),
);
const otherAssignees = $derived(assigneeIds(extraAssignments(project, ticket.assignees)));
const kind = $derived(ticket.output || ticket.type);
const active = $derived(!!project && !project.archived);
const missingDocument = $derived(ticket.hasRichRequirements && !ticket.requirementsRich);
const canEdit = $derived(
  active &&
    !missingDocument &&
    data.permissions.includes('tickets') &&
    ticket.stage !== 'published',
);
const canPublish = $derived(active && data.permissions.includes('publish'));
const assigned = $derived(ticket.assignees.some((a) => a.personId === data.me.id));
const reviewing = $derived(ticket.stage === 'review');
const checks = $derived(ticket.checks.filter((c) => c.version === ticket.version));
const checked = $derived(checks.some((c) => c.personId === data.me.id));
const reviewers = $derived(data.people.filter((p) => ticket.reviewerIds.includes(p.id)));
const latest = $derived(
  history.find((event) => ['moved', 'returned', 'published'].includes(event.kind)),
);
const returned = $derived(ticket.stage === 'todo' && latest?.kind === 'returned' ? latest : null);
const actionProps = $derived({ ticket, data, run, mark, busy, mutate, refresh });
const person = (id: number) =>
  data.people.find((p) => p.id === id) ?? { name: 'Former member', position: '' };
const stageLabel = (stage: StageKey) =>
  project?.columns.find((c) => c.stage === stage)?.name ?? stageNames[stage];
const canMove = (to: StageKey) =>
  active && ticket.stage !== to && canMoveTicket(data.permissions, assigned, ticket.stage, to);
const date = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'short',
  timeZone: 'Asia/Manila',
});
function mark(field: string, value: boolean) {
  flags[field] = value;
  if (alive) setDirty(busy || Object.values(flags).some(Boolean));
}
async function changeMode(next: typeof mode) {
  if (busy) return;
  if (mode !== 'detail') {
    const keys = mode === 'edit' ? ['edit'] : ['facebook', 'publication'];
    if (keys.some((key) => flags[key]) && !(await confirmDiscard())) return;
    for (const key of keys) mark(key, false);
  }
  error = '';
  message = '';
  mode = next;
}
async function run(operation: () => Promise<unknown>, success = '') {
  if (busy) return false;
  busy = true;
  error = '';
  message = '';
  setDirty(true);
  try {
    await operation();
    message = success;
    clearTimeout(timer);
    timer = setTimeout(() => (message = ''), 4000);
    return true;
  } catch (reason) {
    error = failure(reason);
    return false;
  } finally {
    busy = false;
    mark('pending', false);
  }
}
async function move(stage: StageKey) {
  if (
    await run(() =>
      mutate('moveTicket', {
        id: ticket.id,
        stage,
        ...(stage === 'todo' ? { note } : {}),
        backlog: false,
      }),
    )
  ) {
    note = '';
    returning = false;
    mark('note', false);
  }
}
</script>

<TicketDialog label={ticket.key+' '+ticket.title} onclose={()=>{if(!busy)close()}}>
  {#snippet heading()}
    <div class="identity">
      <span class="type" title={kind}><Icon name={typeIcon(kind)}/></span>
      <span class="key">{ticket.key}</span>
      {#if kind}<span class="kind">{kind}</span>{/if}
    </div>
    {#if mode==='detail'}
      <button class="copy" title="Copy ticket link" aria-label="Copy ticket link" disabled={busy} onclick={()=>run(()=>navigator.clipboard.writeText(window.location.href),'Link copied.')}><Icon name="link-2" size={17}/><span>Copy link</span></button>
      {#if canEdit}<button class="nr-icon-button" title="Edit ticket" aria-label="Edit ticket" disabled={busy} onclick={()=>changeMode('edit')}><Icon name="pencil" size={17}/></button>{/if}
    {:else}
      <button class="nr-button quiet" disabled={busy} onclick={()=>changeMode('detail')}><Icon name="arrow-left" size={16}/>Ticket</button>
    {/if}
  {/snippet}
  {#if detailError}<div class="feedback nr-row"><p role="alert" class="nr-error">{detailError}</p><button class="nr-button" onclick={retryDetail}>Retry</button></div>{/if}
  {#if error||message||busy}
    <div class="feedback nr-row">
      {#if error}<p role="alert" class="nr-error">{error}</p><button class="nr-button" onclick={()=>error=''}>Dismiss</button>
      {:else}<p role="status">{busy?'Working…':message}</p>{/if}
    </div>
  {/if}
  {#if mode==='edit'}
    <TicketEditor {data} {target} {ticket} {mutate} {refresh} {openTicket} setDirty={value=>mark('edit',value)} close={()=>changeMode('detail')}/>
  {:else if mode==='publish'}
    <Publishing {...actionProps} back={()=>changeMode('detail')}/>
  {/if}
  <div class="layout" hidden={mode!=='detail'}>
    <h2 class="title">{ticket.title}</h2>
    <section class="main-panel">
      <div class="requirements"><h3>Requirements</h3>
        <RichContent text={ticket.requirements||'No requirements added.'} rich={ticket.requirementsRich} files={ticket.files}/>
        {#if ticket.caption}<details><summary>Facebook caption</summary><p>{ticket.caption}</p></details>{/if}
      </div>
      <TicketFiles {...actionProps} {active}/>
      <Discussion {...actionProps} {active} bind:history/>
    </section>
    <aside class="nr-stack">
      <section class="nr-panel workflow nr-stack" class:returned={!!returned}>
        <div class="nr-row stage"><Stage stage={ticket.stage} label={ticket.backlog?'Backlog':stageLabel(ticket.stage)}/>
          {#if ticket.stage!=='published'}<small>Version {ticket.version}</small>{/if}
        </div>
        {#if returned}
          <div class="nr-row"><h3>Back in {stageLabel('todo')}</h3><small>{formatClock(new Date(returned.at))}</small></div>
          {#if returned.text.includes('\n')}<p class="note">{returned.text.split('\n').slice(1).join('\n')}</p>{/if}
          <small>{person(returned.personId).name} {returned.text.split('\n')[0]}</small>
        {:else if ticket.stage==='published'}
          <h3>Publication</h3>
          {#if ticket.publishedAt}<p>{formatWhen(new Date(ticket.publishedAt),new Date())}</p>{/if}
          <p>{ticket.channels.map(c=>c[0].toUpperCase()+c.slice(1)).join(', ')}</p>
          {#if ticket.websiteUrl}<a class="external" href={ticket.websiteUrl} target="_blank" rel="noopener noreferrer">{ticket.websiteUrl}</a>{/if}
          {#if canPublish}<FacebookLinks {...actionProps} bind:urls/>
          {:else}{#each ticket.facebookUrls as href,i}{#if https(href)}<a class="external" {href} target="_blank" rel="noopener noreferrer">Facebook post {i+1}</a>{/if}{/each}{/if}
        {:else if reviewing||ticket.stage==='ready'}
          {#if checks.length}<strong>Checked by</strong>
            {#each checks as check}
              <div class="nr-row"><Avatar person={person(check.personId)}/>{person(check.personId).name}<small>{formatWhen(new Date(check.at),new Date())}</small></div>
            {/each}
          {:else}<p class="nr-muted">No checks on version {ticket.version}</p>{/if}
        {/if}
        {#if ticket.stage!=='published'}
          <div class="nr-row stage-actions">
            {#if reviewing&&active&&ticket.reviewerIds.includes(data.me.id)}
              <button class="nr-button" disabled={busy} onclick={()=>run(()=>mutate('checkTicket',{id:ticket.id,checked:!checked,version:ticket.version}))}><Icon name="check" size={16}/>{checked?'Undo check':'Checked'}</button>
            {/if}
            {#if ticket.backlog}
              {#if canEdit}<button class="nr-button primary" disabled={busy} onclick={()=>run(()=>mutate('moveToBoard',{ids:[ticket.id]}))}>Move to board</button>{/if}
            {:else}
              {#if canMove('todo')}
                <button class="nr-button" disabled={busy} onclick={()=>returning=!returning} aria-expanded={returning}>Return to {stageLabel('todo')}</button>
              {/if}
              {#if canMove('review')}
                <button class="nr-button" class:primary={ticket.stage==='todo'} disabled={busy} onclick={()=>move('review')}>{stageLabel('review')==='For review'?'Send for review':'Move to '+stageLabel('review')}</button>
              {/if}
              {#if canMove('ready')&&reviewing}
                <button class="nr-button primary" disabled={busy} onclick={()=>move('ready')}>{stageLabel('ready')}</button>
              {/if}
              {#if canPublish&&ticket.stage==='ready'}
                <button class="nr-button primary" disabled={busy} onclick={()=>changeMode('publish')}>Publish</button>
              {/if}
            {/if}
          </div>
          {#if returning}
            <label>Note for assignees (optional)<textarea class="nr-field" rows="3" bind:value={note} maxlength="5000" disabled={busy} oninput={e=>mark('note',!!e.currentTarget.value)}></textarea></label>
            <button class="nr-button primary" disabled={busy} onclick={()=>move('todo')}>Move back to {stageLabel('todo')}</button>
          {/if}
        {/if}
      </section>
      <section class="nr-panel team">
        <div class="nr-row heading"><h2>Assignment</h2>{#if canEdit}<button disabled={busy} onclick={()=>changeMode('edit')}>Edit</button>{/if}</div>
        <div class="assignment">
          {#snippet members(ids:number[])}
            {#each ids as personId (personId)}
              {@const member=person(personId)}
              <div class="nr-row"><Avatar person={member}/>{member.name}{#if member.position}<span class="position">{member.position}</span>{/if}</div>
            {/each}
          {/snippet}
          {#if projectEvent}<small>Event</small><EventBadge event={projectEvent}/>{/if}
          {#each fields as field (field.id)}
            {@const value=fieldText(field,ticket,data.people)}
            {#if field.kind==='people'}
              {@const ids=assigneeIds(fieldAssignees(field,ticket))}
              {#if ids.length}<small>{field.name}</small>{@render members(ids)}{/if}
            {:else if value}
              <small>{field.name}</small>
              {#if field.kind==='rich'}<RichContent text={value} rich={String(ticket.values?.[field.id]??'')}/>
              {:else if field.kind==='link' && https(value)}<a class="external" href={value} target="_blank" rel="noopener noreferrer">{value}</a>
              {:else if field.kind==='date'}<div class="nr-row when"><Icon name="calendar-days"/>{value}</div>
              {:else}<p>{value}</p>{/if}
            {/if}
          {/each}
          {#if !ticket.eventDate&&ticket.postAt}
            <small>Posting time</small>
            <div class="nr-row when"><Icon name="calendar-clock"/>{date.format(new Date(ticket.postAt))} at {formatClock(new Date(ticket.postAt))}</div>
          {/if}
          {#if otherAssignees.length}<small>Other assignees</small>{@render members(otherAssignees)}{/if}
          {#if !ticket.assignees.length}<p class="nr-muted">Unassigned</p>{/if}
        </div>
        <div class="nr-row heading reviewers"><h2>Reviewers</h2>
          {#if canEdit}<button disabled={busy} onclick={()=>changeMode('edit')}><Icon name="user-round-plus" size={16}/>Add reviewer</button>{/if}
        </div>
        <details class="board"><summary><Icon name="users"/>Current Editorial Board<Icon name="chevron-right" size={16}/></summary>
          {#each reviewers.filter(p=>p.roleId===3) as member}
            <div class="nr-row"><Avatar person={member}/>{member.name}</div>
          {:else}<p class="nr-muted">No current board members.</p>{/each}
        </details>
        {#each reviewers.filter(p=>p.roleId!==3) as member}
          <div class="nr-row extra"><Avatar person={member}/>{member.name}</div>
        {/each}
      </section>
    </aside>
  </div>
</TicketDialog>
<style>
  .identity{display:flex;align-items:center;gap:10px;min-width:0;flex:1;font-size:14px;color:var(--nr-muted)}
  .type{display:grid;place-items:center;color:var(--nr-dark);flex:none}
  .key{font-weight:600;white-space:nowrap}
  .kind{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;border-left:1px solid var(--nr-border);padding-left:10px}
  .copy,.heading button{font-size:14px;font-weight:500;min-height:36px;gap:6px}
  .layout:not([hidden]){display:grid;grid-template-columns:minmax(0,1fr) minmax(304px,34%);grid-template-rows:auto 1fr;column-gap:clamp(32px,4vw,72px);row-gap:24px;align-items:start;overflow-wrap:anywhere;color:var(--nr-dark)}
  .title{font-size:clamp(22px,1.85vw,30px);line-height:1.25;margin-top:8px;letter-spacing:-.025em}
  .main-panel{min-width:0}
  .requirements{display:grid;gap:10px;min-width:0}
  .requirements h3{font-size:16px}
  .requirements p,.note{white-space:pre-wrap;line-height:1.55}
  .requirements summary{cursor:pointer;font-weight:500;margin-block:6px}
  aside{grid-column:2;grid-row:1/3;gap:20px}
  .workflow{padding:16px;gap:12px;background:var(--nr-pale);border:1px solid transparent}
  .workflow.returned{background:var(--nr-returned-bg);border-color:var(--nr-returned-border)}
  .workflow h3{font-size:16px;line-height:22px}
  .workflow small,.position,.assignment small{font-size:13px;color:var(--nr-muted)}
  .nr-row small,.position,.heading button{margin-left:auto}
  .position{max-width:45%;text-align:right}
  .stage-actions:empty{display:none}
  .stage-actions{justify-content:flex-start}
  .returned .stage-actions{border-top:1px solid var(--nr-returned-rule);padding-top:12px}
  .heading{min-height:52px;padding:10px 20px 6px}
  .heading h2{font-size:16px;line-height:22px}
  .heading.reviewers{border-top:1px solid var(--nr-line);margin-top:12px}
  .assignment,.board,.extra{padding:4px 20px}
  .assignment .nr-row,.board .nr-row{min-height:40px}
  .assignment small{display:block;margin-block:4px;font-weight:500}
  .assignment small:not(:first-child){margin-top:16px}
  .assignment div,.board summary{font-weight:500}
  .assignment .when{min-height:26px}
  .team{padding-bottom:14px;border-color:var(--nr-border)}
  .board summary{display:flex;align-items:center;gap:10px;cursor:pointer;min-height:32px}
  .board summary :global(svg:last-child){margin-left:auto}
  .board[open] summary :global(svg:last-child){transform:rotate(90deg)}
  .external{text-decoration:underline}
  .feedback{position:sticky;top:0;z-index:1;background:var(--nr-surface);padding:8px 12px;box-shadow:0 2px 8px #0001;margin-bottom:10px;overflow-wrap:anywhere}
  @media(max-width:1150px){.layout:not([hidden]){grid-template-columns:minmax(0,1fr) 290px;column-gap:24px}.heading,.assignment,.board,.extra{padding-inline:14px}}
  @media(max-width:980px){.layout:not([hidden]){grid-template-columns:minmax(0,1fr);row-gap:20px}aside{grid-column:1;grid-row:2;gap:16px}.title{margin-top:0}.copy span{display:none}}
  @media(max-width:767px){.identity{gap:6px}.kind{padding-left:6px}.heading,.assignment,.board,.workflow{padding-inline:12px}.heading button{min-height:40px}}
</style>
