<script lang="ts">
import { formatWhen } from '../../../core/when';
import { request } from '../api';
import type { TicketActions } from './actions';
import { failure, https } from './editorial';
import { loadConnections } from './publishingConnections';

type Post = { url: string; text: string; at: string };
let {
  ticket,
  mutate,
  run,
  busy,
  mark,
  urls = $bindable(),
}: TicketActions & { urls: string[] } = $props();
let posts = $state<Post[]>();
let error = $state('');
let loading = $state(false);
let url = $state('');
const published = $derived(ticket.stage === 'published');
function dirty() {
  mark('facebook', !!url || !!urls.length);
}
async function recent() {
  loading = true;
  error = '';
  try {
    const status = await loadConnections();
    if (status.demo || !status.facebook) throw Error('Recent Facebook posts are unavailable.');
    const result = await request<{ ok: true; posts: Post[] }>(
      undefined,
      `/api/admin/newsroom/facebook?id=${ticket.id}`,
    );
    posts = result.posts.filter(
      (post) => https(post.url) && !ticket.facebookUrls.includes(post.url),
    );
  } catch (reason) {
    error = failure(reason);
  } finally {
    loading = false;
  }
}
async function link() {
  if (!https(url) || busy) return;
  if (published) {
    if (!(await run(() => mutate('linkFacebook', { id: ticket.id, url: url.trim() })))) return;
  } else urls = [...new Set([...urls, url.trim()])];
  url = '';
  dirty();
}
export function pending() {
  return [...new Set([...urls, ...(url.trim() ? [url.trim()] : [])])];
}
</script>
{#each ticket.facebookUrls as href,i}
  {#if https(href)}<a href={href} target="_blank" rel="noopener noreferrer">Facebook post {i+1}</a>{/if}
{/each}
{#each urls as href}
  <div class="nr-row"><a href={href} target="_blank" rel="noopener noreferrer">{href}</a>
    <button type="button" disabled={busy} onclick={()=>{urls=urls.filter(u=>u!==href);dirty()}}>Remove</button>
  </div>
{/each}
<label>Facebook post URL {published?'':'(optional)'}
  <input class="nr-field" type="url" placeholder="https://www.facebook.com/…" maxlength="2048" disabled={busy} bind:value={url} oninput={()=>mark('facebook',true)}/>
</label>
<div class="nr-row">
  <button type="button" class="nr-button" disabled={busy||!https(url)} onclick={link}>{published?'Link post':'Add link'}</button>
  <button type="button" class="nr-button quiet" disabled={busy||loading} onclick={recent}>{loading?'Looking for posts…':'Recent posts'}</button>
</div>
{#if error}<p class="nr-error" role="alert">{error} You can paste a link above.</p>{/if}
{#if posts}
  <div class="posts">
    {#each posts as post}
      <button type="button" disabled={busy} onclick={()=>{url=post.url;dirty();posts=undefined}}>
        <small>{formatWhen(new Date(post.at),new Date())}</small>{post.text||post.url}
      </button>
    {:else}<p>No recent posts to link.</p>{/each}
  </div>
{/if}

<style>
  label{display:grid;gap:6px;font-weight:500;font-size:14px}
  label input{font-size:15px;font-weight:400;border-radius:6px;border-color:var(--nr-field-border)}
  a{text-decoration:underline;overflow-wrap:anywhere}
  .posts{max-height:220px;overflow:auto}
  .posts button{display:grid;gap:4px;text-align:left;width:100%;padding:8px;justify-content:start;overflow-wrap:anywhere}
  .posts button:hover{background:var(--nr-surface)}
</style>
