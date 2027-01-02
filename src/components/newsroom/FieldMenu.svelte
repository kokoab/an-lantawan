<script lang="ts">
import { tick } from 'svelte';
import type { Project, WorkspaceProps } from '../../core/newsroom';
import { fieldKinds, type ProjectField, projectFields } from '../../core/newsroom-fields';
import { anchorPicker } from './anchorPicker';
import { confirmDiscard } from './discard';
import Icon from './Icon.svelte';
import ProjectLogo from './ProjectLogo.svelte';
import Select from './Select.svelte';
import { failure } from './tickets/editorial';

let {
  field,
  fields,
  project,
  mutate,
  hide,
  canManage,
  apply,
}: {
  field?: ProjectField;
  fields: ProjectField[];
  project: Project;
  mutate: WorkspaceProps['mutate'];
  hide?: () => void;
  canManage: boolean;
  apply?: (fields: ProjectField[]) => void;
} = $props();
const uid = $props.id();
const index = $derived(fields.findIndex((f) => f.id === field?.id));
// The plan omits workflow status, but saving a column edit must retain the project field.
const previous = $derived(
  fields.findLastIndex((f, i) => i < index && (apply || f.kind !== 'status')),
);
const following = $derived(fields.findIndex((f, i) => i > index && (apply || f.kind !== 'status')));
const locked = $derived(field?.kind === 'title' || field?.kind === 'status');
const available = $derived(
  projectFields(project).filter((f) => !fields.some((item) => item.id === f.id)),
);
const kinds = Object.entries(fieldKinds)
  .filter(([key]) => !['title', 'tags', 'status'].includes(key))
  .map(([value, label]) => ({ value: value as ProjectField['kind'], label }));
let trigger = $state<HTMLButtonElement>();
let menu = $state<HTMLDivElement>();
let dialog = $state<HTMLDialogElement>();
let editing = $state<ProjectField>();
let options = $state('');
let insert = $state(0);
let busy = $state(false);
let error = $state('');
let open = $state(false);
$effect(() => {
  if (!menu || !open || !trigger) return;
  const el = menu;
  const cleanup = anchorPicker(trigger, el, () => (open = false), 224);
  const close = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      open = false;
      trigger?.focus();
    }
  };
  el.addEventListener('keydown', close);
  el.querySelector('button')?.focus();
  return () => {
    cleanup();
    el.removeEventListener('keydown', close);
  };
});
async function edit(current?: ProjectField, position = fields.length) {
  open = false;
  error = '';
  insert = position;
  editing = current
    ? { ...current }
    : { id: 'custom-' + crypto.randomUUID(), kind: 'text', name: '' };
  options = editing.options?.join('\n') ?? '';
  await tick();
  dialog?.showModal();
  dialog?.querySelector('input')?.focus();
}
async function save(next: ProjectField[]) {
  if (busy) return;
  busy = true;
  error = '';
  try {
    if (apply) apply(next);
    else
      await mutate('saveFields', {
        projectId: project.id,
        fields: next,
        previousFields: project.fields ?? null,
      });
    open = false;
    dialog?.close();
  } catch (e) {
    error = failure(e);
  } finally {
    busy = false;
  }
}
function submit() {
  if (!editing) return;
  const updated = { ...editing, name: editing.name.trim() };
  if (!updated.name) {
    error = 'Enter a column name.';
    return;
  }
  if (
    fields.some((f) => f.id !== updated.id && f.name.toLowerCase() === updated.name.toLowerCase())
  ) {
    error = 'Choose a different column name.';
    return;
  }
  if (updated.kind === 'select' || updated.kind === 'multi') {
    const labels = options
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    if (
      !labels.length ||
      labels.length > 100 ||
      labels.some((s) => s.length > 80) ||
      new Set(labels.map((s) => s.toLowerCase())).size !== labels.length
    ) {
      error = 'Use 1–100 different options, up to 80 characters each.';
      return;
    }
    updated.options = labels;
  }
  if (updated.required) updated.hidden = false;
  const next = fields.slice();
  const existing = fields.findIndex((f) => f.id === updated.id);
  next.splice(existing < 0 ? insert : existing, existing < 0 ? 0 : 1, updated);
  void save(next);
}
function move(to: number) {
  const next = fields.slice();
  next.splice(to, 0, ...next.splice(index, 1));
  void save(next);
}
async function remove() {
  if (!field || locked) return;
  open = false;
  if (
    await confirmDiscard({
      title: 'Delete ' + field.name + '?',
      message:
        'This removes the column from every tab and ticket in ' +
        project.name +
        (field.kind === 'people'
          ? '. Existing assignments stay under Other assignees. You can hide the column instead.'
          : '. Existing values will no longer be visible. You can hide the column instead.'),
      confirm: 'Delete from project',
      cancel: 'Keep column',
    })
  ) {
    await save(fields.filter((f) => f.id !== field?.id));
  }
}
</script>

