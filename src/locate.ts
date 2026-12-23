// Where notes and references point to right now.
import * as path from 'node:path';
import * as vscode from 'vscode';
import { resolveCell, type CellInfo } from './cellLink';
import { allRefs, type CellRef } from './cellRefs';
import { cellsIn } from './notebooks';
import type { NoteInfo } from './noteFiles';

export function folderOfNote(file: string): string {
  return path.dirname(path.dirname(file)); // the parent of .jupyter-notes
}

export function notebookPath(note: NoteInfo): string | undefined {
  return note.notebook && path.join(folderOfNote(note.path), note.notebook);
}

export function findRef({ target }: CellRef, cells: CellInfo[]): number {
  if ('link' in target) return resolveCell(target.link, cells);
  return target.number >= 1 && target.number <= cells.length ? target.number - 1 : -1;
}

/** The cell each note's title is linked to: an index, -1 if the cell is gone, undefined if there is no telling. */
export function locateNotes(notes: NoteInfo[]): Map<string, number | undefined> {
  const notebooks = new Map<string, CellInfo[] | undefined>();
  return new Map(notes.map((note) => {
    const file = notebookPath(note);
    if (!note.cell || !file) return [note.path, undefined];
    if (!notebooks.has(file)) notebooks.set(file, cellsIn(vscode.Uri.file(file)));
    const cells = notebooks.get(file);
    return [note.path, cells && resolveCell(note.cell, cells)];
  }));
}

/** For each cell of a notebook, the notes that point to it from their title or their text. */
export function notesByCell(notes: NoteInfo[], notebook: string, cells: CellInfo[]): Map<number, NoteInfo[]> {
  const result = new Map<number, NoteInfo[]>();
  for (const note of notes) {
    const own = notebookPath(note);
    const indexes = new Set<number>();
    if (note.cell && own === notebook) indexes.add(resolveCell(note.cell, cells));
    for (const ref of allRefs(note.body)) {
      const file = ref.notebook === undefined ? own : path.join(folderOfNote(note.path), ref.notebook);
      if (file === notebook) indexes.add(findRef(ref, cells));
    }
    indexes.delete(-1);
    for (const index of indexes) result.set(index, [...(result.get(index) ?? []), note]);
  }
  return result;
}
