<script lang="ts">
import type { Person } from '../../../core/newsroom';
import Avatar from '../Avatar.svelte';
import Icon from '../Icon.svelte';

let {
  people,
  ids = $bindable(),
  changed,
  label,
}: { people: Person[]; ids: number[]; changed: () => void; label: string } = $props();
let adding = $state(false);
let query = $state('');
const matches = $derived(
  people.filter(
    (p) => !ids.includes(p.id) && p.name.toLowerCase().includes(query.toLowerCase().trim()),
  ),
);
function update(next: number[]) {
  ids = next;
  changed();
}
</script>
<div class="nr-stack">
  <div class="nr-row"><h3>{label}</h3><button type="button" class="nr-button" aria-expanded={adding} onclick={()=>{adding=!adding;query=''}}>{adding?'Done':'Add people'}</button></div>
  {#if adding}
    <div>
      <input class="nr-field" type="search" aria-label={'Search '+label} placeholder="Search by name" bind:value={query}/>
      <div class="results">
        {#each matches as person}
          <button type="button" onclick={()=>update([...ids,person.id])}><Avatar {person}/>{person.name}<Icon name="plus" size={16}/></button>
        {:else}<p class="nr-muted">No more matches.</p>{/each}
      </div>
    </div>
  {/if}
  <div>
    {#each ids as id (id)}
      {@const person=people.find(p=>p.id===id)}
      <div class="person">
        {#if person}<Avatar {person}/>{person.name}{:else}Former member{/if}
        <button class="nr-icon-button" type="button" aria-label={'Remove '+(person?.name??'former member')} title="Remove" onclick={()=>update(ids.filter(value=>value!==id))}><Icon name="x" size={16}/></button>
      </div>
    {/each}
  </div>
</div>
<style>
  .nr-row{justify-content:space-between}
  .nr-stack{gap:10px}
  .results{max-height:180px;overflow:auto}
  .results button,.person{display:flex;gap:10px;align-items:center;justify-content:flex-start;min-height:42px;width:100%;overflow-wrap:anywhere;text-align:left}
  .results button:hover{background:var(--nr-pale)}
  .results button :global(> svg),.person button{margin-left:auto}
  .results p{margin-top:10px}
</style>
