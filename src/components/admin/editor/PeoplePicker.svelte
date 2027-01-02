<script lang="ts">
import { tick } from 'svelte';
import {
  type CreditPerson,
  creditSuggestions,
  resolveCreditText,
  type StaffChoice,
  sameKey,
} from '../../../core/people-search';
import PersonRow from '../../newsroom/PersonRow.svelte';
import Select from '../../newsroom/Select.svelte';

let {
  id,
  label,
  people,
  value = $bindable(),
  singleCredit = false,
}: {
  id: string;
  label: string;
  people: StaffChoice[];
  value: CreditPerson[];
  singleCredit?: boolean;
} = $props();

const byId = $derived(new Map(people.map((p) => [p.id, p])));
const duplicates = $derived.by(() => {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const p of people) {
    const name = sameKey(p.name);
    if (seen.has(name)) repeated.add(name);
    seen.add(name);
  }
  return repeated;
});
function display(person: CreditPerson) {
  const staff = person.id === null ? undefined : byId.get(person.id);
  const name =
    staff && duplicates.has(sameKey(staff.name)) ? `${person.name} (${staff.slug})` : person.name;
  return { ...staff, name };
}

// Only an explicit selection can add a byline. A dismissed search is never saved as a person.
function searchOptions(query: string) {
  if (!singleCredit && query.includes(',')) {
    const next = resolveCreditText(query, people, value, true);
    const count = next ? next.length - value.length : 0;
    return count ? [{ value: query, label: `Add ${count} ${count === 1 ? 'name' : 'names'}` }] : [];
  }
  const { matches, newName } = creditSuggestions(query, people, value, people.length);
  const options: Array<{
    value: number | string;
    label: string;
    person?: StaffChoice;
    description?: string;
    manual?: boolean;
  }> = matches.map((person) => ({
    value: person.id,
    label: display(person).name,
    person,
    description: person.position,
    manual: duplicates.has(sameKey(person.name)),
  }));
  if (newName && (!singleCredit || newName.length <= 120)) {
    options.push({
      value: newName,
      label: singleCredit ? `Credit “${newName}”` : `Add “${newName}” as a new person`,
    });
  }
  return options;
}
function choose(choice: string | number) {
  if (typeof choice === 'string') {
    if (singleCredit) {
      value = [{ id: null, name: choice }];
      return;
    }
    const next = resolveCreditText(choice, people, value, true);
    if (next) value = next;
  } else {
    const person = byId.get(choice);
    if (person) value = [...value, { id: person.id, name: person.name }];
  }
}
</script>

<div class="picker">
  {#if singleCredit && value.length}
    <span class="label">{label}</span>
  {:else}
    <Select picker {label} triggerId={id} placeholder={singleCredit ? 'Add person or source' : 'Add person'} options={[]} {searchOptions} onchange={choose}/>
  {/if}
  {#each value as person, i}
    <PersonRow person={display(person)} role={label.toLowerCase()} onremove={()=>{
      value = value.filter((_, index) => index !== i);
      void tick().then(() => document.getElementById(id)?.focus());
    }}/>
  {/each}
</div>

<style>
  .label{font-weight:500;font-size:14px}
  .picker{display:grid;align-content:start;min-width:0;gap:4px}
</style>
