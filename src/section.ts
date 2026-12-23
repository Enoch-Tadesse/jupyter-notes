// Which note belongs to the part of the notebook on screen. No VS Code imports.

/**
 * The cell being read, given the visible cells `start` up to but not including `end`.
 * The reading line moves from the top of the view to the bottom as the notebook is scrolled
 * from start to finish, so that the first and the last cells can both be reached.
 * Undefined when the whole notebook is visible, as there is nothing to follow.
 */
export function readingCell(start: number, end: number, count: number): number | undefined {
  const last = Math.min(end, count) - 1;
  const hidden = count - (last - start + 1);
  if (hidden <= 0 || last < start) return undefined;
  return Math.round(start + (last - start) * (start / hidden));
}

export interface LinkedNote { path: string; index: number }

/** The notes of the nearest linked cell at or above `cell`. Several notes can share a cell. */
export function notesAt(notes: LinkedNote[], cell: number): LinkedNote[] {
  const above = notes.filter((n) => n.index >= 0 && n.index <= cell);
  const nearest = Math.max(...above.map((n) => n.index));
  return above.filter((n) => n.index === nearest);
}
