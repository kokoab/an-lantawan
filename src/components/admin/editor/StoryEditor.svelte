<script lang="ts">
/**
 * The story editor, as in the Admin · Story editor frames. Drafts save on their own while
 * you type; a live story saves when you press Update. Publishing runs “Before you
 * publish” first. Everything is checked again on the server.
 */

import type { JSONContent } from '@tiptap/core';
import { onDestroy, onMount, untrack } from 'svelte';
import EyeIcon from '../../../assets/icons/admin/eye.svg?raw';
import PinIcon from '../../../assets/icons/admin/pin.svg?raw';
import SendIcon from '../../../assets/icons/admin/send.svg?raw';
import TrashIcon from '../../../assets/icons/admin/trash.svg?raw';
import UploadIcon from '../../../assets/icons/admin/upload.svg?raw';
import { sameKey } from '../../../core/people-search';
import { slugify } from '../../../core/slug';
import { CREDIT_ROLES, isLive } from '../../../core/stories';
import type { Check } from '../../../core/stories-checks';
import type { EditorChoices, EditorStory } from '../../../lib/story-editor-props';
import type { Saved } from '../../../lib/story-save';
import Select from '../../newsroom/Select.svelte';
import BlockList from './BlockList.svelte';
import CoverDialog, { type Cover } from './CoverDialog.svelte';
import MediaPicker, { type UploadResult } from './MediaPicker.svelte';
import PeoplePicker from './PeoplePicker.svelte';
import PublishDialog from './PublishDialog.svelte';
import ScheduleDialog from './ScheduleDialog.svelte';

type Story = EditorStory;
type SaveResponse = Saved & { by?: string; status?: Story['status'] };

let {
  story,
  sections,
  people,
  events,
  host,
  me,
  canPin,
  canPublish,
  canUseMedia,
}: {
  story: Story;
  sections: EditorChoices['sections'];
  people: EditorChoices['people'];
  events: EditorChoices['events'];
  host: string;
  me: string;
  canPin: boolean;
  canPublish: boolean;
  canUseMedia: boolean;
} = $props();

const KINDS = [
  ['article', 'Story'],
  ['explainer', 'Explainer'],
  ['opinion', 'Column'],
  ['editorial', 'Editorial'],
  ['cartoon', 'Editorial cartoon'],
  ['photo', 'Photo story'],
  ['video', 'Video'],
  ['letter', 'Letter'],
];

const sectionOptions = $derived(
  sections
    .filter((x) => x.parentId === null)
    .flatMap((top) => [
      { value: top.id, label: top.name },
      ...sections
        .filter((x) => x.parentId === top.id)
        .map((sub) => ({ value: sub.id, label: `${top.name}: ${sub.name}` })),
    ]),
);
const kindOptions = KINDS.map(([value, label]) => ({ value, label }));

// The story being edited. Everything below reads and writes this.
let s = $state<Story>(JSON.parse(JSON.stringify(story)));
let body = $state.raw<JSONContent>(
  story.body.content.length ? story.body : { type: 'doc', content: [{ type: 'paragraph' }] },
);
// A draft's link follows its headline until someone types a link of their own.
let slugAuto = $state(
  !story.id ||
    (story.status === 'draft' &&
      (story.slug.startsWith('draft-') || story.slug === slugify(story.title))),
);
let credits = $state({
  writer: [...story.credits.writer],
  photographer: [...story.credits.photographer],
  artist: [...story.credits.artist],
  editor: [...story.credits.editor],
});
let staff = $state([...people]);

let tagText = $state(story.tags.join(', '));

let saveState = $state<'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict'>(
  story.id ? 'saved' : 'idle',
);
let savedAt = $state<number | null>(story.updatedAt);
let savedBy = $state<string | null>(story.savedBy);
let errors = $state<Record<string, string>>({});
let conflict = $state<{
  id: number | null;
  by: string | null;
  revision: number | null;
  status: string | null;
} | null>(null);
let others = $state<Array<{ name: string }>>([]);
let schedule = $state<'now' | 'later' | 'keep'>(story.status === 'draft' ? 'now' : 'keep');
let scheduledFor = $state<string | null>(
  story.status === 'scheduled' && story.publishedAt
    ? new Date(story.publishedAt).toISOString()
    : null,
);
let uploading = $state(false);
let notice = $state('');

