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

  const events = new AbortController();
  const options = { signal: events.signal };
  const root = document.documentElement;
  let timer;
  function stop() {
    clearTimeout(timer);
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
      options,
    );
    timer = setTimeout(stop, 450);
  }

  layer.hidden = false;
  root.dataset.opening = print ? 'print' : 'home';
  for (const event of ['keydown', 'pointerdown', 'wheel', 'scroll', 'pagehide', 'focusin']) {
    window.addEventListener(event, stop, options);
  }
  if (print) {
    document.addEventListener('reader-settled', leave, options);
    // Give access to the PDF link even if the reader module never starts.
    timer = setTimeout(stop, 5500);
  } else {
    timer = setTimeout(leave, 940);
  }
})();
