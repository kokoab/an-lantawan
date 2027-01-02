<script lang="ts">
import { tick } from 'svelte';
import type { Project, WorkspaceProps } from '../../core/newsroom';
import Select from './Select.svelte';
import { failure } from './tickets/editorial';
import { getTicketTypes } from './ticketTypes';

let {
  project,
  data,
  mutate,
  value = $bindable(),
  onchange,
  disabled = false,
  adding = $bindable(false),
}: Pick<WorkspaceProps, 'data' | 'mutate'> & {
  project: Project;
  value: string;
  onchange: () => void;
  disabled?: boolean;
  adding?: boolean;
} = $props();

const types = $derived(getTicketTypes(project, data, value));
const canAdd = $derived(
  data.permissions.includes('projects') &&
    !project.archived &&
    getTicketTypes(project, data).length < 80,
);
let name = $state('');
let saving = $state(false);
let error = $state('');
let input: HTMLInputElement;
let field: HTMLDivElement;

function searchOptions(query: string) {
  const text = query.trim();
  const key = text.toLowerCase();
  const options = types
    .filter((type) => type.toLowerCase().includes(key))
    .map((type) => ({ value: type, label: type }));
  if (text.length <= 80 && !types.some((type) => type.toLowerCase() === key)) {
    options.push({ value: text, label: text ? `Add “${text}” to project` : '+ Add type' });
  }
  return options;
}
async function finish() {
  adding = false;
  name = error = '';
  await tick();
  field?.querySelector('button')?.focus({ preventScroll: true });
}
async function choose(type: string) {
  if (types.includes(type)) {
    if (value !== type) {
      value = type;
      onchange();
    }
    return;
  }
  name = type;
  adding = true;
  await tick();
  if (type) await add();
  else input.focus();
}
async function add() {
  const next = name.trim();
  if (!canAdd || !next || saving) return;
  if (types.some((type) => type.toLowerCase() === next.toLowerCase())) {
    error = 'That ticket type already exists.';
    input.focus();
    return;
  }
  saving = true;
  try {
    await mutate('addTicketType', { projectId: project.id, name: next });
    value = next;
    onchange();
    await finish();
  } catch (reason) {
    error = failure(reason);
  } finally {
    saving = false;
  }
}
function keys(event: KeyboardEvent) {
  if (event.isComposing || saving) return;
  if (event.key === 'Enter' || event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Enter') void add();
    else void finish();
  }
}
</script>

<div bind:this={field}>
  {#if adding}
    <label>New ticket type
      <input class="nr-field" bind:this={input} bind:value={name} maxlength="80" disabled={saving} onkeydown={keys} oninput={()=>error=''}/>
    </label>
    {#if error}<small class="nr-error" role="alert">{error}</small>{/if}
    <div class="nr-row">
      <button type="button" class="nr-button" disabled={saving||!name.trim()} onclick={add}>{saving?'Adding…':'Add type'}</button>
      <button type="button" class="nr-button quiet" disabled={saving} onclick={finish}>Cancel</button>
    </div>
  {:else}
    <Select label="Type" {value} options={types} searchOptions={canAdd?searchOptions:undefined} onchange={choose} {disabled} required picker/>
  {/if}
</div>

<style>
  div { min-width: 0; }
  label { display: grid; gap: 6px; font-size: 14px; font-weight: 500; }
  label .nr-field { margin: 0; font-weight: 400; }
  .nr-row, small { margin-top: 6px; }
  small { display: block; }
</style>
