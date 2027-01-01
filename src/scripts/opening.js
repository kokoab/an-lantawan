(() => {
  const layer = document.querySelector('[data-intro]');
  const print = layer.classList.contains('press');
  if (!print) {
    const navigation = performance.getEntriesByType('navigation')[0]?.type;
    const key = 'an-lantawan:home-scroll';
    // Reloads restore scroll after this script runs. Record it before leaving, even
    // when the opening was skipped or dismissed, so a restored page never flashes.
    window.addEventListener('pagehide', () => {
      try {
        sessionStorage.setItem(key, String(Math.max(0, window.scrollY)));
      } catch {
        // Storage may be disabled.
      }
    });
    if (location.hash || navigation === 'back_forward') return;
    try {
      const previous = sessionStorage.getItem(key);
      if (navigation === 'reload') {
        if (window.scrollY > 0) return;
        // WebKit can restore the previous reload's position, even after returning
        // to the top. Use the last saved position for this reload only.
        if (previous !== null && history.scrollRestoration === 'auto') {
          history.scrollRestoration = 'manual';
          // Native restoration can arrive several frames after pageshow.
          const resume = () => {
            history.scrollRestoration = 'auto';
          };
          window.addEventListener('pageshow', () => setTimeout(resume, 700), { once: true });
          window.addEventListener('pagehide', resume, { once: true });
        }
        const savedY = Number(previous);
        if (savedY > 0) {
          document.addEventListener(
            'DOMContentLoaded',
            () => {
              if (window.scrollY === 0) window.scrollTo(0, savedY);
            },
            { once: true },
          );
          return;
        }
      } else if (previous || document.referrer.startsWith(`${location.origin}/`)) return;
      sessionStorage.setItem(key, '0');
    } catch {
      // Skip the welcome if the browser cannot remember a visit.
      return;
    }
  }

  const root = document.documentElement;
  const introDuration = 940;
  let ready = !print;
  let waiting = false;
  let events;
  let timer;
  function stop() {
    clearTimeout(timer);
    waiting = false;
    events.abort();
    delete root.dataset.opening;
    layer.hidden = true;
  }
  function leave() {
    clearTimeout(timer);
    delete root.dataset.opening;
    layer.classList.add('departing');
    layer.addEventListener(
      'animationend',
      (event) => {
        if (event.target === layer) stop();
      },
      { signal: events.signal },
    );
    timer = setTimeout(stop, 450);
  }

  function show() {
    events = new AbortController();
    layer.classList.remove('departing');
    layer.hidden = false;
    root.dataset.opening = print ? 'print' : 'home';
    for (const event of ['keydown', 'pointerdown', 'wheel', 'scroll', 'pagehide', 'focusin']) {
      window.addEventListener(event, stop, { signal: events.signal });
    }
    // Loading and the intro run together. Only the slower one holds the opening.
    timer = setTimeout(() => {
      if (ready) return leave();
      waiting = true;
      // Expose the PDF link if the reader module never starts.
      timer = setTimeout(stop, 5500 - introDuration);
    }, introDuration);
  }

  if (print) {
    document.addEventListener(
      'reader-settled',
      () => {
        ready = true;
        if (waiting) leave();
      },
      { once: true },
    );
    // A page-cache restore reuses the canvas and doesn't rerun this script.
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) show();
    });
  }
  show();
})();
