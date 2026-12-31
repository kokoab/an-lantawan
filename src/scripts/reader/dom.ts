/** Required controls are rendered together by Reader.astro and its settings form. */
export function required<T extends Element = HTMLElement>(
  root: Document | HTMLElement,
  selector: string,
): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing reader control ${selector}`);
  return element;
}
