import * as vscode from 'vscode';
import { notesByCell } from './locate';
import { cellsOf } from './notebooks';
import type { NoteInfo } from './noteFiles';

/** Shows under a cell which notes point to it. */
export class CellMarks implements vscode.NotebookCellStatusBarItemProvider {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeCellStatusBarItems = this.changed.event;
  private cache: { notebook: vscode.NotebookDocument; version: number; marks: Map<number, NoteInfo[]> } | undefined;

  constructor(private readonly notes: () => NoteInfo[]) {}

  refresh(): void {
    this.cache = undefined;
    this.changed.fire();
  }

  provideCellStatusBarItems(cell: vscode.NotebookCell): vscode.NotebookCellStatusBarItem[] {
    const { notebook } = cell;
    // VS Code asks for one cell at a time.
    if (this.cache?.notebook !== notebook || this.cache.version !== notebook.version) {
      this.cache = { notebook, version: notebook.version, marks: notesByCell(this.notes(), notebook.uri.fsPath, cellsOf(notebook)) };
    }
    return (this.cache.marks.get(cell.index) ?? []).map((note) => {
      const title = note.title.length > 40 ? `${note.title.slice(0, 39)}…` : note.title;
      const item = new vscode.NotebookCellStatusBarItem(`$(note) ${plain(title)}`, vscode.NotebookCellStatusBarAlignment.Left);
      item.tooltip = `Open the note "${note.title}"`;
      item.command = { command: 'jupyterNotes.showNote', title: 'Open Note', arguments: [note.path] };
      return item;
    });
  }
}

/** VS Code labels turn $(name) into an icon, which would garble math. */
export function plain(text: string): string {
  return text.replaceAll('$(', '$\u200b(');
}