let picker: MediaPicker;
let coverDialog: CoverDialog;
let scheduleDialog: ScheduleDialog;
let publishDialog: PublishDialog;
let blockList: BlockList;
let headlineEl: HTMLTextAreaElement;
let fileInput = $state<HTMLInputElement>();
let pickerTarget: 'cover' | number = 'cover';

let now = $state(Date.now());
const live = $derived(
  isLive(
    { status: s.status, publishedAt: s.publishedAt === null ? null : new Date(s.publishedAt) },
    new Date(now),
  ),
);
const autosaves = $derived(s.status === 'draft');
const isOpinion = $derived(
  ['opinion', 'editorial', 'cartoon'].includes(s.kind) ||
    sections.find((x) => x.id === s.sectionId)?.slug === 'opinion',
);
const isSportsfest = $derived(
  tagText.split(',').some((t) => t.trim().toLowerCase() === 'sportsfest'),
);
const linkPrefix = $derived(
  `${host.split('.')[0]}…/${sections.find((x) => x.id === s.sectionId)?.slug ?? ''}/`,
);
const clock = (ms: number) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(ms));
const longDate = (ms: number) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(ms));

const status = $derived.by(() => {
  if (saveState === 'saving') return 'Saving…';
  if (saveState === 'error')
    return autosaves
      ? 'Couldn’t save. Trying again shortly.'
      : 'Couldn’t save. Check your connection and try again.';
  if (saveState === 'conflict') return 'This story has changed. Your edits are still here.';
  if (!s.id) return 'Not saved yet. Drafts save on their own once you start typing.';
  if (live)
    return saveState === 'dirty'
      ? 'Published. Press Update to put your changes live.'
      : `Published${savedAt ? `, saved at ${clock(savedAt)}` : ''}`;
  const word =
    s.status === 'scheduled'
      ? `Scheduled for ${s.publishedAt ? longDate(s.publishedAt) : 'later'}`
      : s.status === 'archived'
        ? 'Archived'
        : 'Draft';
  if (saveState === 'dirty') return `${word}, unsaved changes`;
  return `${word}${savedAt ? `, saved at ${clock(savedAt)}` : ''}${savedBy && savedBy !== me ? ` by ${savedBy}` : ''}`;
});

const split = (t: string) =>
  t
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

function fields() {
  return {
    sectionId: s.sectionId,
    kind: s.kind,
    title: s.title,
    slug: s.slug,
    slugAuto,
    dek: s.dek,
    credits,
    body,
    coverId: s.cover?.id ?? null,
    cartoonOnTop: s.cartoonOnTop,
    writerPhoto: s.writerPhoto,
    videoUrl: s.videoUrl,
    tags: split(tagText),
    eventIds: s.eventIds,
    shareTitle: s.shareTitle,
    shareSummary: s.shareSummary,
    pinned: s.pinned,
  };
}

const creationKey = crypto.randomUUID();
let timer: ReturnType<typeof setTimeout> | null = null;
let acknowledged = JSON.stringify(fields());
let savedPinned = s.pinned;
let pendingCreate: string | null = null;
let transitioning = $state(false);

function scheduleSave(delay: number) {
  if (timer) clearTimeout(timer);
  if (autosaves && !conflict) timer = setTimeout(() => save('autosave'), delay);
}

function changed(current: string) {
  if (conflict || saveState === 'saving') return;
  if (timer) clearTimeout(timer);
  if (current === acknowledged && !pendingCreate) {
    saveState = s.id ? 'saved' : 'idle';
    return;
  }
  saveState = 'dirty';
  scheduleSave(1200);
}

$effect(() => {
  const current = JSON.stringify(fields());
  untrack(() => changed(current));
});

