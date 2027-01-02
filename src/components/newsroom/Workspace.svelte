<script lang="ts">
import { onMount, tick, untrack } from 'svelte';
import {
  projectViews,
  type TicketTarget,
  type View,
  views,
  type WorkspaceData,
  type WorkspaceProps,
} from '../../core/newsroom';
import type { NavigationData } from '../../core/newsroom-navigation';
import { attachAdmin } from '../../scripts/admin';
import { loadWorkspace, saveWorkspace } from './api';
import { confirmDiscard } from './discard';
import Navigation from './Navigation.svelte';
import ProjectHeading from './ProjectHeading.svelte';
import Personal from './personal/Personal.svelte';
import Planning from './planning/Planning.svelte';
import BoardLoading from './projects/BoardLoading.svelte';
import Projects from './projects/Projects.svelte';
import { activeTool, fetchTool, isTool, replaceWebsiteContent, toolPath } from './publishing';
import Ticket from './tickets/Ticket.svelte';

let { initial, initialPath = '' }: { initial: NavigationData; initialPath?: string } = $props();
let page = $state(untrack(() => initialPath));
let tools: HTMLElement;
let behavior: ReturnType<typeof attachAdmin> | undefined;
let transition: AbortController | undefined;
let loading = $state('');
let navigationError = $state('');
let index = 0;
let restoring = false;
let lastUrl = '';
let data = $state.raw<WorkspaceData>();
let error = $state('');
let view = $state<View>('for-you');
let projectId = $state<number>();
let target = $state<TicketTarget>();
let dirty = $state(false);
let ticketDirty = $state(false);
let main = $state.raw<HTMLElement>();
let request: AbortController | undefined;
const project = $derived(data?.projects.find((p) => p.id === projectId));
const navigation = $derived<NavigationData>(
  data
    ? {
        ...initial,
        me: data.me,
        projects: data.projects,
        permissions: data.permissions,
        unread: data.notifications.filter((item) => !item.read).length,
      }
    : initial,
);
const heading = $derived(project ?? navigation.projects.find((p) => p.id === projectId));
const feature = $derived<WorkspaceProps | undefined>(
  data && {
    data,
    view,
    project,
    navigate,
    openTicket,
    refresh,
    mutate,
    setDirty: (value) => (dirty = value),
  },
);

