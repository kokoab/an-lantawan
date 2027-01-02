<script lang="ts" generics="T extends string | number">
import { tick } from 'svelte';
import type { Person, Project } from '../../core/newsroom';
import Avatar from './Avatar.svelte';
import { anchorPicker } from './anchorPicker';
import Icon from './Icon.svelte';
import ProjectLogo from './ProjectLogo.svelte';

type Option = {
  value: T;
  label: string;
  description?: string;
  person?: Pick<Person, 'name' | 'avatarUrl'>;
  project?: Pick<Project, 'prefix' | 'logo' | 'logoUrl'>;
  icon?: string;
  manual?: boolean;
  disabled?: boolean;
};
let {
  label,
  options,
  value = $bindable(),
  onchange,
  hideLabel = false,
  placeholder = 'Choose an option',
  searchable = true,
  disabled = false,
  required = false,
  compact = false,
  name,
  heading = false,
  picker = false,
  triggerId,
  onpickquery,
  searchOptions,
}: {
  label: string;
  options: readonly (T | Option)[];
  value?: T;
  onchange?: (value: T) => void;
  hideLabel?: boolean;
  placeholder?: string;
  searchable?: boolean;
  disabled?: boolean;
  required?: boolean;
  compact?: boolean;
  name?: string;
  heading?: boolean;
  picker?: boolean;
  triggerId?: string;
  onpickquery?: (query: string) => void;
  searchOptions?: (query: string) => Option[];
} = $props();
const uid = $props.id();
const id = $derived(triggerId ?? uid);
let button: HTMLButtonElement;
let popup = $state.raw<HTMLDivElement>();
let search = $state.raw<HTMLInputElement>();
let list = $state.raw<HTMLDivElement>();
let open = $state(false);
let query = $state('');
let active = $state(-1);
const choices = $derived<Option[]>(
  options.map((o) => (typeof o === 'object' ? o : { value: o, label: String(o) })),
);
const selected = $derived(choices.find((o) => o.value === value));
const filtered = $derived(
  searchOptions
    ? searchOptions(query)
    : choices.filter(
        (o) =>
          !query.trim() ||
          `${o.label} ${o.description ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()),
      ),
);
const currentId = $derived(open && filtered[active] ? id + '-option-' + active : undefined);
function close(restore = true) {
  if (!open) return;
  open = false;
  if (restore) button.focus({ preventScroll: true });
}
function pick(option?: Option) {
  if (!option || option.disabled) return;
  close();
  if (!picker && value === option.value) return;
  if (!picker) value = option.value;
  onpickquery?.(query);
  onchange?.(option.value);
}
function reveal(index: number) {
  active = index;
  void tick().then(() => {
    if (open && index >= 0) list?.children[index]?.scrollIntoView({ block: 'nearest' });
  });
}
async function show(text = '') {
  if (disabled || open) return;
  query = text;
  open = true;
  await tick();
  if (!open) return;
  const index = filtered.findIndex((o) => o.value === value && !o.disabled);
  reveal(index < 0 ? firstChoice() : index);
  search?.focus({ preventScroll: true });
}
function firstChoice() {
  const index = filtered.findIndex((o) => !o.disabled);
  return filtered[index]?.manual ? -1 : index;
}
function keys(e: KeyboardEvent) {
  if (e.isComposing) return;
  if (!open) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      void show();
    } else if (
      searchable &&
      e.key.length === 1 &&
      e.key !== ' ' &&
      !e.altKey &&
      !e.ctrlKey &&
      !e.metaKey
    ) {
      e.preventDefault();
      void show(e.key);
    }
    return;
  }
  if (e.key === 'Tab') {
    close(false);
    return;
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    close();
  } else if (e.key === 'Enter' || (!searchable && e.key === ' ')) {
    e.preventDefault();
    pick(filtered[active]);
  } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault();
    const dir = e.key === 'ArrowUp' ? -1 : 1;
    for (let i = 1; i <= filtered.length; i++) {
      const start = active < 0 && dir < 0 ? 0 : active;
      const next = (start + dir * i + filtered.length) % filtered.length;
      if (!filtered[next].disabled) {
        reveal(next);
        break;
      }
    }
  } else if (!searchable && (e.key === 'Home' || e.key === 'End')) {
    e.preventDefault();
    reveal(
      e.key === 'Home'
        ? filtered.findIndex((o) => !o.disabled)
        : filtered.findLastIndex((o) => !o.disabled),
    );
  }
}
$effect(() => {
  if (!open || !popup) return;
  const panel = popup;
  if (disabled) {
    close(false);
    return;
  }
  return anchorPicker(button, panel, () => close(false));
});
</script>

<div class="nr-select" class:compact class:heading>
  {#if !hideLabel}<label for={id}>{label}</label>{/if}
  <button type="button" {id} bind:this={button} class="trigger" {disabled}
    aria-label={hideLabel ? label + ', ' + (selected?.label ?? placeholder) : undefined}
    aria-expanded={open} aria-haspopup="listbox" aria-controls={open?id+'-list':undefined}
    onkeydown={keys} onclick={()=>open?close():show()}>
    {#if selected?.project}<ProjectLogo project={selected.project} size={20}/>{/if}
    {#if selected?.person}<span class="option-avatar" aria-hidden="true"><Avatar person={selected.person} size={24}/></span>{/if}
    <span class:nr-muted={!selected}>{selected?.label??placeholder}</span><Icon name="chevron-down" size={16}/>
  </button>
  {#if name || required}
    <select hidden tabindex="-1" {required} {disabled} {name} oninvalid={e=>{e.preventDefault();void show()}}>
      <option value={selected?.value??''}>{selected?.label??''}</option>
    </select>
  {/if}
  {#if open}
    <div class="choices" popover="manual" bind:this={popup}>
      {#if searchable}
        <div class="search">
          <Icon name="search" size={16}/>
          <input bind:this={search} role="combobox" aria-label={'Search '+label.toLowerCase()} aria-autocomplete="list"
            aria-controls={id+'-list'} aria-expanded="true" aria-activedescendant={currentId}
            placeholder="Search" autocomplete="off" value={query} onkeydown={keys}
            oninput={e=>{query=e.currentTarget.value;reveal(firstChoice())}}/>
        </div>
      {/if}
      <div class="options" id={id+'-list'} bind:this={list} role="listbox" aria-label={label}>
        {#each filtered as choice,i}
          <button type="button" role="option" id={id+'-option-'+i} tabindex="-1"
            disabled={choice.disabled} aria-selected={choice.value===value} class:active={active===i}
            onmousedown={e=>e.preventDefault()} onpointermove={()=>{if(!choice.disabled)active=i}}
            onclick={()=>pick(choice)}>
            {#if choice.icon}<Icon name={choice.icon} size={16}/>{/if}
            {#if choice.project}<ProjectLogo project={choice.project} size={22}/>{/if}
            {#if choice.person}<span class="option-avatar" aria-hidden="true"><Avatar person={choice.person} size={28}/></span>{/if}
            <span class="copy">{choice.label}{#if choice.description}<small>{choice.description}</small>{/if}</span>
            {#if choice.value===value}<Icon name="check" size={16}/>{/if}
          </button>
        {/each}
      </div>
      {#if !filtered.length}<p role="status">No matches</p>{/if}
    </div>
  {/if}
</div>

<style>
  .nr-select{min-width:0;display:grid;gap:6px;text-align:left}
  label{font-weight:500;font-size:14px}
  .trigger{width:100%;min-width:0;justify-content:space-between;min-height:42px;padding:8px 12px;color:var(--nr-dark);font-size:15px;line-height:20px;font-weight:400;border:1px solid var(--nr-field-border);border-radius:6px;background:var(--nr-surface)}
  .trigger span:last-of-type{flex:1;text-align:left}
  .trigger span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .trigger:hover:not(:disabled){background:var(--nr-pale)}
  .trigger[aria-expanded=true]{border-color:var(--nr-field-open);box-shadow:none;outline:none}
  .compact .trigger{min-height:36px;padding:6px 10px;font-size:14px}
  .heading .trigger{font-size:24px;line-height:32px;letter-spacing:-.02em;font-weight:600;gap:14px;background:transparent;padding:4px 6px;border-color:transparent;color:var(--ink)}
  .heading .trigger:hover,.heading .trigger[aria-expanded=true]{color:var(--ink);box-shadow:none}
  .choices{position:fixed;z-index:20;inset:auto;margin:0;padding:4px;background:var(--nr-surface);border:1px solid var(--nr-border);border-radius:8px;box-shadow:0 6px 18px #19212b21;color:var(--nr-dark);font:400 14px/20px var(--font);overflow:hidden;animation:select-in var(--t-hover) var(--settle)}
  .choices:popover-open{display:flex;flex-direction:column}
  @supports not selector(:popover-open){.choices{display:flex;flex-direction:column}}
  @keyframes select-in{from{opacity:0;transform:translateY(-3px)}}
  .search{display:flex;flex:none;align-items:center;gap:8px;padding-inline:10px;margin-bottom:4px;border-bottom:1px solid var(--nr-line);color:var(--nr-muted)}
  .search input{appearance:none;background:transparent;width:100%;height:38px;color:var(--nr-dark);border:0;padding:0}
  .search input:focus-visible{outline-color:transparent}
  .options{overflow:auto;overscroll-behavior:contain;min-height:0}
  .options button{display:flex;width:100%;text-align:left;justify-content:space-between;min-height:36px;padding:8px 10px;overflow-wrap:anywhere;border-radius:4px}
  .options button[aria-selected=true]{font-weight:600;background:var(--nr-option-selected)}
  .options button.active{background:var(--nr-option-active)}
  .options .copy{flex:1}
  .option-avatar{display:flex;flex:none}
  .options button[aria-selected=true].active{background:var(--nr-selection)}
  .options small{font-size:12px;line-height:16px;font-weight:400;display:block;color:var(--nr-muted)}
  .choices p{padding:12px;color:var(--nr-muted)}
  @media(max-width:767px){.trigger,.compact .trigger,.options button{min-height:44px}.trigger,.search input{font-size:16px}.heading .trigger{font-size:21px}}
</style>