{#if canManage || hide}
  <button
    type="button"
    class="nr-icon-button field-command"
    bind:this={trigger}
    disabled={busy}
    aria-label={field ? 'Column options for ' + field.name : 'Add column'}
    title={field ? 'Column options' : 'Add column'}
    aria-expanded={open}
    onclick={() => {
      error = '';
      if (!field && !available.length) void edit();
      else open = !open;
    }}
  >
    <Icon name={field ? 'ellipsis' : 'plus'} size={16} />
  </button>
  {#if open}
    <div class="menu" bind:this={menu} popover="manual">
      {#if canManage && field}
        <button type="button" onclick={() => edit(field)}><Icon name="pencil" size={16}/>Edit column</button>
        <button type="button" disabled={previous < 0 || busy} onclick={() => move(previous)}>
          <Icon name={apply ? 'arrow-up' : 'arrow-left'} size={16}/>
          Move {apply ? 'up' : 'left'}
        </button>
        <button
          type="button"
          disabled={following < 0 || busy}
          onclick={() => move(following)}
        >
          <Icon name={apply ? 'arrow-down' : 'arrow-right'} size={16}/>
          Move {apply ? 'down' : 'right'}
        </button>
        <button type="button" disabled={fields.length >= 60} onclick={() => edit(undefined, index)}>
          <Icon name={apply ? 'insert-above' : 'insert-left'} size={16}/>
          Insert {apply ? 'above' : 'left'}
        </button>
        <button type="button" disabled={fields.length >= 60} onclick={() => edit(undefined, index + 1)}>
          <Icon name={apply ? 'insert-below' : 'insert-right'} size={16}/>
          Insert {apply ? 'below' : 'right'}
        </button>
      {:else if canManage}
        <button type="button" disabled={fields.length >= 60} onclick={() => edit()}><Icon name="plus" size={16}/>New column</button>
        {#each available as item}
          <button
            type="button"
            disabled={fields.length >= 60}
            onclick={() => edit({ ...item, hidden: false })}
          >
            <Icon name="undo-2" size={16}/>Restore {item.name}
          </button>
        {/each}
      {/if}
      {#if hide && field && field.kind !== 'title'}<button
          type="button"
          onclick={() => {
            open = false;
            hide?.();
          }}
        >
          <Icon name="eye-off" size={16}/>Hide on this tab
        </button>{/if}
      {#if canManage && field && !locked}<button class="nr-error" type="button" onclick={remove}>
          <Icon name="trash-2" size={16}/>Delete from project
        </button>{/if}
    </div>
  {/if}
  <dialog
    bind:this={dialog}
    aria-labelledby={uid}
    onclose={() => {
      editing = undefined;
      trigger?.focus();
    }}
  >
    {#if editing}
      <div class="nr-stack">
        <h2 id={uid}>{editing.id === field?.id ? 'Edit column' : 'Add column'}</h2>
        <label>
          Column name<input
            class="nr-field"
            maxlength="80"
            bind:value={editing.name}
            onkeydown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submit();
              }
            }}
          />
        </label>
        {#if editing.id.startsWith('custom-') && editing.id !== field?.id}
          <Select label="Field type" options={kinds} bind:value={editing.kind} />
        {:else}<span class="nr-muted">{fieldKinds[editing.kind]} · <ProjectLogo {project} size={16}/> {project.name}</span>{/if}
        {#if editing.kind === 'select' || editing.kind === 'multi'}
          <label>
            Options, one per line<textarea rows="5" class="nr-field" bind:value={options}></textarea>
          </label>
        {/if}
        {#if editing.kind !== 'title' && editing.kind !== 'status'}
          <label class="check">
            <input type="checkbox" bind:checked={editing.required} />Required when creating tickets
          </label>
        {/if}
        <p class="nr-muted">This field is shared by all monthly plans in this project.</p>
        {#if error}<p class="nr-error" role="alert">{error}</p>{/if}
        <div class="nr-row">
          <button type="button" class="nr-button quiet" disabled={busy} onclick={() => dialog?.close()}>
            Cancel
          </button>
          <button type="button" class="nr-button primary" disabled={busy} onclick={submit}>
            {busy ? 'Saving…' : apply ? 'Apply' : 'Save column'}
          </button>
        </div>
      </div>
    {/if}
  </dialog>
  {#if error && !editing}<span class="nr-error" role="alert">{error}</span>{/if}
{/if}

<style>
  .field-command {
    width: 28px;
    height: 28px;
  }
  .menu,
  dialog {
    background: var(--nr-surface);
    color: var(--nr-dark);
    border: 1px solid var(--nr-line);
    border-radius: 10px;
    box-shadow: 0 8px 28px #10172221;
    font: 400 14px/20px var(--font);
    text-align: left;
    white-space: normal;
  }
  .menu {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 4px;
    overflow: auto;
  }
  .menu button {
    display: flex;
    align-items: center;
    gap: 10px;
    overflow-wrap: anywhere;
    width: 100%;
    justify-content: flex-start;
    min-height: 34px;
    padding: 6px 10px;
    border-radius: 5px;
    text-align: left;
  }
  .menu button.nr-error {
    border-top: 1px solid var(--nr-line);
    border-radius: 0 0 5px 5px;
    margin-top: 4px;
  }
  @media(max-width:767px) {
    .menu button { min-height: 44px; }
  }
  .menu button:hover:not(:disabled) {
    background: var(--nr-pale);
  }
  dialog {
    width: min(394px, calc(100vw - 24px));
    padding: 22px;
    animation: nr-enter var(--t-exit) var(--settle);
  }
  label {
    display: grid;
    gap: 6px;
    font-weight: 500;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .nr-row {
    justify-content: flex-end;
  }
</style>
