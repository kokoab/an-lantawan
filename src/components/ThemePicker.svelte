<script lang="ts">
let { name }: { name: string } = $props();
</script>

<fieldset>
  <legend>Theme</legend>
  <div>
    {#each ['System', 'Light', 'Dark'] as label}
      <label>
        <input type="radio" data-theme-choice {name} value={label.toLowerCase()} />
        <span>{label}</span>
      </label>
    {/each}
  </div>
</fieldset>

<style>
  fieldset {
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
    font-size: 14px;
    line-height: 20px;
    font-weight: 500;
  }
  legend {
    padding: 0;
    margin-bottom: 8px;
    color: var(--grey-600);
  }
  div {
    display: flex;
    border: 1px solid var(--grey-300);
  }
  label {
    position: relative;
    flex: 1;
    cursor: pointer;
  }
  label + label {
    border-left: 1px solid var(--grey-300);
  }
  input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  span {
    display: grid;
    place-items: center;
    padding: 0 8px;
    min-height: 44px;
    transition: background-color var(--t-hover), color var(--t-hover);
  }
  label:hover span {
    background: var(--grey-100);
  }
  input:checked + span {
    color: var(--white);
    background: var(--ink);
    font-weight: 600;
  }
  input:focus-visible + span {
    outline: 2px solid currentColor;
    outline-offset: -4px;
  }
  :global(.newsroom) fieldset {
    padding: 0 8px 12px;
    border-bottom: 1px solid var(--nr-line);
    margin: 4px 0;
    font-size: 13px;
  }
  :global(.newsroom) div {
    border-radius: 6px;
    overflow: hidden;
  }
  @media (min-width: 768px) {
    span { min-height: 36px; }
  }
  @media (min-width: 1024px) {
    :global(.desktop-panel) fieldset {
      display: flex;
      align-items: center;
    }
    :global(.desktop-panel) legend {
      float: left;
      line-height: 38px;
      margin: 0 12px 0 0;
    }
    :global(.desktop-panel) span { min-width: 72px; }
  }
  :global(.phone-panel) fieldset {
    margin-top: 24px;
  }
</style>
