<script lang="ts">
import type { WorkspaceData } from '../../core/newsroom';
import {
  type FieldRow,
  type FieldValue,
  fieldAssignees,
  fieldText,
  fieldValue,
  type ProjectField,
} from '../../core/newsroom-fields';
import Avatar from './Avatar.svelte';
import DatePicker from './DatePicker.svelte';
import Icon from './Icon.svelte';
import Select from './Select.svelte';
import RichEditor from './tickets/RichEditor.svelte';

let {
  field,
  row = $bindable(),
  data,
  onchange,
  compact = false,
  disabled = false,
}: {
  field: ProjectField;
  row: FieldRow;
  data: WorkspaceData;
  onchange: () => void;
  compact?: boolean;
  disabled?: boolean;
} = $props();
const label = $derived(field.name + (field.required ? ' *' : ''));
const value = $derived(fieldValue(field, row));
const items = $derived(Array.isArray(value) ? value : []);
const members = $derived(fieldAssignees(field, row));
const people = $derived(
  data.people
    .filter((p) => !members.some((a) => a.personId === p.id))
    .map((p) => ({
      value: p.id,
      label: p.name,
      person: p,
      description: [p.position, p.department].filter(Boolean).join(' · '),
    })),
);
const choices = $derived(field.options ?? []);
function options(query: string) {
  const name = query.trim().toLowerCase();
  return choices
    .filter((c) => !items.includes(c) && c.toLowerCase().includes(name))
    .map((c) => ({ value: c, label: c }));
}
function update(v: FieldValue) {
  if (field.id === 'output') row.output = String(v);
  else if (field.id === 'section') row.type = String(v);
  else row.values = { ...row.values, [field.id]: v };
  onchange();
}
function start(day: string) {
  row.eventDate = day || null;
  if (!day || !row.eventEnd || row.eventEnd < day) row.eventEnd = null;
  onchange();
}
function assign(personId: number) {
  row.assignees = [...row.assignees, { personId, duty: field.id }];
  onchange();
}
function remove(personId: number) {
  row.assignees = row.assignees.filter((a) => !(a.personId === personId && members.includes(a)));
  onchange();
}
</script>

<div class="cell" class:compact>
  {#if !compact}<span class="caption">{label}</span>{/if}
  {#if field.kind === 'people'}
    {#each members as member}
      {@const person = data.people.find((p) => p.id === member.personId)}
      <div class="person">
        {#if person}<Avatar {person} size={22} />{/if}
        <span>{person?.name ?? 'Former staffer'}</span>
        {#if !disabled}<button
            type="button"
            aria-label={'Remove ' + (person?.name ?? 'staffer') + ' from ' + field.name}
            onclick={() => remove(member.personId)}
          >
            <Icon name="x" size={14} />
          </button>{/if}
      </div>
    {/each}
    {#if !disabled || !members.length}
      <Select
        {label}
        hideLabel
        picker
        {compact}
        placeholder={compact ? 'Assign' : 'Add person'}
        options={people}
        disabled={disabled || !people.length}
        onchange={assign}
      />
    {/if}
  {:else if field.id === 'date'}
    <DatePicker {label} hideLabel {disabled} value={row.eventDate ?? ''} onchange={start} />
    {#if row.eventDate}
      <DatePicker
        label={field.name + ' end'}
        hideLabel
        {disabled}
        min={row.eventDate}
        placeholder="Add end date"
        value={row.eventEnd ?? ''}
        onchange={(day) => {
          row.eventEnd = day || null;
          onchange();
        }}
      />
    {/if}
  {:else if field.kind === 'date'}
    <DatePicker {label} hideLabel {disabled} value={String(value)} onchange={update} />
  {:else if field.kind === 'select'}
    <Select
      {label}
      hideLabel
      {disabled}
      {compact}
      value={value ? String(value) : undefined}
      placeholder={compact ? 'Choose' : 'Choose ' + field.name.toLowerCase()}
      options={[
        { value: '', label: 'None' },
        ...new Set([...choices, ...(value ? [String(value)] : [])]),
      ]}
      onchange={update}
    />
  {:else if field.kind === 'multi'}
    {#if items.length}
      <div class="chips">
        {#each items as c}
          <button
            type="button"
            {disabled}
            aria-label={'Remove ' + c}
            onclick={() => update(items.filter((v) => v !== c))}
          >
            {c}<Icon name="x" size={13} />
          </button>
        {/each}
      </div>
    {/if}
    <Select
      {label}
      hideLabel
      picker
      {compact}
      {disabled}
      placeholder="Add option"
      options={choices}
      searchOptions={options}
      onchange={(v) => update([...items, String(v)])}
    />
  {:else if field.kind === 'checkbox'}
    <input
      type="checkbox"
      aria-label={label}
      {disabled}
      checked={value === true}
      onchange={(e) => update(e.currentTarget.checked)}
    />
  {:else if field.kind === 'rich'}
    <RichEditor
      {label}
      {disabled}
      placeholder="Add notes"
      text={fieldText(field, row, data.people)}
      bind:rich={() => String(value) || null, (v) => update(v ?? '')}
      onchange={() => {}}
    />
  {:else}
    <input
      type={field.kind === 'number'
        ? 'number'
        : field.kind === 'datetime'
          ? 'datetime-local'
          : field.kind === 'link'
            ? 'url'
            : 'text'}
      class="nr-field"
      step={field.kind === 'number' ? 'any' : undefined}
      aria-label={label}
      {disabled}
      value={String(value)}
      oninput={(e) =>
        update(
          field.kind === 'number' && e.currentTarget.value
            ? e.currentTarget.valueAsNumber
            : e.currentTarget.value,
        )}
    />
  {/if}
</div>

<style>
  .cell {
    display: grid;
    min-width: 0;
    gap: 6px;
    text-align: left;
    font-size: 14px;
    font-weight: 400;
    grid-template-columns: minmax(0, 1fr);
  }
  .caption {
    font-weight: 500;
    overflow-wrap: anywhere;
  }
  .person,
  .chips,
  .chips button {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .person span {
    flex: 1;
    overflow-wrap: anywhere;
  }
  .person button {
    width: 28px;
    height: 28px;
    border-radius: 5px;
    flex: none;
  }
  .person button:hover {
    background: var(--nr-column);
  }
  .chips {
    flex-wrap: wrap;
  }
  .chips button {
    padding: 4px 8px;
    background: var(--nr-column);
    border-radius: 5px;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  .chips button:hover {
    background: var(--nr-selection);
  }
  .cell input[type='checkbox'] {
    width: 18px;
    height: 18px;
  }
  .compact {
    gap: 2px;
  }
  .compact :global(.nr-select),
  .compact :global(.date-field) {
    width: 100%;
    min-width: 0;
  }
  .compact :global(button.trigger),
  .compact input.nr-field {
    width: 100%;
    padding: 4px;
    min-height: 32px;
    background: transparent;
    border: 1px solid transparent;
    box-shadow: none;
    font-size: 14px;
    justify-content: space-between;
  }
  .compact :global(button.trigger:hover),
  .compact input.nr-field:hover {
    background: var(--nr-pale);
    border-color: var(--nr-line);
  }
  .compact .person {
    padding-left: 4px;
  }
</style>