// Re-evaluate a scheduled story even if the tab stays open past publication.
$effect(() => {
  if (s.status !== 'scheduled' || !s.publishedAt || live) return;
  const timeout = setTimeout(
    () => (now = Date.now()),
    Math.max(0, Math.min(s.publishedAt - Date.now(), 2_147_483_647)),
  );
  return () => clearTimeout(timeout);
});

function showConflict(data: { conflict?: typeof conflict }) {
  conflict = data.conflict ?? { id: s.id, by: null, revision: null, status: null };
  saveState = 'conflict';
  if (timer) clearTimeout(timer);
}

/** A successful response acknowledges only the snapshot we actually sent. */
async function save(intent: 'autosave' | 'save', overwrite = false): Promise<boolean> {
  if (saveState === 'saving' || transitioning || (conflict && !overwrite)) return false;
  if (intent === 'autosave' && !autosaves) return false;
  if (timer) clearTimeout(timer);
  const current = JSON.stringify(fields());
  if (current === acknowledged && !overwrite && !pendingCreate) return !!s.id;
  const snapshot: ReturnType<typeof fields> = JSON.parse(pendingCreate ?? current);
  const first = !s.id;
  if (first) pendingCreate = JSON.stringify(snapshot);
  const revision = overwrite ? conflict?.revision : s.revision;
  saveState = 'saving';
  try {
    const res = await fetch(s.id ? `/api/admin/stories/${s.id}` : '/api/admin/stories', {
      method: s.id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...snapshot,
        intent,
        revision,
        creationKey: first ? creationKey : null,
        pinned: !canPin || snapshot.pinned === savedPinned ? null : snapshot.pinned,
      }),
    });
    const data = (await res.json()) as SaveResponse;
    if (!data.ok && res.status === 409) {
      showConflict(data);
      return false;
    }
    if (!data.ok && res.status === 422) {
      pendingCreate = null;
      errors = data.errors ?? {};
      saveState = conflict ? 'conflict' : 'dirty';
      if (JSON.stringify(fields()) !== current) scheduleSave(1200);
      return false;
    }
    if (!res.ok || !data.ok) throw new Error('Save failed');
    errors = {};
    conflict = null;
    pendingCreate = null;
    s.id = data.id;
    s.revision = data.revision;
    s.status = data.status;
    savedAt = data.updatedAt;
    savedBy = data.by ?? me;
    savedPinned = snapshot.pinned;
    if (s.slug === snapshot.slug && s.title === snapshot.title && slugAuto === snapshot.slugAuto) {
      s.slug = data.slug;
    }
    snapshot.slug = data.slug;
    for (const person of data.resolved) {
      if (!staff.some((p) => p.id === person.id)) staff.push(person);
      for (const role of CREDIT_ROLES) {
        for (const credit of [...credits[role], ...snapshot.credits[role]]) {
          if (credit.id === null && sameKey(credit.name) === sameKey(person.name))
            credit.id = person.id;
        }
      }
    }
    acknowledged = JSON.stringify(snapshot);
    const latest = JSON.stringify(fields()) === acknowledged;
    saveState = latest ? 'saved' : 'dirty';
    if (!latest) scheduleSave(1200);
    if (first) history.replaceState(null, '', `/admin/stories/${data.id}`);
    return latest;
  } catch {
    saveState = conflict ? 'conflict' : 'error';
    scheduleSave(8000);
    return false;
  }
}
const saveNow = (overwrite = false) => save('save', overwrite);

let presence: ReturnType<typeof setInterval> | null = null;
async function ping() {
  if (!s.id) return;
  try {
    const res = await fetch(`/api/admin/stories/${s.id}/presence`, { method: 'POST' });
    const data = (await res.json()) as { others?: typeof others };
    others = data.others ?? [];
  } catch {
    // Presence is a courtesy; failing quietly is fine.
  }
}

function beforeUnload(event: BeforeUnloadEvent) {
  if (uploading || (saveState !== 'idle' && saveState !== 'saved')) event.preventDefault();
}

