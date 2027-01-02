<script lang="ts">
import type { Logo, Project } from '../../../core/newsroom';
import Icon from '../Icon.svelte';
import ProjectLogo from '../ProjectLogo.svelte';

let {
  draft = $bindable(),
  creating,
  changed,
  file = $bindable(),
}: {
  draft: Omit<Project, 'id'>;
  creating: boolean;
  changed: () => void;
  file: File | undefined;
} = $props();
const logos: [Logo, string][] = [
  ['torch', 'Torch'],
  ['newspaper', 'Newspaper'],
  ['trophy', 'Trophy'],
  ['camera', 'Camera'],
  ['file-pen-line', 'Writing'],
  ['bookmark', 'Bookmark'],
  ['initials', 'Initials'],
];
let expanded = $state(false);
let picker: HTMLInputElement;
let error = $state('');
let reader: FileReader | undefined;
function preset(logo: Logo) {
  reader?.abort();
  error = '';
  draft.logo = logo;
  draft.logoUrl = null;
  file = undefined;
  changed();
  expanded = false;
}
function choose() {
  const picked = picker.files?.[0];
  picker.value = '';
  if (!picked) return;
  if (
    !['image/png', 'image/jpeg', 'image/webp'].includes(picked.type) ||
    picked.size > 2097152 ||
    !picked.size
  ) {
    error = 'Choose a PNG, JPEG or WebP image up to 2 MB.';
    return;
  }
  reader?.abort();
  reader = new FileReader();
  reader.onload = (event) => {
    if (typeof event.target?.result !== 'string') return;
    file = picked;
    draft.logoUrl = event.target.result;
    error = '';
    expanded = false;
    changed();
  };
  reader.onerror = () => (error = 'Couldn’t read this image. Choose another file.');
  reader.readAsDataURL(picked);
}
</script>
<div class="nr-stack" class:creating>
  <section class="nr-panel nr-stack">
    <h2>Project logo</h2>
    <div class="logo">
      <ProjectLogo project={draft} size={70}/>
      <div>
        <div class="nr-row">
          <button type="button" class="nr-button" aria-expanded={expanded} onclick={()=>expanded=!expanded}>Change logo</button>
          <button type="button" class="nr-button quiet" onclick={()=>preset('initials')}>Use initials</button>
        </div>
        <p>Use a square PNG or JPG, or choose a built-in icon.</p>
      </div>
    </div>
    <input hidden type="file" accept="image/png,image/jpeg,image/webp" bind:this={picker} onchange={choose}/>
    {#if expanded}
      <div class="nr-row choices">
        <button type="button" class="nr-button" onclick={()=>picker.click()}><Icon name="upload"/>Upload image</button>
        {#each logos as [logo,label]}
          <button type="button" title={label} aria-label={label} aria-pressed={!draft.logoUrl&&draft.logo===logo} onclick={()=>preset(logo)}><ProjectLogo project={{logo,prefix:draft.prefix}} size={32}/></button>
        {/each}
      </div>
    {/if}
    {#if error}<span class="nr-error" role="alert">{error}</span>{/if}
  </section>
  <section class="nr-panel nr-stack">
    <h2>Project details</h2>
    <label>Project name<input class="nr-field" required maxlength="120" bind:value={draft.name} oninput={changed}/></label>
    <label>Ticket prefix
      <span class="prefix">
        <input class="nr-field" required readonly={!creating} pattern={'[A-Za-z][A-Za-z0-9]{0,9}'} title="Start with a letter. Use up to 10 letters and numbers." maxlength="10" value={draft.prefix} oninput={event=>{draft.prefix=event.currentTarget.value.toUpperCase();changed()}}/>
        {#if !creating}<Icon name="lock-keyhole" size={16}/>{/if}
      </span>
    </label>
    <label>Academic year<input class="nr-field" required minlength="4" maxlength="20" bind:value={draft.year} oninput={changed}/></label>
    {#if !creating}<p>The logo and project name can change without affecting ticket numbers or links.</p>{/if}
  </section>
</div>
{#if !creating}
  <section class="preview nr-panel nr-stack">
    <h2>Preview</h2>
    <p>Project header</p>
    <div class="sample"><ProjectLogo project={draft} size={42}/>{draft.name}</div>
    <p>Sidebar</p>
    <div class="sample side"><ProjectLogo project={draft} size={20}/>{draft.name}</div>
    <p>Collapsed sidebar</p>
    <div class="sample side rail"><ProjectLogo project={draft} size={20}/></div>
  </section>
{/if}
<style>
  .nr-panel{padding:22px;align-self:start;width:100%}
  .creating .nr-panel{border:none;padding:0}
  .creating h2{font-size:18px}
  .logo,.sample{display:flex;align-items:center;gap:18px}
  .logo p{margin-top:10px}
  p,label{font-size:14px;color:var(--nr-muted)}
  label{position:relative;font-weight:500;color:var(--ink)}
  .nr-field{margin-top:6px;font-size:15px;font-weight:400}
  [readonly]{background:var(--nr-pale)}
  .prefix{display:block;position:relative}
  .prefix :global(svg){position:absolute;right:12px;top:13px;color:var(--nr-muted)}
  .sample{font-size:24px;font-weight:700;min-height:78px;border-radius:7px;padding:12px;background:var(--nr-pale);gap:12px;overflow-wrap:anywhere}
  .side{font-size:15px;font-weight:600;min-height:44px;background:var(--nr-selection)}
  .rail{width:44px}
  .choices button:not(.nr-button){width:42px;height:42px;border:1px solid transparent;border-radius:9px}
  .choices button:hover,.choices [aria-pressed=true]{background:var(--nr-column);outline:1px solid var(--nr-border)}
  @media(max-width:767px){.nr-panel{padding:16px}.logo{gap:10px}.nr-field{font-size:16px}}
</style>
