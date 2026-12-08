import * as THREE from 'three';
import { UM_PER_MM, type Piece } from './geometry';

type P = { x: number; y: number };

/** Drop repeated consecutive points (including last == first). */
function dedupe(ring: P[]): P[] {
  const out = ring.filter((p, i) => {
    const q = ring[(i + ring.length - 1) % ring.length];
    return p.x !== q.x || p.y !== q.y;
  });
  return out;
}

/**
 * Split any triangle that has another vertex lying exactly on one of its
 * edges (a "T-junction"). The triangulator produces these where hole edges
 * line up, and they leave cracks in the mesh. Coordinates are integer
 * micrometres, so collinearity is tested exactly; a tolerance here would
 * make "on the edge" inconsistent between neighbours and never settle.
 */
function splitTJunctions(pts: P[], tris: number[][]): number[][] {
  const cross = (A: P, B: P, C: P) => (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
  // Zero-area slivers (three points in a line) only add bogus edges: drop them.
  const isSliver = ([a, b, c]: number[]) => cross(pts[a], pts[b], pts[c]) === 0;

  // Vertex indices sorted by x, to find candidates near an edge quickly.
  const byX = pts.map((_, i) => i).sort((i, j) => pts[i].x - pts[j].x);
  const firstAtLeast = (x: number) => {
    let lo = 0;
    let hi = byX.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pts[byX[mid]].x < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  /** A vertex strictly inside edge a→b, if there is one. */
  const vertexOnEdge = (a: number, b: number): number => {
    const A = pts[a];
    const B = pts[b];
    const minX = Math.min(A.x, B.x);
    const maxX = Math.max(A.x, B.x);
    const minY = Math.min(A.y, B.y);
    const maxY = Math.max(A.y, B.y);
    for (let k = firstAtLeast(minX); k < byX.length; k++) {
      const v = byX[k];
      const V = pts[v];
      if (V.x > maxX) break;
      if (V.y < minY || V.y > maxY) continue;
      if ((V.x === A.x && V.y === A.y) || (V.x === B.x && V.y === B.y)) continue;
      if (cross(A, B, V) === 0) return v;
    }
    return -1;
  };

  const out: number[][] = [];
  const queue = tris.filter((t) => !isSliver(t));
  // Every split makes edges strictly shorter, so this ends; the cap is belt and braces.
  let budget = tris.length * 50 + 10_000;
  while (queue.length) {
    const t = queue.pop()!;
    let split = false;
    for (let e = 0; e < 3 && budget > 0; e++) {
      const a = t[e];
      const b = t[(e + 1) % 3];
      const c = t[(e + 2) % 3];
      const v = vertexOnEdge(a, b);
      if (v < 0) continue;
      budget--;
      queue.push([a, v, c], [v, b, c]);
      split = true;
      break;
    }
    if (!split) out.push(t);
  }
  return out;
}

/**
 * Where the outline touches itself at a single point (two corners sharing a
 * position), nudge each corner 2 µm into its own solid so every vertical edge
 * of the wall belongs to exactly one corner. Far too small to see or print.
 * Rings must already be oriented: outer anticlockwise, holes clockwise.
 */
function separatePinchPoints(rings: P[][]): P[][] {
  const key = (p: P) => `${p.x},${p.y}`;
  const seen = new Map<string, number>();
  for (const r of rings) for (const p of r) seen.set(key(p), (seen.get(key(p)) ?? 0) + 1);
  if (![...seen.values()].some((n) => n > 1)) return rings;

  return rings.map((r) =>
    r.map((p, i) => {
      if (seen.get(key(p))! < 2) return p;
      const prev = r[(i + r.length - 1) % r.length];
      const next = r[(i + 1) % r.length];
      // The solid is to the left of each edge; head along the sum of the left normals.
      const ax = p.x - prev.x;
      const ay = p.y - prev.y;
      const bx = next.x - p.x;
      const by = next.y - p.y;
      const la = Math.hypot(ax, ay) || 1;
      const lb = Math.hypot(bx, by) || 1;
      let nx = -ay / la - by / lb;
      let ny = ax / la + bx / lb;
      const ln = Math.hypot(nx, ny);
      if (ln < 1e-9) return p;
      nx /= ln;
      ny /= ln;
      return { x: p.x + Math.round(nx * 2), y: p.y + Math.round(ny * 2) };
    }),
  );
}

/** Extrude a piece (outer + holes, micrometres) into a closed mesh `depthMm` thick, in mm. */
export function pieceGeometry(piece: Piece, depthMm: number): THREE.BufferGeometry {
  // Outer anticlockwise, holes clockwise, so every face normal points out of the solid.
  let outer = dedupe(piece.outer);
  if (THREE.ShapeUtils.isClockWise(outer.map((p) => new THREE.Vector2(p.x, p.y)))) outer = [...outer].reverse();
  const holes = piece.holes.map((h) => {
    const r = dedupe(h);
    return THREE.ShapeUtils.isClockWise(r.map((p) => new THREE.Vector2(p.x, p.y))) ? r : [...r].reverse();
  });
  const rings = separatePinchPoints([outer, ...holes]);
  outer = rings[0];
  const pts = rings.flat();

  const v2 = (r: P[]) => r.map((p) => new THREE.Vector2(p.x, p.y));
  const caps = splitTJunctions(pts, THREE.ShapeUtils.triangulateShape(v2(outer), rings.slice(1).map(v2)));

  const pos: number[] = [];
  const s = 1 / UM_PER_MM;
  const push = (p: P, z: number) => pos.push(p.x * s, p.y * s, z);
  for (const [a, b, c] of caps) {
    // Make each cap triangle anticlockwise seen from above.
    const A = pts[a];
    const B = pts[b];
    const C = pts[c];
    const ccw = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x) > 0;
    const [p, q, r] = ccw ? [A, B, C] : [A, C, B];
    push(p, depthMm); push(q, depthMm); push(r, depthMm); // top
    push(p, 0); push(r, 0); push(q, 0); // bottom, facing down
  }
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      push(a, 0); push(b, 0); push(b, depthMm);
      push(a, 0); push(b, depthMm); push(a, depthMm);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}
