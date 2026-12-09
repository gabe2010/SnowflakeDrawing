import { getStroke } from 'perfect-freehand';
import type { Stroke } from './types';

/** Turn perfect-freehand's outline polygon into a smooth closed Path2D. */
function outlineToPath(outline: number[][]): Path2D {
  const path = new Path2D();
  const n = outline.length;
  if (n === 0) return path;
  if (n < 3) {
    const [x, y] = outline[0];
    path.arc(x, y, 0.5, 0, Math.PI * 2);
    return path;
  }
  const mid = (a: number[], b: number[]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const start = mid(outline[n - 1], outline[0]);
  path.moveTo(start[0], start[1]);
  for (let i = 0; i < n; i++) {
    const p = outline[i];
    const m = mid(p, outline[(i + 1) % n]);
    path.quadraticCurveTo(p[0], p[1], m[0], m[1]);
  }
  path.closePath();
  return path;
}

/** How much stylus pressure narrows or widens the pen (perfect-freehand "thinning"). */
export const PRESSURE_THINNING = 0.55;

/**
 * The narrowest the stroke gets, as a fraction of canvas width. perfect-freehand
 * draws width = size * (1 - 2 * thinning * (0.5 - pressure)), so width equals
 * `size` at pressure 0.5.
 */
export function minStrokeWidth(s: Stroke): number {
  if (!s.pressure) return s.size;
  const pMin = s.points.reduce((m, p) => Math.min(m, p[2]), 1);
  return s.size * (1 - 2 * PRESSURE_THINNING * (0.5 - pMin));
}

/** The outline polygon of one stroke (before symmetry) at canvas size S, in pixels. */
export function strokeOutline(s: Stroke, S: number, complete: boolean): number[][] {
  const pts = s.points.map(([x, y, p]) => [x * S, y * S, p]);
  return getStroke(pts, {
    size: s.size * S,
    thinning: s.pressure ? PRESSURE_THINNING : 0,
    smoothing: 0.5,
    streamline: 0.35,
    simulatePressure: false,
    last: complete,
  });
}

/** Build the outline of one stroke at canvas size S (in pixels). */
export function strokePath(s: Stroke, S: number, complete: boolean): Path2D {
  return outlineToPath(strokeOutline(s, S, complete));
}

/**
 * The transforms that make up the symmetry group: `folds` rotations
 * about the centre, each optionally paired with a reflection across the
 * vertical axis (so the arms of a snowflake point straight up).
 */
export function forEachSymmetry(
  ctx: CanvasRenderingContext2D,
  S: number,
  folds: number,
  mirror: boolean,
  fn: () => void,
): void {
  const c = S / 2;
  for (let k = 0; k < folds; k++) {
    const angle = (Math.PI * 2 * k) / folds;
    for (const flip of mirror ? [1, -1] : [1]) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.translate(c, c);
      ctx.rotate(angle);
      ctx.scale(flip, 1);
      ctx.translate(-c, -c);
      fn();
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** Draw a stroke and all of its symmetric copies. */
export function drawStroke(
  ctx: CanvasRenderingContext2D,
  s: Stroke,
  S: number,
  complete: boolean,
): void {
  if (s.points.length === 0) return;
  const path = strokePath(s, S, complete);
  ctx.save();
  ctx.globalCompositeOperation = s.tool === 'eraser' ? 'destination-out' : 'source-over';
  ctx.fillStyle = s.tool === 'eraser' ? '#000' : s.color;
  forEachSymmetry(ctx, S, s.folds, s.mirror, () => ctx.fill(path));
  ctx.restore();
}

/** Every position a point maps to under the symmetry group (normalised coords). */
export function symmetricPoints(
  x: number,
  y: number,
  folds: number,
  mirror: boolean,
): [number, number][] {
  const out: [number, number][] = [];
  const dx = x - 0.5;
  const dy = y - 0.5;
  for (let k = 0; k < folds; k++) {
    const a = (Math.PI * 2 * k) / folds;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    for (const flip of mirror ? [1, -1] : [1]) {
      const fx = dx * flip;
      out.push([0.5 + fx * cos - dy * sin, 0.5 + fx * sin + dy * cos]);
    }
  }
  return out;
}
