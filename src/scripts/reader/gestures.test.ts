import { expect, it, vi } from 'vitest';
import { gestures } from './gestures';

function setup() {
  const canvas = Object.assign(new EventTarget(), {
    setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 10, top: 20, width: 600, height: 400 }),
  });
  const view = { zoom: 1, x: 0, y: 0 };
  const zoom = vi.fn((n: number) => {
    view.zoom = n;
  });
  const step = vi.fn();
  const drag = vi.fn();
  const finish = vi.fn();
  const hover = vi.fn();
  gestures(
    canvas as unknown as HTMLCanvasElement,
    view,
    zoom,
    vi.fn(),
    drag,
    finish,
    vi.fn(),
    step,
    hover,
  );
  const send = (type: string, props: Record<string, unknown>) => {
    const event = Object.assign(new Event(type, { cancelable: true }), {
      button: 0,
      clientX: 410,
      clientY: 200,
      ...props,
    });
    canvas.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return { send, zoom, step, finish, hover, drag };
}

it('takes over only Ctrl-wheel, anchored to the cursor inside the reader', () => {
  const { send, zoom } = setup();
  expect(send('wheel', { deltaY: -20 })).toBe(false);
  expect(zoom).not.toHaveBeenCalled();
  expect(send('wheel', { ctrlKey: true, deltaY: -20 })).toBe(true);
  expect(zoom).toHaveBeenCalledWith(expect.any(Number), 100, -20);
  expect(zoom.mock.calls[0][0]).toBeGreaterThan(1);
  send('wheel', { ctrlKey: true, deltaY: 20 });
  expect(zoom.mock.calls[1][0]).toBeCloseTo(1);
});

it('uses cumulative WebKit gesture scale once and ignores duplicate pointer gestures', () => {
  const { send, zoom } = setup();
  expect(send('gesturestart', { scale: 1 })).toBe(true);
  expect(send('gesturechange', { scale: 1.5 })).toBe(true);
  send('gesturechange', { scale: 2 });
  expect(zoom).toHaveBeenLastCalledWith(2, 100, -20);
  expect(send('gestureend', {})).toBe(true);
  send('pointerdown', { pointerId: 1 });
  send('pointerdown', { pointerId: 2, clientX: 510 });
  send('gesturestart', { scale: 1 });
  send('gesturechange', { scale: 1.5 });
  expect(zoom).toHaveBeenCalledTimes(2);
});

it('follows a moving two-finger midpoint without turning a page on release', () => {
  const { send, zoom, finish, step } = setup();
  send('pointerdown', { pointerId: 1, clientX: 210 });
  send('pointerdown', { pointerId: 2 });
  send('pointermove', { pointerId: 2, clientX: 510, clientY: 200 });
  expect(zoom).toHaveBeenCalledWith(1.5, 50, -20, 50, 0);
  send('pointerup', { pointerId: 2 });
  send('pointerup', { pointerId: 1 });
  expect(finish).not.toHaveBeenCalled();
  expect(step).not.toHaveBeenCalled();
});

it('reports an idle mouse from the canvas centre, never a touch or a pressed button', () => {
  const { send, hover, step } = setup();
  send('pointermove', { pointerId: 1, pointerType: 'mouse', clientX: 600, clientY: 30 });
  expect(hover).toHaveBeenLastCalledWith(290, -190);
  hover.mockClear();
  send('pointermove', { pointerId: 2, pointerType: 'touch' });
  send('pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 2 });
  send('pointerdown', { pointerId: 1, pointerType: 'mouse' });
  send('pointermove', { pointerId: 1, pointerType: 'mouse', clientX: 411, buttons: 1 });
  expect(hover).not.toHaveBeenCalled();
  send('pointerup', { pointerId: 1, pointerType: 'mouse' });
  expect(step).toHaveBeenCalledOnce();
  send('pointerleave', { pointerId: 1, pointerType: 'mouse' });
  expect(hover).toHaveBeenCalledExactlyOnceWith();
});

it('keeps the original pointer position when a lifted corner is dragged across the binding', () => {
  const { send, drag } = setup();
  send('pointerdown', { pointerId: 1, clientX: 600, clientY: 50 });
  send('pointermove', { pointerId: 1, clientX: 500, clientY: 90 });
  send('pointermove', { pointerId: 1, clientX: 100, clientY: 250 });
  expect(drag).toHaveBeenLastCalledWith(1, {
    origin: { x: 290, y: -170 },
    distance: 500,
    lift: 200,
    corner: -1,
  });
});
