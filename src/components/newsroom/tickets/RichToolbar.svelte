<script lang="ts">
import type { Editor } from '@tiptap/core';
import { tick } from 'svelte';
import Icon from '../Icon.svelte';
import Select from '../Select.svelte';
import { https } from './editorial';

let {
  editor,
  disabled = false,
  onattach,
  headingChoices = false,
  validLink = https,
  linkError = 'Use an address starting with https://.',
}: {
  editor: Editor;
  disabled?: boolean;
  onattach?: () => void;
  headingChoices?: boolean;
  validLink?: (href: string) => boolean;
  linkError?: string;
} = $props();
const buttons = [
  ['undo', 'undo-2', 'Undo'],
  ['redo', 'redo-2', 'Redo'],
  ['heading', 'heading', 'Heading'],
  ['bold', 'bold', 'Bold'],
  ['italic', 'italic', 'Italic'],
  ['underline', 'underline', 'Underline'],
  ['bulletList', 'list', 'Bulleted list'],
  ['orderedList', 'list-ordered', 'Numbered list'],
  ['link', 'link-2', 'Insert link'],
];
let active = $state<string[]>([]);
let url = $state('');
let linking = $state(false);
let bad = $state(false);
let input = $state<HTMLInputElement>();
let styleName = $state('Normal text');
function changeStyle(style: string) {
  if (style === 'Normal text') editor.chain().focus().setParagraph().run();
  else
    editor
      .chain()
      .focus()
      .setHeading({ level: style === 'Heading' ? 2 : 3 })
      .run();
}
$effect(() => {
  const current = editor;
  function update() {
    styleName = current.isActive('heading', { level: 2 })
      ? 'Heading'
      : current.isActive('heading', { level: 3 })
        ? 'Subheading'
        : 'Normal text';
    active = buttons.filter(([cmd]) => current.isActive(cmd)).map(([cmd]) => cmd);
  }
  let listening = true;
  function schedule() {
    // The editor can blur while Svelte is removing the toolbar from the DOM.
    queueMicrotask(() => {
      if (listening && !current.isDestroyed) update();
    });
  }
  current.on('transaction', schedule);
  update();
  return () => {
    listening = false;
    current.off('transaction', schedule);
  };
});
async function format(key: string) {
  if (disabled || editor.isDestroyed) return;
  const chain = editor.chain().focus();
  switch (key) {
    case 'undo':
      chain.undo().run();
      break;
    case 'redo':
      chain.redo().run();
      break;
    case 'bold':
      chain.toggleBold().run();
      break;
    case 'italic':
      chain.toggleItalic().run();
      break;
    case 'underline':
      chain.toggleUnderline().run();
      break;
    case 'heading':
      chain.toggleHeading({ level: 2 }).run();
      break;
    case 'bulletList':
      chain.toggleBulletList().run();
      break;
    case 'orderedList':
      chain.toggleOrderedList().run();
      break;
    case 'link':
      linking = !linking;
      bad = false;
      url = editor.getAttributes('link').href ?? '';
      await tick();
      if (linking) input?.focus();
      else editor.commands.focus();
  }
}
export function toggleLink() {
  void format('link');
}
function apply(remove = false) {
  const href = url.trim();
  if (!remove && !validLink(href)) {
    bad = true;
    input?.focus();
    return;
  }
  const chain = editor.chain().focus().extendMarkRange('link');
  if (remove) chain.unsetLink().run();
  else if (editor.state.selection.empty && !editor.isActive('link'))
    chain
      .insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] })
      .run();
  else chain.setLink({ href }).run();
  linking = false;
}
</script>
<div class="tools" role="group" aria-label="Text formatting">
  {#each buttons as [cmd,icon,label],index}
    {#if index===2||index===6}<span class="separator"></span>{/if}
    {#if cmd==='heading'&&headingChoices}
      <div class="styles"><Select label="Paragraph style" value={styleName} options={['Normal text','Heading','Subheading']} onchange={changeStyle} compact hideLabel searchable={false} {disabled}/></div>
    {:else}
    <button class="nr-icon-button" type="button" aria-label={label} title={label} aria-pressed={index>1?active.includes(cmd):undefined} {disabled}
      onmousedown={e=>e.preventDefault()} onclick={()=>format(cmd)}>
      {#if icon==='heading'}<strong>H</strong>{:else}<Icon name={icon} size={16}/>{/if}
    </button>
    {/if}
  {/each}
  {#if onattach}<button class="nr-icon-button attach" type="button" aria-label="Attach images" title="Attach images" {disabled} onclick={onattach}><Icon name="image" size={17}/></button>{/if}
</div>
{#if linking}
  <div class="link nr-row">
    <input type="url" class="nr-field" aria-label="Link address" placeholder="https://" {disabled} bind:this={input} bind:value={url} oninput={()=>bad=false} onkeydown={e=>{
      if(e.key==='Enter'){e.preventDefault();apply()}
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();linking=false;editor.commands.focus()}
    }}/>
    <button class="nr-button" type="button" {disabled} onclick={()=>apply()}>Apply</button>
    {#if active.includes('link')}<button class="nr-button quiet" type="button" {disabled} onclick={()=>apply(true)}>Remove</button>{/if}
    <button type="button" class="nr-icon-button" aria-label="Cancel link" onclick={()=>{linking=false;editor.commands.focus()}}><Icon name="x" size={16}/></button>
    {#if bad}<p role="alert" class="nr-error">Use an address starting with https://.</p>{/if}
  </div>
{/if}
<style>
  .tools,.link{display:flex;align-items:center;flex-wrap:wrap;gap:2px;padding:5px 8px;border-bottom:1px solid var(--nr-line);background:var(--nr-pale)}
  .styles{width:148px}
  .tools{border-radius:6px 6px 0 0}
  .tools button{width:32px;min-height:32px;border-radius:4px}
  .tools button{transition:transform 120ms,background-color 120ms}
  .tools button:active:not(:disabled){transform:scale(.92)}
  button[aria-pressed=true]{background:var(--nr-toolbar-active-bg);color:var(--nr-toolbar-active)}
  .separator{width:1px;height:18px;background:var(--nr-border);margin:0 4px}
  .attach{margin-left:auto}
  .link{gap:6px}.link input{flex:1 1 150px;min-height:34px;padding:5px 8px;font-size:14px}
  .link p{width:100%;font-size:13px}
  @media(max-width:600px){.tools{gap:4px}.tools button{width:36px;min-height:36px}.link input{font-size:16px}}
</style>
