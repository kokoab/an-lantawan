/** Above the fold, animate right away. Below it, wait for the first scroll into view. */
const items = document.querySelectorAll<HTMLElement>('[data-reveal]');

if (items.length && 'IntersectionObserver' in window) {
  const waiting = new Set<HTMLElement>();
  const reveal = (item: HTMLElement) => {
    observer.unobserve(item);
    waiting.delete(item);
    item.classList.remove('waiting');
    item.classList.add('arrived');
  };
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) reveal(entry.target as HTMLElement);
    }
  });

  // Read all positions first so the entrance transforms don't affect the next measurement.
  const positions = Array.from(items, (item) => item.getBoundingClientRect());
  items.forEach((item, i) => {
    const { top, bottom } = positions[i];
    if (bottom <= 0 && top < 0) return;
    if (bottom > 0 && top < window.innerHeight) {
      item.classList.add('arrived');
    } else {
      item.classList.add('waiting');
      waiting.add(item);
      observer.observe(item);
    }
  });

  // End, in-page links and find-in-page can skip entire rows between observer callbacks.
  let frame = 0;
  const onScroll = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const passed = [...waiting].filter((item) => item.getBoundingClientRect().bottom < 0);
      for (const item of passed) reveal(item);
      if (!waiting.size) window.removeEventListener('scroll', onScroll);
    });
  };
  if (waiting.size) window.addEventListener('scroll', onScroll, { passive: true });
}

export {};
