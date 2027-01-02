<script lang="ts">
import type { JSONContent } from '@tiptap/core';
import type { TicketFile } from '../../../core/newsroom';
import AttachedImages from './AttachedImages.svelte';
import { https } from './editorial';
import { imageNodes, previewOf, readRich, separateImages } from './richText';

let {
  text,
  rich,
  files = [],
  commentImages,
}: { text: string; rich?: string | null; files?: TicketFile[]; commentImages?: number } = $props();
const doc = $derived(readRich(rich));
const images = $derived(separateImages(files, doc));
const docHasImages = $derived(imageNodes(doc).length > 0);
let failed = $state<number[]>([]);
</script>
{#snippet inline(node:JSONContent,i:number)}
  {@const mark=node.marks?.[i]}
  {#if !mark}{node.text}
  {:else if mark.type==='link'}<a href={mark.attrs?.href} target="_blank" rel="noopener noreferrer">{@render inline(node,i+1)}</a>
  {:else if mark.type==='mention'}<span class="mention">{@render inline(node,i+1)}</span>
  {:else if mark.type==='bold'}<strong>{@render inline(node,i+1)}</strong>
  {:else if mark.type==='italic'}<em>{@render inline(node,i+1)}</em>
  {:else if mark.type==='underline'}<u>{@render inline(node,i+1)}</u>
  {:else if mark.type==='strike'}<s>{@render inline(node,i+1)}</s>
  {:else}<code>{@render inline(node,i+1)}</code>{/if}
{/snippet}
{#snippet body(nodes:JSONContent[])}
  {#each nodes as node}
    {@const children=node.content??[]}
    {#if node.type==='text'}{@render inline(node,0)}
    {:else if node.type==='image'}
      {@const file=images.inline.get(node.attrs?.ref)}
      {@const src=file && previewOf(file)}
      {#if file && src}
        <a href={https(file.url)?file.url:src} target="_blank" rel="noopener noreferrer">{#if failed.includes(file.id)}Open {file.name}{:else}<img loading="lazy" {src} alt={file.name} onerror={()=>failed.push(file.id)}/>{/if}</a>
      {:else}<small class="nr-muted">Image unavailable</small>{/if}
    {:else if node.type==='hardBreak'}<br/>
    {:else if node.type==='heading'}<h3 class:small={node.attrs?.level===3}>{@render body(children)}</h3>
    {:else if node.type==='paragraph'}<p>{@render body(children)}</p>
    {:else if node.type==='bulletList'}<ul>{@render body(children)}</ul>
    {:else if node.type==='orderedList'}<ol start={node.attrs?.start}>{@render body(children)}</ol>
    {:else if node.type==='listItem'}<li>{@render body(children)}</li>
    {:else if node.type==='blockquote'}<blockquote>{@render body(children)}</blockquote>{/if}
  {/each}
{/snippet}
<div class="rich">{#if doc}{@render body(doc.content??[])}{:else}{text}{/if}</div>
{#if commentImages}<AttachedImages files={images.others} missing={files.length<commentImages&&!docHasImages}/>{/if}
<style>
  .rich img{display:inline-block;vertical-align:middle;max-width:calc(100% - 12px);max-height:360px;border-radius:5px;margin:4px 6px}
  .rich{line-height:1.55;overflow-wrap:anywhere;white-space:pre-wrap;min-width:0}
  .rich > *+*{margin-top:8px}
  .rich p:empty{min-height:1em}
  .rich ul,.rich ol{padding-inline-start:24px}
  .rich ul{list-style:disc}
  .rich ul ul{list-style:circle}
  .rich li{display:list-item;margin:5px 0}
  .rich a{color:var(--nr-link);text-decoration:underline}
  .rich h3{font-size:18px}.rich h3.small{font-size:16px}
  blockquote{border-left:3px solid var(--nr-border);margin:8px 0;padding-left:12px}
  code,.mention{border-radius:4px;padding:1px 3px;background:var(--nr-column)}
  .mention{color:var(--nr-mention);background:var(--nr-mention-bg);font-weight:500}
</style>