onMount(() => {
  ping();
  presence = setInterval(ping, 30_000);
  window.addEventListener('beforeunload', beforeUnload);
  autoGrow();
});
onDestroy(() => {
  if (presence) clearInterval(presence);
  if (timer) clearTimeout(timer);
  if (typeof window !== 'undefined') window.removeEventListener('beforeunload', beforeUnload);
});

function autoGrow() {
  if (!headlineEl) return;
  headlineEl.style.height = 'auto';
  headlineEl.style.height = `${headlineEl.scrollHeight}px`;
}

/* Publishing */

const action = $derived(
  schedule === 'later' && scheduledFor
    ? 'Schedule'
    : live || s.status === 'scheduled'
      ? 'Update'
      : 'Publish',
);

async function startPublish() {
  if (!(await saveNow())) return;
  if (action === 'Update') {
    location.href = `/admin/stories/${s.id}?done=saved`;
    return;
  }
  transitioning = true;
  try {
    const res = await fetch(`/api/admin/stories/${s.id}/publish`);
    const data = (await res.json()) as { ok: boolean; revision: number; checks: Check[] };
    if (!res.ok || !data.ok) throw new Error('Check failed');
    if (data.revision !== s.revision) showConflict({});
    else publishDialog.open(data.checks);
  } catch {
    notice = 'Couldn’t check the story. Try again.';
  } finally {
    transitioning = false;
  }
}

async function publish() {
  const at = schedule === 'later' ? scheduledFor : null;
  transitioning = true;
  try {
    const res = await fetch(`/api/admin/stories/${s.id}/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ at, revision: s.revision }),
    });
    const data = (await res.json()) as {
      ok: boolean;
      status?: string;
      conflict?: typeof conflict;
      checks?: Check[];
    };
    publishDialog.close();
    if (res.status === 409) showConflict(data);
    else if (res.ok && data.ok)
      location.href = `/admin/stories/${s.id}?done=${data.status === 'scheduled' ? 'scheduled' : 'published'}`;
    else if (data.checks) publishDialog.open(data.checks);
    else notice = 'Publishing didn’t go through. Try again.';
  } catch {
    publishDialog.close();
    notice = 'Publishing didn’t go through. Try again.';
  } finally {
    transitioning = false;
  }
}

async function setState(intent: 'unpublish' | 'archive' | 'restore') {
  if (!s.id || transitioning || saveState === 'saving' || conflict) return;
  const ask = {
    unpublish: 'Take this story off the site and move it to drafts?',
    archive: 'Archive this story? It disappears from the site but stays here.',
    restore: 'Bring this story back as a draft?',
  };
  if (!window.confirm(ask[intent])) return;
  // Never write unsaved text to a live story on the way to taking it offline.
  if (!autosaves && saveState !== 'saved' && intent === 'archive') {
    notice = 'Update the story or move it to drafts before archiving your changes.';
    return;
  }
  if (autosaves && !(await saveNow())) return;
  transitioning = true;
  try {
    const res = await fetch(`/api/admin/stories/${s.id}/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intent, revision: s.revision }),
    });
    const data = (await res.json()) as {
      ok: boolean;
      revision: number;
      conflict?: typeof conflict;
    };
    if (res.status === 409) {
      showConflict(data);
      return;
    }
    if (!res.ok || !data.ok) throw new Error('Status change failed');
    if (intent !== 'archive' && saveState !== 'saved') {
      s.status = 'draft';
      s.revision = data.revision;
      schedule = 'now';
      transitioning = false;
      if (!(await saveNow())) return;
    }
    location.href = `/admin/stories/${s.id}?done=${intent === 'archive' ? 'archived' : intent === 'restore' ? 'restored' : 'unpublished'}`;
  } catch {
    notice = 'Couldn’t change the story’s status. Reload to check it before trying again.';
  } finally {
    transitioning = false;
  }
}

function fix(id: string) {
  if (id === 'alt' && s.cover) coverDialog.open(s.cover);
  else if (id === 'title' || id === 'long-title') headlineEl.focus();
  else if (id === 'basics') document.getElementById('credit-author')?.focus();
  else document.querySelector<HTMLElement>('.blocks .rt, .blocks input, .blocks textarea')?.focus();
}

