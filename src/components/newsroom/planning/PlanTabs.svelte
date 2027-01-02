<script lang="ts">
import { tick } from 'svelte';
import Icon from '../Icon.svelte';
import { slidingUnderline } from '../slidingUnderline';
import Popover from './Popover.svelte';
import { duplicateRow, duplicateTab, newTab, type PlanDocument, type PlanTab } from './plan';

let {
  doc = $bindable(),
  active,
  removeTable,
  select,
  editable,
  change,
}: {
  doc: PlanDocument;
  active: PlanTab;
  removeTable: () => void;
  select: (id: string) => void;
  editable: boolean;
  change: () => void;
} = $props();
const tabs = $derived(doc.tabs.filter((t) => !t.archived));
const archived = $derived(doc.tabs.filter((t) => t.archived));
let input = $state.raw<HTMLInputElement>();
let editing = $state('');
let name = $state('');
let root: HTMLDivElement;
async function rename(tab: PlanTab) {
  editing = tab.id;
  name = tab.name;
  await tick();
  input?.select();
}
function finish(tab: PlanTab) {
  if (editing !== tab.id) return;
  editing = '';
  if (editable && name.trim() && name.trim() !== tab.name) {
    tab.name = name.trim();
    change();
  }
}
async function show(tab: PlanTab) {
  select(tab.id);
  await tick();
  root
    .querySelector<HTMLElement>('[aria-current="page"]')
    ?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}
const copies = $derived(doc.rows.filter((r) => r.tabId === active.id));
function add(duplicate = false) {
  if (!editable || doc.tabs.length >= 100) return;
  const tab = duplicate ? duplicateTab($state.snapshot(active)) : newTab('New tab');
  if (duplicate) {
    if (doc.rows.length + copies.length > 500) return;
    doc.rows.push(...$state.snapshot(copies).map((row) => duplicateRow(row, tab.id)));
  }
  doc.tabs.push(tab);
  change();
  void show(tab);
  void rename(tab);
}
function move(by: number) {
  const next = tabs[tabs.indexOf(active) + by];
  if (!next) return;
  const a = doc.tabs.indexOf(active);
  const b = doc.tabs.indexOf(next);
  // Publish the new order in one assignment. Removing the active tab first would
  // briefly select the fallback tab and insert that tab twice.
  const ordered = [...doc.tabs];
  [ordered[a], ordered[b]] = [ordered[b], ordered[a]];
  doc.tabs = ordered;
  change();
}
function archive(tab: PlanTab) {
  if (!tab.archived && tabs.length === 1) return;
  tab.archived = !tab.archived;
  change();
  void show(tab.archived ? tabs[0] : tab);
}
</script>
<div class="strip" role="navigation" aria-label="Plan tabs">
  <div class="tabs" bind:this={root} use:slidingUnderline>
    {#each tabs as tab (tab.id)}
      <div class="tab" class:active={tab.id===active.id}>
        {#if editable && editing===tab.id}
          <input aria-label="Tab name" maxlength="80" bind:this={input} bind:value={name} onblur={()=>finish(tab)}
            onkeydown={e=>{if(e.key==='Enter'&&!e.isComposing)finish(tab);else if(e.key==='Escape'){e.preventDefault();editing=''}}}/>
        {:else}
          <button class="label" aria-current={tab.id===active.id?'page':undefined} title={tab.name} onclick={()=>show(tab)} ondblclick={()=>editable&&rename(tab)}>{tab.name}</button>
          {#if editable && tab.id===active.id}
            <Popover label={'Manage '+tab.name}>
              {#snippet children(close)}
                <button onclick={()=>{close();void rename(tab)}}><Icon name="pencil" size={16}/>Rename</button>
                <button disabled={doc.tabs.length>=100||doc.rows.length+copies.length>500} onclick={()=>{close();add(true)}}><Icon name="copy" size={16}/>Duplicate as drafts</button>
                <button disabled={tabs[0]===tab} onclick={()=>{close();move(-1)}}><Icon name="arrow-left" size={16}/>Move left</button>
                <button disabled={tabs.at(-1)===tab} onclick={()=>{close();move(1)}}><Icon name="arrow-right" size={16}/>Move right</button>
                {#if tab.table && !tab.tableHidden}
                  <button onclick={()=>{close();removeTable()}}><Icon name="trash-2" size={16}/>Remove ticket table</button>
                {/if}
                <button disabled={tabs.length===1} onclick={()=>{close();archive(tab)}}><Icon name="archive" size={16}/>Archive tab</button>
              {/snippet}
            </Popover>
          {/if}
        {/if}
      </div>
    {/each}
  </div>
  {#if editable}
    <button class="nr-icon-button" aria-label="Add tab" title="Add tab" disabled={doc.tabs.length>=100} onclick={()=>add()}><Icon name="plus" size={17}/></button>
    {#if archived.length}
      <Popover icon="archive" label="Archived tabs">
        {#snippet children(close)}
          <strong>Restore tab</strong>
          {#each archived as tab (tab.id)}
            <button onclick={()=>{close();archive(tab)}}><Icon name="undo-2" size={16}/>{tab.name}</button>
          {/each}
        {/snippet}
      </Popover>
    {/if}
  {/if}
</div>
<style>
  .strip,.tabs,.tab{display:flex;align-items:center;gap:4px;min-width:0}
  .strip{margin-bottom:12px}
  .tabs{overflow-x:auto;scrollbar-width:thin}
  .tab{flex:none;border-radius:6px;padding:2px;gap:0}
  .tabs{box-shadow:inset 0 -1px var(--nr-line)}
  .label{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:min(260px,55vw);padding:6px 10px;min-height:32px;font-size:14px;font-weight:500;color:var(--nr-muted)}
  .label:hover,.active .label{color:var(--ink)}
  .active .label{font-weight:600;padding-right:4px}
  input{margin:2px 4px;background:var(--nr-surface);border:1px solid var(--nr-border);padding:4px 8px;border-radius:4px;max-width:min(220px,60vw);font-size:14px}
  @media(max-width:767px){.label{min-height:44px}input{font-size:16px}}
</style>
