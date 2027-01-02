<script lang="ts">
import { onMount, untrack } from 'svelte';
import type { WorkspaceProps } from '../../../core/newsroom';
import { request } from '../api';
import Icon from '../Icon.svelte';
import { failure } from '../tickets/editorial';
import { byPosting, when } from './personal';

let {
  data,
  mutate,
  navigate,
  setDirty,
}: Pick<WorkspaceProps, 'data' | 'mutate' | 'navigate' | 'setDirty'> = $props();
let prefs = $state(untrack(() => ({ ...data.preferences })));
let dirty = $state(false);
let busy = $state(true);
let message = $state('');
let error = $state('');
let publicKey = $state<string | null>();
let subscription = $state.raw<PushSubscription | null>(null);
let subscribed = $state(false);
let count = $state(0);
let permission = $state<NotificationPermission>('default');
const supported =
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window &&
  window.isSecureContext;
const standalone =
  matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone;
const apple =
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const needsInstall = apple && !standalone;
const now = new Date();
const next = $derived(
  data.tickets
    .filter(
      (t) =>
        t.stage !== 'published' &&
        !t.backlog &&
        !t.eventDate &&
        t.postAt &&
        new Date(t.postAt) > now &&
        t.assignees.some((a) => a.personId === data.me.id) &&
        !data.projects.find((p) => p.id === t.projectId)?.archived,
    )
    .sort(byPosting)[0],
);
const reminder = $derived(
  next?.postAt ? new Date(Date.parse(next.postAt) - prefs.reminderHours * 3600000) : null,
);
const root = '/api/admin/newsroom/';
let registration: ServiceWorkerRegistration | undefined;
let alive = true;
function post<T extends { ok: true }>(action: string, fields: Record<string, unknown> = {}) {
  return request<T>(
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...fields }),
    },
    root + (action === 'test' ? 'push' : 'subscriptions'),
  );
}
function change() {
  dirty = true;
  setDirty(true);
  message = '';
}
async function inspect() {
  if (supported && !needsInstall) {
    permission = Notification.permission;
    registration = await navigator.serviceWorker.register('/newsroom-sw.js', { scope: '/admin' });
    subscription = await registration.pushManager.getSubscription();
  }
  const [server, device] = await Promise.all([
    request<{ ok: true; publicKey: string | null }>(undefined, `${root}push`),
    post<{ ok: true; subscribed: boolean; count: number }>('status', {
      endpoint: subscription?.endpoint ?? null,
    }),
  ]);
  publicKey = server.publicKey;
  subscribed = device.subscribed;
  count = device.count;
}
async function save() {
  await mutate('savePreferences', { ...prefs });
  dirty = false;
  if (alive) setDirty(false);
  message = 'Notification settings saved.';
}
async function enable() {
  if (!publicKey || !registration) return;
  permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    if (permission === 'default')
      message = 'Permission was dismissed. Choose Enable notifications to try again.';
    return;
  }
  if (subscription && !subscribed) {
    await subscription.unsubscribe();
    subscription = null;
  }
  if (!subscription)
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: publicKey,
    });
  const { keys, endpoint } = subscription.toJSON();
  await post('subscribe', { endpoint, ...keys });
  if (!subscribed) count++;
  subscribed = true;
  if (!prefs.push) {
    prefs.push = true;
    change();
    await save();
  }
  message = 'Notifications enabled on this device.';
}
async function remove(all = false) {
  if (all && !window.confirm('Remove notifications from every device on your account?')) return;
  if (all) await post('clear');
  else if (subscription && subscribed)
    await post('unsubscribe', { endpoint: subscription.endpoint });
  count = all ? 0 : Math.max(0, count - Number(subscribed));
  subscribed = false;
  if (subscription) {
    await subscription.unsubscribe();
    subscription = null;
  }
  message = all ? 'All devices disconnected.' : 'This device is disconnected.';
}
async function test() {
  if (!subscription) return;
  await post('test', { endpoint: subscription.endpoint });
  message = 'The push service accepted the test. Check this device for an alert.';
}
async function run(work: () => Promise<void>) {
  if (busy) return;
  busy = true;
  message = '';
  error = '';
  try {
    await work();
  } catch (reason) {
    if (supported) permission = Notification.permission;
    error =
      reason instanceof DOMException
        ? 'Check permission in device settings, then try again.'
        : failure(reason);
  } finally {
    busy = false;
  }
}
onMount(() => {
  busy = false;
  void run(inspect);
  return () => {
    alive = false;
  };
});
</script>