/* Photos */

async function upload(file: File) {
  uploading = true;
  notice = '';
  const body = new FormData();
  body.append('file', file);
  try {
    const res = await fetch('/api/admin/media', { method: 'POST', body });
    const data = (await res.json()) as UploadResult;
    if (!data.ok) throw new Error(data.error);
    return data.item;
  } catch (e) {
    notice = e instanceof Error && e.message ? e.message : 'The photo didn’t upload. Try again.';
    return null;
  } finally {
    uploading = false;
  }
}

function setCover(item: Photo) {
  const cover: Cover = {
    id: item.id,
    key: item.key,
    alt: item.alt,
    caption: item.caption,
    credit:
      staff.find((person) => person.id === item.creditPersonId)?.name ?? item.creditText ?? '',
    creditPersonId: item.creditPersonId ?? null,
    focalX: item.focalX ?? 0.5,
    focalY: item.focalY ?? 0.5,
  };
  s.cover = cover;
  coverDialog.open(cover);
}

async function chooseCoverFile(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  const item = await upload(file);
  if (item) setCover(item);
}

type Photo = {
  id: number;
  key: string;
  alt: string;
  caption: string;
  creditPersonId?: number | null;
  creditText?: string | null;
  focalX?: number;
  focalY?: number;
};

function insertPhoto(index: number, item: Photo) {
  return blockList.addPhoto(index, {
    mediaId: item.id,
    key: item.key,
    alt: item.alt,
    caption: item.caption,
  });
}

async function addImages(after: number, files: File[]) {
  if (uploading) {
    notice = 'Wait for the current upload to finish, then try again.';
    return;
  }
  for (const file of files) {
    const image = await upload(file);
    if (!image) break;
    after = insertPhoto(after, image);
  }
}

function picked(item: Photo) {
  if (pickerTarget === 'cover') setCover(item);
  else insertPhoto(pickerTarget, item);
}
</script>

