import type { Turn } from './paint';
import type { Sheet } from './pdf';

/** Distances are CSS pixels. Positive lift pulls the corner towards the centre of the page. */
export interface Pull {
  distance: number;
  lift: number;
  corner: number;
  origin?: { x: number; y: number };
}

function projectPull(width: number, height: number, progress: number, lift: number) {
  if (progress === 0 || progress === 1) return { progress, lift: 0 };
  const pull = 2 * width * progress;
  const raised = Math.max(0, Math.min(lift, height * 0.7));
  // With the bend tangent to the spine and the far corner just shy of
  // the crest, width * nx - height * ny = arc - radius/4. Project that
  // limiting diagonal onto X before constraining lift, so the grip advances.
  const reserve = Math.min(
    width * 0.1 * Math.sqrt(1 - progress),
    width * 0.3 * (1 - progress),
    width * 0.075,
    Math.sqrt(2 * width * pull) * 0.1,
  );
  const arc = (Math.PI / 2) * reserve;
  const angle =
    Math.atan2(width, height) - Math.asin((arc - reserve / 4) / Math.hypot(width, height));
  const cosine = Math.cos(angle);
  const diagonalTravel = 2 * cosine * (width * cosine - arc);
  const slope = pull ? Math.max(0, lift) / pull : 0;
  const tension = Math.min(1, Math.max(0, (slope - 0.3) / 0.2));
  const dx = Math.min(pull, 2 * width - (2 * width - diagonalTravel) * tension);
  // At the spine, L/2 + arc <= width * dx/L. Solve for the greatest
  // admissible lift at this X and tighten the radius before giving up travel.
  const maxLength = Math.sqrt(2 * width * dx + arc * arc) - arc;
  const dy = Math.min(raised, Math.sqrt(Math.max(0, maxLength * maxLength - dx * dx)));
  return { progress: dx / (2 * width), lift: dy };
}

// With the controls beside the book, the far edge can leave the viewport.
// Keep the held corner within one page width of its binding, leaving a
// small allowance for the curved rim when the paper is pulled taut.
function freePull(width: number, progress: number, lift: number) {
  const offset = width * (2 * progress - 1);
  const dy = Math.max(0, lift);
  const reach = Math.hypot(offset, dy);
  const limit = width - Math.min(width * 0.015, (width - Math.abs(offset)) / 4);
  if (reach <= limit) return { progress, lift: dy };
  const scale = limit / reach;
  return { progress: (1 + (offset * scale) / width) / 2, lift: dy * scale };
}

export function turnCurl(front: Sheet, turn: Turn, stageHeight: number) {
  const { next, direction, progress, lift, single, release } = turn;
  const back = single ? undefined : next[direction > 0 ? 0 : next.length - 1];
  const width = front.width + ((back?.width ?? front.width) - front.width) * progress;
  const height = front.height + ((back?.height ?? front.height) - front.height) * progress;
  if (turn.freeDrag) {
    const shape = curl(width, height, progress, lift, release ?? freePull(width, progress, lift));
    return { ...shape, tilt: 0, visibleLift: shape.lift };
  }
  let pose = projectSheet(width, height, stageHeight, progress, lift, release);
  if (release || turn.settle !== 0 || pose.visibleLift >= lift) return pose;

  // As the far edge clears the toolbar, a pixel of hand motion can otherwise
  // move the tip across much of the page. Give the visible tip a fifth of
  // the input travel. Solve on the same sheet so the bend stays attached.
  let low = lift;
  let high = lift / 0.8;
  for (let i = 0; i < 16; i++) {
    const raised = (low + high) / 2;
    pose = projectSheet(width, height, stageHeight, progress, raised);
    if (0.8 * raised + 0.2 * pose.visibleLift < lift) low = raised;
    else high = raised;
  }
  return pose;
}

function projectSheet(
  width: number,
  height: number,
  stageHeight: number,
  progress: number,
  lift: number,
  release?: Turn['release'],
) {
  const shape = curl(width, height, progress, lift, release);
  const { nx, ny, crease } = shape;
  const margin = Math.max(0, (stageHeight - height) / 2 - 2);
  // Even at full tilt the curved rim extends past the flat sheet. Allow
  // for that overhang in a phone's smaller top and bottom margins.
  if (ny && margin > 0) shape.radius = Math.min(shape.radius, margin / ((Math.PI - 2) * ny));
  const { radius } = shape;
  const reach = width * nx + (height * ny) / 2 - crease;
  const far = reach - height * ny;
  const arc = (Math.PI * radius) / 2;
  const rim = radius - arc;
  // Tilt the entire reverse about the crest. In page coordinates this
  // moves the free edge vertically and leaves the full crease unchanged.
  let tilt = 0;
  if (release && reach + rim > 0) {
    tilt = (shape.lift - release.visibleLift) / (reach + rim);
  } else if (far > 0) {
    const edge = far < arc ? radius * Math.cos(far / radius) - arc : -far;
    const excess = (far - edge) * ny - margin;
    if (excess > 0 && rim - edge > 1) tilt = Math.min(excess / (rim - edge), 2 * ny);
  }
  if (ny > 0) tilt = Math.min(tilt, 0.9 / ny);
  return { ...shape, tilt, visibleLift: shape.lift - tilt * (reach + rim) };
}

export function curl(
  width: number,
  height: number,
  progress: number,
  lift: number,
  // A released corner already lies on the sheet. Never project it twice.
  position = projectPull(width, height, progress, lift),
) {
  const dx = 2 * width * position.progress;
  const dy = position.lift;
  const length = Math.hypot(dx, dy);
  const nx = length ? dx / length : 1;
  const ny = length ? dy / length : 0;
  const clearance = Math.max(0, width * nx - length / 2);
  const radius = Math.min(
    width * 0.075,
    length * 0.14,
    (width - dx / 2) * 0.3,
    (2 * clearance) / Math.PI,
  );
  const crease = width * nx + (height / 2) * ny - length / 2;
  return { nx, ny, crease, radius, width, height, ...position };
}

/** Lower a constrained corner before sweeping it across the binding.
 * Its screen height and the physical lift differ when the verso tilts. */
export function releasePose(
  held: ReturnType<typeof turnCurl>,
  target: number,
  t: number,
  constrained: boolean,
) {
  const travel = constrained ? t ** 3 * (4 - 3 * t) : 1 - (1 - t) ** 2;
  return {
    progress: held.progress + (target - held.progress) * travel,
    lift: held.lift * (1 - travel),
    visibleLift: held.visibleLift * (constrained ? (1 - t) ** 4 : 1 - travel),
  };
}

export function autoLift(width: number, progress: number) {
  return width * (0.24 - 0.18 * progress) * Math.sin(Math.PI * progress);
}

/** Quick pickup, then a long deceleration as the sheet settles onto the stack. */
export function sweep(time: number) {
  const travel = time * (time + 0.14);
  return travel / (travel + (1 - time) * 0.077);
}

export function turnDuration(start: number, end: number, velocity: number, width: number) {
  const remaining = Math.abs(end - start);
  const speed = Math.max(0, (Math.sign(end - start) * velocity * 300) / width);
  return 130 + (730 * Math.sqrt(remaining)) / (1 + Math.min(1.8, speed));
}
