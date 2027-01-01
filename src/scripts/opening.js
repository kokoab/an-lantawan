(() => {
  const layer = document.querySelector('[data-intro]');
  const print = layer.classList.contains('press');
  if (!print) {
    if (location.hash || performance.getEntriesByType('navigation')[0]?.type === 'back_forward')
      return;
    try {
      const key = 'an-lantawan:opening';
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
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
