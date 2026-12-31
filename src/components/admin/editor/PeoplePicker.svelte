<script lang="ts">
/**
 * Picks the people for one credit: the chosen names as chips in order, then a box to type in.
 * Typing filters Staff. A name Staff doesn't have is added through its own option, so a
 * different capital never makes a second person. A comma-separated list still works on Enter.
 */

import CloseIcon from '../../../assets/icons/admin/close.svg?raw';
import {
  type CreditPerson,
  creditSuggestions,
  resolveCreditText,
  type StaffChoice,
} from '../../../core/people-search';

let {
  id,
  people,
  value = $bindable(),
}: {
  /** The id the field's label points at. */
  id: string;
  /** Everyone on Staff. */
  people: StaffChoice[];
  /** The chosen names, in order. */
  value: CreditPerson[];
} = $props();

interface Option {
  label: string;
  /** One person to add. */
  person?: CreditPerson;
  /** A typed list to add. */
  list?: string;
  /** Typed in full and not on Staff yet. */
  isNew?: boolean;
}

let query = $state('');
let open = $state(false);
let active = $state(0);
let said = $state('');
let focused = $state(false);
let input: HTMLInputElement;

const NOT_ADDED = 'Not added yet. Press Enter to add it.';

const asList = $derived(query.includes(','));
const found = $derived(creditSuggestions(asList ? '' : query, people, value));
function label(person: CreditPerson) {
  const matches = people.filter((p) => p.name.toLowerCase() === person.name.toLowerCase());
  const slug = matches.find((p) => p.id === person.id)?.slug;
  return matches.length > 1 && slug ? `${person.name} (${slug})` : person.name;
}

const options = $derived.by<Option[]>(() => {
  if (asList) {
    const result = resolveCreditText(query, people, value, true);
    const count = result ? result.length - value.length : 0;
    return count ? [{ label: `Add ${count} ${count === 1 ? 'name' : 'names'}`, list: query }] : [];
  }
  const list: Option[] = found.matches.map((person) => ({ label: label(person), person }));
  if (found.newName) {
    list.push({
      label: `Add “${found.newName}” as a new person`,
      person: { id: null, name: found.newName },
      isNew: true,
    });
  }
  return list;
});
const expanded = $derived(open && options.length > 0);
const pending = $derived(!focused && query.trim() !== '');
const current = $derived(options.length && active >= 0 ? Math.min(active, options.length - 1) : -1);

function commit(next: CreditPerson[]) {
  const added = next.slice(value.length);
  if (added.length) value = next;
  said = added.length ? `Added ${added.map(label).join(', ')}` : '';
  query = '';
  open = false;
  active = 0;
}

function choose(option: Option) {
  if (option.person) commit([...value, { id: option.person.id, name: option.person.name }]);
  else flush();
}

/** Deliberate saves add unfinished names only when the selection is unambiguous. */
export function flush() {
  if (!query) return true;
  const next = resolveCreditText(query, people, value, true);
  if (!next) {
    input.focus();
    return false;
  }
  commit(next);
  return true;
}

export function hasPending() {
  return query.trim() !== '';
}

function remove(index: number) {
  said = `Removed ${label(value[index])}`;
  value = value.filter((_, i) => i !== index);
  input.focus();
}

function onkeydown(event: KeyboardEvent) {
  if (event.isComposing) return;
  const last = options.length - 1;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    if (!expanded) {
      open = true;
      active = event.key === 'ArrowDown' ? 0 : Math.max(0, last);
      return;
    }
    const next = event.key === 'ArrowDown' ? current + 1 : current < 0 ? last : current - 1;
    active = (next + options.length) % options.length;
  } else if (event.key === 'Enter') {
    event.preventDefault();
    if (expanded && current >= 0) choose(options[current]);
    else if (query.trim()) open = true;
  } else if (event.key === 'Escape') {
    if (expanded) {
      event.preventDefault();
      open = false;
    } else if (query) {
      event.preventDefault();
      query = '';
    }
  } else if (event.key === 'Backspace' && !query && value.length) {
    remove(value.length - 1);
  }
}

function oninput(event: Event & { currentTarget: HTMLInputElement }) {
  const typed = event.currentTarget.value;
  const choices = creditSuggestions(typed, people, value).matches;
  active = typed.trim() && choices.filter((p) => p.name === choices[0]?.name).length <= 1 ? 0 : -1;
  open = true;
}

