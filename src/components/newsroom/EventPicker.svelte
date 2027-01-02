<script lang="ts">
import type { WorkspaceData, WorkspaceProps } from '../../core/newsroom';
import { eventLabel } from '../../core/newsroom-fields';
import EventEditor from './EventEditor.svelte';
import Select from './Select.svelte';

let {
  data,
  projectId,
  mutate,
  value,
  onchange,
  label = 'Event',
  placeholder = 'Choose event',
  disabled = false,
  hideLabel = false,
  compact = false,
  picker = false,
  allowCreate = true,
}: {
  data: WorkspaceData;
  projectId: number;
  mutate: WorkspaceProps['mutate'];
  value?: number | null;
  onchange: (id: number | null) => void;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  hideLabel?: boolean;
  compact?: boolean;
  picker?: boolean;
  allowCreate?: boolean;
} = $props();
let creating = $state(false);
let suggested = $state('');
const events = $derived(
  (data.projectEvents ?? [])
    .filter((e) => e.projectId === projectId)
    .sort((a, b) => Number(a.completed) - Number(b.completed) || a.name.localeCompare(b.name))
    .map((e) => ({
      value: e.id,
      label: e.name,
      description: [
        e.completed ? 'Completed' : '',
        eventLabel({ eventDate: e.startDate, eventEnd: e.endDate }),
      ]
        .filter(Boolean)
        .join(' · '),
    })),
);
const canCreate = $derived(allowCreate && data.permissions.includes('tickets'));
function options(query: string) {
  const term = query.trim().toLowerCase();
  const matches = events.filter((e) => e.label.toLowerCase().includes(term));
  return [
    ...(!picker && value && !term ? [{ value: 0, label: 'No event' }] : []),
    ...matches,
    ...(canCreate && !matches.some((e) => e.label.toLowerCase() === term)
      ? [
          {
            value: -1,
            label: term ? 'Create “' + query.trim() + '”' : 'Create event',
            manual: true,
            icon: 'plus',
          },
        ]
      : []),
  ];
}
function pick(id: number) {
  if (id === -1) creating = true;
  else onchange(id || null);
}
</script>

<Select {label} {hideLabel} {compact} {disabled} {placeholder} picker
  options={events} value={picker ? undefined : (value ?? undefined)}
  searchOptions={options} onpickquery={(query)=>suggested=query.trim().slice(0,120)} onchange={pick}/>
{#if creating}
  <EventEditor {data} {projectId} {mutate} initialName={suggested}
    onclose={()=>creating=false} onsave={(id)=>{creating=false;onchange(id)}}/>
{/if}
