<script lang="ts">
/** Pick a day and time for a story to go live by itself. Times are Philippine time. */
import CheckIcon from '../../../assets/icons/admin/check.svg?raw';
import CloseIcon from '../../../assets/icons/admin/close.svg?raw';

import DatePicker from '../../newsroom/DatePicker.svelte';

let { onschedule, allowPast = false }: { onschedule: (iso: string) => void; allowPast?: boolean } =
  $props();

let dialog: HTMLDialogElement;
const pad = (n: number) => String(n).padStart(2, '0');
// Today in Tacloban, as y-m-d.
const todayKey = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

let day = $state(todayKey());
let time = $state('08:00');

const timeLabel = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`;
};
const dateOf = (key: string) => new Date(`${key}T12:00:00+08:00`);
const long = (key: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', ...opts }).format(dateOf(key));

const when = $derived(new Date(`${day}T${time}:00+08:00`));
const past = $derived(when.getTime() <= Date.now());

export function open(current: Date | null) {
  if (current) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Manila',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(current);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
    day = `${get('year')}-${get('month')}-${get('day')}`;
    time = `${get('hour')}:${get('minute')}`;
  }

  dialog.showModal();
}
</script>

<dialog bind:this={dialog} class="dialog" aria-labelledby="schedule-title">
  <div class="dialog-head">
    <div>
      <h2 id="schedule-title">{allowPast ? 'Publication date' : 'Schedule publishing'}</h2>
      <p>{allowPast ? 'The date readers see on the story.' : 'The story goes live by itself. You can change or cancel this until then.'}</p>
    </div>
    <button type="button" class="dialog-close" aria-label="Close" onclick={() => dialog.close()}>{@html CloseIcon}</button>
  </div>
  <div class="row two">
    <DatePicker label="Date" bind:value={day} required min={allowPast ? undefined : todayKey()} />
    <div class="field">
      <label for="schedule-time">Time in Manila</label>
      <input class="nr-field" id="schedule-time" type="time" bind:value={time} required />
    </div>
  </div>
  <p class="summary">
    {#if !time}
      Choose a time.
    {:else if allowPast}
      Shows as {long(day, { month: 'long', day: 'numeric', year: 'numeric' })}, {timeLabel(time)}.
    {:else if past}
      That time has passed. Pick a later one, or publish now.
    {:else}
      Goes live {long(day, { weekday: 'long', month: 'long', day: 'numeric' })} at {timeLabel(time)}. Latest and the section page update then too.
    {/if}
  </p>
  <div class="dialog-actions">
    <button type="button" class="btn btn-secondary" onclick={() => dialog.close()}>Cancel</button>
    <button
      type="button"
      class="btn btn-sunrise"
      disabled={!time || (!allowPast && past)}
      onclick={() => {
        dialog.close();
        onschedule(when.toISOString());
      }}
    >{@html CheckIcon} {allowPast ? 'Use this date' : 'Schedule'}</button>
  </div>
</dialog>

<style>
  .summary {
    margin: 12px 0 0;
    font-size: 14px;
    line-height: 20px;
  }
</style>
