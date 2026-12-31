import type { Pull } from './fold';
import type { View } from './paint';

interface Point {
  clientX: number;
  clientY: number;
}
const distance = (p: Point, q: Point) => Math.hypot(q.clientX - p.clientX, q.clientY - p.clientY);

export function gestures(
  canvas: HTMLCanvasElement,
  view: View,
  zoom: (n: number, x?: number, y?: number, dx?: number, dy?: number) => void,
  draw: () => void,
  drag: (direction: number, pull: Pull) => void,
  finish: (commit: boolean, velocity?: number) => void,
  cancel: () => void,
  step: (direction: number) => void,
  hover: (x?: number, y?: number) => void,
) {
  const points = new Map<number, Point>();
  let first: Point | null = null;
  let pinch = 0;
  let midpoint = [0, 0];
  let gestureZoom = 0;
  let moved = false;
  let direction = 0;
  let speed = 0;
  let last = 0;
  const centre = (p: Point) => {
    const box = canvas.getBoundingClientRect();
    return [p.clientX - box.left - box.width / 2, p.clientY - box.top - box.height / 2];
  };
  // Chromium delivers trackpad pinch as Ctrl-wheel. Only the reader surface
  // owns that gesture. Plain scrolling and browser zoom outside it stay native.
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      if (gestureZoom || points.size > 1 || !e.deltaY) return;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1;
      const [x, y] = centre(e);
      zoom(view.zoom * Math.exp((-e.deltaY * unit) / 100), x, y);
    },
    { passive: false },
  );

  // Safari reports scale relative to gesturestart, and may also report the
  // physical touch points. In that case let the pointer path own the pinch.
  const gesture = (event: Event) => {
    event.preventDefault();
    if (event.type === 'gestureend') {
      gestureZoom = 0;
    } else if (event.type === 'gesturestart') {
      gestureZoom = points.size > 1 ? 0 : view.zoom;
    } else if (gestureZoom) {
      const e = event as MouseEvent & { scale: number };
      const [x, y] = centre(e);
      zoom(gestureZoom * e.scale, x, y);
    }
  };
  for (const type of ['gesturestart', 'gesturechange', 'gestureend'])
    canvas.addEventListener(type, gesture, { passive: false });

  const middle = (a: Point, b: Point) =>
    centre({ clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 });
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || points.size >= 2) return;
    canvas.setPointerCapture(e.pointerId);
    points.set(e.pointerId, e);
    if (points.size === 1) {
      first = e;
      moved = false;
      direction = 0;
      speed = 0;
      last = e.timeStamp;
    } else {
      first = null;
      cancel();
      const [a, b] = points.values();
      gestureZoom = 0;
      midpoint = middle(a, b);
      pinch = distance(a, b) / view.zoom;
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    const prev = points.get(e.pointerId);
    if (!prev) {
      if (!points.size && !e.buttons && e.pointerType !== 'touch') hover(...centre(e));
      return;
    }
    points.set(e.pointerId, e);
    if (points.size > 1) {
      const [a, b] = points.values();
      const [x, y] = middle(a, b);
      if (pinch) zoom(distance(a, b) / pinch, x, y, x - midpoint[0], y - midpoint[1]);
      else pinch = distance(a, b) / view.zoom;
      midpoint = [x, y];
      return;
    }
    if (!first) return;
    const dx = first.clientX - e.clientX;
    if (distance(e, first) > 6) moved = true;
    if (view.zoom > 1) {
      view.x += e.clientX - prev.clientX;
      view.y += e.clientY - prev.clientY;
      draw();
    } else if (moved && (direction || Math.abs(dx) > Math.abs(first.clientY - e.clientY))) {
      direction ||= Math.sign(dx);
      const [x, y] = centre(first);
      const corner = y < 0 ? -1 : 1;
      const elapsed = Math.max(1, e.timeStamp - last);
      const velocity = (direction * (prev.clientX - e.clientX)) / elapsed;
      speed += (velocity - speed) * Math.min(1, elapsed / 45);
      last = e.timeStamp;
      drag(direction, {
        origin: { x, y },
        distance: Math.max(0, direction * dx),
        lift: corner * (first.clientY - e.clientY),
        corner,
      });
    }
  });
  const end = (e: PointerEvent) => {
    if (!points.delete(e.pointerId) || !first) return;
    if (e.type !== 'pointerup') finish(false);
    else if (direction) {
      const velocity = e.timeStamp - last > 85 ? 0 : speed;
      const travel = (first.clientX - e.clientX) * direction;
      const threshold = Math.min(70, canvas.clientWidth * 0.12);
      finish(velocity > -0.5 && (travel > threshold || (travel > 22 && velocity > 0.6)), velocity);
    } else if (!moved && view.zoom === 1) step(centre(e)[0] < 0 ? -1 : 1);
    first = null;
  };
  canvas.addEventListener('pointerleave', () => hover());
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('lostpointercapture', end);
}
