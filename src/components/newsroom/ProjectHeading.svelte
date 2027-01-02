<script lang="ts">
import {
  type Project,
  type ProjectView,
  projectViews,
  type WorkspaceProps,
} from '../../core/newsroom';
import type { NavigationProject } from '../../core/newsroom-navigation';
import Avatar from './Avatar.svelte';
import Icon from './Icon.svelte';
import ProjectLogo from './ProjectLogo.svelte';
import { slidingUnderline } from './slidingUnderline';

let {
  project,
  data,
  view,
  navigate,
}: Pick<WorkspaceProps, 'view' | 'navigate'> & {
  project: NavigationProject | Project;
  data: Pick<WorkspaceProps['data'], 'permissions'> & {
    people?: WorkspaceProps['data']['people'];
    projects: NavigationProject[];
  };
} = $props();
const tabLabel = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
const icons = [
  'layout-dashboard',
  'file-pen-line',
  'columns-3',
  'calendar-days',
  'list',
  'folder',
  'settings',
];
const tabs = $derived(
  projectViews.filter((name) => name !== 'settings' || data.permissions.includes('projects')),
);
const members = $derived(
  data.people?.filter(
    (person) => 'memberIds' in project && project.memberIds.includes(person.id),
  ) ?? [],
);
let menu: HTMLDialogElement;
let picker = $state<'members' | 'projects' | 'views'>('members');
function show(name: typeof picker) {
  picker = name;
  menu.showModal();
}
function change(target: ProjectView, id = project.id) {
  menu.close();
  navigate(target, id);
}
function arrows(event: KeyboardEvent) {
  const current = tabs.indexOf(view as ProjectView);
  const position = (
    {
      ArrowLeft: (current - 1 + tabs.length) % tabs.length,
      ArrowRight: (current + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    } as Record<string, number>
  )[event.key];
  if (position === undefined) return;
  event.preventDefault();
  (event.currentTarget as HTMLElement).parentElement?.querySelectorAll('button')[position]?.focus();
  navigate(tabs[position], project.id);
}
</script>

<div class="desktop">
  <div class="identity">
    <ProjectLogo {project} size={46}/>
    <div class="name">
      <div class="year"><button onclick={()=>navigate('projects')}>Projects</button><Icon name="chevron-right"/>{project.year}</div>
      <h1>{project.name}</h1>
    </div>
    <div class="team">{#each members.slice(0,4) as person}<span><Avatar {person} size={30}/></span>{/each}</div>
    <button class="nr-button" disabled={!data.people} onclick={()=>show('members')}><Icon name="users"/>Project members</button>
  </div>
  <nav aria-label="Project views" use:slidingUnderline>
    {#each tabs as name,i}
      <button aria-current={view===name?'page':undefined} onkeydown={arrows} onclick={()=>navigate(name,project.id)}>
        <Icon name={icons[i]}/>{tabLabel(name)}
      </button>
    {/each}
  </nav>
</div>

<div class="phone">
  <button class="switch" onclick={()=>show('projects')}><ProjectLogo {project} size={24}/><strong>{project.name}</strong><span>{project.year}</span><Icon name="chevron-down"/></button>
  <button class="nr-button" onclick={()=>show('views')}>{tabLabel(view)}<Icon name="chevron-down" /></button>
</div>

<dialog bind:this={menu} aria-label={picker==='members'?'Project members':picker==='views'?'Project views':'Projects'}>
  <div class="nr-row">
    <h2>{picker==='members'?'Project members':picker==='views'?'Project views':'Projects'}</h2>
    <button class="nr-icon-button" aria-label="Close" title="Close" onclick={()=>menu.close()}><Icon name="x"/></button>
  </div>
  {#if picker==='members'}
    {#each members as person}<div class="entry"><Avatar {person}/>{person.name}</div>{:else}<p class="nr-muted">No project members yet.</p>{/each}
  {:else if picker==='views'}
    {#each tabs as name,i}
      <button class="entry" aria-current={view===name?'page':undefined} onclick={()=>change(name)}><Icon name={icons[i]}/>{tabLabel(name)}</button>
    {/each}
    <button class="entry" onclick={()=>show('members')}><Icon name="users"/>Project members</button>
  {:else}
    {#each data.projects as p}<button class="entry" onclick={()=>change('summary',p.id)}><ProjectLogo project={p} size={24}/>{p.name} {p.year}</button>{/each}
    <button class="entry" onclick={()=>{menu.close();navigate('projects')}}>All projects</button>
  {/if}
</dialog>

<style>
  .identity, .team, .year, nav { display:flex; align-items:center; }
  .identity { height:64px; gap:14px; margin-bottom:8px; }
  .year { font-size:13px; gap:8px; color:var(--grey-600); margin-bottom:8px; }
  .year button:hover { text-decoration:underline; }
  .name { min-width:0; }
  h1,strong { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .team { margin-left:auto; }
  .team span { display:flex; margin-left:-5px; }
  nav { gap:24px; box-shadow:inset 0 -1px var(--grey-300); overflow-x:auto; margin-bottom:20px; }
  nav button { height:44px; padding:0 4px; text-transform:capitalize; color:var(--nr-muted); }
  nav button :global(svg) { color:var(--ink); }
  nav button:focus-visible { outline-offset:-2px; }
  nav button:hover { color:var(--ink); }
  nav button :global(svg) { transition:transform 160ms var(--settle); }
  nav button:hover :global(svg) { transform:translateY(-1px); }
  nav button:active :global(svg) { transform:scale(.91); }
  [aria-current] { font-weight:600; color:var(--ink); letter-spacing:-.01em; }
  .entry[aria-current] { box-shadow:inset 0 -3px var(--nr-underline); }
  .phone { display:none; }
  dialog { color:var(--ink); width:min(420px,96vw); max-height:80dvh; border:0; border-radius:12px; padding:20px; }
  dialog::backdrop { background:var(--nr-backdrop); }
  dialog .nr-row { justify-content:space-between; margin-bottom:12px; }
  .entry { display:flex; width:100%; min-height:48px; gap:12px; align-items:center; justify-content:flex-start; text-transform:capitalize; }
  button.entry:hover { background:var(--nr-pale); }
  @media (max-width:767px) {
    .desktop { display:none; }
    .phone { display:flex; align-items:center; justify-content:space-between; gap:8px; height:56px; margin:-16px -16px 16px; padding:0 16px; border-bottom:1px solid var(--grey-300); background:var(--nr-surface); }
    .switch { min-width:0; }
    .phone span { color:var(--grey-600); font-size:13px; }
    .phone .nr-button { text-transform:capitalize; }
    dialog { margin:auto 0 0; max-width:none; width:100%; padding-bottom:max(20px,env(safe-area-inset-bottom)); border-radius:12px 12px 0 0; }
  }
  @media (max-width:370px) { .phone span { display:none; } }
</style>