function beforeUnload(event: BeforeUnloadEvent) {
  if (dirty || ticketDirty) {
    event.preventDefault();
    event.returnValue = true;
  }
}
function route() {
  const url = new URL(location.href);
  const requested = views.find((name) => name === url.searchParams.get('view')) ?? 'for-you';
  const id = Number(url.searchParams.get('project'));
  const selected = navigation.projects.find((p) => p.id === id);
  projectId = projectViews.some((name) => name === requested) ? selected?.id : undefined;
  view = projectViews.some((name) => name === requested) && !selected ? 'projects' : requested;
  if (
    (view === 'people' && !navigation.permissions.includes('roles')) ||
    (view === 'settings' && !navigation.permissions.includes('projects'))
  ) {
    view = selected ? 'summary' : 'for-you';
  }
  const ticketId = Number(url.searchParams.get('ticket'));
  target =
    Number.isSafeInteger(ticketId) && ticketId > 0
      ? { id: ticketId }
      : url.searchParams.get('create') === '1' && navigation.permissions.includes('tickets')
        ? { projectId }
        : undefined;
}
function sync(push = false) {
  const url = new URL('/admin', location.origin);
  if (view !== 'for-you') url.searchParams.set('view', view);
  if (heading) {
    url.searchParams.set('project', String(heading.id));
    url.searchParams.set('year', heading.year);
  }
  if (!push && view === 'plan') {
    const planId = Number(new URL(location.href).searchParams.get('plan'));
    if (Number.isSafeInteger(planId) && planId > 0) url.searchParams.set('plan', String(planId));
    const month = new URL(location.href).searchParams.get('month');
    if (month && /^\d{4}-\d{2}$/.test(month)) url.searchParams.set('month', month);
  }
  if (target && !target.id) url.searchParams.set('create', '1');
  if (target?.id) {
    url.searchParams.set('ticket', String(target.id));
    const ticketProject = data?.tickets.find((ticket) => ticket.id === target?.id)?.projectId;
    const year = data?.projects.find((p) => p.id === ticketProject)?.year;
    if (year) url.searchParams.set('year', year);
  }
  remember(url, push);
}
function remember(url: URL, push: boolean) {
  if (push) history.pushState({ nrIndex: ++index }, '', url);
  else history.replaceState({ ...history.state, nrIndex: index }, '', url);
  lastUrl = url.href;
}
function hasDraft() {
  return dirty || ticketDirty || behavior?.dirty();
}
function resetNavigation() {
  transition?.abort();
  loading = navigationError = '';
}
function leaveTools() {
  resetNavigation();
  if (!page) return;
  behavior?.destroy();
  behavior = undefined;
  tools.replaceChildren();
  page = '';
  document.body.classList.remove('admin');
  document.title = 'Newsroom · An Lantawan';
  document.querySelector('[data-newsroom-skip]')?.setAttribute('href', '#newsroom-main');
  void tick().then(() => main?.focus({ preventScroll: true }));
  void refresh();
}
async function navigate(next: View, id?: number) {
  if (hasDraft() && !(await confirmDiscard())) return;
  leaveTools();
  dirty = ticketDirty = false;
  target = undefined;
  projectId = projectViews.some((name) => name === next) ? (id ?? project?.id) : undefined;
  view = next;
  if (main) main.scrollTop = 0;
  sync(true);
}
async function openTicket(next: TicketTarget) {
  if ((ticketDirty || behavior?.dirty()) && !(await confirmDiscard())) return;
  const fromTool = !!page;
  leaveTools();
  ticketDirty = false;
  target = next;
  sync(fromTool);
}
async function close() {
  if (ticketDirty && !(await confirmDiscard())) return;
  ticketDirty = false;
  target = undefined;
  sync();
}
async function refresh() {
  request?.abort();
  const controller = new AbortController();
  request = controller;
  error = '';
  try {
    const first = !data;
    data = await loadWorkspace(controller.signal);
    if (first && !target) route();
  } catch (reason) {
    if (!controller.signal.aborted)
      error = reason instanceof Error ? reason.message : 'Couldn’t load the newsroom.';
  }
}
async function mutate(action: string, fields: Record<string, unknown>) {
  const result = await saveWorkspace(action, fields);
  await refresh();
  return result;
}
function cancelBack() {
  const dest = history.state?.nrIndex;
  if (Number.isInteger(dest) && dest !== index) {
    restoring = true;
    history.go(index - dest);
  } else history.replaceState({ nrIndex: index }, '', lastUrl);
}
async function visit(url: URL, back = false) {
  resetNavigation();
  const controller = new AbortController();
  transition = controller;
  const discard = hasDraft();
  if (discard && !(await confirmDiscard())) {
    if (back) cancelBack();
    return;
  }
  if (controller.signal.aborted) return;
  const path = toolPath(url.pathname);
  if (path === '/admin') {
    leaveTools();
    dirty = ticketDirty = false;
    if (back) index = history.state?.nrIndex ?? index;
    remember(url, !back);
    route();
    if (main) main.scrollTop = 0;
    return;
  }
  // An accepted discard covers the draft at this instant. Check for fresh edits
  // while the next panel and its stylesheets are still in flight.
  let edited = false;
  const track = () => {
    edited = true;
  };
  const listeners = new AbortController();
  for (const type of ['input', 'change']) {
    document.addEventListener(type, track, { capture: true, signal: listeners.signal });
  }
  controller.signal.addEventListener('abort', () => listeners.abort(), { once: true });
  const pending = Array.from(tools.querySelectorAll<HTMLAnchorElement>('.admin-views a')).find(
    (a) => a.pathname === path,
  );
  if (pending) {
    pending.dataset.pending = '';
    controller.signal.addEventListener('abort', () => delete pending.dataset.pending, {
      once: true,
    });
  }
  loading = activeTool(path);
  try {
    const result = await fetchTool(url, initial.me.id, controller.signal);
    if (controller.signal.aborted) return;
    if ((!discard || edited) && hasDraft() && !(await confirmDiscard())) {
      if (back) cancelBack();
      return;
    }
    if (controller.signal.aborted) return;
    if (!result) {
      behavior?.release();
      dirty = ticketDirty = false;
      if (back) location.reload();
      else location.assign(url);
      return;
    }
    const previous = tools.querySelector('.admin-views');
    const indicator = previous?.querySelector('.nr-sliding-indicator');
    const nextStrip = result.panel.querySelector('.admin-views');
    const from =
      indicator && previous?.getAttribute('aria-label') === nextStrip?.getAttribute('aria-label')
        ? getComputedStyle(indicator).transform
        : undefined;
    request?.abort();
    behavior?.destroy();
    dirty = ticketDirty = false;
    target = undefined;
    projectId = undefined;
    view = 'for-you';
    page = path;
    if (back) index = history.state?.nrIndex ?? index;
    remember(url, !back);
    document.body.classList.add('admin');
    document.title = result.title;
    document.querySelector('[data-newsroom-skip]')?.setAttribute('href', '#main');
    const keptTabs = replaceWebsiteContent(tools, result.panel, path);
    if (!keptTabs) tools.replaceChildren(...Array.from(result.panel.childNodes));
    tools.dataset.path = path;
    behavior = attachAdmin(tools, path, from);
    const panel = tools.querySelector('main');
    if (keptTabs) {
      if (!panel?.contains(document.activeElement)) panel?.focus({ preventScroll: true });
      return;
    }
    if (!tools.querySelector('dialog[open]')) panel?.focus({ preventScroll: true });
    panel?.animate(
      [
        { opacity: 0.65, transform: 'translateY(3px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 180, easing: 'ease-out' },
    );
  } catch {
    if (controller.signal.aborted) return;
    if (back) cancelBack();
    navigationError = 'Couldn’t open this page. Check your connection and try again.';
  } finally {
    listeners.abort();
    if (!controller.signal.aborted) {
      if (pending) delete pending.dataset.pending;
      loading = '';
    }
  }
}
async function link(event: MouseEvent) {
  if (
    event.defaultPrevented ||
    event.button ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return;
  const a = event.target instanceof Element ? event.target.closest('a') : null;
  if (
    !(a instanceof HTMLAnchorElement) ||
    !a.href ||
    a.hasAttribute('download') ||
    (a.target && a.target !== '_self')
  )
    return;
  const url = new URL(a.href);
  if (url.origin !== location.origin) return;
  if (url.hash && url.pathname === location.pathname && url.search === location.search) {
    if (a.hasAttribute('data-newsroom-skip')) {
      event.preventDefault();
      document.getElementById(url.hash.slice(1))?.focus();
    }
    return;
  }
  if (isTool(url.pathname) || toolPath(url.pathname) === '/admin') {
    event.preventDefault();
    void visit(url);
  } else if (url.pathname.startsWith('/admin/') && hasDraft()) {
    // Deep tools load their own editor and upload lifecycles on a fresh document.
    event.preventDefault();
    if (!(await confirmDiscard())) return;
    behavior?.release();
    dirty = ticketDirty = false;
    location.assign(url);
  }
}
function back() {
  if (restoring) {
    restoring = false;
    return;
  }
  const current = new URL(location.href);
  const previous = new URL(lastUrl);
  if (
    previous.pathname === current.pathname &&
    previous.search === current.search &&
    previous.hash !== current.hash
  ) {
    // A native fragment change creates its own entry without a newsroom index.
    index = history.state?.nrIndex ?? index + 1;
    remember(current, false);
    return;
  }
  void visit(current, true);
}
onMount(() => {
  tools = document.getElementById('nr-tool') as HTMLElement;
  index = history.state?.nrIndex ?? 0;
  remember(new URL(location.href), false);
  if (page) behavior = attachAdmin(tools, page);
  else {
    route();
    void refresh();
  }
  if ('serviceWorker' in navigator)
    navigator.serviceWorker.register('/newsroom-sw.js', { scope: '/admin' }).catch(() => {});
  return () => {
    request?.abort();
    transition?.abort();
    behavior?.destroy();
  };
});
</script>

<svelte:window onbeforeunload={beforeUnload} onpopstate={back} onclick={link}/>

<Navigation data={navigation} view={page?undefined:view} project={heading} {navigate} {openTicket} path={activeTool(page)} {loading} persistent/>
{#if loading}<div class="nav-progress loading" role="status" aria-label="Opening page"></div>{/if}
{#if navigationError}<div role="alert" class="nr-route-error nr-row nr-panel"><p>{navigationError}</p><button class="nr-button" onclick={()=>navigationError=''}>Dismiss</button></div>{/if}
{#if !page}
  <main id="newsroom-main" bind:this={main} tabindex="-1">
    {#if heading}<ProjectHeading project={heading} data={data ?? initial} {view} {navigate}/>{/if}
    {#if error}
      <div role="alert" class="nr-row"><p class="nr-error">{error}</p><button class="nr-button" onclick={refresh}>Try again</button></div>
    {:else if !feature}
      {#if view==='board'}<BoardLoading/>{:else}<p role="status">Opening the newsroom…</p>{/if}
    {/if}
    {#if feature}
      {#key projectId}
        {#if view==='plan'}<Planning {...feature}/>
        {:else if ['for-you','inbox','notifications','search'].includes(view)}<Personal {...feature}/>
        {:else}<Projects {...feature}/>{/if}
      {/key}
      {#if target}<Ticket {...feature} {target} {close} setDirty={value=>ticketDirty=value}/>{/if}
    {/if}
  </main>
{/if}
