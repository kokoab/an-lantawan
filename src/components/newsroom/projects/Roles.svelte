<script lang="ts">
import { untrack } from 'svelte';
import type { Permission, Role, WorkspaceProps } from '../../../core/newsroom';
import { confirmDiscard } from '../discard';
import Icon from '../Icon.svelte';
import Select from '../Select.svelte';
import { failure } from '../tickets/editorial';

let { data, mutate, setDirty, dirty = $bindable() }: WorkspaceProps & { dirty: boolean } = $props();
const groups: { name: string; items: [Permission, string, string][] }[] = [
  {
    name: 'Projects and tickets',
    items: [
      ['projects', 'Manage projects', 'Create projects and change their workflows.'],
      ['tickets', 'Create and assign tickets', 'Choose staffers and set posting times.'],
      [
        'plan',
        'Manage posting plans',
        'Write plans and prepare ticket tables. Creating tickets also needs ticket access.',
      ],
      [
        'workflow',
        'Review and mark ready',
        'Return work to the team or move it to the publishing queue.',
      ],
      [
        'publish',
        'Record publication',
        'Record channels and links. Publishing on the website also requires story access.',
      ],
    ],
  },
  {
    name: 'Publishing and media',
    items: [
      [
        'stories',
        'Manage stories',
        'Write and edit articles. Publishing also requires publication access.',
      ],
      ['media', 'Manage the media library', 'Upload approved photos and PDFs for the website.'],
      [
        'print',
        'Manage print issues',
        'Manage print editions. Uploading PDFs also requires media access.',
      ],
      ['sportsfest', 'Manage Sportsfest', 'Edit events, results and tribus.'],
    ],
  },
  {
    name: 'Sumat and private submissions',
    items: [['sumat', 'Read and manage Sumat', 'Read private submissions and change prompts.']],
  },
  {
    name: 'People and settings',
    items: [
      [
        'website',
        'Manage the website',
        'Change the homepage, menus, staff, sections and site settings.',
      ],
      ['roles', 'Manage people and roles', 'Reserved for Super admins.'],
    ],
  },
];
const descriptions: Record<number, string> = {
  1: 'Protected',
  2: 'Full newsroom access',
  3: 'Reviews and publishing',
  4: 'Assigned work and files',
};
let id = $state<number | undefined>(
  untrack(() => data.roles.find((r) => !r.protected)?.id ?? data.roles[0]?.id),
);
const role = $derived(data.roles.find((r) => r.id === id));
let name = $state(untrack(() => role?.name ?? ''));
let permissions = $state<Permission[]>(untrack(() => [...(role?.permissions ?? [])]));
let busy = $state(false);
let error = $state('');
let status = $state('');
let renaming = $state(false);
const members = $derived.by(() => {
  const map = new Map<number, string[]>();
  for (const person of data.people) {
    if (!person.roleId) continue;
    const names = map.get(person.roleId) ?? [];
    names.push(person.name);
    map.set(person.roleId, names);
  }
  return map;
});
const affected = $derived(id ? (members.get(id) ?? []) : []);
function changed(value = true) {
  dirty = value;
  setDirty(value);
  status = error = '';
}
async function select(item?: Role, copy = false) {
  if (busy || (dirty && !(await confirmDiscard()))) return;
  id = copy ? undefined : item?.id;
  name = copy && item ? `Copy of ${item.name}` : (item?.name ?? '');
  permissions = (item?.permissions ?? []).filter((p) => !copy || p !== 'roles');
  renaming = !id;
  changed(!id);
}
export function create() {
  select();
}
function toggle(permission: Permission) {
  if (role?.protected || permission === 'roles') return;
  permissions = permissions.includes(permission)
    ? permissions.filter((p) => p !== permission)
    : [...permissions, permission];
  changed();
}
async function save(event: SubmitEvent) {
  event.preventDefault();
  if (busy || role?.protected || !name.trim()) return;
  if (
    affected.length &&
    !(await confirmDiscard({
      title: 'Update access?',
      message: 'These changes will apply to ' + affected.length + ' people.',
      confirm: 'Update access',
      cancel: 'Cancel',
      destructive: false,
    }))
  )
    return;
  busy = true;
  error = '';
  try {
    const result = await mutate('saveRole', {
      id,
      name: name.trim(),
      permissions: permissions.filter((p) => p !== 'roles'),
    });
    id = result.id ?? id;
    renaming = false;
    changed(false);
    status = 'Role saved.';
  } catch (reason) {
    error = failure(reason);
  } finally {
    busy = false;
  }
}
</script>
<div class="layout">
  <aside>
    <div class="role-picker"><Select label="Choose role" hideLabel options={data.roles.map(r=>({value:r.id,label:r.name}))} value={id??0} placeholder="New role" onchange={next=>select(data.roles.find(r=>r.id===next))}/></div>
    {#each data.roles as option}
      <button class="role" aria-pressed={option.id===id} onclick={()=>select(option)}>
        <span><strong>{option.name}</strong><small>{descriptions[option.id]??(option.permissions.length+' permissions')}</small></span>
        {#if option.protected}<Icon name="lock-keyhole" size={15}/>{/if}{members.get(option.id)?.length??0}
      </button>
    {/each}
    <div class="explanation"><strong>Roles and positions</strong><p>A role controls what someone can do here. Their newsroom position describes their work. Edit public credits in Staff.</p></div>
  </aside>
  <form onsubmit={save}>
    <header class="nr-row">
      <div>
        {#if renaming}<label>Role name<input class="nr-field" required maxlength="80" bind:value={name} oninput={()=>changed()} disabled={busy}/></label>
        {:else}<h2>{role?.name}{#if !role?.protected}<button type="button" class="nr-icon-button" aria-label="Rename role" title="Rename role" onclick={()=>renaming=true}><Icon name="pencil" size={15}/></button>{/if}</h2>{/if}
        {#if affected.length}
          <details class="affected"><summary>{affected.length} {affected.length===1?'person':'people'} with this role</summary><p>{affected.join(', ')}</p></details>
        {:else}<small>No people with this role</small>{/if}
      </div>
      {#if role}<button class="nr-button" type="button" disabled={busy} onclick={()=>select(role,true)}>Duplicate role</button>{/if}
      {#if dirty}<button type="button" class="nr-button quiet" disabled={busy} onclick={()=>select(role??data.roles[0])}>Cancel</button>{/if}
      <button class="nr-button primary" disabled={busy||!dirty||!name.trim()||role?.protected}>{busy?'Saving…':id?'Save changes':'Create role'}</button>
      {#if error}<p role="alert" class="nr-error">{error}</p>{/if}
      {#if status}<small role="status">{status}</small>{/if}
    </header>
    {#each groups as group,i}
      <details open={!i}>
        <summary>{group.name}<Icon name="chevron-down" size={16}/></summary>
        {#if !i}<div class="permission"><span>View all projects<small>Browse the publication’s boards and plans.</small></span><small>On</small><button role="switch" aria-label="View all projects" aria-checked="true" type="button" disabled></button></div>{/if}
        {#each group.items as [permission,title,description]}
          {@const on=permissions.includes(permission)}
          <div class="permission">
            <span>{title}<small>{description}</small></span><small>{on?'On':'Off'}</small>
            <button type="button" role="switch" aria-label={title} aria-checked={on} disabled={busy||role?.protected||permission==='roles'} onclick={()=>toggle(permission)}></button>
          </div>
        {/each}
      </details>
    {/each}
  </form>
</div>
<style>
  .layout{display:grid;grid-template-columns:minmax(230px,28%) minmax(0,1fr);align-items:start;gap:20px}
  aside,form{border:1px solid var(--grey-300);background:var(--nr-surface);overflow-wrap:anywhere}
  .role-picker{display:none}
  .role,.permission,summary{display:flex;align-items:center;text-align:left;gap:10px;padding:12px 16px;width:100%;min-height:80px;border-bottom:1px solid var(--grey-300)}
  .role{color:var(--grey-600);font-weight:500}
  .role:hover{background:var(--nr-pale)}
  .role[aria-pressed=true]{background:var(--ink);color:var(--white)}
  .role[aria-pressed=true] strong,.role[aria-pressed=true] small{color:var(--white)}
  .role:focus-visible,summary:focus-visible{outline-offset:-3px}
  .role span,.permission span,header div{margin-right:auto}
  .role strong,.explanation strong{font-size:15px;color:var(--ink);font-weight:600}
  small,.affected{display:block;font-size:13px;color:var(--nr-muted);font-weight:400;line-height:18px}
  strong+small,.affected{margin-top:4px}
  .explanation{padding:16px 18px;background:var(--grey-100);font-size:14px}
  .explanation p,.affected p{margin-top:8px;color:var(--grey-600)}
  header{min-height:82px;padding:16px 22px;gap:10px}
  header div{min-width:0}
  header p{width:100%}
  .primary:disabled{background:var(--grey-100);color:var(--ink)}
  summary{cursor:pointer;justify-content:space-between;min-height:48px;background:var(--grey-100);font-size:14px;font-weight:600;padding-inline:22px}
  details[open]>summary :global(svg){transform:rotate(180deg)}
  .affected summary{display:list-item;padding:0;min-height:0;border:none;background:none;font-weight:400;font-size:13px}
  .permission{min-height:66px;padding:12px 22px;font-weight:500}
  .permission>small{margin:0}
  [role=switch]{position:relative;flex:none;width:42px;height:24px;border:1px solid var(--ink)}
  [role=switch]::before{content:'';position:absolute;left:4px;width:16px;height:16px;background:var(--ink);transition:transform var(--t-hover) var(--settle)}
  [aria-checked=true]{background:var(--ink)}
  [aria-checked=true]::before{transform:translateX(16px);background:var(--fixed-white)}
  @media(max-width:1080px){
    .layout{grid-template-columns:minmax(0,1fr);gap:12px}
    aside{border:0;background:none}
    .role,.explanation{display:none}.role-picker{display:block}
    header,.permission,summary{padding-inline:14px}
  }
</style>
