<script lang="ts">
import type { Person, WorkspaceProps } from '../../../core/newsroom';
import Avatar from '../Avatar.svelte';
import { confirmDiscard } from '../discard';
import Icon from '../Icon.svelte';
import Select from '../Select.svelte';
import { slidingUnderline } from '../slidingUnderline';
import Drawer from '../tickets/Drawer.svelte';
import { failure } from '../tickets/editorial';
import Roles from './Roles.svelte';

let props: WorkspaceProps = $props();
let tab = $state('Staff');
let roles = $state<Roles>();
let dirty = $state(false);
let busy = $state(false);
let query = $state('');
let editing = $state<Person>();
let action = $state<'assignRole' | 'assignDepartment' | 'invitePerson'>();
let name = $state('');
let email = $state('');
let department = $state('');
let position = $state('');
let customPosition = $state(false);
const positions = $derived([
  ...new Set([
    'News writer',
    'Features writer',
    'Sports writer',
    'Opinion writer',
    'Photojournalist',
    'Layout artist',
    'Graphic artist',
    'Illustrator',
    'Videographer',
    'Copy editor',
    'Section editor',
    'Managing editor',
    'Editor in chief',
    ...props.data.people.map((p) => p.position ?? '').filter(Boolean),
  ]),
]);
let roleId = $state(4);
let status = $state('');
let error = $state('');
const departments = $derived(
  [...new Set(props.data.people.map((p) => p.department).filter(Boolean))].sort(),
);
const visible = $derived(
  props.data.people.filter((p) =>
    [p.name, p.department, p.position].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  ),
);
const groups = $derived.by(() => {
  const groups = new Map<string, Person[]>();
  for (const p of visible) {
    const key = tab === 'Departments' ? p.department || 'No department' : 'Staff';
    const rows = groups.get(key) ?? [];
    rows.push(p);
    groups.set(key, rows);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b));
});
function changed(value = true) {
  props.setDirty(value);
  dirty = value;
  error = status = '';
}
async function leave() {
  if (busy || (dirty && !(await confirmDiscard()))) return false;
  changed(false);
  action = undefined;
  return true;
}
function start(next: typeof action, person?: Person) {
  action = next;
  editing = person;
  name = email = '';
  department = person?.department ?? '';
  position = person?.position ?? '';
  customPosition = false;
  roleId = person?.roleId ?? 4;
  changed(false);
}
async function save(event: SubmitEvent) {
  event.preventDefault();
  if (!action || busy) return;
  if (
    action !== 'assignDepartment' &&
    roleId === 1 &&
    !(await confirmDiscard({
      title: 'Grant Super admin access?',
      message: 'This includes private submissions and full control over roles.',
      confirm: 'Grant access',
      cancel: 'Cancel',
      destructive: false,
    }))
  )
    return;
  busy = true;
  error = '';
  const personId = editing?.id;
  try {
    await props.mutate(
      action,
      action === 'invitePerson'
        ? { name, email, roleId, department, position }
        : action === 'assignRole'
          ? { personId, roleId }
          : { personId, department, position },
    );
    changed(false);
    status = action === 'invitePerson' ? 'Sign-in access granted.' : 'Staff details saved.';
    action = undefined;
  } catch (reason) {
    error = failure(reason);
  } finally {
    busy = false;
  }
}
</script>
<section class="nr-stack">
  <p class="nr-row nr-muted">Workspace <Icon name="chevron-right" size={14}/> People</p>
  <header class="nr-row">
    <h1>People</h1>
    {#if tab==='Roles and permissions'}<button class="nr-button primary" onclick={()=>roles?.create()}>Create role</button>
    {:else}<button class="nr-button primary" onclick={()=>start('invitePerson')}>Add staff member</button>{/if}
  </header>
  {#if props.data.me.roleId===1}
    <a class="nr-button requests" href="/admin/requests">Review access requests <Icon name="chevron-right" size={14}/></a>
  {/if}
  <nav use:slidingUnderline aria-label="People">
    {#each ['Staff','Departments','Roles and permissions'] as value}
      <button aria-current={tab===value?'page':undefined} onclick={async()=>{if(tab!==value&&await leave()){tab=value;query=''}}}>{value}</button>
    {/each}
  </nav>
  {#if tab==='Roles and permissions'}
    <Roles {...props} bind:dirty bind:this={roles}/>
  {:else}
    <input class="nr-field" type="search" placeholder="Search by name, position or department" aria-label="Search staff" bind:value={query}/>
    {#if status}<p role="status">{status}</p>{/if}
    {#each groups as [title,members]}
      <div class="nr-panel">
        <h2>{title} <small>{members.length}</small></h2>
        {#each members as person}
          <div class="person">
            <Avatar {person} size={32}/>
            <strong>{person.name}{person.id===props.data.me.id?' (you)':''}</strong>
            <button class="nr-button quiet" onclick={()=>start('assignDepartment',person)}>{[person.position, person.department].filter(Boolean).join(' · ')||'Add staff details'}<Icon name="pencil" size={14}/></button>
            <button class="nr-button" disabled={person.id===props.data.me.id} title={person.id===props.data.me.id?'Ask another Super admin to change your role.':'Change role'} onclick={()=>start('assignRole',person)}>
              {props.data.roles.find(r=>r.id===person.roleId)?.name??'Assign role'}<Icon name={person.id===props.data.me.id?'lock-keyhole':'chevron-down'} size={14}/>
            </button>
          </div>
        {/each}
      </div>
    {:else}<p class="nr-muted">No staff members match your search.</p>{/each}
  {/if}
</section>
{#if action}
  <Drawer label={action==='invitePerson'?'Add staff member':action==='assignRole'?'Change role':'Edit staff details'} onclose={leave}>
    <form class="nr-stack" id="staff-access" onsubmit={save} oninput={()=>changed()}>
      {#if editing}<div class="nr-row"><Avatar person={editing}/><strong>{editing.name}</strong></div>
      {:else}
        <label>Full name<input class="nr-field" required maxlength="80" bind:value={name} disabled={busy}/></label>
        <label>Google email address<input class="nr-field" type="email" required maxlength="254" bind:value={email} disabled={busy}/></label>
        <p class="nr-muted">This grants sign-in access. No invitation email will be sent.</p>
      {/if}
      {#if action!=='assignRole'}
        {#if customPosition}
          <label>Position<input class="nr-field" maxlength="80" bind:value={position} disabled={busy} placeholder="Enter a staff position"/></label>
          <button type="button" class="nr-button quiet" onclick={()=>{customPosition=false;position='';changed()}}>Choose from list</button>
        {:else}
          <Select label="Position" options={[{value:'',label:'No position'},...positions,{value:'__new',label:'Add another position…'}]} value={position} disabled={busy} onchange={v=>{customPosition=v==='__new';position=customPosition?'':v;changed()}}/>
        {/if}
        <label>Department<input list="staff-departments" class="nr-field" maxlength="80" bind:value={department} disabled={busy}/></label>
        <datalist id="staff-departments">{#each departments as value}<option value={value}></option>{/each}</datalist>
        <p class="nr-muted">Position and department describe the work. The access role controls permissions.</p>
      {/if}
      {#if action!=='assignDepartment'}
        <Select label="Access role" options={props.data.roles.map(r=>({value:r.id,label:r.name}))} bind:value={roleId} disabled={busy} onchange={()=>changed()}/>
      {/if}
      {#if error}<p class="nr-error" role="alert">{error}</p>{/if}
    </form>
    {#snippet footer()}
      <button class="nr-button" disabled={busy} onclick={leave}>Cancel</button>
      <button class="nr-button primary" form="staff-access" disabled={busy||!dirty}>{busy?'Saving…':action==='invitePerson'?'Grant access':'Save changes'}</button>
    {/snippet}
  </Drawer>
{/if}
<style>
  .requests{align-self:flex-start;justify-self:start}
  p{font-size:14px}
  header{justify-content:space-between;min-height:44px}
  nav{display:flex;gap:24px;border-bottom:1px solid var(--grey-300);overflow:auto}
  nav button{min-height:44px;white-space:nowrap;color:var(--grey-600);font-weight:600}
  nav button:focus-visible{outline-offset:-2px}
  [aria-current]{color:var(--ink);}
  h2{padding:16px}
  small{font-size:14px;color:var(--nr-muted)}
  .person{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;gap:12px;align-items:center;border-top:1px solid var(--nr-line);padding:12px 16px;overflow-wrap:anywhere}
  .person button{max-width:260px}
  label .nr-field{margin-top:6px}
  @media(max-width:980px){.person{grid-template-columns:auto 1fr;gap:8px}.person button{grid-column:1/-1;justify-self:start}.person .quiet{padding-left:0}nav{gap:16px;font-size:14px}}
</style>
