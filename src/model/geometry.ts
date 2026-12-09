import {
  ClipType,
  EndType,
  FillRule,
  JoinType,
  PolyTree64,
  area,
  booleanOpWithPolyTree,
  difference,
  ellipse,
  getBoundsPaths,
  inflatePaths,
  intersect,
  reversePaths,
  simplifyPaths,
  union,
  type Path64,
  type PolyPath64,
  type Paths64,
} from 'clipper2-ts';
import { PRESSURE_THINNING, minStrokeWidth, strokeOutline } from '../render';
import type { Stroke } from '../types';

/** Physical dimensions of the printed piece, in millimetres. */
export const PRINT = {
  /** The snowflake is scaled so its widest dimension is this size. */
  sizeMm: 50,
  depthMm: 2.5,
  /** Pen lines thinner than this are widened when exporting, so they print strongly. */
  minLineMm: 1,
  ring: { outerDiameterMm: 8, innerDiameterMm: 5.5, depthMm: 2.5 },
};

/** Integer units across the canvas while combining strokes. */
const CANVAS_UNITS = 1_000_000;
/** Integer units per millimetre in the output (micrometres). */
export const UM_PER_MM = 1000;

/** A solid region: one outer boundary and any holes inside it (micrometres, y up). */
export interface Piece {
  outer: Path64;
  holes: Path64[];
}

export interface PrintModel {
  flake: Piece;
  ring: Piece;
  widthMm: number;
  heightMm: number;
  /** Loose bits that were dropped because they don't touch the main piece. */
  removedPieces: number;
  /** How many pen strokes were widened to PRINT.minLineMm. */
  thickenedStrokes: number;
}

const toPath = (pts: number[][], scale: number): Path64 =>
  pts.map(([x, y]) => ({ x: Math.round(x * scale), y: Math.round(y * scale) }));

/** Every rotated (and mirrored) copy of a set of paths about the canvas centre. */
function symmetricCopies(base: Paths64, folds: number, mirror: boolean): Paths64 {
  const c = CANVAS_UNITS / 2;
  const out: Paths64 = [];
  for (let k = 0; k < folds; k++) {
    const a = (Math.PI * 2 * k) / folds;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    for (const flip of mirror ? [1, -1] : [1]) {
      const copy = base.map((path) =>
        path.map((p) => {
          const dx = (p.x - c) * flip;
          const dy = p.y - c;
          return { x: Math.round(c + dx * cos - dy * sin), y: Math.round(c + dx * sin + dy * cos) };
        }),
      );
      // A reflection flips winding; reverse it so every copy winds the same way.
      out.push(...(flip < 0 ? reversePaths(copy) : copy));
    }
  }
  return out;
}

/** Combine all strokes, in drawing order, into one set of polygons (canvas units, y down). */
function combineStrokes(strokes: Stroke[], canvasSize: number): Paths64 {
  const scale = CANVAS_UNITS / canvasSize;
  const epsilon = CANVAS_UNITS * 0.0002;
  let shape: Paths64 = [];
  let pending: Paths64 = [];

  const flush = () => {
    if (pending.length) shape = union(shape, pending, FillRule.NonZero);
    pending = [];
  };

  for (const s of strokes) {
    const outline = strokeOutline(s, canvasSize, true);
    if (outline.length < 3) continue;
    // Clean up the raw outline (it can cross itself) so its winding is consistent.
    const base = simplifyPaths(union([toPath(outline, scale)], FillRule.NonZero), epsilon);
    const copies = symmetricCopies(base, s.folds, s.mirror);
    if (s.tool === 'pen') {
      pending.push(...copies);
    } else {
      flush();
      shape = difference(shape, copies, FillRule.NonZero);
    }
  }
  flush();
  return shape;
}

/**
 * A copy of a pen stroke whose narrowest point is at least `minWidth`
 * (a fraction of canvas width), or the stroke itself if it already is.
 * Pressure strokes keep their shape: only the thin parts are lifted.
 */
function thicken(s: Stroke, minWidth: number): Stroke {
  if (s.tool !== 'pen' || minStrokeWidth(s) >= minWidth) return s;
  const size = Math.max(s.size, minWidth);
  if (!s.pressure) return { ...s, size };
  // Lowest pressure that still gives minWidth: size * (1 - 2T(0.5 - p)) >= minWidth.
  const pFloor = 0.5 - (1 - minWidth / size) / (2 * PRESSURE_THINNING);
  return { ...s, size, points: s.points.map(([x, y, p]) => [x, y, Math.max(p, pFloor)]) };
}

/** Split paths into connected pieces and return the biggest, plus how many others there were. */
function largestPiece(paths: Paths64): { piece: Piece | null; others: number } {
  const tree = new PolyTree64();
  booleanOpWithPolyTree(ClipType.Union, paths, null, tree, FillRule.NonZero);
  let best: Piece | null = null;
  let bestArea = 0;
  let pieces = 0;
  for (let i = 0; i < tree.count; i++) {
    const outer = tree.child(i);
    pieces++;
    const holes: Path64[] = [];
    let a = Math.abs(area(outer.poly!));
    for (let j = 0; j < outer.count; j++) {
      const hole = outer.child(j);
      holes.push(hole.poly!);
      a -= Math.abs(area(hole.poly!));
      // Anything inside a hole is a separate, floating piece.
      pieces += countPieces(hole);
    }
    if (a > bestArea) {
      bestArea = a;
      best = { outer: outer.poly!, holes };
    }
  }
  return { piece: best, others: Math.max(0, pieces - 1) };
}

