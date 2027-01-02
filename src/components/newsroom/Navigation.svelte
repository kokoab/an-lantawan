<script lang="ts">
import { onMount } from 'svelte';
import type { View, WorkspaceProps } from '../../core/newsroom';
import {
  administration,
  type NavigationData,
  type NavigationProject,
  publishing,
  railKey,
} from '../../core/newsroom-navigation';
import ThemePicker from '../ThemePicker.svelte';
import ThemeToggle from '../ThemeToggle.svelte';
import Avatar from './Avatar.svelte';
import Icon from './Icon.svelte';
import ProjectLogo from './ProjectLogo.svelte';
import { slidingHighlight } from './slidingHighlight';
import { slidingUnderline } from './slidingUnderline';

let {
  data,
  view,
  project,
  path = '',
  loading = '',
  persistent = false,
  navigate = openView,
  openTicket = () => location.assign('/admin?create=1'),
}: {
  data: NavigationData;
  view?: View;
  project?: NavigationProject;
  path?: string;
  loading?: string;
  persistent?: boolean;
  navigate?: WorkspaceProps['navigate'];
  openTicket?: WorkspaceProps['openTicket'];
} = $props();
let collapsed = $state(false);
let pending = $state('');
const currentPath = $derived(loading || pending || path);
function active(href: string) {
  return currentPath === href || currentPath.startsWith(`${href}/`) ? 'page' : undefined;
}
function openView(destination: View, id?: number) {
  const url = new URL('/admin', location.origin);
  if (destination !== 'for-you') url.searchParams.set('view', destination);
  if (id) {
    url.searchParams.set('project', String(id));
    const year = data.projects.find((p) => p.id === id)?.year;
    if (year) url.searchParams.set('year', year);
  }
  pending = id ? `project-${id}` : destination;
  location.assign(url);
}
function toggle() {
  collapsed = !collapsed;
  try {
    localStorage.setItem(railKey, String(collapsed));
  } catch {
    /* Session-only preference. */
  }
}
function shortcut(event: KeyboardEvent) {
  if (event.key === 'Escape' && account.open) {
    closeMenu();
    account.querySelector('summary')?.focus();
    return;
  }
  if (
    event.key !== '/' ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    document.querySelector('dialog[open]')
  )
    return;
  if (
    event.target instanceof Element &&
    event.target.closest('input,textarea,select,[contenteditable]')
  )
    return;
  event.preventDefault();
  go('search');
}
function follow(event: MouseEvent, href: string) {
  if (persistent) {
    closeMenu();
    return;
  }
  if (
    !event.defaultPrevented &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  )
    pending = href;
}
onMount(() => {
  try {
    collapsed = localStorage.getItem(railKey) === 'true';
  } catch {
    /* Optional preference. */
  }
});
const adminLinks = $derived(
  administration.filter(([permission]) => data.permissions.includes(permission)),
);
const links = $derived(publishing.filter(([permission]) => data.permissions.includes(permission)));
const unread = $derived(data.unread);
const pinned = $derived(data.projects.filter((p) => !p.archived || p.id === project?.id));
let account: HTMLDetailsElement;
let returnTo = $state('/admin');
function rememberPath() {
  if (account.open) returnTo = location.pathname + location.search;
}

function closeMenu() {
  account.open = false;
}
function go(view: View) {
  closeMenu();
  navigate(view);
}
</script>

<svelte:window onpointerdown={(event) => { if(!account.contains(event.target as Node)) closeMenu(); }}
  onkeydown={shortcut} onpageshow={()=>pending=''} onfocus={()=>pending=''} />

