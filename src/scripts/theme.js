// This runs in <head>, before the body or any hydrated menus exist.
(() => {
  const bar = document.querySelector('meta[name="theme-color"]');
  const scope = bar.dataset.scope;
  const key = `an-lantawan:theme:${scope}`;
  const system = matchMedia('(prefers-color-scheme: dark)');
  const light = bar.content;
  let preference = 'system';

  function syncControls() {
    const dark = document.documentElement.dataset.theme === 'dark';
    for (const button of document.querySelectorAll('[data-theme-toggle]')) {
      button.setAttribute('aria-pressed', String(dark));
      button.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
    }
    for (const input of document.querySelectorAll('input[data-theme-choice]')) {
      input.checked = input.value === preference;
    }
  }

  function apply() {
    const dark = preference === 'system' ? system.matches : preference === 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    bar.content = dark ? bar.dataset.dark : light;
    syncControls();
  }

  function restore() {
    try {
      const saved = localStorage.getItem(key);
      preference = saved === 'light' || saved === 'dark' ? saved : 'system';
    } catch {
      // Keep the current choice if storage is unavailable.
    }
    apply();
  }

  function choose(value) {
    preference = value;
    apply();
    try {
      localStorage.setItem(key, preference);
    } catch {
      // This choice still works for the current page.
    }
  }

  restore();
  system.addEventListener('change', apply);
  document.addEventListener('DOMContentLoaded', syncControls);
  document.addEventListener('click', ({ target }) => {
    if (target.closest?.('[data-theme-toggle]')) {
      choose(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    }
  });
  document.addEventListener('change', ({ target }) => {
    if (target.matches?.('input[data-theme-choice]')) choose(target.value);
  });
  window.addEventListener('storage', (event) => {
    if (event.key === key || event.key === null) restore();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) restore();
  });
})();