function countPieces(hole: PolyPath64): number {
  let n = 0;
  for (let i = 0; i < hole.count; i++) {
    const island = hole.child(i);
    n++;
    for (let j = 0; j < island.count; j++) n += countPieces(island.child(j));
  }
  return n;
}

/**
 * Grow the shape by `delta` and shrink it back ("closing"). Places where two
 * parts touch at a single point become a small solid join, and slivers of gap
 * too thin to print are filled, so the outline always makes a clean solid.
 */
const closeGaps = (paths: Paths64, delta: number): Paths64 =>
  simplifyPaths(
    inflatePaths(
      inflatePaths(paths, delta, JoinType.Miter, EndType.Polygon, 3),
      -delta,
      JoinType.Miter,
      EndType.Polygon,
      3,
    ),
    3,
  );

const pieceToPaths = (p: Piece): Paths64 => [p.outer, ...p.holes];

/**
 * Turn the drawing into a printable outline: the largest connected piece,
 * scaled to PRINT.sizeMm, with pen lines at least PRINT.minLineMm wide and a
 * hanging ring centred above it. Returns null if there is nothing to print.
 */
export function buildPrintModel(strokes: Stroke[], canvasSize: number): PrintModel | null {
  // The scale depends on the size of the main piece, and widening thin lines
  // changes that size a little, so: measure, widen (with a small margin), measure again.
  const measure = (list: Stroke[]) => {
    const shape = combineStrokes(list, canvasSize);
    if (shape.length === 0) return null;
    const result = largestPiece(shape);
    if (!result.piece) return null;
    const b = getBoundsPaths([result.piece.outer]);
    const maxDim = Math.max(b.right - b.left, b.bottom - b.top);
    /** Micrometres per canvas unit. */
    const k = (PRINT.sizeMm * UM_PER_MM) / maxDim;
    return { ...result, piece: result.piece, b, k };
  };

  let m = measure(strokes);
  if (!m) return null;
  const minWidth = (PRINT.minLineMm * 1.03 * UM_PER_MM) / m.k / CANVAS_UNITS;
  const widened = strokes.map((s) => thicken(s, minWidth));
  const thickenedStrokes = widened.filter((s, i) => s !== strokes[i]).length;
  if (thickenedStrokes > 0) {
    m = measure(widened);
    if (!m) return null;
  }

  // Centre the main piece and flip y so +y is up, in micrometres.
  const { b, k } = m;
  const cx = (b.left + b.right) / 2;
  const cy = (b.top + b.bottom) / 2;
  const toMicrons = (paths: Paths64): Paths64 =>
    paths.map((path) =>
      path.map((p) => ({ x: Math.round((p.x - cx) * k), y: Math.round(-(p.y - cy) * k) })),
    );
  const flakePaths = simplifyPaths(toMicrons(pieceToPaths(m.piece)), 8);

  // Ring: centred on the snowflake's centre (the centre of its symmetry), with
  // its hole just above the highest part of the snowflake in that column, so
  // the ring's lower wall overlaps the snowflake and joins onto it.
  const rOuter = (PRINT.ring.outerDiameterMm / 2) * UM_PER_MM;
  const rInner = (PRINT.ring.innerDiameterMm / 2) * UM_PER_MM;
  const flakeBounds = getBoundsPaths(flakePaths);
  /** Highest point of the snowflake within the ring's width around x, or null if none. */
  const topOfColumn = (x: number): number | null => {
    const column = [
      { x: x - rInner, y: flakeBounds.top - 1 },
      { x: x + rInner, y: flakeBounds.top - 1 },
      { x: x + rInner, y: flakeBounds.bottom + 1 },
      { x: x - rInner, y: flakeBounds.bottom + 1 },
    ];
    const inColumn = intersect(flakePaths, [column], FillRule.NonZero);
    // getBounds' "bottom" is the largest y, which is the top now that y is up.
    return inColumn.length ? getBoundsPaths(inColumn).bottom : null;
  };
  // Prefer the centre of symmetry; if the main piece doesn't reach it (say only
  // one arm survived), use the piece's own middle, then its topmost point.
  let highest = flakePaths[0][0];
  for (const p of flakePaths[0]) if (p.y > highest.y) highest = p;
  const candidates = [Math.round((CANVAS_UNITS / 2 - cx) * k), 0, highest.x];
  let ringX = highest.x;
  let topY = highest.y;
  for (const x of candidates) {
    const t = topOfColumn(x);
    if (t !== null) {
      ringX = x;
      topY = t;
      break;
    }
  }
  const centre = { x: ringX, y: topY + rInner };
  const outerCircle = ellipse(centre, rOuter, rOuter, 96);
  const innerCircle = ellipse(centre, rInner, rInner, 96);

  const ringResult = largestPiece(difference([outerCircle], [innerCircle], FillRule.NonZero));
  // Keep the ring's hole clear of the flake.
  const flakeResult = largestPiece(
    closeGaps(difference(flakePaths, [innerCircle], FillRule.NonZero), 20),
  );
  if (!ringResult.piece || !flakeResult.piece) return null;

  const all = getBoundsPaths([flakeResult.piece.outer, ringResult.piece.outer]);
  return {
    flake: flakeResult.piece,
    ring: ringResult.piece,
    widthMm: (all.right - all.left) / UM_PER_MM,
    heightMm: (all.bottom - all.top) / UM_PER_MM,
    removedPieces: m.others + flakeResult.others,
    thickenedStrokes,
  };
}
