/** Keep a picker aligned with its field, including inside scrolling modal drawers. */
export function anchorPicker(
  button: HTMLElement,
  panel: HTMLElement,
  dismiss: () => void,
  widthHint?: number,
) {
  panel.showPopover?.();
  let placement: Animation | undefined;
  function position() {
    const rect = button.getBoundingClientRect();
    const viewport = window.visualViewport;
    const edge = (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight);
    const width = Math.min(widthHint ?? Math.max(220, rect.width), innerWidth - 24);
    const below = edge - rect.bottom - 16;
    const above = rect.top - (viewport?.offsetTop ?? 0) - 16;
    const up = below < (widthHint ? 364 : 230) && above > below;
    const left = Math.max(12, Math.min(innerWidth - 12 - width, rect.left));
    const maxHeight = Math.max(88, Math.min(widthHint ? 390 : 344, up ? above : below));
    const box = {
      left: `${left}px`,
      width: `${width}px`,
      maxHeight: `${maxHeight}px`,
      ...(up ? { bottom: `${innerHeight - rect.top + 4}px` } : { top: `${rect.bottom + 4}px` }),
    };
    placement?.cancel();
    placement = panel.animate([box, box], { duration: 0, fill: 'both' });
  }
  position();
  function outside(e: Event) {
    if (e.target instanceof Node && !panel.contains(e.target) && !button.contains(e.target))
      dismiss();
  }
  function scroll(e: Event) {
    if (e.target instanceof Node && panel.contains(e.target)) return;
    position();
  }
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('focusin', outside, true);
  document.addEventListener('scroll', scroll, true);
  window.addEventListener('resize', position);
  window.visualViewport?.addEventListener('resize', position);
  return () => {
    placement?.cancel();
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('focusin', outside, true);
    document.removeEventListener('scroll', scroll, true);
    window.removeEventListener('resize', position);
    window.visualViewport?.removeEventListener('resize', position);
  };
}
