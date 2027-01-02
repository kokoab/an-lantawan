<button type="button" data-theme-toggle aria-label="Dark mode">
  <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path class="moon" d="M13 3.1a9 9 0 1 0 7.7 11.2 7 7 0 0 1-7.7-11.2Z" />
    <g class="sun">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5" />
    </g>
  </svg>
</button>

<style>
  button {
    display: grid;
    place-items: center;
    flex: none;
    width: 44px;
    height: 44px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--ink);
    cursor: pointer;
    transition: background-color var(--t-hover) var(--settle);
  }
  button:hover { background: var(--grey-100); }
  .sun, :global([data-theme="dark"]) .moon { display: none; }
  :global([data-theme="dark"]) .sun { display: inline; }
  :global(.newsroom) button { border-radius: 6px; }
  @media (min-width: 768px) {
    :global(.newsroom) button { width: 36px; height: 36px; margin-inline: -6px; }
  }
  @media (min-width: 1024px) {
    :global(.site-header) button { margin-inline: -11px; }
  }
</style>