<div class="settings nr-stack">
 <button class="back" onclick={()=>navigate('inbox')}><Icon name="arrow-left"/>Inbox</button>
 <h1>Notifications</h1>
 <section class="sheet nr-stack">
  <h2 class="nr-row"><Icon name="bell-ring" size={20}/>Get alerts on this {apple?'Apple device':'device'}</h2>
  {#if !standalone}
   {#if apple}<p>In Safari, tap Share, then Add to Home Screen. Open Newsroom from there to enable notifications.</p>
   {:else}<p>On Android, open the Chrome menu and choose Install app or Add to Home screen. On iPhone, use Share in Safari, then Add to Home Screen. Open Newsroom from its icon.</p>{/if}
  {/if}
  {#if publicKey===null}<p class="nr-muted">Push is not connected. Ask an administrator to configure Web Push.</p>{/if}
  {#if !supported&&!needsInstall}<p>This browser doesn’t support Web Push. Try an updated browser on a secure connection.</p>
  {:else if permission==='denied'}<p>Notifications are blocked. Allow them in your browser or device settings, then check again.</p>
  {:else if subscribed}<p>{prefs.push?'This device is connected.':'This device is connected. Alerts are paused on all devices.'}</p>{/if}
  <div class="nr-row">
   {#if subscribed}
    <button class="nr-button primary" disabled={busy||!publicKey||permission!=='granted'} onclick={()=>run(test)}>Send test</button>
   {:else if supported&&!needsInstall&&permission!=='denied'}
    <button class="nr-button primary" disabled={busy||!publicKey||dirty} onclick={()=>run(enable)}>Enable notifications</button>
   {/if}
   {#if subscription}<button class="nr-button" disabled={busy} onclick={()=>run(()=>remove())}>Remove this device</button>{/if}
   {#if count>Number(subscribed)}<button class="nr-button" disabled={busy} onclick={()=>run(()=>remove(true))}>Remove all devices ({count})</button>{/if}
   {#if !subscribed}<button class="nr-button quiet" onclick={()=>navigate('inbox')}>Maybe later</button>{/if}
   {#if error||permission==='denied'||publicKey===null}<button class="nr-button" disabled={busy} onclick={()=>run(inspect)}>Check again</button>{/if}
  </div>
  <p class="nr-muted">Alerts hide ticket details. Remove this device before signing out on a shared phone.</p>
 </section>
 {#if error}<p class="nr-error" role="alert">{error}</p>{/if}
 <p role="status">{busy?'Updating notification settings…':message}</p>
 <form class="sheet nr-stack" onsubmit={event=>{event.preventDefault();void run(save)}} onchange={change}>
  <h2>Alert preferences</h2>
  <label><input type="checkbox" disabled={busy||(!count&&!prefs.push)} bind:checked={prefs.push}/>Allow push on connected devices</label>
  <label><input type="checkbox" disabled={busy} bind:checked={prefs.assignments}/>Assignments and returns to To do</label>
  <label><input type="checkbox" disabled={busy} bind:checked={prefs.reviews}/>Review requests</label>
  <label><input type="checkbox" disabled={busy} bind:checked={prefs.mentions}/>Mentions</label>
  <label><input type="checkbox" disabled={busy} bind:checked={prefs.reminders}/>Remind me about upcoming assignments</label>
  {#if prefs.reminders}
   <p class="nr-muted">Event reminders arrive the day before the start date, at the time set in each project.</p>
   {#if next}
   <label class="interval">Hours before legacy scheduled posts
    <input class="nr-field" type="number" min="1" max="168" step="1" required disabled={busy} bind:value={prefs.reminderHours} oninput={change}/>
   </label>
   {#if next?.postAt&&reminder&&Number.isFinite(reminder.getTime())&&prefs.reminderHours>=1&&prefs.reminderHours<=168}
    <p class="nr-muted">{next.key} posts {when(next.postAt,now)}. {reminder>now?'Reminder scheduled for '+when(reminder.toISOString(),now)+'.':'This post is already within the reminder window.'} Times are in Manila.</p>
   {/if}
  {/if}
  {/if}
  <div><button class="nr-button primary" disabled={busy||!dirty}>Save changes</button></div>
 </form>
 <p class="nr-muted">You can always find updates in your Inbox, even when phone notifications are off.</p>
</div>
<style>
 .settings {max-width:680px}
 .settings .sheet {padding:18px;gap:12px}
 .back {align-self:flex-start;min-height:36px;font-weight:500}
 .settings label {display:flex;align-items:center;gap:10px;min-height:32px;cursor:pointer}
 .settings input[type=checkbox] {width:18px;height:18px;flex:none;margin:0}
 .interval {flex-direction:column;align-items:start!important}
 .settings .nr-muted {font-size:14px}
 [role=status]:empty {display:none}
 @media(max-width:767px){.settings .sheet {padding:16px}.settings label {min-height:40px}}
</style>