<header>
  <button class="brand" aria-label="An Lantawan, For you" onclick={() => go('for-you')}><img src="/favicon.svg" alt="" width="23" height="36" />An Lantawan</button>
  <button class="search" aria-label="Search tickets and plans" title="Search tickets and plans" onclick={()=>go('search')}>
    <Icon name="search" /><span>Search tickets and plans</span><kbd>/</kbd>
  </button>
  {#if data.permissions.includes('tickets')}
    <button class="nr-button primary create" aria-label="Create ticket" title="Create ticket" onclick={()=>openTicket({projectId:project?.id})}><Icon name="plus" /><span>Create ticket</span></button>
  {/if}
  <ThemeToggle />
  <details bind:this={account} ontoggle={rememberPath}>
    <summary title="Account" aria-label="Account"><Avatar person={data.me} /><Icon name="chevron-down" /></summary>
    <div class="menu nr-panel">
      <strong>{data.me.name}</strong>
      {#if data.shared}
        {#if data.byline}<p class="byline">Editing as {data.byline}</p>{/if}
        <a href={`/admin/who?next=${encodeURIComponent(returnTo)}`}>{data.byline?'Switch editing name':'Choose editing name'}</a>
      {/if}
      <ThemePicker name="account-theme" />
      <div class="mobile">
        <button onclick={()=>go('schedule')}>Calendar</button>
        {#if data.permissions.includes('roles')}<button onclick={()=>go('people')}>People and roles</button>{/if}
        {#each links as [,name,,href]}<a {href} aria-current={active(href)} onclick={(event)=>follow(event,href)}>{name}</a>{/each}
      </div>
      <button onclick={()=>go('notifications')}>Notifications</button>
      {#if data.me.roleId===1}<a href="/admin/connections" aria-current={active('/admin/connections')}>Connections</a>{/if}
      {#each adminLinks as [,name,,href]}<a {href} aria-current={active(href)} onclick={(event)=>follow(event,href)}>{name}</a>{/each}
      <a href={import.meta.env.SITE ?? "/"} target="_blank" rel="noopener">View the site</a>
      <form method="post" action="/auth/signout"><button type="submit">Sign out</button></form>
    </div>
  </details>
</header>

{#snippet item(target:View,label:string,icon:string)}
  <button aria-current={!currentPath && view===target ? 'page':undefined} title={label} aria-label={label} onclick={()=>navigate(target)}>
    <Icon name={icon}/><span>{label}</span>{#if target==='inbox' && unread}<b>{unread}</b>{/if}
  </button>
{/snippet}
<nav class="nr-highlight-strip" aria-label="Newsroom" class:collapsed use:slidingHighlight>
  {@render item('for-you','For you','house')}
  {@render item('inbox','Inbox','inbox')}
  {@render item('schedule','Calendar','calendar-days')}
  <h2>Projects</h2>
  {#each pinned as p (p.id)}
    <button aria-current={!currentPath && project?.id===p.id ? 'page':undefined} title={p.name + ' ' + p.year} aria-label={p.name + ' ' + p.year} onclick={()=>navigate('summary',p.id)}>
      <ProjectLogo project={p}/><span>{p.name}</span>
    </button>
  {/each}
  {@render item('projects','All projects','folders')}
  {#if links.length}
    <h2>Publishing</h2>
    {#each links as [,name,icon,href]}<a {href} aria-current={active(href)} onclick={(event)=>follow(event,href)} title={name} aria-label={name}><Icon name={icon}/><span>{name}</span></a>{/each}
  {/if}
  <h2>Workspace</h2>
  {#if data.permissions.includes('roles')}{@render item('people','People and roles','users')}{/if}
  {@render item('notifications','Notifications','bell')}
  <button class="rail" title={collapsed?'Expand sidebar':'Collapse sidebar'} aria-label={collapsed?'Expand sidebar':'Collapse sidebar'} onclick={toggle}>
    <Icon name={collapsed?'panel-left-open':'panel-left-close'}/><span>Collapse sidebar</span>
  </button>
</nav>

<footer aria-label="Workspace navigation" use:slidingUnderline>
  {@render item('for-you','For you','house')}
  <button aria-current={(pending ? pending==='projects' : project || view==='projects') ? 'page':undefined} onclick={()=>navigate('projects')}><Icon name="folders"/>Projects</button>
  {@render item('inbox','Inbox','inbox')}
</footer>

<style>
  header { display:flex; align-items:center; padding:0 24px; gap:16px; background:var(--nr-surface); border-bottom:1px solid var(--grey-300); grid-column:1/-1; z-index:3; }
  .brand { gap:10px; width:216px; justify-content:flex-start; font-size:23px; letter-spacing:-.03em; font-weight:600; white-space:nowrap; }
  .search { gap:10px; margin-right:auto; height:36px; width:min(480px,40%); background:var(--grey-50); border:1px solid var(--nr-border); padding:0 12px; border-radius:6px; color:var(--grey-600); font-weight:500; font-size:14px; }
  .search :global(svg), nav :global(svg) { color:var(--ink); }
  kbd { display:grid; place-items:center; margin-left:auto; width:22px; height:22px; background:var(--nr-surface); border:1px solid var(--grey-300); font:600 13px var(--font); }
  details { position:relative; }
  summary { display:flex; align-items:center; gap:16px; cursor:pointer; min-height:40px; }
  summary::-webkit-details-marker { display:none; }
  .menu { position:absolute; top:100%; right:0; width:228px; padding:8px; box-shadow:0 8px 28px #19212b1f; max-height:75dvh; overflow:auto; }
  .menu .byline { font-size:13px; color:var(--nr-muted); padding:0 12px; }
  .menu strong { display:block; padding:8px 12px; overflow-wrap:anywhere; }
  .menu :is(button,a),nav :is(button,a) { display:flex; align-items:center; gap:12px; justify-content:flex-start; text-align:left; width:100%; min-height:40px; padding:0 12px; border-radius:6px; color:var(--nr-nav-text); }
  nav { display:flex; flex-direction:column; gap:4px; padding:16px 12px; overflow-y:auto; overflow-x:hidden; background:var(--nr-sidebar); box-shadow:inset -1px 0 var(--grey-300); }
  nav :is(button,a) > span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  nav h2 { display:flex; align-items:center; min-height:48px; padding:16px 12px 0; font-size:13px; line-height:16px; color:var(--grey-600); letter-spacing:0; }
  nav b { font-size:13px; margin-left:auto; font-weight:600; }
  .menu :is(button,a):hover, nav :is(button,a):hover:not([aria-current]), .search:hover { background:var(--nr-hover); }
  .menu [aria-current],nav:not(:has(> :global(.nr-sliding-highlight))) [aria-current] {background:var(--nr-selection)}
  .menu [aria-current],nav [aria-current],nav [aria-current]:hover { color:var(--ink); font-weight:600; letter-spacing:-.01em; }
  nav .rail { margin-top:auto; position:sticky; bottom:0; background:var(--nr-sidebar); box-shadow:0 16px var(--nr-sidebar); }
  .collapsed :is(button,a) { justify-content:center; padding:0; }
  .collapsed :is(button,a) > :is(span,b) { display:none; }
  .collapsed h2 { font-size:0; padding:0; min-height:12px; }
  footer,.mobile { display:none; }
  footer { grid-row:3; }
  @media (min-width: 768px) and (max-width: 900px) {
    .brand { width: auto; }
    .search { width: auto; flex: 1; }
    .create { white-space: nowrap; }
  }
  @media (max-width: 767px) {
    header { gap:4px; padding:0 16px; }
    .brand { margin-right:auto; width:auto; font-size:21px; }
    .search { width:44px; height:44px; margin:0; color:var(--ink); background:transparent; border:none; }
    .create { width:40px; min-width:40px; padding:0; height:40px; margin-inline:2px; }
    .search span,kbd,.create span,summary > :global(svg),nav { display:none; }
    summary { min-width:36px; justify-content:center; }
    .mobile { display:block; }
    footer { display:grid; grid-template-columns:repeat(3,1fr); background:var(--nr-surface); border-top:1px solid var(--grey-300); padding-bottom:max(12px,env(safe-area-inset-bottom)); }
    footer button { flex-direction:column; gap:4px; font-size:13px; height:60px; position:relative; }
    footer { --underline-color:var(--ink); }
    footer :global(.nr-sliding-indicator){top:0;bottom:auto}
    footer [aria-current] { font-weight:600; }
    footer b { position:absolute; top:6px; left:calc(50% + 12px); }
  }
  @media (max-width: 389px) { header { padding:0 8px;gap:0; } .brand { font-size:18px; gap:5px; } }
</style>
