// Finding a linked cell again after the notebook has changed. No VS Code imports.

export interface CellLink {
  /** The cell's own id. Notebooks saved in an older format have none. */
  id?: string;
  /** Without an id: which one it is, from 0, of the cells that start with the same line. */
  nth?: number;
  /** The cell's first line of text. */
  text: string;
}

export interface CellInfo {
  id: string | undefined;
  source: string;
}

export function firstLine(source: string): string {
  return (source.split('\n').find((l) => l.trim()) ?? '').trim().slice(0, 100);
}

/** The part of a cell's first line that fits in a [[reference]], and that cells are compared by. */
export function labelText(source: string): string {
  return firstLine(source).replace(/[\[\]\s]+/g, ' ').trim().slice(0, 60).trim();
}

export function linkTo(cells: CellInfo[], index: number): CellLink {
  const { id, source } = cells[index];
  const text = firstLine(source);
  return id ? { id, text } : { nth: startingWith(text, cells).indexOf(index), text };
}

/** The linked cell's index now, or -1 when it is gone. */
export function resolveCell(link: CellLink, cells: CellInfo[]): number {
  if (link.id) {
    const byId = cells.findIndex((c) => c.id === link.id);
    if (byId >= 0) return byId;
  }
  if (!link.text) return -1;
  const same = startingWith(link.text, cells);
  // The id is gone, so the cell was removed. Only a single identical cell can be the same one, pasted back.
  if (link.id) return same.length === 1 ? same[0] : -1;
  return same[link.nth ?? 0] ?? -1;
}

function startingWith(text: string, cells: CellInfo[]): number[] {
  const label = labelText(text);
  return cells.flatMap((c, i) => (labelText(c.source) === label ? [i] : []));
}

export function parseLink(json: string): CellLink | undefined {
  try {
    const v = JSON.parse(json);
    if (typeof v?.text !== 'string') return undefined;
    return typeof v.id === 'string' ? { id: v.id, text: v.text } : { nth: Number(v.nth) || 0, text: v.text };
  } catch {
    return undefined;
  }
}
