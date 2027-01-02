<script lang="ts">
import type { Activity } from '../../../core/newsroom';
import { formatWhen } from '../../../core/when';
import { canEditTicketFiles } from '../../../lib/newsroom-integrations/access';
import Avatar from '../Avatar.svelte';
import { request } from '../api';
import { slidingUnderline } from '../slidingUnderline';
import type { TicketActions } from './actions';
import { failure } from './editorial';
import { InlineImages } from './inlineImages';
import RichContent from './RichContent.svelte';
import RichEditor from './RichEditor.svelte';
import { previewOf } from './richText';

let {
  ticket,
  data,
  mark,
  mutate,
  busy,
  run,
  active,
  history = $bindable(),
}: TicketActions & { history: Activity[]; active: boolean } = $props();
let tab = $state<'comment' | 'activity'>('comment');
let text = $state('');
let mentions = $state<number[]>([]);
let richText = $state<string | null>(null);
let images = $state.raw(new InlineImages());
let count = $state(0);
let composer = $state(0);
const editable = $derived(active && canEditTicketFiles(ticket, data.me.id, data.permissions));
const byFile = $derived(
  new Map(ticket.files.filter((file) => previewOf(file)).map((file) => [file.id, file])),
);
const byPerson = $derived(new Map(data.people.map((p) => [p.id, p])));
let error = $state('');
let loading = $state(false);
let more = $state(false);
let cursor = $state<number>();
const events = $derived(
  history.filter((e) => (e.kind === 'comment') === (tab === 'comment')).toReversed(),
);
const snapshot = $derived(data.activity.filter((a) => a.ticketId === ticket.id));
let requestId = 0;

async function load(id: number, initial: Activity[], before?: number) {
  const seq = ++requestId;
  error = '';
  loading = true;
  try {
    const result = await request<{ ok: true; activity: Activity[] }>(
      undefined,
      `/api/admin/newsroom/history?ticketId=${id}${before ? `&before=${before}` : ''}`,
    );
    if (seq !== requestId) return;
    const combined = [...initial, ...result.activity];
    history = [...new Map(combined.map((e) => [e.id, e])).values()].sort((a, b) => b.id - a.id);
    cursor = result.activity.at(-1)?.id;
    more = result.activity.length === 100;
  } catch (reason) {
    if (seq === requestId) error = failure(reason);
  } finally {
    if (seq === requestId) loading = false;
  }
}
$effect(() => {
  const initial = snapshot;
  history = initial;
  cursor = undefined;
  more = false;
  void load(ticket.id, initial);
});
function dirty() {
  mark('comment', !!text || !!count);
}
async function post() {
  if (busy || (!text.trim() && !count)) return;
  const id = ticket.id;
  if (
    await run(async () => {
      const prepared = await images.prepare(text, richText);
      const imageIds = await images.upload(id, 'comment');
      await mutate('comment', { id, text, richText: prepared, mentionIds: mentions, imageIds });
    })
  ) {
    text = '';
    richText = null;
    mentions = [];
    images = new InlineImages();
    count = 0;
    composer++;
    mark('comment', false);
  }
}
</script>
<div class="tabs" use:slidingUnderline>
  <button aria-pressed={tab==='comment'} onclick={()=>tab='comment'}>Comments</button>
  <button aria-pressed={tab==='activity'} onclick={()=>tab='activity'}>Activity</button>
</div>
{#if active}
  <form hidden={tab!=='comment'} onsubmit={e=>{e.preventDefault();void post()}}>
    <Avatar person={data.me} size={30}/>
    <div class="entry">
      {#key composer}
        <RichEditor label="Add a comment" placeholder="Add a comment… Type @ to mention someone." onsubmit={post}
          bind:text bind:rich={richText} disabled={busy} people={data.people} onchange={(ids,n)=>{mentions=ids;count=n;dirty()}} images={editable?images:undefined}/>
      {/key}
      <div class="nr-row actions">
        <button type="submit" class="nr-button primary" disabled={busy||(!text.trim()&&!count)}>Comment</button>
      </div>
    </div>
  </form>
{/if}
{#if error}<div class="nr-row message"><p class="nr-error" role="alert">{error}</p><button class="nr-button" onclick={()=>load(ticket.id,history,cursor)}>Retry</button></div>
{:else if more}<button class="nr-button quiet" disabled={loading} onclick={()=>load(ticket.id,history,cursor)}>Load earlier activity</button>
{/if}
{#each events as event (event.id)}
  {@const person=byPerson.get(event.personId)??{name:'Former member'}}
  {@const files=(event.imageIds??[]).flatMap(id=>byFile.get(id)??[])}
  <div class="item">
    <Avatar {person} size={30}/>
    <div class="entry"><div class="nr-row"><strong>{person.name}</strong><time datetime={event.at}>{formatWhen(new Date(event.at),new Date())}</time></div>
    <RichContent text={event.text} rich={event.richText} {files} commentImages={event.imageIds?.length}/>
    </div>
  </div>
{:else}
  {#if loading||tab==='activity'||!active}<p class="nr-muted message">{loading?'Loading…':tab==='comment'?'No comments yet.':'No activity yet.'}</p>{/if}
{/each}

<style>
 .tabs{display:flex;align-items:stretch;gap:24px;margin-top:24px;border-bottom:1px solid var(--nr-line)}
 .tabs button{min-height:44px;font-weight:500;color:var(--nr-muted)}
 .tabs button[aria-pressed=true]{color:var(--ink);font-weight:600}
 .message{padding-block:12px;overflow-wrap:anywhere}
 .item,form:not([hidden]){display:flex;align-items:flex-start;gap:12px;margin-top:18px}
 .entry{flex:1;min-width:0}
 .item .nr-row{margin-bottom:4px}
 time{font-size:13px;color:var(--nr-muted)}
 strong{font-weight:600}
 .actions{margin-top:10px;justify-content:flex-end}
 @media(max-width:600px){form :global(.face){display:none}.item{gap:8px}}
</style>
