<script lang="ts">
import { onMount, untrack } from 'svelte';
import { toDateTimeInput } from '../../../core/forms';
import type { Ticket } from '../../../core/newsroom';
import { projectFields } from '../../../core/newsroom-fields';
import Avatar from '../Avatar.svelte';
import { request } from '../api';
import DatePicker from '../DatePicker.svelte';
import { confirmDiscard } from '../discard';
import Icon from '../Icon.svelte';
import Select from '../Select.svelte';
import type { TicketActions } from './actions';
import { editorValues, https, instant } from './editorial';
import FacebookLinks from './FacebookLinks.svelte';
import PublishingPreview from './PublishingPreview.svelte';
import { type Connections, loadConnections } from './publishingConnections';
import { previewOf } from './richText';

const props: TicketActions & { back: () => void } = $props();
const ticket = $derived(props.ticket);
const now = toDateTimeInput(new Date());
let day = $state(now.slice(0, 10));
let time = $state(now.slice(11));
let facebook = $state(true);
let manual = $state(false);
let direct = $state(true);
let caption = $state(untrack(() => ticket.caption ?? ''));
let photos = $state<number[]>([]);
let failed = $state<number[]>([]);
let connections = $state<Connections>();
let checking = $state(true);
let posted = $state('');
let other = $state(false);
let website = $state(false);
let liveUrl = $state('');
let fileIds = $state<number[]>([]);
let details = $state<Record<number, { alt: string; caption: string }>>({});
const descriptionsMissing = $derived(fileIds.some((id) => !details[id]?.alt.trim()));
let urls = $state<string[]>([]);
let links = $state<FacebookLinks>();
let search = $state('');
let stories = $state<{ id: number; title: string }[]>();
let selection = $state<number>();
let changing = $state(false);
const storyId = $derived(selection ?? (changing ? undefined : ticket.storyId));
const live = $derived(ticket.websiteUrl || liveUrl);
const canLink = $derived(
  !live &&
    ticket.stage === 'ready' &&
    (!ticket.hasRichRequirements || !!ticket.requirementsRich) &&
    props.data.permissions.includes('tickets') &&
    props.data.permissions.includes('stories'),
);
const project = $derived(props.data.projects.find((p) => p.id === ticket.projectId));
const section = $derived(
  project && projectFields(project, props.data.sectionNames).find((f) => f.id === 'section'),
);
let chosenSection = $state<string>();
const sectionValue = $derived(chosenSection ?? ticket.type);
const picking = $derived(canLink && (!ticket.storyId || changing));
const demo = $derived(connections?.demo === true);
const images = $derived(
  ticket.files.filter((file) =>
    demo
      ? file.kind === 'private-image' && previewOf(file)?.startsWith('/api/admin/newsroom/images?')
      : file.kind === 'drive-image',
  ),
);
const meta = 'https://business.facebook.com/latest/home';
const selected = $derived(images.filter((image) => photos.includes(image.id)));
const canPreview = $derived(demo || !!connections?.drive);
const publishSite = $derived(website && !live);
const ready = $derived(
  ticket.stage === 'ready' &&
    !ticket.backlog &&
    props.data.permissions.includes('publish') &&
    !posted,
);
const canRecord = $derived(ready && !!connections && !checking && !props.busy);
const canSend = $derived(canRecord && connections?.demo === false);
const siteValid = $derived(
  !!storyId && !descriptionsMissing && props.data.permissions.includes('stories'),
);
const destinations = $derived(
  direct ? (publishSite ? 'website and Facebook' : 'Facebook') : 'website',
);
const reason = $derived.by(() => {
  if (checking) return 'Checking publishing settings…';
  if (!connections) return 'Couldn’t check publishing settings.';
  if (demo)
    return manual
      ? publishSite
        ? 'Switch off the website to record a post in this demo.'
        : 'This updates only the demo ticket. Nothing will be posted online.'
      : 'Demo mode. You can preview a post and record it manually. Live publishing is disabled.';
  if (!ready) return 'Reopen the ticket to check its current status.';
  if (manual)
    return publishSite && !siteValid ? 'Choose a story and describe any website images.' : '';
  if (!direct && !publishSite) return 'Choose where to publish.';
  if (direct && !connections.facebook)
    return props.data.permissions.includes('stories') && !live
      ? 'Facebook isn’t connected. Post in Meta Business Suite or switch off Facebook to publish only to the website.'
      : 'Facebook isn’t connected. Copy the caption and post in Meta Business Suite.';
  if (direct && links?.pending().length)
    return 'You already entered a Facebook link. Record that post manually or remove the link before posting a new one.';
  if (direct && !caption.trim()) return 'Write a Facebook caption to continue.';
  if (direct && photos.length && !canPreview)
    return 'Connect Drive or deselect photos to publish a text post.';
  if (direct && selected.length !== photos.length)
    return 'The available photos changed. Check the ticket files before publishing.';
  if (publishSite && !siteValid) return 'Choose a story and describe any website images.';
  return '';
});
async function checkConnections() {
  checking = true;
  try {
    connections = await loadConnections();
  } catch {
    connections = undefined;
  } finally {
    checking = false;
  }
}
onMount(() => {
  void checkConnections();
});
function dirty() {
  props.mark('publication', true);
}
async function candidates(event: SubmitEvent) {
  event.preventDefault();
  if (!picking) return;
  selection = undefined;
  await props.run(async () => {
    stories = (
      await request<{ ok: true; stories: { id: number; title: string }[] }>(
        undefined,
        `/api/admin/newsroom/website?q=${encodeURIComponent(search)}`,
      )
    ).stories;
  });
}
function resetPicker() {
  changing = false;
  selection = undefined;
  stories = undefined;
  search = '';
}
async function saveLink(id: number | null) {
  if (!canLink || connections?.demo !== false)
    throw Error('Check the ticket stage and your permission to link a draft.');
  await props.mutate('saveTicket', {
    ...editorValues(ticket),
    revision: ticket.revision,
    storyId: id,
    type: id && section ? sectionValue : ticket.type,
  });
  if ((ticket.storyId ?? null) !== id || ticket.stage !== 'ready' || live)
    throw Error('The linked story or stage changed. Refresh the ticket and try again.');
  resetPicker();
}
async function publishWebsite() {
  if (!publishSite || !storyId || !siteValid) throw Error('Check the website draft.');
  const selectedStory = storyId;
  const approvedFiles = [...fileIds];
  const imageDetails = approvedFiles.map((fileId) => ({ fileId, ...details[fileId] }));
  if (ticket.stage !== 'ready' || live)
    throw Error('The linked story or stage changed. Reopen the ticket to check it.');
  if (ticket.storyId !== selectedStory || (section && ticket.type !== sectionValue))
    await saveLink(selectedStory);
  const response = await request<{ ok: true; url: string }>(
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: ticket.id,
        storyId: selectedStory,
        fileIds: approvedFiles,
        imageDetails,
      }),
    },
    '/api/admin/newsroom/website',
  );
  liveUrl = response.url;
  await props.refresh();
}
function finish() {
  props.mark('facebook', false);
  props.mark('publication', false);
  props.back();
}
async function publish() {
  if (!canSend || (manual ? !publishSite || !siteValid : !!reason)) return;
  const site = publishSite;
  const send = direct && !manual;
  const text = caption.trim();
  const ids = selected.map((image) => image.id);
  const revision = ticket.revision;
  const photoCount = (count: number) => (count === 1 ? '1 photo' : `${count} photos`);
  const destination = manual ? 'website' : destinations;
  const page = connections?.pageId ? `Page ${connections.pageId}` : 'the configured Facebook Page';
  const message = [
    site
      ? `Story #${storyId} will go live${fileIds.length ? ` with ${photoCount(fileIds.length)}` : ''}.`
      : '',
    send
      ? `The previewed caption${ids.length ? ` and ${photoCount(ids.length)}` : ''} will post publicly to ${page}.`
      : '',
    manual
      ? 'Record the post separately after publishing in Meta Business Suite.'
      : 'This will mark the ticket as published and stop reminders.',
  ]
    .filter(Boolean)
    .join(' ');
  if (
    !(await confirmDiscard({
      title: `Publish to ${destination}?`,
      message,
      confirm: 'Publish now',
      cancel: 'Keep editing',
      destructive: false,
    }))
  )
    return;
  if (!canSend || ticket.revision !== revision || site !== publishSite) {
    await props.run(async () => {
      throw Error('The ticket changed. Review it before publishing.');
    });
    return;
  }
  const ok = await props.run(async () => {
    if (site) await publishWebsite();
    if (manual) return;
    if (!send) {
      await props.mutate('publishTicket', {
        id: ticket.id,
        channels: ['website'],
        facebookUrls: [],
      });
      return;
    }
    let current = ticket;
    if (liveUrl && ticket.websiteUrl !== liveUrl) {
      const result = await request<{ ok: true; ticket: Ticket | null }>(
        undefined,
        `/api/admin/newsroom/history?ticketId=${ticket.id}&detail=1`,
      );
      if (!result.ticket || result.ticket.id !== ticket.id || result.ticket.websiteUrl !== liveUrl)
        throw Error('The website is live. Refresh the ticket before posting to Facebook.');
      current = result.ticket;
    }
    if (current.stage !== 'ready' || current.revision === undefined || current.backlog)
      throw Error('Refresh the ticket before posting to Facebook.');
    const result = await request<{ ok: true; url: string }>(
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: current.id,
          revision: current.revision,
          caption: text,
          fileIds: ids,
          confirmed: true,
          includeWebsite: !!current.websiteUrl,
        }),
      },
      '/api/admin/newsroom/facebook',
    );
    posted = result.url;
    await props.refresh();
  });
  if (ok && !manual && (!send || ticket.stage === 'published')) finish();
}
async function record(event: SubmitEvent) {
  event.preventDefault();
  if (!manual || !canRecord || publishSite) return;
  const channels = [
    ...(facebook ? ['facebook'] : []),
    ...(live ? ['website'] : []),
    ...(other ? ['other'] : []),
  ];
  if (
    await props.run(() =>
      props.mutate('publishTicket', {
        id: ticket.id,
        channels,
        facebookUrls: facebook ? (links?.pending() ?? []) : [],
        publishedAt: instant(`${day}T${time}`),
      }),
    )
  ) {
    finish();
  }
}
</script>
<div class="publish">
  <div class="nr-stack">
    <section class="nr-panel">
      <header><h2>Facebook</h2>
        <input type="checkbox" role="switch" disabled={props.busy} aria-label="Publish to Facebook" bind:checked={direct} onchange={dirty}/>
      </header>
      {#if direct}
        <div class="nr-stack description">
          <label>Facebook caption
            <textarea class="nr-field" rows="6" maxlength="10000" disabled={props.busy} bind:value={caption} oninput={dirty}></textarea>
          </label>
          <div class="nr-row">
            <button class="nr-button" disabled={props.busy||!caption.trim()} onclick={()=>props.run(()=>navigator.clipboard.writeText(caption.trim()),'Caption copied.')}>Copy caption</button>
            <small class="nr-muted">{caption.length.toLocaleString()} / 10,000</small>
          </div>
          {#if images.length}
            <h3>{demo?'Ticket photos':'Drive photos'} ({selected.length}/10)</h3>
            <small class="nr-muted">{demo?'Select photos to preview them with your caption.':'Choose JPG, PNG or GIF files up to 10 MB each. They’ll post in the order shown.'}</small>
            <div class="photos">
              {#each images as image (image.id)}
                {@const src=canPreview&&previewOf(image)}
                <label class="photo" class:selected={photos.includes(image.id)}>
                  {#if src&&!failed.includes(image.id)}
                    <img loading="lazy" {src} alt="" onerror={()=>failed.push(image.id)}/>
                  {/if}
                  <span><input type="checkbox" bind:group={photos} value={image.id} onchange={dirty} disabled={props.busy||(!photos.includes(image.id)&&photos.length>=10)}/>{image.name}</span>
                </label>
              {/each}
            </div>
          {:else}<p class="nr-muted">{demo?'No ticket photos attached.':'No Drive photos attached. You can publish a text post.'}</p>{/if}
          <div class="nr-row">
            {#if ticket.driveFolderUrl&&https(ticket.driveFolderUrl)}<a class="nr-button" href={ticket.driveFolderUrl} rel="noopener noreferrer" target="_blank">Open files</a>
            {:else}<button class="nr-button" disabled={props.busy} onclick={props.back}>Open ticket files</button>{/if}
            <a class="nr-button" href={meta} rel="noopener noreferrer" target="_blank">Open Meta Business Suite <Icon name="external-link" size={16}/></a>
          </div>
        </div>
      {:else}<p class="description">No post will be sent to Facebook.</p>{/if}
    </section>
    {#if live}
      <section class="nr-panel"><header><h2>Website</h2></header><p class="caption"><a href={live} target="_blank" rel="noopener noreferrer">{live}</a></p></section>
    {:else if props.data.permissions.includes('stories')}
      <section class="nr-panel">
        <header><h2>Website</h2>
          <input type="checkbox" role="switch" disabled={props.busy} aria-label="Publish to the website" bind:checked={website} onchange={()=>props.mark('publication',true)}/>
        </header>
        {#if website}
          <form class="nr-stack" oninput={dirty} onsubmit={candidates}>
            <p>The selected story goes live when you confirm website publication. The website link won’t be added to your Facebook caption.</p>
            {#if canLink && section}
              <Select label={'Ticket '+section.name.toLowerCase()} value={sectionValue || undefined} placeholder={'Choose '+section.name.toLowerCase()}
                options={[...(section.required?[]:[{value:'',label:'None'}]),...new Set([...(section.options??[]),...(sectionValue?[sectionValue]:[])])]}
                disabled={props.busy} onchange={value=>{chosenSection=value;dirty()}}/>
              <small class="nr-muted">This updates the ticket when you link or publish. The website uses the section on the story.</small>
            {/if}
            {#if ticket.storyId}
              <div class="nr-row">
                <span>Linked story #{ticket.storyId}</span>
                {#if canLink}
                  <button type="button" class="nr-button" disabled={props.busy} onclick={()=>{if(changing)resetPicker();else changing=true}}>{changing?'Keep linked story':'Change story'}</button>
                  <button type="button" class="nr-button quiet" disabled={!canSend} onclick={()=>props.run(()=>saveLink(null),'Story unlinked. The draft is unchanged.')}>Unlink story</button>
                {/if}
              </div>
            {:else if !canLink}<p>Ask a ticket editor to link a website story first.</p>{/if}
            {#if picking}
              <label>Website story<input class="nr-field" type="search" placeholder="Search drafts" bind:value={search} disabled={props.busy}/></label>
              <div class="nr-row"><button type="submit" class="nr-button" disabled={props.busy}>Find stories</button></div>
              {#if stories}
                {#each stories as story}
                  <label class="nr-row"><input type="radio" name="website-story" bind:group={selection} value={story.id} disabled={props.busy}/>{story.title}</label>
                {:else}<p class="nr-muted">No matching stories.</p>{/each}
              {/if}
            {/if}
            {#if storyId}
              <div class="nr-row">
                <a class="nr-button" href={'/admin/stories/'+storyId+'/preview'} target="_blank" rel="noopener noreferrer">Preview story</a>
                {#if picking&&storyId!==ticket.storyId}
                  {@const draftId = storyId}
                  <button type="button" class="nr-button" disabled={!canSend} onclick={()=>props.run(()=>saveLink(draftId),'Draft linked.')}>Link draft</button>
                {/if}
              </div>
            {/if}
            {#if !demo&&images.length&&props.data.permissions.includes('media')&&canPreview}
              <h3>Approved website images</h3><p class="nr-muted">Choose up to 10 images, 10 MB each. They’ll appear at the end of the article. Originals stay in Drive.</p>
              {#each images as image (image.id)}
                <label class="nr-row">
                  <input type="checkbox" bind:group={fileIds} value={image.id}
                    disabled={props.busy||(!fileIds.includes(image.id)&&fileIds.length>=10)}
                    onchange={()=>{details[image.id]??={alt:'',caption:''}}}/>
                  {image.name}
                </label>
                {#if fileIds.includes(image.id)&&details[image.id]}
                  <label>Image description (required)
                    <input class="nr-field" maxlength="300" disabled={props.busy} bind:value={details[image.id].alt}/>
                  </label>
                  <label>Caption and photo credit (optional)
                    <input class="nr-field" maxlength="500" disabled={props.busy} bind:value={details[image.id].caption}/>
                  </label>
                {/if}
              {/each}
              {#if descriptionsMissing}<p class="nr-muted" role="status">Describe each selected image before publishing.</p>{/if}
            {/if}
          </form>
        {:else}<p class="description">The website draft stays unchanged.</p>{/if}
      </section>
    {/if}
  </div>
  <div class="nr-stack">
    {#if direct}<PublishingPreview images={selected} caption={caption.trim()} preview={canPreview} pageId={connections?.pageId}/>{/if}
    <section class="nr-panel record">
      {#if posted}
        <div class="description nr-stack" role="status">
          <p>Published on Facebook. Refresh the ticket to see the recorded post.</p>
          <a href={posted} target="_blank" rel="noopener noreferrer">View Facebook post</a>
        </div>
      {:else}
        <div class="description nr-stack">
          {#if live}<p role="status">The website story is live. It won’t be published again.</p>{/if}
          {#if reason}<p role="status">{reason}</p>{/if}
          {#if !checking&&(!connections||(!connections.facebook&&!connections.demo))}
            <button class="nr-button" disabled={props.busy} onclick={checkConnections}>Check connection again</button>
          {/if}
          {#if !manual}
            <button class="nr-button primary" disabled={!canSend||!!reason} onclick={publish}>{direct||publishSite?'Publish to '+destinations:'Publish'}</button>
          {:else if publishSite&&!demo}
            <button class="nr-button primary" disabled={!canSend||!siteValid} onclick={publish}>Publish website story only</button>
          {/if}
          <button class="nr-button" disabled={props.busy} aria-expanded={manual} onclick={()=>manual=!manual}>{manual?'Back to direct publishing':'Record a post manually'}</button>
        </div>
      {/if}
    <div hidden={!manual||!!posted}>
    <header><h2>Record publication</h2></header>
    <form class="nr-stack" onsubmit={record} oninput={()=>props.mark('publication',true)}>
      <p>After posting, record when it went live.</p>
      <div class="nr-row">
        <label class="nr-row"><input type="checkbox" disabled={props.busy} bind:checked={facebook}/>Facebook</label>
        {#if live}<span>Website</span>{/if}
        <label class="nr-row"><input type="checkbox" disabled={props.busy} bind:checked={other}/>Other</label>
      </div>
      <DatePicker label="Posted on" required bind:value={day} disabled={props.busy} onchange={()=>props.mark('publication',true)}/>
      <label>Posting time in Manila<input class="nr-field" type="time" required disabled={props.busy} bind:value={time}/></label>
      <div hidden={!facebook} class="nr-stack">
        <FacebookLinks {...props} bind:urls bind:this={links}/>
      </div>
      <div class="nr-row"><Avatar person={props.data.me}/>{props.data.me.name} <small class="nr-muted">You</small></div>
      <p class="nr-muted">This updates the ticket and stops reminders. It won’t send anything to Facebook.</p>
      <button type="submit" class="nr-button primary" disabled={!canRecord||(!facebook&&!other&&!live)||publishSite}>Mark as published</button>
    </form>
    </div>
  </section>
  </div>
</div>
<style>
  .publish{display:grid;grid-template-columns:minmax(0,1fr) 36.55%;gap:16px;align-items:start;overflow-wrap:anywhere}
  header{display:flex;justify-content:space-between;gap:8px;align-items:center;min-height:56px;padding:9px 20px;flex-wrap:wrap}
  header{border-bottom:1px solid var(--grey-300)}
  .caption{white-space:pre-wrap;padding:20px;font-size:17px;line-height:25px}
  .caption a{text-decoration:underline}
  textarea{resize:vertical;line-height:1.5}
  .photos{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,144px),1fr));gap:10px}
  .photo{cursor:pointer;border:1px solid var(--nr-line);border-radius:6px;overflow:hidden;align-content:start}
  .photo.selected{border-color:var(--nr-dark);box-shadow:inset 0 0 0 1px var(--nr-dark)}
  .photo img{width:100%;aspect-ratio:1.5;object-fit:cover}
  .photo span{display:flex;gap:8px;padding:8px;font-size:13px;align-items:start}
  .record a{text-decoration:underline}
  .record [hidden]{display:none}
  .record{background:var(--nr-pale);border-radius:9px}
  form,.description{padding:20px}
  label{font-weight:500;font-size:14px}
  label:not(.nr-row){display:grid;gap:6px}
  input[type=checkbox]{width:16px;height:16px;flex:none}
  input[role=switch]{appearance:none;width:42px;height:24px;border:1px solid currentColor;background:var(--grey-300);padding:3px;cursor:pointer}
  input[role=switch]::after{content:'';display:block;width:16px;height:16px;background:var(--fixed-white);transition:transform var(--t-hover) var(--settle)}
  input[role=switch]:checked{background:var(--ink)}
  input[role=switch]:checked::after{transform:translateX(18px)}
  label .nr-field{font-size:15px;font-weight:400;border-radius:6px;border-color:var(--nr-field-border)}
  p.nr-muted{font-size:14px;border-top:1px solid var(--grey-300);padding-top:16px}
  @media(max-width:1000px){.publish{grid-template-columns:minmax(0,1fr)}}
</style>
