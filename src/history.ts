import type { Action, Stroke } from './types';

/** Linear undo/redo over a list of actions. "Clear" is itself an undoable action. */
export class History {
  private done: Action[];
  private undone: Action[] = [];

  constructor(initial: Action[] = []) {
    this.done = [...initial];
  }

  push(action: Action): void {
    this.done.push(action);
    this.undone.length = 0;
  }

  undo(): boolean {
    const a = this.done.pop();
    if (!a) return false;
    this.undone.push(a);
    return true;
  }

  redo(): boolean {
    const a = this.undone.pop();
    if (!a) return false;
    this.done.push(a);
    return true;
  }

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  /** The strokes currently on the canvas: everything after the last clear. */
  visible(): Stroke[] {
    let start = 0;
    for (let i = this.done.length - 1; i >= 0; i--) {
      if (this.done[i].kind === 'clear') {
        start = i + 1;
        break;
      }
    }
    return this.done.slice(start) as Stroke[];
  }

  isBlank(): boolean {
    return this.visible().length === 0;
  }
}
