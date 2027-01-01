import { adjacent, spread } from '../../core/reader';
import { setupControls } from './controls';
import { CORNER_TIME, cornerAt, cornerPose, paintCorner } from './corner';
import { clearDetail, sharpen } from './detail';
import { required } from './dom';
import { autoLift, type Pull, releasePose, sweep, turnCurl, turnDuration } from './fold';
import { gestures } from './gestures';
import { pageLink } from './page-link';
import { paint, type Turn } from './paint';
import { openPdf, rasterize, type Sheet } from './pdf';
import { loadTurnSheet, releaseTurnSheet, type TurnSheet, turnPreview } from './turn-sheet';

function mount(root: HTMLElement) {
  const find = <T extends HTMLElement = HTMLElement>(s: string) => required<T>(root, s);
  const canvas = find<HTMLCanvasElement>('canvas');
  const stage = find('.reader-stage');
  const preview = root.classList.contains('preview');
  const link = preview ? undefined : pageLink(root);
  const dialog = find<HTMLDialogElement>('dialog');
  const grid = find('.reader-grid');
  const load = find('.reader-load');
  const progress = find<HTMLProgressElement>('progress');
  const view = { zoom: 1, x: 0, y: 0 };
  let task: ReturnType<typeof openPdf>;
  let doc: Awaited<typeof task.promise> | undefined;
  // Controls follow the latest input, while the canvas keeps the last complete spread.
  let selected = 1;
  let displayed = 1;
  let pages: Sheet[] = [];
  let turnImage: TurnSheet | undefined;
  let single = false;
  let sideTools = false;
  let revision = 0;
  let loading = false;
  let fitting = false;
  let size = { width: 0, height: 0, dpr: 0 };
  let area = { width: 0, height: 0 };
  let density = 1;
  let turn: Turn | undefined;
  let animating = false;
  let pull: Pull | undefined;
  // How far the corner was already lifted when a drag picked it up.
  let grip = { distance: 0, lift: 0 };
  let releaseSpeed = 0;
  let committed = false;
  let started = 0;
  // A corner lifted under the mouse. It only decorates a resting spread: any turn takes it over.
  let peek: (Turn & { open: boolean }) | undefined;
  let bend = 0;
  const cache = new Map<
    number,
    { promise: Promise<Sheet[]>; controller?: AbortController; ready?: boolean }
  >();
  // Reuse fitted bitmaps, never the zoom crops or decoded PDF resources.
  // Map insertion order tracks when a spread was last on screen.
  const history = new Map<number, number>();
  const discardPreview = (sheets: Sheet[]) => {
    if (!sheets[0]?.preview) return;
    for (const sheet of sheets) {
      clearDetail(sheet);
      sheet.canvas.width = sheet.canvas.height = 0;
    }
  };
  const remember = () => {
    const key = pages[0].number;
    history.delete(key);
    history.set(
      key,
      pages.reduce((sum, p) => sum + p.canvas.width * p.canvas.height, 0),
    );
    for (const sheet of pages) {
      clearDetail(sheet);
      sheet.page.cleanup();
    }
  };
  const land = (next: Sheet[]) => {
    if (pages[0].preview) discardPreview(pages);
    else remember();
    pages = next;
    displayed = selected;
  };
  const release = (sheets: Sheet[], visible = pages) => {
    for (const sheet of sheets) {
      clearDetail(sheet);
      // PDF.js reuses the page proxy when a resize replaces its fitted canvas.
      if (!visible.some((other) => other.page === sheet.page)) sheet.page.cleanup();
      const { canvas } = sheet;
      canvas.width = 0;
      canvas.height = 0;
    }
  };
  const evict = (keep: number[] = []) => {
    if (keep.length) {
      // At most 16 MiB of extra RGBA history on phones or 64 MiB on desktop.
      let remaining = single ? 4_000_000 : 16_000_000;
      for (const [key, pixels] of Array.from(history).reverse()) {
        if (keep.includes(key)) continue;
        if (pixels > remaining || keep.length >= 9) break;
        keep.push(key);
        remaining -= pixels;
      }
    }
    for (const [key, { promise, controller }] of cache) {
      if (keep.includes(key)) continue;
      cache.delete(key);
      history.delete(key);
      controller?.abort();
      // Safari may retain bitmap storage long after a canvas becomes unreachable.
      void promise.then(
        (sheets) => {
          if (pages !== sheets) release(sheets);
        },
        () => {},
      );
    }
  };
  const draw = () => {
    const count = doc?.numPages ?? 1;
    // Restore contrast after tile resampling. CSS also works on WebKit,
    // which does not apply SVG filters in the 2D canvas context.
    if (view.zoom > 1) {
      canvas.style.filter = pages.some((p) => p.detail?.fromTiles) ? 'url(#reader-detail)' : '';
    }
    paint(canvas, pages, view, count, turn);
    if (!turn && peek?.progress) paintCorner(canvas, pages, view, count, peek);
  };
  let detailTimer = 0;
  let detailJob: AbortController | undefined;
  const cancelDetail = () => {
    clearTimeout(detailTimer);
    detailJob?.abort();
    detailJob = undefined;
  };
  const refine = (delay = 40) => {
    cancelDetail();
    if (view.zoom === 1) {
      canvas.style.filter = '';
      for (const sheet of pages) clearDetail(sheet);
      return;
    }
    detailTimer = window.setTimeout(() => {
      detailJob = new AbortController();
      sharpen(canvas, pages, view, detailJob.signal, draw);
    }, delay);
  };
  const show = (message: string) => {
    find('[data-message]').textContent = message;
    load.hidden = false;
  };
  /** Repaints too: whatever takes over may still be loading, or may never draw. */
  const dropCorner = () => {
    const dropped = peek;
    peek = undefined;
    if (!dropped) return;
    discardPreview(dropped.next);
    if (dropped.progress) draw();
  };
  const reset = () => {
    dropCorner();
    if (turn && turn.next !== pages) discardPreview(turn.next);
    turn = undefined;
    animating = false;
    committed = false;
    pull = undefined;
    grip = { distance: 0, lift: 0 };
    releaseSpeed = 0;
  };
  let opening = !preview;
  const finishOpening = () => {
    if (!opening) return;
    opening = false;
    document.dispatchEvent(new Event('reader-settled'));
  };
  const fail = () => {
    fitting = loading = false;
    cancelDetail();
    reset();
    evict();
    if (pages.length) {
      if (!pages[0].preview) cache.set(pages[0].number, { promise: Promise.resolve(pages) });
      select(displayed);
      link?.settle(displayed);
      draw();
    }
    show('This page couldn’t load. Try opening the PDF.');
    finishOpening();
  };
  const group = (n: number) => spread(n, doc?.numPages ?? 1, single);
  const fetchGroup = (n: number, warm = false) => {
    if (!doc) throw new Error('The issue is still loading.');
    const numbers = group(n);
    const key = numbers[0];
    const cached = cache.get(key);
    if (cached) return cached.promise;
    const controller = new AbortController();
    const promise = rasterize(doc, numbers, area, density, controller.signal);
    cache.set(key, { promise, controller });
    void promise.then(
      (sheets) => {
        const entry = cache.get(key);
        if (entry?.promise !== promise) return;
        entry.ready = true;
        if (warm && sheets !== pages) {
          for (const sheet of sheets) sheet.page.cleanup();
        }
      },
      () => {
        if (cache.get(key)?.promise === promise) cache.delete(key);
      },
    );
    return promise;
  };
  const upgrade = async (preview: Sheet[]) => {
    const key = preview[0].number;
    const raw = fetchGroup(key);
    try {
      const next = await raw;
      if (cache.get(key)?.promise !== raw) return;
      if (turn?.next === preview) {
        turn.next = next;
      } else if (pages === preview) {
        // Both use the exact same PDF viewport. Preserve even an in-flight
        // detail crop by keeping the sheet object it is rendering into.
        for (const [i, sheet] of preview.entries()) {
          sheet.canvas.width = sheet.canvas.height = 0;
          sheet.canvas = next[i].canvas;
          sheet.preview = false;
          next[i] = sheet;
        }
        pages = next;
      } else return;
      discardPreview(preview);
      draw();
    } catch {
      if (turn?.next === preview || (pages === preview && !loading && !turn)) fail();
    }
  };
  const select = (n: number) => {
    selected = n;
    if (!doc) return;
    const numbers = group(n);
    const count = doc.numPages;
    const label = `${numbers.join('–')} / ${count}`;
    const counter = find('[data-count]');
    if (counter.textContent !== label) counter.textContent = label;
    progress.max = count;
    progress.value = numbers[numbers.length - 1];
    for (const button of root.querySelectorAll<HTMLButtonElement>('[data-prev]'))
      button.disabled = numbers[0] === 1;
    for (const button of root.querySelectorAll<HTMLButtonElement>('[data-next]'))
      button.disabled = progress.value === count;
  };
  const settle = (replacing = false) => {
    const backwards = committed && turn?.direction === -1;
    reset();
    load.hidden = true;
    if (!doc) return;
    displayed = selected;
    select(selected);
    const count = doc.numPages;
    const numbers = pages.map((p) => p.number);
    canvas.setAttribute('aria-label', `Pages ${numbers.join('–')} / ${count}`);
    draw();
    finishOpening();
    // A replacement turn owns its own fetch. Keep the cut visible and labelled
    // without spending a PDF render on the spread that is already leaving.
    if (replacing) return;
    link?.settle(displayed);

    const next = adjacent(numbers, count, 1);
    const previous = adjacent(numbers, count, -1);
    const keep = [numbers[0], group(next)[0], group(previous)[0]];
    evict(keep);
    const following = numbers.includes(count) || (backwards && numbers[0] > 1) ? previous : next;
    const first = pages[0];
    if (first.preview) {
      void upgrade(pages).then(() => {
        if (pages[0] === first && !first.preview && !turn && !loading && view.zoom === 1)
          void fetchGroup(following, true);
      });
    } else if (view.zoom > 1) refine();
    else void fetchGroup(following, true);
  };
  const singlePage = (width: number) =>
    preview ? root.classList.contains('phone') || width < 480 : width < 768;
  // Let single pages use a phone's native 3× density without raising the pixel budget.
  const surfaceRatio = (zoomed: boolean) => {
    const { width, height, dpr } = size;
    const budget = sideTools && zoomed ? 9_600_000 : 6_000_000;
    return Math.min(dpr, single ? 3 : 2, Math.sqrt(budget / (width * height)));
  };
  const sizeSurface = () => {
    const { width, height } = size;
    const ratio = surfaceRatio(view.zoom > 1);
    const w = Math.round(width * ratio);
    const h = Math.round(height * ratio);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
  };
  const layout = async () => {
    cancelDetail();
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!doc || width < 1 || height < 1) return;
    reset();
    const current = ++revision;
    size = { width, height, dpr: devicePixelRatio };
    single = singlePage(width);
    select(selected);
    // Floating tools occupy the side margins only on roomy screens.
    const gutter = Number.parseFloat(getComputedStyle(root).getPropertyValue('--reader-gutter'));
    sideTools = !preview && !single && gutter > 8;
    const inset = preview ? (single ? 13 : width * 0.08) : gutter || 8;
    const vertical = preview ? (single ? 12 : 30) : Math.min(32, height * 0.03);
    area = {
      width: Math.max(1, width - 2 * inset),
      height: Math.max(1, height - 2 * vertical),
    };
    density = Math.max(1.5, surfaceRatio(false));
    evict();
    fitting = loading = true;
    try {
      const result = await fetchGroup(selected);
      if (current !== revision) return;
      revision++;
      fitting = loading = false;
      cancelDetail();
      release(pages, result);
      sizeSurface();
      pages = result;
      if (preview && pages[0].number === 1) {
        const thumbnail = document.querySelector<HTMLCanvasElement>('[data-reader-cover]');
        if (thumbnail) {
          thumbnail.width = 108;
          thumbnail.height = Math.round((108 * pages[0].height) / pages[0].width);
          thumbnail
            .getContext('2d')
            ?.drawImage(pages[0].canvas, 0, 0, thumbnail.width, thumbnail.height);
        }
      }
      settle();
    } catch {
      if (current === revision) fail();
    }
  };
  const interrupt = (replacing = false) => {
    dropCorner();
    if (!turn) return;
    if (committed && turn.next.length) land(turn.next);
    else selected = displayed;
    settle(replacing);
  };
  const zoom = (value: number, x = 0, y = 0, dx = 0, dy = 0) => {
    interrupt();
    if (pages[0]?.preview && !cache.has(pages[0].number)) void upgrade(pages);
    const before = view.zoom;
    view.zoom = Math.max(1, Math.min(4, value));
    if (sideTools && (before === 1) !== (view.zoom === 1)) sizeSurface();
    view.x = view.zoom === 1 ? 0 : x - ((x - dx - view.x) * view.zoom) / before;
    view.y = view.zoom === 1 ? 0 : y - ((y - dy - view.y) * view.zoom) / before;
    find('[data-reset]').textContent = `${Math.round(view.zoom * 100)}%`;
    find<HTMLButtonElement>('[data-minus]').disabled = view.zoom === 1;
    find<HTMLButtonElement>('[data-plus]').disabled = view.zoom === 4;
    const mobileZoom = find('[data-zoom]');
    mobileZoom.title = view.zoom === 1 ? 'Zoom in' : 'Fit to window';
    mobileZoom.setAttribute('aria-label', mobileZoom.title);
    root.classList.toggle('zoomed', view.zoom > 1);
    // A zoom hitting the stop has no larger scale to debounce. Panning
    // and intermediate zoom steps can still coalesce their requests.
    refine(view.zoom === 4 && before < 4 ? 0 : 40);
    draw();
  };
  const finish = (commit: boolean, velocity = 0) => {
    if (animating || !turn || (committed && !commit)) return;
    if (commit && !committed && doc) {
      committed = true;
      select(adjacent(group(displayed), doc.numPages, turn.direction));
      playTurn();
    }
    if (!turn.next.length) {
      releaseSpeed = velocity;
      if (!commit) reset();
      return;
    }
    animating = true;
    const active = turn;
    const start = performance.now();
    const initial = active.progress;
    const target = commit ? 1 : 0;
    const front = pages[active.direction > 0 ? pages.length - 1 : 0];
    const width = front.width;
    const flip = active.effect === 'flip';
    const held = pull && flip ? turnCurl(front, active, canvas.clientHeight) : undefined;
    const constrained =
      held &&
      commit &&
      (held.tilt > 0 ||
        initial - held.progress > 0.001 ||
        (active.freeDrag && held.lift > width * 0.25));
    const centering = commit && pull && !single && (pages.length === 1 || active.next.length === 1);
    const elapsed = pull ? 0 : start - started;
    const duration = flip
      ? pull
        ? Math.max(
            constrained ? 600 : centering ? 370 : 0,
            turnDuration(held?.progress ?? initial, target, velocity, width),
          )
        : Math.max(240, turnDuration(0, 1, 0, width) - elapsed)
      : Math.max(140, Math.abs(target - initial) * 350 - elapsed);
    const initialLift = active.lift;
    // A corner picked up from a hover eases into the automatic path.
    const extraLift = initialLift - autoLift(width, initial);
    const manual = !!pull;
    let prepare = commit && !manual;
    let needsPdf = commit && active.next[0].preview;
    const tick = (now: number) => {
      if (active !== turn) return;
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      const amount = !flip
        ? 0.5 - 0.5 * Math.cos(Math.PI * t)
        : manual
          ? 1 - (1 - t) ** 2
          : sweep(t);
      active.progress = initial + (target - initial) * amount;
      active.lift = manual
        ? initialLift * (1 - amount)
        : autoLift(width, active.progress) + extraLift * (1 - amount);
      if (held) active.release = releasePose(held, target, t, !!constrained);
      if (manual) active.settle = commit ? t * t * (3 - 2 * t) : 0;
      if (t < 1) {
        // Leave the pickup to the contact sheet. Rapid presses can now skip
        // expensive PDF decoding for pages that never pass the binding.
        if (needsPdf && t >= 0.2) {
          needsPdf = false;
          if (active.next[0].preview) void upgrade(active.next);
        }
        draw();
        requestAnimationFrame(tick);
        if (prepare && doc) {
          // PDF.js caches page proxies. Leave all canvas work until landing.
          prepare = false;
          const numbers = active.next.map((p) => p.number);
          const following = group(adjacent(numbers, doc.numPages, active.direction));
          if (!cache.has(following[0])) {
            for (const n of following) void doc.getPage(n).catch(() => {});
          }
        }
      } else {
        if (commit) land(active.next);
        settle();
      }
    };
    requestAnimationFrame(tick);
  };
  const pose = (active: Turn) => {
    if (!pull) return;
    const width = pages[active.direction > 0 ? pages.length - 1 : 0].width;
    const travel = active.effect === 'flip' ? width * 2 : canvas.clientWidth * 0.55;
    active.freeDrag = sideTools && active.effect === 'flip';
    const origin = active.freeDrag && pull.origin;
    const start = origin ? cornerAt(pages, origin.x, origin.y) : undefined;
    let distance = pull.distance + grip.distance;
    let lift = pull.lift + grip.lift;
    const cornerGrab = start?.direction === active.direction;
    if (cornerGrab) {
      // Ease from a hovering fold to the pointer without jumping on pickup.
      const blend = Math.min(1, pull.distance / Math.max(80, 2 * start.down));
      distance += (start.across - grip.distance) * blend;
      lift += (start.down - grip.lift) * blend;
    }
    active.progress = Math.min(0.999, distance / travel);
    active.lift = Math.max(cornerGrab ? 0 : autoLift(width, active.progress) * 0.35, lift);
    active.corner = pull.corner;
    active.settle = 0;
  };
  // While PDF.js decodes a cold destination, lift just the printed corner.
  // Keep the old spread underneath and hand the same pose to the full turn.
  const pickUp = (active: Turn) => {
    const width = pages[active.direction > 0 ? pages.length - 1 : 0].width;
    const tick = (now: number) => {
      if (turn !== active || active.next.length) return;
      const elapsed = Math.max(0, now - started);
      active.progress = 0.015 + 0.085 * (1 - Math.exp(-elapsed / 260));
      active.lift = autoLift(width, active.progress);
      draw();
      if (elapsed < 950) requestAnimationFrame(tick);
    };
    tick(started);
  };
  const startMotion = (active: Turn, next: Sheet[]) => {
    active.next = next;
    pose(active);
    if (committed) finish(true, releaseSpeed);
    else draw();
  };
  const previewFor = async (active: Turn, numbers: number[]) => {
    const pdf = doc;
    const image = turnImage;
    if (!pdf || !image || cache.get(numbers[0])?.ready) return;
    try {
      // PDF.js shares these proxies with rasterize. Crop only the moving spread.
      const proxies = await Promise.all(numbers.map((n) => pdf.getPage(n)));
      if ((turn === active || peek === active) && !cache.get(numbers[0])?.ready)
        return turnPreview(image, proxies, area);
    } catch {
      // Fall back to the PDF if a crop cannot be drawn.
    }
  };
  const begin = async (n: number, direction: number, replacingLoad = false, held?: Turn) => {
    started = performance.now();
    const active: Turn = {
      next: held?.next ?? [],
      direction,
      progress: held?.progress ?? 0,
      corner: held?.corner ?? 1,
      lift: held?.lift ?? 0,
      effect:
        root.dataset.effect === 'slide' || root.dataset.effect === 'fade'
          ? root.dataset.effect
          : 'flip',
      single,
    };
    turn = active;
    if (held) {
      const { width } = pages[direction > 0 ? pages.length - 1 : 0];
      if (pull) grip = { distance: held.progress * width * 2, lift: held.lift };
      if (held.next[0].preview && cache.has(held.next[0].number)) void upgrade(held.next);
      return startMotion(active, held.next);
    }
    if (committed && active.effect === 'flip') pickUp(active);
    try {
      // A burst of inputs before the next paint only needs its last PDF spread.
      if (replacingLoad) await new Promise(requestAnimationFrame);
      if (turn !== active) return;
      const numbers = group(n);
      const preview = turnImage && (await previewFor(active, numbers));
      if (turn !== active) {
        if (preview) discardPreview(preview);
        return;
      }
      if (preview) {
        if (cache.has(numbers[0])) void upgrade(preview);
        startMotion(active, preview);
        return;
      }
      const next = await fetchGroup(n);
      if (turn === active) startMotion(active, next);
    } catch {
      if (turn === active) fail();
    }
  };
  const bendCorner = (active: NonNullable<typeof peek>, open: boolean) => {
    active.open = open;
    const current = ++bend;
    const { progress, lift } = active;
    const target = open ? cornerPose(pages, active.direction) : { progress: 0, lift: 0 };
    const start = performance.now();
    const tick = (now: number) => {
      if (peek !== active || current !== bend) return;
      const t = Math.min(1, Math.max(0, (now - start) / CORNER_TIME));
      const amount = 1 - (1 - t) ** 3;
      active.progress = progress + (target.progress - progress) * amount;
      active.lift = lift + (target.lift - lift) * amount;
      if (t === 1 && !open) dropCorner();
      draw();
      if (t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  const liftCorner = async (n: number, direction: number, corner: number) => {
    const active = {
      next: [] as Sheet[],
      direction,
      corner,
      progress: 0,
      lift: 0,
      effect: 'flip',
      single,
      settle: 0,
      open: false,
    };
    peek = active;
    try {
      // Wait for the real reverse. A failed page stays flat until the mouse comes back.
      const preview = await previewFor(active, group(n));
      if (peek !== active) {
        if (preview) discardPreview(preview);
        return;
      }
      const next = preview ?? (await fetchGroup(n, true));
      if (peek !== active) return;
      active.next = next;
      bendCorner(active, true);
    } catch {}
  };
  const hover = (x?: number, y?: number) => {
    if (turn || loading || !doc || !pages.length) return;
    const flips = !['slide', 'fade'].includes(root.dataset.effect ?? '');
    const inside = flips && view.zoom === 1 && x !== undefined && y !== undefined;
    const found = inside ? cornerAt(pages, x, y) : undefined;
    const n = found && adjacent(group(displayed), doc.numPages, found.direction);
    const free = found && !pages.some((p) => p.number === n) ? found : undefined;
    if (peek) {
      const same = free?.direction === peek.direction && free.corner === peek.corner;
      if (same || (!free && peek.next.length)) {
        if (peek.next.length && peek.open !== same) bendCorner(peek, same);
        return;
      }
      // Another corner lifts at once.
      dropCorner();
    }
    if (free && n) void liftCorner(n, free.direction, free.corner);
  };
  /** Hand a lifted corner, with its pose and sheets, to the turn that starts from it. */
  const takeCorner = (direction: number) => {
    const held = peek;
    if (!held?.progress || held.direction !== direction) return;
    peek = undefined;
    return held;
  };
  const drag = (direction: number, position: Pull) => {
    if (animating || committed || loading || !pages.length || !doc || view.zoom > 1) return;
    if (turn) {
      pull = position;
      if (turn.next.length) {
        pose(turn);
        draw();
      }
      return;
    }
    const n = adjacent(group(displayed), doc.numPages, direction);
    if (pages.some((p) => p.number === n)) return;
    pull = position;
    const held = takeCorner(direction);
    dropCorner();
    void begin(n, direction, false, held);
  };
  const jump = async (n: number) => {
    if (!doc) return;
    const changed = !group(selected).includes(n);
    if (!changed && loading) return select(n);
    interrupt(true);
    if (view.zoom !== 1) zoom(1);
    select(n);
    if (changed) playTurn();
    if (fitting || !pages.length) return layout();
    const current = ++revision;
    evict([pages[0].number, group(n)[0]]);
    if (pages.some((page) => page.number === n)) {
      loading = false;
      settle();
      return;
    }
    loading = true;
    try {
      const next = await fetchGroup(n);
      if (current !== revision) return;
      loading = false;
      cancelDetail();
      land(next);
      settle();
    } catch {
      if (current === revision) fail();
    }
  };
  const step = (direction: number) => {
    if (!doc) return;
    const numbers = group(selected);
    const n = adjacent(numbers, doc.numPages, direction);
    if (numbers.includes(n)) return;
    if (loading || !pages.length) return jump(n);
    const replacing = !!turn;
    const replacingLoad = replacing && !turn?.next.length;
    const held = takeCorner(direction);
    interrupt(true);
    if (view.zoom !== 1) zoom(1);
    if (replacing) evict([pages[0].number, group(n)[0]]);
    select(n);
    playTurn();
    if (pages.some((p) => p.number === n)) {
      settle();
      return;
    }
    committed = true;
    void begin(n, n > displayed ? 1 : -1, replacingLoad, held);
  };
  const openPages = () => {
    grid.replaceChildren();
    if (doc)
      for (let n = 1; n <= doc.numPages; n++) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = String(n);
        button.setAttribute('aria-label', `Go to page ${n}`);
        if (n === selected) button.setAttribute('aria-current', 'page');
        button.addEventListener('click', () => {
          dialog.close();
          jump(n);
        });
        grid.appendChild(button);
      }
    dialog.showModal();
    grid.querySelector<HTMLButtonElement>('[aria-current]')?.focus();
  };
  root.addEventListener('click', (e) => {
    const button = e.target instanceof Element && e.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-prev')) step(-1);
    if (button.hasAttribute('data-next')) step(1);
    if (button.hasAttribute('data-browse')) openPages();
    if (button.hasAttribute('data-close')) dialog.close();
    if (button.hasAttribute('data-plus')) zoom(view.zoom + 0.5);
    if (button.hasAttribute('data-minus')) zoom(view.zoom - 0.5);
    if (button.hasAttribute('data-reset')) zoom(1);
    if (button.hasAttribute('data-zoom')) zoom(view.zoom === 1 ? 2 : 1);
  });
  document.addEventListener('keydown', (e) => {
    if (
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      dialog.open ||
      link?.fallback.open ||
      !doc ||
      (preview && !root.contains(e.target as Node))
    )
      return;
    const keys: Record<string, () => void> = {
      ArrowLeft: () => step(-1),
      ArrowRight: () => step(1),
      Home: () => jump(1),
      End: () => jump(doc?.numPages ?? 1),
      '+': () => zoom(view.zoom + 0.5),
      '-': () => zoom(view.zoom - 0.5),
      '0': () => zoom(1),
    };
    if (Object.hasOwn(keys, e.key)) {
      e.preventDefault();
      keys[e.key]();
    }
  });
  const start = async () => {
    fitting = loading = false;
    cancelDetail();
    revision++;
    reset();
    evict();
    discardPreview(pages);
    releaseTurnSheet(turnImage);
    turnImage = undefined;
    pages = [];
    doc = undefined;
    displayed = selected = 1;
    show('Loading issue…');
    if (task) void task.destroy();
    if (!root.dataset.url) return fail();
    for (const link of root.querySelectorAll<HTMLAnchorElement>('a[download],a[target="_blank"]'))
      link.href = root.dataset.url;
    const url = root.dataset.url;
    const compact =
      singlePage(canvas.clientWidth) || window.matchMedia?.('(pointer: coarse)').matches;
    const boxes = !preview && root.dataset.boxes ? JSON.parse(root.dataset.boxes) : undefined;
    const current = openPdf(url, compact, boxes);
    task = current;
    try {
      const pdf = await current.promise;
      if (task !== current) return;
      doc = pdf;
      selected = link?.initial(pdf.numPages) ?? 1;
      void loadTurnSheet(url, pdf.numPages, compact).then((image) => {
        if (doc === pdf) turnImage = image;
        else releaseTurnSheet(image);
      });
      await layout();
    } catch {
      if (task === current) fail();
    }
  };
  const background = () => {
    const defaultColor = getComputedStyle(root).getPropertyValue('--reader-background').trim();
    const color = root.dataset.color ?? defaultColor;
    const custom = color.toLowerCase() !== defaultColor;
    stage.style.backgroundColor = color;
    stage.style.backgroundImage = custom ? 'none' : '';
    stage.classList.toggle('contrast', custom || !find('.reader-background').hidden);
  };
  background();
  const playTurn = setupControls(root);
  gestures(
    canvas,
    view,
    zoom,
    () => {
      draw();
      refine();
    },
    drag,
    finish,
    interrupt,
    step,
    hover,
  );
  root.addEventListener('backgroundchange', background);
  root.addEventListener('documentchange', start);
  root.addEventListener('browsepages', openPages);
  let resizeTimer = 0;
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    if (
      !doc ||
      (canvas.clientWidth === size.width &&
        canvas.clientHeight === size.height &&
        devicePixelRatio === size.dpr &&
        single === singlePage(canvas.clientWidth))
    )
      return;
    cancelDetail();
    resizeTimer = window.setTimeout(layout, 90);
  }).observe(stage);
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) {
      cancelDetail();
      clearTimeout(resizeTimer);
      reset();
      revision++;
      discardPreview(pages);
      doc = undefined;
      releaseTurnSheet(turnImage);
      turnImage = undefined;
      pages = [];
      evict();
      if (task) void task.destroy();
    }
  });
  void start();
}

for (const root of document.querySelectorAll<HTMLElement>('[data-reader]')) mount(root);