<div class="editor" inert={transitioning}>
  <header class="ed-head">
    <div class="admin-title">
      <a class="admin-back" href="/admin/stories">All stories</a>
      <h1>{s.id ? 'Edit story' : 'New story'}</h1>
      <p aria-live="polite">{status}</p>
    </div>
    <div class="admin-actions">
      {#if s.id}
        <a class="nr-button quiet" href={`/admin/stories/${s.id}/versions`}>Earlier versions</a>
        <a class="btn btn-secondary" href={`/admin/stories/${s.id}/preview`} target="_blank" rel="noopener">{@html EyeIcon} Preview</a>
      {:else}
        <button class="btn btn-secondary" type="button" disabled>{@html EyeIcon} Preview</button>
      {/if}
      {#if canPublish}<button class="btn btn-sunrise" type="button" onclick={startPublish} disabled={!s.title.trim() || saveState === 'saving' || !!conflict || uploading || s.status === 'archived'}>{@html SendIcon} {action}</button>{/if}
    </div>
  </header>

  {#if others.length}
    <p class="banner" role="status">
      <span class="initials">{others[0].name.split(' ').map((w) => w[0]).slice(0, 2).join('')}</span>
      <span>{others.map((o) => o.name).join(' and ')} {others.length === 1 ? 'is' : 'are'} also editing this story. If the story changes before you save, you’ll be asked which version to keep.</span>
      {#if s.id}<a class="text-link" href={`/admin/stories/${s.id}/preview`} target="_blank" rel="noopener">Open read-only</a>{/if}
    </p>
  {/if}
  {#if conflict}
    <div class="conflict" role="alert">
      <p>{conflict.by && conflict.by !== me ? `${conflict.by} saved a newer version.` : 'There’s a newer version on file.'} Review it before replacing any changes.</p>
      <div class="form-actions">
        <button type="button" class="btn btn-secondary" onclick={() => location.assign(`/admin/stories/${conflict?.id ?? s.id}`)}>Load latest version</button>
        {#if conflict.revision && conflict.status === s.status && s.id}
          <button type="button" class="btn btn-primary" onclick={() => saveNow(true)}>Keep mine</button>
        {/if}
      </div>
    </div>
  {/if}
  {#if errors.form}<p class="admin-error-summary" role="alert">{errors.form}</p>{/if}
  {#if notice}<p class="admin-error-summary" role="alert">{notice}</p>{/if}
  {#if s.status === 'archived'}
    <p class="banner grey">This story is archived and hidden from the site. <button type="button" class="link-button" onclick={() => setState('restore')}>Bring it back as a draft</button></p>
  {/if}

  <div class="columns main-narrow">
    <div class="panel main">
      <div class="row two">
        <Select label="Section" options={sectionOptions} bind:value={s.sectionId} searchable={sectionOptions.length > 8} />
        <Select label="Kind" options={kindOptions} bind:value={s.kind} searchable={false} />
      </div>
      <div class="field">
        <label for="headline">Headline</label>
        <textarea id="headline" class="headline" rows="1" maxlength="200" placeholder="Write a headline" bind:value={s.title} bind:this={headlineEl} oninput={(e) => { autoGrow(); if (slugAuto && autosaves) s.slug = slugify(e.currentTarget.value); }}></textarea>
        {#if errors.title}<p class="field-error">{errors.title}</p>{/if}
      </div>
      {#if s.kind === 'letter'}
        <div class="field">
          <label for="signature">Signature</label>
          <input id="signature" type="text" maxlength="400" placeholder="Anonymous, second year" bind:value={s.dek} />
        </div>
      {/if}
      <div class="credits">
        <PeoplePicker label="Author" id="credit-author" people={staff} bind:value={credits.writer} />
        <PeoplePicker label="Photos" id="credit-photos" people={staff} bind:value={credits.photographer} />
        <PeoplePicker label={isOpinion && s.cartoonOnTop ? 'Cartoon' : 'Layout'} id="credit-layout" people={staff} bind:value={credits.artist} />
      </div>
      {#if errors.credits}<p class="field-error" role="alert">{errors.credits}</p>{/if}
      <hr />
      <div class="field">
        <span class="label">Body</span>
        {#if errors.body}<p class="field-error">{errors.body}</p>{/if}
        <BlockList
          bind:this={blockList}
          bind:body
          onimages={canUseMedia ? addImages : undefined}
          onaddphoto={canUseMedia ? (at) => {
            pickerTarget = at;
            picker.open();
          } : undefined}
        />
      </div>
    </div>

    <div class="side">
      {#if isOpinion}
        <section class="panel">
          <h2>Opinion layout</h2>
          <label class="switch">
            <input type="checkbox" bind:checked={s.cartoonOnTop} />
            <span class="switch-text"><strong>Cartoon on top</strong><span>Shows the full cartoon below the byline. Turn off to start with the story text.</span></span>
          </label>
          <label class="switch">
            <input type="checkbox" bind:checked={s.writerPhoto} />
            <span class="switch-text"><strong>Writer’s photo</strong><span>Shows the writer’s photo beside the byline. The photo comes from Staff.</span></span>
          </label>
        </section>
      {/if}

      {#if canUseMedia}
      <section class="panel">
        <h2>{isOpinion && s.cartoonOnTop ? 'Cartoon' : 'Cover photo'}</h2>
        {#if errors.coverId}<p class="field-error" role="alert">{errors.coverId}</p>{/if}
        {#if s.cover}
          <button type="button" class="cover" onclick={() => s.cover && coverDialog.open(s.cover)} aria-label="Edit the cover photo’s description, crop and sharing">
            <img src={`/media/${s.cover.key}`} alt={s.cover.alt} />
          </button>
          {#if !s.cover.alt}<p class="field-error">Needs a description. Click the photo to add it.</p>{/if}
          <div class="form-actions">
            <button type="button" class="btn btn-secondary" onclick={() => fileInput?.click()} disabled={uploading}>{@html UploadIcon} Replace</button>
            <button type="button" class="btn btn-danger" onclick={() => (s.cover = null)}>{@html TrashIcon} Remove</button>
          </div>
        {:else}
          <button type="button" class="cover empty" onclick={() => fileInput?.click()} aria-label="Upload a cover photo"></button>
          <div class="form-actions">
            <button type="button" class="btn btn-secondary" onclick={() => fileInput?.click()} disabled={uploading}>{@html UploadIcon} {uploading ? 'Uploading…' : 'Upload a photo'}</button>
          </div>
        {/if}
        <button type="button" class="link-button" onclick={() => { pickerTarget = 'cover'; picker.open(); }}>Choose from the library</button>
        <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" class="visually-hidden" bind:this={fileInput} onchange={chooseCoverFile} tabindex="-1" />
      </section>

      {:else if s.cover}
        <section class="panel"><h2>Cover photo</h2><img src={`/media/${s.cover.key}`} alt={s.cover.alt} /></section>
      {/if}
      <section class="panel">
        <h2>Details</h2>
        {#if canPublish}
        <div class="field">
          <Select label="Publish date" value={schedule} searchable={false} picker
            options={[
              s.status === 'draft' || s.status === 'archived' || !s.publishedAt
                ? { value: 'now', label: 'Now, when I press Publish' }
                : { value: 'keep', label: (live ? 'Published ' : 'Scheduled ') + longDate(s.publishedAt) },
              { value: 'later', label: scheduledFor && schedule === 'later'
                ? 'Goes live ' + longDate(Date.parse(scheduledFor))
                : live ? 'Change the date…' : 'Schedule for later…' },
            ]}
            onchange={(v) => {
              if (v === 'later') scheduleDialog.open(scheduledFor ? new Date(scheduledFor) : null);
              else if (v === 'now' || v === 'keep') schedule = v;
            }}
          />
          {#if s.status === 'scheduled' || live}
            <button type="button" class="link-button" onclick={() => setState('unpublish')}>Move to drafts</button>
          {/if}
        </div>
        {/if}
        <div class="field">
          <label for="link">Link</label>
          <div class="link">
            <span>{linkPrefix}</span>
            <input id="link" type="text" maxlength="80" value={s.slug} oninput={(e) => { slugAuto = false; s.slug = e.currentTarget.value; }} />
          </div>
          {#if errors.slug}<p class="field-error">{errors.slug}</p>{/if}
          <p class="hint">Made from the headline. Change it before publishing; changing it later breaks shared links.</p>
        </div>
        <div class="field">
          <label for="tags">Tags</label>
          <input id="tags" type="text" placeholder="Add tags" bind:value={tagText} />
          {#if errors.tags}<p class="field-error">{errors.tags}</p>{/if}
        </div>
        {#if (isSportsfest || s.eventIds.length) && events.length}
          <fieldset class="events">
            <legend>Sportsfest events it covers</legend>
            {#each events.filter((e) => e.year === events[0].year || s.eventIds.includes(e.id)) as e}
              <label class="check small">
                <input type="checkbox" checked={s.eventIds.includes(e.id)} onchange={(ev) => (s.eventIds = ev.currentTarget.checked ? [...s.eventIds, e.id] : s.eventIds.filter((x) => x !== e.id))} />
                {e.name}
              </label>
            {/each}
          </fieldset>
        {/if}
        {#if s.kind === 'video'}
          <div class="field">
            <label for="video">Video link</label>
            <input id="video" type="url" placeholder="A YouTube or Google Drive link" bind:value={s.videoUrl} />
            {#if errors.videoUrl}<p class="field-error">{errors.videoUrl}</p>{/if}
          </div>
        {/if}
      </section>

      {#if canPin || canPublish}<section class="panel">
        <h2>Placement</h2>
        {#if canPin}
        <button type="button" class="pin" aria-pressed={s.pinned} onclick={() => (s.pinned = !s.pinned)}>
          <span class="pin-box">{@html PinIcon}</span>
          <span class="switch-text">
            <strong>{s.pinned ? 'Pinned as the top story' : 'Pin as the top story'}</strong>
            <span>Puts this story first on the homepage. Pinning it unpins the story that’s there now.</span>
          </span>
        </button>
        {/if}
        <p class="hint foot">Latest, the section page and the Sportsfest page (for stories tagged Sportsfest) update on their own when you publish.</p>
        {#if canPublish && s.id && s.status !== 'archived'}
          <button type="button" class="link-button danger" onclick={() => setState('archive')}>Archive this story</button>
        {/if}
      </section>{/if}
    </div>
  </div>
</div>

<MediaPicker bind:this={picker} onpick={picked} />
<CoverDialog
  bind:this={coverDialog}
  people={staff}
  {host}
  headline={s.title}
  summary={s.dek}
  bind:shareTitle={s.shareTitle}
  bind:shareSummary={s.shareSummary}
  onsaved={(c) => (s.cover = c)}
/>
<ScheduleDialog
  bind:this={scheduleDialog}
  allowPast={live}
  onschedule={(iso) => {
    scheduledFor = iso;
    schedule = 'later';
  }}
/>
<PublishDialog bind:this={publishDialog} {action} onpublish={publish} onfix={fix} />

<style>
  .editor {
    display: flex;
    flex-direction: column;
    gap: 24px;
  }
  .ed-head {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
  }
  .banner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
    margin: 0;
    padding: 12px 16px;
    border: 1px solid var(--ink);
    background: var(--sunrise);
    color: var(--on-sunrise);
    font-size: 14px;
  }
  .banner span:nth-child(2) {
    flex: 1;
  }
  .banner.grey {
    color: var(--ink);
    background: var(--grey-100);
    border-color: var(--grey-300);
  }
  .banner .initials {
    margin: 0;
    background: var(--white);
  }
  .conflict {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px;
    border: 1px solid var(--red);
    background: var(--white);
  }
  .conflict p {
    margin: 0;
    font-weight: 600;
  }
  .main {
    gap: 20px;
  }
  :global(.admin) textarea.headline {
    min-height: 0;
    overflow: hidden;
    resize: none;
    font-size: 30px;
    font-weight: 700;
    line-height: 34px;
    letter-spacing: -0.04em;
  }
  .credits {
    display: grid;
    gap: 12px;
  }
  hr {
    width: 100%;
    margin: 0;
    border: 0;
    border-top: 1px solid var(--grey-300);
  }
  .label {
    font-size: 14px;
    font-weight: 500;
  }
  .side {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .side .panel {
    gap: 14px;
  }
  .cover {
    border-radius: 6px;
    overflow: hidden;
    display: block;
    width: 100%;
    padding: 0;
    border: 1px solid var(--grey-300);
    background: var(--grey-100);
    cursor: pointer;
  }
  .cover img {
    display: block;
    width: 100%;
    aspect-ratio: 16 / 9;
    object-fit: cover;
  }
  .cover.empty {
    aspect-ratio: 16 / 9;
    border: 1px dashed var(--grey-600);
    background: var(--white);
  }
  .link {
    min-height: 42px;
    display: flex;
    align-items: stretch;
    border: 1px solid var(--nr-field-border);
    border-radius: 6px;
  }
  .link span {
    display: flex;
    align-items: center;
    padding: 0 0 0 12px;
    font-size: 14px;
    color: var(--grey-600);
    white-space: nowrap;
  }
  .link:focus-within {
    border-color: var(--nr-field-focus);
  }
  :global(.admin) .link input {
    min-height: 40px;
    border: 0;
    padding-left: 2px;
  }
  .events {
    gap: 6px;
  }
  .pin {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 0;
    border: 0;
    background: none;
    text-align: left;
    cursor: pointer;
  }
  .pin-box {
    border-radius: 6px;
    display: grid;
    place-items: center;
    flex: none;
    width: 38px;
    height: 38px;
    border: 1px solid var(--grey-300);
  }
  .pin[aria-pressed='true'] .pin-box {
    border-color: var(--ink);
    background: var(--sunrise);
    color: var(--on-sunrise);
  }
  .foot {
    padding-top: 12px;
    border-top: 1px solid var(--grey-300);
  }
  @media (min-width: 768px) {
    .credits {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }
  @media (min-width: 1024px) {
    .main {
      padding: 24px;
    }
  }
</style>