function onfocus() {
  focused = true;
  if (query.trim()) {
    active = -1;
    open = true;
  }
}

function onblur() {
  open = false;
  if (document.activeElement === input) return;
  focused = false;
  const next = resolveCreditText(query, people, value, false);
  if (next) commit(next);
  else said = NOT_ADDED;
}

function onclick() {
  if (!open && !query.trim()) active = -1;
  open = true;
}
</script>

<div class="picker">
  <div class="anchor">
    <div class="box">
      {#each value as person, i}
        {@const name = label(person)}
        <span class="chip">
          <span class="chip-name">{name}</span>
          <button class="chip-x" type="button" aria-label={`Remove ${name}`} onclick={() => remove(i)}>{@html CloseIcon}</button>
        </span>
      {/each}
      <input
        {id}
        bind:this={input}
        bind:value={query}
        type="text"
        role="combobox"
        autocomplete="off"
        spellcheck="false"
        placeholder={value.length ? '' : 'Type a name'}
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={`${id}-list`}
        aria-describedby={pending ? `${id}-note` : undefined}
        aria-activedescendant={expanded && current >= 0 ? `${id}-option-${current}` : undefined}
        {onkeydown}
        {oninput}
        {onclick}
        {onfocus}
        {onblur}
      />
    </div>
    <ul class="list" id={`${id}-list`} role="listbox" aria-label="People" hidden={!expanded}>
      {#each options as option, i}
        <li
          id={`${id}-option-${i}`}
          class="option"
          class:new={option.isNew}
          role="option"
          tabindex="-1"
          aria-selected={i === current}
          onpointerdown={(event) => event.preventDefault()}
          onmousemove={() => (active = i)}
          onclick={() => choose(option)}
        >{option.label}</li>
      {/each}
    </ul>
  </div>
  {#if query.trim()}
    <p class="note" id={`${id}-note`}>{pending ? NOT_ADDED : found.added ? `${found.added} is already added.` : ''}</p>
  {/if}
  <span class="visually-hidden" role="status">{said}</span>
</div>

<style>
  .anchor {
    position: relative;
  }
  .box {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    padding: 6px 8px;
    border: 1px solid var(--grey-300);
    background: var(--white);
  }
  .box:hover {
    border-color: var(--grey-600);
  }
  .box:focus-within {
    border-color: var(--ink);
    outline: 2px solid var(--ink);
    outline-offset: -1px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    max-width: 100%;
    border: 1px solid var(--grey-300);
    background: var(--grey-100);
    font-size: 14px;
    line-height: 20px;
  }
  .chip-name {
    min-width: 0;
    padding: 3px 0 3px 8px;
    overflow-wrap: anywhere;
  }
  .chip-x {
    display: grid;
    flex: none;
    place-items: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--grey-600);
    cursor: pointer;
  }
  .chip-x:hover {
    background: var(--grey-300);
    color: var(--ink);
  }
  .chip-x:focus-visible {
    outline: 2px solid var(--ink);
    outline-offset: -2px;
    color: var(--ink);
  }
  .chip-x :global(svg) {
    width: 12px;
    height: 12px;
  }
  .box input {
    flex: 1 1 80px;
    width: auto;
    min-width: 0;
    min-height: 28px;
    padding: 0 4px;
    border: 0;
    outline: 0;
    background: transparent;
  }
  .list {
    position: absolute;
    z-index: 10;
    top: 100%;
    right: 0;
    left: 0;
    margin: 4px 0 0;
    padding: 0;
    border: 1px solid var(--ink);
    background: var(--white);
    list-style: none;
  }
  .option {
    padding: 12px 12px 12px 10px;
    border-left: 2px solid transparent;
    font-size: 15px;
    line-height: 20px;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .option[aria-selected='true'] {
    border-left-color: var(--ink);
    background: var(--grey-100);
  }
  .option.new:not(:first-child) {
    border-top: 1px solid var(--grey-300);
    font-weight: 500;
  }
  .note {
    min-height: 18px;
    margin: 6px 0 0;
    font-size: 13px;
    line-height: 18px;
    color: var(--grey-600);
  }
</style>
