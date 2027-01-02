<script lang="ts">
import type { Project, WorkspaceProps } from '../../../core/newsroom';
import { fieldKinds, type ProjectField, projectFields } from '../../../core/newsroom-fields';
import FieldMenu from '../FieldMenu.svelte';
import Icon from '../Icon.svelte';

let {
  draft = $bindable(),
  project,
  data,
  mutate,
  changed,
}: {
  draft: Omit<Project, 'id'>;
  project: Project;
  data: WorkspaceProps['data'];
  mutate: WorkspaceProps['mutate'];
  changed: () => void;
} = $props();
const fields = $derived(projectFields(draft, data.sectionNames));
let drag = $state<number>();
function apply(next: ProjectField[]) {
  draft.fields = next;
  changed();
}
function drop(to: number) {
  const next = fields.slice();
  if (drag !== undefined && drag !== to) {
    next.splice(to, 0, ...next.splice(drag, 1));
    apply(next);
  }
  drag = undefined;
}
</script>

<section class="nr-panel">
  <header>
    <div>
      <h2>Project fields</h2>
      <p>Drag to reorder. Choose which columns new plan tabs show.</p>
    </div>
    <FieldMenu {project} {fields} {mutate} canManage {apply} />
  </header>
  <ol>
    {#each fields as field, i (field.id)}
      <li
        draggable="true"
        ondragstart={(e) => {
          drag = i;
          e.dataTransfer?.setData('text/plain', field.id);
        }}
        ondragend={() => (drag = undefined)}
        ondragover={(e) => e.preventDefault()}
        ondrop={(e) => {
          e.preventDefault();
          drop(i);
        }}
      >
        <Icon name="grip-vertical" size={16} />
        <div>
          <strong>{field.name}</strong>
          <p>{fieldKinds[field.kind]}{field.required || field.id === 'title' ? ' · Required' : ''}</p>
        </div>
        <label>
          <input
            type="checkbox"
            disabled={field.required || field.id === 'title'}
            checked={!field.hidden}
            onchange={() =>
              apply(fields.map((f) => (f.id === field.id ? { ...f, hidden: !f.hidden } : f)))}
          />Show
        </label>
        <FieldMenu {project} {fields} {field} {mutate} canManage {apply} />
      </li>
    {/each}
  </ol>
</section>
<section class="nr-panel defaults nr-stack">
  <h2>Ticket defaults</h2>
  <label>
    Reminder time in Manila<input
      class="nr-field"
      type="time"
      required
      bind:value={draft.reminderTime}
      oninput={changed}
    />
  </label>
  <p>Remind assignees the day before the event starts. Undated tickets only send assignment alerts.</p>
  <label>
    <input
      type="checkbox"
      bind:checked={draft.defaultFolder}
      onchange={() => {
        if (!draft.defaultFolder) draft.defaultDocument = false;
        changed();
      }}
    /> Create a Drive folder
  </label>
  <label>
    <input
      type="checkbox"
      bind:checked={draft.defaultDocument}
      onchange={() => {
        if (draft.defaultDocument) draft.defaultFolder = true;
        changed();
      }}
    /> Create a Google Doc
  </label>
  <p>These defaults apply when Google Drive is connected. You can change them on individual tickets.</p>
</section>

<style>
  section {
    min-width: 0;
    align-self: start;
  }
  header,
  li,
  label {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  header,
  li,
  .defaults {
    padding: 16px 18px;
  }
  header div,
  li div {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  ol {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  li {
    border-top: 1px solid var(--nr-line);
    cursor: grab;
    padding-block: 10px;
  }
  p {
    font-weight: 400;
    color: var(--nr-muted);
    font-size: 13px;
    line-height: 19px;
  }
  label {
    font-size: 14px;
    cursor: pointer;
  }
  strong {
    font-size: 14px;
    font-weight: 500;
  }
  .defaults label:first-of-type {
    display: grid;
    gap: 6px;
  }
  input[type='checkbox'] {
    width: 17px;
    height: 17px;
  }
</style>
