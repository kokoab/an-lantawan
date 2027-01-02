import './slidingUnderline.css';

/** Keep a single highlight in the strip's scroll coordinates, including when a tab is renamed. */
export function slidingHighlight(strip: HTMLElement) {
  const highlight = document.createElement('span');
  highlight.className = 'nr-sliding-highlight';
  highlight.setAttribute('aria-hidden', 'true');
  strip.appendChild(highlight);
  let animation: Animation | undefined;
  let selected: HTMLElement | undefined;
  let geometry = '';

  function move() {
    const active = strip.querySelector<HTMLElement>(
      ':scope > :is([aria-current="page"], [aria-pressed="true"], .active)',
    );
    if (!active?.offsetWidth) {
      animation?.cancel();
      highlight.hidden = true;
      selected = undefined;
      geometry = '';
      return;
    }
    const { offsetLeft: x, offsetTop: y, offsetWidth: width, offsetHeight: height } = active;
    const next = [x, y, width, height].join(',');
    if (next === geometry && selected === active) return;
    const from = selected && selected !== active ? highlight.getBoundingClientRect() : undefined;
    animation?.cancel();
    highlight.hidden = false;
    Object.assign(highlight.style, {
      left: `${x}px`,
      top: `${y}px`,
      width: `${width}px`,
      height: `${height}px`,
    });
    selected = active;
    geometry = next;
    if (!from?.width) return;
    const to = highlight.getBoundingClientRect();
    animation = highlight.animate(
      [
        {
          transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / width}, ${from.height / height})`,
        },
        { transform: 'none' },
      ],
      { duration: 300, easing: 'cubic-bezier(0.4,0,0.2,1)' },
    );
  }
  const size = new ResizeObserver(move);
  function observe() {
    size.disconnect();
    size.observe(strip);
    for (const el of strip.children) if (el !== highlight) size.observe(el);
    move();
  }
  const changes = new MutationObserver(observe);
  changes.observe(strip, {
    childList: true,
    subtree: true,
    attributeFilter: ['aria-current', 'aria-pressed', 'class'],
  });
  observe();
  return {
    destroy() {
      animation?.cancel();
      changes.disconnect();
      size.disconnect();
      highlight.remove();
    },
  };
}
