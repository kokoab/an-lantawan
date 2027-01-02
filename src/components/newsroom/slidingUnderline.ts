import './slidingUnderline.css';

/** Position relative to the scrollable strip so a horizontal scroll carries the line along. */
export function slidingUnderline(strip: HTMLElement, initial?: string) {
  strip.classList.add('nr-sliding-tabs');
  const line = document.createElement('span');
  line.className = 'nr-sliding-indicator';
  line.setAttribute('aria-hidden', 'true');
  strip.appendChild(line);
  let motion: Animation | undefined;
  let last = initial ?? '';
  function move() {
    const active =
      strip.querySelector<HTMLElement>(':scope > [data-pending]') ??
      strip.querySelector<HTMLElement>(
        ':scope > :is([aria-current="page"],[aria-selected="true"],[aria-pressed="true"],.active)',
      );
    if (!active?.offsetWidth) {
      line.hidden = true;
      last = '';
      return;
    }
    const to = `translateX(${active.offsetLeft}px) scaleX(${active.offsetWidth})`;
    if (last === to) return;
    line.hidden = false;
    const from = initial ?? (last ? getComputedStyle(line).transform : to);
    initial = undefined;
    motion?.cancel();
    motion = line.animate([{ transform: from }, { transform: to }], {
      duration: last ? 380 : 0,
      easing: 'cubic-bezier(0.4,0,0.2,1)',
      fill: 'both',
    });
    last = to;
  }
  const resizing = new ResizeObserver(move);
  function measure() {
    resizing.disconnect();
    resizing.observe(strip);
    for (const item of strip.children) if (item !== line) resizing.observe(item);
    move();
  }
  const changes = new MutationObserver(measure);
  changes.observe(strip, {
    subtree: true,
    childList: true,
    attributeFilter: ['class', 'aria-current', 'aria-selected', 'aria-pressed', 'data-pending'],
  });
  measure();
  return {
    destroy() {
      motion?.cancel();
      changes.disconnect();
      resizing.disconnect();
      line.remove();
      strip.classList.remove('nr-sliding-tabs');
    },
  };
}
