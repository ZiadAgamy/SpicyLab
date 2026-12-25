/**
 * Undo/redo over whole project snapshots.
 *
 * A snapshot is cheap here: the project is tracks, clips and media metadata.
 * Edits that arrive in a burst from one gesture (dragging a fader, typing a
 * name) fold into the entry the gesture started, so one drag is one undo.
 */
export class History<T> {
  private past: T[] = [];
  private future: T[] = [];
  private lastEditAt = 0;
  private readonly limit: number;
  private readonly foldMs: number;

  constructor(limit = 200, foldMs = 700) {
    this.limit = limit;
    this.foldMs = foldMs;
  }

  /** Record the state before an edit. `coalesce` marks a gesture in progress. */
  push(previous: T, coalesce = false, now = Date.now()): void {
    const folding = coalesce && now - this.lastEditAt < this.foldMs;
    if (!folding) {
      this.past.push(previous);
      if (this.past.length > this.limit) this.past.shift();
      this.future = [];
    }
    this.lastEditAt = now;
  }

  /** The state to go back to, or null when there is nothing to undo. */
  undo(current: T): T | null {
    const previous = this.past.pop();
    if (previous === undefined) return null;
    this.future.push(current);
    this.lastEditAt = 0;
    return previous;
  }

  redo(current: T): T | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(current);
    this.lastEditAt = 0;
    return next;
  }

  get depth(): { undo: number; redo: number } {
    return { undo: this.past.length, redo: this.future.length };
  }

  clear(): void {
    this.past = [];
    this.future = [];
    this.lastEditAt = 0;
  }
}
