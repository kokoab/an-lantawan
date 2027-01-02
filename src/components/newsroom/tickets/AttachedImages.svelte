<script lang="ts">
import type { TicketFile } from '../../../core/newsroom';
import { https } from './editorial';
import { previewOf } from './richText';

let { files, missing = false }: { files: TicketFile[]; missing?: boolean } = $props();
let failed = $state<number[]>([]);
</script>
{#if files.length}
  <div class="images">
    {#each files as file (file.id)}
      {@const src=previewOf(file)}
      {#if src}
        <a href={https(file.url)?file.url:src} rel="noopener noreferrer" target="_blank" title={'Open '+file.name}>
          {#if !failed.includes(file.id)}
            <img loading="lazy" {src} alt="" onerror={()=>failed.push(file.id)}/>
          {:else}<small>Preview unavailable</small>{/if}
          <span>{file.name}</span>
        </a>
      {/if}
    {/each}
  </div>
{/if}
{#if missing}<small>Some images are restricted or no longer available.</small>{/if}
<style>
  .images{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,142px),1fr));gap:12px;margin-top:10px}
  .images a{display:grid;align-content:start;gap:6px;min-width:0;font-size:13px;color:var(--nr-dark)}
  .images a:hover span{text-decoration:underline}
  .images span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  img{width:100%;aspect-ratio:1.5;object-fit:cover;border:1px solid var(--nr-border);border-radius:6px}
  small{display:block;font-size:13px;color:var(--nr-muted)}
</style>
