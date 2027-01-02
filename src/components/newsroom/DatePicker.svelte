<script lang="ts">
import { tick } from 'svelte';
import { manilaDay } from '../../core/sportsfest/display';
import { anchorPicker } from './anchorPicker';
import Icon from './Icon.svelte';
import { calendarDays } from './projects/display';

let {
  label,
  value = $bindable(''),
  disabled = false,
  required = false,
  hideLabel = false,
  placeholder = 'Select date',
  min,
  onchange,
}: {
  label: string;
  value?: string;
  disabled?: boolean;
  required?: boolean;
  hideLabel?: boolean;
  placeholder?: string;
  min?: string;
  onchange?: (day: string) => void;
} = $props();
const id = $props.id();
let button: HTMLButtonElement;
let popup = $state.raw<HTMLDivElement>();
let open = $state(false);
let invalid = $state(false);
let today = $state('');
let cursor = $state('');
const month = $derived(cursor.slice(0, 7));
const days = $derived(month ? calendarDays(month) : []);
const format = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' });
const full = format({ dateStyle: 'full' });
const heading = format({ month: 'long', year: 'numeric' });
const short = format({ dateStyle: 'medium' });
const utc = (day: string) => new Date(`${day}T00:00:00Z`);
function close(restore = true) {
  open = false;
  if (restore) button.focus({ preventScroll: true });
}
async function focusDay() {
  await tick();
  const cell = popup?.querySelector<HTMLButtonElement>('button[tabindex="0"]');
  cell?.focus({ preventScroll: true });
  cell?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function show() {
  today = manilaDay(new Date());
  cursor = value || today;
  if (min && cursor < min) cursor = min;
  open = true;
  void focusDay();
}
function choose(day: string) {
  if (min && day && day < min) return;
  invalid = required && !day;
  if (value !== day) {
    value = day;
    onchange?.(day);
  }
  close();
}
function shift(delta: number) {
  const start = utc(`${month}-01`);
  start.setUTCMonth(start.getUTCMonth() + delta + 1, 0);
  start.setUTCDate(Math.min(start.getUTCDate(), utc(cursor).getUTCDate()));
  if (start.getUTCFullYear() > 0 && start.getUTCFullYear() < 10000)
    cursor = start.toISOString().slice(0, 10);
  if (min && cursor < min) cursor = min;
}
function keys(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    close();
    return;
  }
  if (!(event.target instanceof HTMLElement && event.target.hasAttribute('data-day'))) return;
  const date = utc(cursor);
  const moves: Record<string, number> = {
    ArrowLeft: -1,
    ArrowRight: 1,
    ArrowUp: -7,
    ArrowDown: 7,
    Home: -date.getUTCDay(),
    End: 6 - date.getUTCDay(),
  };
  if (event.key === 'PageUp' || event.key === 'PageDown') shift(event.key === 'PageUp' ? -1 : 1);
  else if (Object.hasOwn(moves, event.key)) {
    date.setUTCDate(date.getUTCDate() + moves[event.key]);
    if (date.getUTCFullYear() > 0 && date.getUTCFullYear() < 10000)
      cursor = date.toISOString().slice(0, 10);
  } else return;
  event.preventDefault();
  if (min && cursor < min) cursor = min;
  void focusDay();
}
$effect(() => {
  if (!open || !popup) return;
  if (disabled) return close(false);
  const panel = popup;
  const cleanup = anchorPicker(button, panel, () => close(false), 306);
  panel.addEventListener('keydown', keys);
  return () => {
    panel.removeEventListener('keydown', keys);
    cleanup();
  };
});
</script>

