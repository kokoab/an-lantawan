(() => {
  // The parser can yield after the links but before a script placed after them.
  const pending = new MutationObserver(() => {
    const row = document.getElementById('story-sections');
    const current = row?.querySelector('[aria-current="page"]');
    if (!current) return;
    pending.disconnect();

    const key = 'an-lantawan:story-sections';
    let saved = 0;
    try {
      saved = Number(sessionStorage.getItem(key)) || 0;
    } catch {
      // Storage may be blocked. Still reveal the current link below.
    }
    window.addEventListener('pagehide', () => {
      try {
        sessionStorage.setItem(key, String(row.scrollLeft));
      } catch {
        // The browser may restore its own history entry.
      }
    });

    // Keep visible selections still. Center a clipped link so its neighbors are
    // reachable too, without scrollIntoView moving the page vertically.
    const reveal = () => {
      if (row.scrollWidth <= row.clientWidth) return;
      const bounds = row.getBoundingClientRect();
      const link = current.getBoundingClientRect();
      if (link.left < bounds.left || link.right > bounds.right) {
        row.scrollLeft += (link.left + link.right - bounds.left - bounds.right) / 2;
      }
    };
    row.scrollLeft = saved;
    const restored = row.scrollLeft;
    reveal();
    // The fallback font can temporarily make the row too short to restore.
    if (restored < saved) {
      document.fonts.ready.then(() => {
        if (row.scrollLeft === restored) {
          row.scrollLeft = saved;
          reveal();
        }
      });
    }
    window.addEventListener('pageshow', reveal);
    const observer = new ResizeObserver(reveal);
    observer.observe(row);
    observer.observe(current);
  });
  pending.observe(document.currentScript.parentElement, {
    childList: true,
    subtree: true,
  });
  document.addEventListener('DOMContentLoaded', () => pending.disconnect(), {
    once: true,
  });
})();
