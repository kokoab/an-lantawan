<script lang="ts">
import type { Person, Project, Stage as StageKey } from '../../../core/newsroom';
import Avatar from '../Avatar.svelte';
import Icon from '../Icon.svelte';
import Stage from '../Stage.svelte';
import MemberPicker from './MemberPicker.svelte';

let {
  draft = $bindable(),
  people,
  changed,
}: {
  draft: Omit<Project, 'id'>;
  people: Person[];
  changed: () => void;
} = $props();
let editing = $state<StageKey>();
let dragged = $state<number>();
const board = $derived(people.filter((p) => p.roleId === 3));
function reorder(from: number, to: number) {
  if (from === to) return;
  const [item] = draft.columns.splice(from, 1);
  draft.columns.splice(to, 0, item);
  changed();
}
</script>
<div class="nr-stack">
  <section class="nr-panel">
    <h2>Board stages</h2>
    <p>Drag stages to reorder them or choose Move. Backlog stays outside the board.</p>
    <ol>
      {#each draft.columns as column,i (column.stage)}
        <li draggable={editing!==column.stage} ondragstart={event=>{dragged=i;event.dataTransfer?.setData('text/plain',column.stage)}} ondragend={()=>dragged=undefined}
          ondragover={event=>event.preventDefault()} ondrop={event=>{event.preventDefault();if(dragged!==undefined)reorder(dragged,i);dragged=undefined}}>
          <Icon name="grip-vertical" size={16}/>
          {#if editing===column.stage}
            <input aria-label="Stage name" class="nr-field" required maxlength="60" bind:value={column.name} oninput={changed} onkeydown={event=>{if(event.key==='Enter'){event.preventDefault();editing=undefined}}}/>
          {:else}<span><Stage stage={column.stage} label={column.name}/></span>{/if}
          <label>Move <Icon name="chevron-down" size={16}/>
            <select aria-label={'Move '+column.name} value={i} onchange={event=>reorder(i,Number(event.currentTarget.value))}>
              {#each draft.columns as _,pos}<option value={pos}>Position {pos+1}</option>{/each}
            </select>
          </label>
          <button type="button" class="nr-icon-button" title={editing===column.stage?'Done':'Rename stage'} aria-label={editing===column.stage?'Done':'Rename '+column.name} onclick={()=>editing=editing===column.stage?undefined:column.stage}><Icon name={editing===column.stage?'check':'pencil'} size={16}/></button>
        </li>
      {/each}
    </ol>
  </section>
</div>
<section class="nr-panel">
  <h2>Default reviewers</h2>
  <div class="body">
    <details open>
      <summary><Icon name="users"/> Current Editorial Board</summary>
      {#each board as person}<div class="nr-row"><Avatar {person}/>{person.name}</div>{/each}
    </details>
    <small>New tickets include the whole current board. Checks are optional.</small>
  </div>
  <div class="body">
    <MemberPicker people={people.filter(p=>p.roleId!==3)} bind:ids={draft.reviewerIds} {changed} label="Additional reviewers"/>
  </div>
</section>
<style>
  section{align-self:start;width:100%;border-radius:6px;border-color:var(--grey-300)}
  h2,.body,p,li{padding:16px 20px}
  p,.body,li{border-top:1px solid var(--grey-300)}
  ol{list-style:none;padding:0}
  li{display:flex;align-items:center;gap:10px;min-height:64px;padding:12px 16px;cursor:grab}
  li span{min-width:0;overflow:hidden}
  li label{margin-left:auto;display:flex;align-items:center;gap:6px;position:relative;min-height:36px}
  li label:focus-within{outline:2px solid var(--nr-focus)}
  select{position:absolute;inset:0;width:100%;opacity:0}
  label,summary{font-weight:500;font-size:14px}
  small{font-size:13px;line-height:18px;display:block;color:var(--nr-muted);margin-top:12px}
  summary{cursor:pointer;min-height:32px}
  .nr-row{min-height:40px;gap:10px}
  @media(max-width:520px){h2,p,.body,li{padding-inline:12px}li{gap:5px}}
</style>
