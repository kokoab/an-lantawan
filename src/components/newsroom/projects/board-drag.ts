import type { Stage } from '../../../core/newsroom';

export type Placement = { stage: Stage; beforeId: number | null };
type DragEvents = {
  start: () => void;
  allowed: (stage: Stage) => boolean;
  end: (target?: Placement) => void;
};

const cardSelector = '.nr-board-card:not(.is-dragging)';

// Use layout positions, independent of the animation on the moving cards.
function rowIndex(cards: HTMLElement[], y: number) {
  let low = 0;
  let high = cards.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const card = cards[mid];
    if (y < card.offsetTop + card.offsetHeight / 2) high = mid;
    else low = mid + 1;
  }
  return low;
}

function placeGap(
  gap: HTMLElement,
  lane: HTMLElement,
  cardsOf: (lane: HTMLElement) => HTMLElement[],
  before?: HTMLElement,
) {
  const anchor = before ?? lane.querySelector('.add');
  if (gap.parentElement === lane && gap.nextElementSibling === anchor) return;
  const lanes = new Set([gap.parentElement, lane]);
  const tops = new Map<HTMLElement, number>();
  for (const list of lanes) {
    if (!list) continue;
    const cards = cardsOf(list);
    const top = list.getBoundingClientRect().top;
    const first = Math.max(0, rowIndex(cards, -top) - 1);
    const last = rowIndex(cards, innerHeight - top);
    for (const node of cards.slice(first, last + 1))
      tops.set(node, node.getBoundingClientRect().top);
    const add = list.querySelector<HTMLElement>('.add');
    if (add) tops.set(add, add.getBoundingClientRect().top);
  }
  lane.insertBefore(gap, anchor);
  const motions = [...tops].map(([node, top]) => ({
    node,
    delta: top - laneTop(node) - node.offsetTop,
  }));
  for (const { node, delta } of motions) {
    if (Math.abs(delta) < 1) continue;
    node.animate([{ translate: `0 ${delta}px` }, { translate: '0 0' }], {
      duration: 180,
      easing: 'cubic-bezier(.18,.8,.22,1)',
    });
  }
}

function laneTop(node: HTMLElement) {
  return node.parentElement?.getBoundingClientRect().top ?? 0;
}

function edgeSpeed(value: number, start: number, end: number) {
  if (value < start || value > end) return 0;
  if (value < start + 36) return -Math.ceil((start + 36 - value) / 3);
  if (value > end - 36) return Math.ceil((value - end + 36) / 3);
  return 0;
}

/** Lift the original button out of flow. Only the measured spacer is temporary. */
export function dragCard(event: PointerEvent, board: HTMLElement, events: DragEvents) {
  const card = event.currentTarget as HTMLButtonElement;
  const home = card.parentElement as HTMLElement;
  let target: Placement | undefined;
  const gap = document.createElement('div');
  gap.className = 'nr-drop-gap';
  gap.setAttribute('aria-hidden', 'true');
  // Only the spacer moves between pointer events. Cache each column once per drag.
  const columns = new Map<HTMLElement, HTMLElement[]>();
  function cardsOf(lane: HTMLElement) {
    const cached = columns.get(lane);
    if (cached) return cached;
    const cards = Array.from(lane.querySelectorAll<HTMLElement>(cardSelector));
    columns.set(lane, cards);
    return cards;
  }

  return dragElement(event, board, {
    start(height) {
      home.insertBefore(gap, card);
      gap.animate([{ height }, { height }], { duration: 0, fill: 'both' });
      events.start();
    },
    position(x, y) {
      const lane = document.elementFromPoint(x, y)?.closest<HTMLElement>('.nr-lane');
      const stage = lane?.dataset.stage as Stage;
      if (
        !lane ||
        lane.parentElement !== home.parentElement ||
        !board.contains(lane) ||
        !events.allowed(stage)
      ) {
        target = undefined;
        placeGap(gap, home, cardsOf, card);
        return;
      }
      const cards = cardsOf(lane);
      const before = cards[rowIndex(cards, y - lane.getBoundingClientRect().top)];
      const beforeId = before ? Number(before.dataset.ticket) : null;
      if (target?.stage === stage && target.beforeId === beforeId) return;
      target = { stage, beforeId };
      placeGap(gap, lane, cardsOf, before);
    },
    end(drop) {
      columns.clear();
      gap.remove();
      events.end(drop ? target : undefined);
    },
  });
}

type DragSession = {
  preview?: HTMLElement;
  start: (height: string) => void;
  position: (x: number, y: number) => void;
  end: (drop: boolean) => void;
};

