<script lang="ts">
import type { Assignment, Person } from '../../../core/newsroom';
import Icon from '../Icon.svelte';
import PersonRow from '../PersonRow.svelte';
import Select from '../Select.svelte';
import { assigneeIds } from './editorial';

let {
  people,
  assignees = $bindable(),
  reviewerIds = $bindable(),
  onchange,
  disabled = false,
  reviewersOnly = false,
}: {
  people: Person[];
  assignees: Assignment[];
  reviewerIds: number[];
  onchange: () => void;
  disabled?: boolean;
  reviewersOnly?: boolean;
} = $props();
const eb = $derived(people.filter((p) => p.roleId === 3).map((p) => p.id));
const extra = $derived(reviewerIds.filter((id) => !eb.includes(id)));
const byId = $derived(new Map(people.map((p) => [p.id, p])));
const options = $derived(
  people.map((p) => ({
    value: p.id,
    person: p,
    label: p.name,
    description: [p.position, p.department].filter(Boolean).join(' · '),
  })),
);
const assigneeOptions = $derived(
  options.filter((p) => !assignees.some((a) => a.personId === p.value)),
);
const reviewerOptions = $derived(
  options.filter((p) => !reviewerIds.includes(p.value) && !eb.includes(p.value)),
);
</script>

{#snippet member(id:number,role:'assignee'|'reviewer')}
  <PersonRow person={byId.get(id)} {role} {disabled} onremove={()=>{
    if(role==='assignee')assignees=assignees.filter(a=>a.personId!==id);
    else reviewerIds=reviewerIds.filter(value=>value!==id);
    onchange();
  }}/>
{/snippet}
{#if !reviewersOnly}
<section>
  <Select picker label="Assignees" placeholder={assigneeOptions.length?'Add person':'Everyone assigned'} options={assigneeOptions} disabled={disabled||!assigneeOptions.length} onchange={id=>{assignees=[...assignees,{personId:id,duty:''}];onchange()}}/>
  {#each assigneeIds(assignees) as id (id)}{@render member(id,'assignee')}{/each}
</section>
{/if}
<section>
  <Select picker label="Reviewers" placeholder={reviewerOptions.length?'Add reviewer':'Everyone included'} options={reviewerOptions} disabled={disabled||!reviewerOptions.length} onchange={id=>{reviewerIds=[...reviewerIds,id];onchange()}}/>
  <div class="person"><Icon name="users"/><span>Current Editorial Board</span></div>
  {#each extra as id (id)}{@render member(id,'reviewer')}{/each}
</section>
<style>
  section{display:grid;min-width:0;gap:4px}
  .person{display:flex;align-items:center;gap:8px;min-height:34px;font-weight:500;padding-inline:4px;font-size:14px}
</style>
