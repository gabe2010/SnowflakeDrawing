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
  reversePaths,
  simplifyPaths,
  union,
  type Path64,
  type PolyPath64,
  type Paths64,
} from 'clipper2-ts';
import { strokeOutline } from '../render';
import type { Stroke } from '../types';

/** Physical dimensions of the printed piece, in millimetres. */
export const PRINT = {
  /** The snowflake is scaled so its widest dimension is this size. */
  sizeMm: 50,
  depthMm: 2.5,
  ring: { outerDiameterMm: 5, innerDiameterMm: 3, depthMm: 2.5 },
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
  /** Narrowest pen line in the result, roughly, in mm. */
  thinnestLineMm: number;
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
function combineStrokes(strokes: Stroke[], canvasSize: number): { shape: Paths64; thinnest: number } {
  const scale = CANVAS_UNITS / canvasSize;
  const epsilon = CANVAS_UNITS * 0.0002;
  let shape: Paths64 = [];
  let pending: Paths64 = [];
  let thinnest = Infinity;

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
      thinnest = Math.min(thinnest, s.pressure ? s.size * 0.5 : s.size);
    } else {
      flush();
      shape = difference(shape, copies, FillRule.NonZero);
    }
  }
  flush();
  return { shape, thinnest: thinnest * CANVAS_UNITS };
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
 * scaled to PRINT.sizeMm, with a hanging ring attached at the top.
 * Returns null if there is nothing to print.
 */
export function buildPrintModel(strokes: Stroke[], canvasSize: number): PrintModel | null {
  const { shape, thinnest } = combineStrokes(strokes, canvasSize);
  if (shape.length === 0) return null;

  const first = largestPiece(shape);
  if (!first.piece) return null;

  // Scale the main piece to size, centre it, and flip y so +y is up.
  const b = getBoundsPaths([first.piece.outer]);
  const maxDim = Math.max(b.right - b.left, b.bottom - b.top);
  const k = (PRINT.sizeMm * UM_PER_MM) / maxDim;
  const cx = (b.left + b.right) / 2;
  const cy = (b.top + b.bottom) / 2;
  const toMicrons = (paths: Paths64): Paths64 =>
    paths.map((path) =>
      path.map((p) => ({ x: Math.round((p.x - cx) * k), y: Math.round(-(p.y - cy) * k) })),
    );
  const flakePaths = simplifyPaths(toMicrons(pieceToPaths(first.piece)), 8);

  // Ring: its hole sits just above the topmost point, so the ring's lower wall
  // overlaps the tip of the top arm and joins it to the flake.
  let top = flakePaths[0][0];
  for (const p of flakePaths[0]) if (p.y > top.y) top = p;
  const rOuter = (PRINT.ring.outerDiameterMm / 2) * UM_PER_MM;
  const rInner = (PRINT.ring.innerDiameterMm / 2) * UM_PER_MM;
  const centre = { x: top.x, y: top.y + rInner };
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
    removedPieces: first.others + flakeResult.others,
    thinnestLineMm: (thinnest * k) / UM_PER_MM,
  };
}
