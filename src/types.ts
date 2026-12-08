export type Tool = 'pen' | 'eraser';

/** A point in normalised canvas space: x and y run 0..1, pressure 0..1. */
export type Point = [x: number, y: number, pressure: number];

/**
 * One stroke as the user drew it, before symmetry is applied.
 * Coordinates and size are normalised to the canvas size, so the
 * drawing can be re-rendered at any resolution.
 */
export interface Stroke {
  kind: 'stroke';
  tool: Tool;
  color: string;
  /** Pen diameter as a fraction of canvas width. */
  size: number;
  /** Rotational symmetry order (2..9) at the time of drawing. */
  folds: number;
  /** Whether each copy is also mirrored. */
  mirror: boolean;
  /** True if real stylus pressure should vary the width. */
  pressure: boolean;
  points: Point[];
}

export interface ClearAction {
  kind: 'clear';
}

export type Action = Stroke | ClearAction;

export interface Settings {
  tool: Tool;
  color: string;
  /** Pen diameter in canvas pixels. */
  sizePx: number;
  folds: number;
  mirror: boolean;
  guides: boolean;
  canvasSize: number;
  /** A CSS colour, or 'transparent'. */
  background: string;
}
