<script lang="ts">
import type { TicketFile } from '../../../core/newsroom';
import { previewOf } from './richText';

let {
  images,
  caption,
  preview,
  pageId,
}: {
  images: TicketFile[];
  caption: string;
  preview: boolean;
  pageId?: string;
} = $props();
let failed = $state<number[]>([]);
</script>

<section class="nr-panel">
  <header><h2>Facebook preview</h2></header>
  <article>
    <strong>An Lantawan</strong>
    {#if pageId}<small class="nr-muted">Page ID {pageId}</small>{/if}
    {#if caption}<p>{caption}</p>{:else}<p class="nr-muted">Write a caption to preview your post.</p>{/if}
    {#if images.length}
      <div class="photos" class:multiple={images.length>1}>
        {#each images as image (image.id)}
          {@const src=preview&&previewOf(image)}
          {#if src&&!failed.includes(image.id)}
            <img {src} alt={image.name} onerror={()=>failed.push(image.id)}/>
          {:else}
            <span>{image.name}<small>Preview unavailable</small></span>
          {/if}
        {/each}
      </div>
      <small class="nr-muted">Facebook may crop or arrange photos differently.</small>
    {/if}
  </article>
</section>

<style>
  header{display:flex;align-items:center;min-height:56px;border-bottom:1px solid var(--nr-line);padding:9px 20px}
  article{padding:20px}
  small{display:block;font-size:13px}
  p{white-space:pre-wrap;margin-top:14px;line-height:1.5}
  .photos{display:grid;gap:4px;margin:16px 0 8px;grid-template-columns:minmax(0,1fr)}
  .multiple{grid-template-columns:repeat(2,minmax(0,1fr))}
  .multiple>:first-child:nth-last-child(odd){grid-column:span 2}
  img,span{width:100%;height:100%;max-height:320px;object-fit:contain;background:var(--nr-pale)}
  span{padding:12px;font-size:14px}
</style>