<div class="date-field">
  {#if !hideLabel}<label for={id}>{label}</label>{/if}
  <button type="button" class="trigger" bind:this={button} {id} {disabled}
    aria-haspopup="dialog" aria-expanded={open} class:invalid={invalid && !value} aria-describedby={invalid && !value ? id+'-error' : undefined}
    aria-label={label + (value ? ', ' + full.format(utc(value)) : '')}
    onclick={()=>open ? close() : show()}>
    <span class:nr-muted={!value}>{value ? short.format(utc(value)) : placeholder}</span>
    <Icon name="calendar-days" size={17}/>
  </button>
  {#if required}
    <input hidden tabindex="-1" required {disabled} value={value} oninvalid={e=>{
      e.preventDefault();invalid=true;show();
    }}/>
    {#if invalid && !value}<small class="nr-error" id={id+'-error'} role="alert">Choose a date.</small>{/if}
  {/if}
  {#if open}
    <div popover="manual" role="dialog" aria-label={label} class="date-popup" bind:this={popup}>
      <div class="month">
        <button type="button" aria-label="Previous month" onclick={()=>shift(-1)}><Icon name="chevron-left"/></button>
        <strong aria-live="polite">{heading.format(utc(cursor))}</strong>
        <button type="button" aria-label="Next month" onclick={()=>shift(1)}><Icon name="chevron-right"/></button>
      </div>
      <div class="grid">
        {#each ['Su','Mo','Tu','We','Th','Fr','Sa'] as day}<span aria-hidden="true">{day}</span>{/each}
        {#each days as day (day)}
          <button type="button" data-day={day} disabled={!!min && day < min} tabindex={day===cursor?0:-1}
            aria-label={full.format(utc(day))} aria-current={day===today?'date':undefined}
            aria-pressed={day===value} class:muted={!day.startsWith(month)}
            onclick={()=>choose(day)}>{Number(day.slice(-2))}</button>
        {/each}
      </div>
      <div class="actions">
        {#if !required}<button type="button" onclick={()=>choose('')} disabled={!value}>Clear</button>{/if}
        <button type="button" onclick={()=>choose(today)}>Today</button>
      </div>
    </div>
  {/if}
</div>

<style>
  .date-field{display:grid;align-content:start;min-width:0;gap:6px}
  label{font-size:14px;font-weight:500}
  .trigger{background:var(--nr-surface);justify-content:space-between;color:var(--nr-dark);font-size:15px;min-height:42px;border:1px solid var(--nr-field-border);border-radius:6px;padding:8px 12px;gap:4px;width:100%;font-weight:400}
  .trigger[aria-expanded=true]{border-color:var(--nr-field-open);outline:none}
  .trigger.invalid{border-color:var(--red)}
  .date-popup{position:fixed;inset:auto;z-index:20;margin:0;padding:10px;border:1px solid var(--nr-border);border-radius:10px;box-shadow:0 6px 20px #19212b21;background:var(--nr-surface);color:var(--nr-dark);overflow:auto;overscroll-behavior:contain;font:400 14px/20px var(--font);animation:appear 150ms var(--settle)}
  @keyframes appear{from{opacity:0;transform:translateY(-4px)}}
  .month,.actions{display:flex;justify-content:space-between;align-items:center}
  .month{margin-bottom:6px}
  .month strong{font-size:15px;font-weight:600}
  .date-popup button{min-width:34px;min-height:34px;border-radius:6px;font-size:14px;color:var(--nr-dark)}
  .date-popup button:hover:not(:disabled){background:var(--nr-date-hover);color:var(--ink)}
  .grid button:disabled{opacity:.4;cursor:default}
  .grid{display:grid;grid-template-columns:repeat(7,1fr);gap:3px;text-align:center}
  .grid span{font-size:12px;color:var(--nr-muted);line-height:26px}
  .grid .muted{color:var(--nr-date-muted)}
  .grid button[aria-current]{background:var(--nr-dark);color:var(--white)}
  .grid button[aria-pressed=true],.grid button[aria-current]:hover{background:var(--nr-date-selected);color:var(--ink);font-weight:600}
  .grid button:focus-visible{outline:1px dashed var(--nr-date-focus);outline-offset:1px}
  .actions{border-top:1px solid var(--nr-line);margin-top:8px;padding-top:6px}
  .actions button{font-weight:500;padding-inline:10px}
  .actions button:last-child{margin-left:auto}
  @media(max-width:767px){.trigger{min-height:44px;font-size:14px;padding-inline:9px}.grid button{min-height:38px}}
</style>