/** A grip can lift an entire story block without making its text a drag target. */
export function dragBlock(event: PointerEvent, block: HTMLElement, drop: (index: number) => void) {
  // ProseMirror owns the document DOM. Reserve the node's height and paint the
  // insertion line without adding a gap element that could become story content.
  const wrapper = block.parentElement as HTMLElement;
  const list = wrapper.parentElement as HTMLElement;
  const other = Array.from(list.children).filter((row) => row !== wrapper);
  let hold: Animation;
  let marker: Animation | undefined;
  let index = -1;
  return dragElement(
    event,
    list,
    {
      start(height) {
        hold = wrapper.animate([{ height }, { height }], { duration: 0, fill: 'both' });
      },
      position(x, y) {
        const rect = list.getBoundingClientRect();
        let next = -1;
        if (x >= rect.left && x <= rect.right) {
          next = other.findIndex((row) => {
            const bounds = row.getBoundingClientRect();
            return y < bounds.top + bounds.height / 2;
          });
          if (next < 0) next = other.length;
        }
        if (index === next) return;
        index = next;
        marker?.cancel();
        if (index < 0 || !other.length) return;
        const row = other[index] ?? other[other.length - 1];
        const boxShadow = `0 ${other[index] ? -3 : 3}px var(--nr-drop-border)`;
        marker = row.animate([{ boxShadow }, { boxShadow }], { duration: 0, fill: 'both' });
      },
      end(commit) {
        marker?.cancel();
        hold.cancel();
        if (commit && index >= 0) drop(index);
      },
    },
    block,
  );
}

export function dragElement(
  event: PointerEvent,
  board: HTMLElement,
  events: DragSession,
  card = event.currentTarget as HTMLElement,
) {
  const main = board.closest('main');
  const rect = card.getBoundingClientRect();
  const preview = events.preview ?? card;
  const offsetX = event.clientX - rect.left;
  const offsetY = event.clientY - rect.top;
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let lift: Animation | undefined;
  let frame = 0;
  let x = event.clientX;
  let y = event.clientY;

  function position() {
    // Keep a compact plan preview in view and above the finger on touch screens.
    const left = events.preview
      ? Math.min(x + 12, innerWidth - preview.offsetWidth - 8)
      : x - offsetX;
    const top = events.preview
      ? Math.max(
          8,
          Math.min(
            y + (event.pointerType === 'touch' ? -66 : 10),
            innerHeight - preview.offsetHeight - 8,
          ),
        )
      : y - offsetY;
    const transform = `translate3d(${left}px,${top}px,0)`;
    const box = events.preview
      ? { transform }
      : { transform, width: `${rect.width}px`, height: `${rect.height}px` };
    if (!lift) {
      events.preview?.showPopover();
      preview.classList.add('is-dragging');
      lift = preview.animate([box, box], { duration: 0, fill: 'both' });
      // Escape can cancel the drag before pointerup. Suppress only this gesture’s
      // click, even if the pointer returns to the same card before release.
      const clickGuard = new AbortController();
      const guard = { capture: true, once: true, signal: clickGuard.signal };
      window.addEventListener('pointerdown', () => clickGuard.abort(), guard);
      window.addEventListener(
        'click',
        (click) => {
          clickGuard.abort();
          if (click.detail === 0) return;
          click.preventDefault();
          click.stopImmediatePropagation();
        },
        guard,
      );
      events.start(`${rect.height}px`);
    } else {
      (lift.effect as KeyframeEffect).setKeyframes([box, box]);
    }
    events.position(x, y);
  }

  function scroll() {
    const bounds = board.getBoundingClientRect();
    const viewport = main?.getBoundingClientRect();
    const left = board.scrollLeft;
    const top = main?.scrollTop;
    const innerTop = board.scrollTop;
    const dx = edgeSpeed(x, bounds.left, bounds.right);
    const dy = viewport ? edgeSpeed(y, viewport.top, viewport.bottom) : 0;
    if (dx) board.scrollLeft += dx;
    const inner =
      events.preview && board.scrollHeight > board.clientHeight
        ? edgeSpeed(y, bounds.top, bounds.bottom)
        : 0;
    if (inner) board.scrollTop += inner;
    if (dy && main && innerTop === board.scrollTop) main.scrollTop += dy;
    if (left !== board.scrollLeft || top !== main?.scrollTop || innerTop !== board.scrollTop)
      position();
    frame = dx || dy || inner ? requestAnimationFrame(scroll) : 0;
  }

  function move(e: PointerEvent) {
    if (e.pointerId !== event.pointerId) return;
    x = e.clientX;
    y = e.clientY;
    if (!lift && Math.hypot(x - event.clientX, y - event.clientY) < 5) return;
    e.preventDefault();
    position();
    if (!frame) frame = requestAnimationFrame(scroll);
  }

  function finish(drop: boolean) {
    if (controller.signal.aborted) return;
    controller.abort();
    cancelAnimationFrame(frame);
    if (card.hasPointerCapture(event.pointerId)) card.releasePointerCapture(event.pointerId);
    if (!lift) return;
    lift.cancel();
    preview.classList.remove('is-dragging');
    events.preview?.hidePopover();
    events.end(drop);
  }

  const cancel = () => finish(false);
  card.setPointerCapture(event.pointerId);
  window.addEventListener('pointermove', move, options);
  window.addEventListener(
    'pointerup',
    (e) => {
      if (e.pointerId !== event.pointerId) return;
      if (lift && (e.clientX !== x || e.clientY !== y)) move(e);
      finish(true);
    },
    options,
  );
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') cancel();
    },
    options,
  );
  window.addEventListener('blur', cancel, options);
  window.addEventListener('resize', cancel, options);
  card.addEventListener('lostpointercapture', cancel, options);
  card.addEventListener('pointercancel', cancel, options);
  return cancel;
}
