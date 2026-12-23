import * as vscode from 'vscode';
import { resolveCell } from './cellLink';
import { activeNotebook, cellsOf } from './notebooks';
import type { NoteInfo } from './noteFiles';
import { notesAt, readingCell } from './section';

const SETTING = 'jupyterNotes.followAutomatically';

export interface FollowerHost {
  /** Notes whose title is linked to a cell of this notebook. */
  notesOf(notebook: vscode.NotebookDocument): NoteInfo[];
  currentPath(): string | undefined;
  /** False while the panel is hidden or a note is being edited. */
  canSwitch(): boolean;
  open(path: string): void;
}

/** Changes the open note as the notebook is scrolled. */
export class Follower implements vscode.Disposable {
  private section = '';
  private quietUntil = 0;
  private timer: NodeJS.Timeout | undefined;
  private readonly subscriptions: vscode.Disposable[];

  constructor(private readonly host: FollowerHost) {
    this.subscriptions = [
      vscode.window.onDidChangeNotebookEditorVisibleRanges(() => this.soon()),
      vscode.window.onDidChangeActiveNotebookEditor(() => this.soon()),
      vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration(SETTING)) this.soon(); }),
    ];
    this.soon();
  }

  /** Call around a jump to a cell: scrolling caused by a click must not replace the clicked note. */
  pause(): void {
    this.quietUntil = Date.now() + 800;
  }

  soon(): void {
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      this.follow();
    }, 120);
  }

  /** Only entering another section changes the note, so one opened by hand stays until then. */
  private follow(): void {
    const editor = activeNotebook();
    if (!editor || !isOn() || !this.host.canSwitch()) return;
    const ranges = editor.visibleRanges;
    if (!ranges.length) return;
    const cell = readingCell(ranges[0].start, ranges[ranges.length - 1].end, editor.notebook.cellCount);
    if (cell === undefined) return;
    const cells = cellsOf(editor.notebook);
    const notes = notesAt(
      this.host.notesOf(editor.notebook).map((n) => ({ path: n.path, index: n.cell ? resolveCell(n.cell, cells) : -1 })),
      cell,
    );
    const section = `${editor.notebook.uri.toString()}#${notes[0]?.index ?? ''}`;
    if (section === this.section) return;
    this.section = section;
    if (Date.now() < this.quietUntil || !notes.length) return;
    if (!notes.some((n) => n.path === this.host.currentPath())) this.host.open(notes[0].path);
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.subscriptions.forEach((s) => s.dispose());
  }
}

function isOn(): boolean {
  return vscode.workspace.getConfiguration().get<boolean>(SETTING, true);
}

export async function setFollowing(on: boolean): Promise<void> {
  const config = vscode.workspace.getConfiguration();
  // A value set for this workspace would hide one written to the user settings.
  const inWorkspace = config.inspect(SETTING)?.workspaceValue !== undefined;
  await config.update(SETTING, on, inWorkspace ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global);
}
