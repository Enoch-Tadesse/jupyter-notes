import * as path from 'node:path';
import * as vscode from 'vscode';
import { firstLine, resolveCell, type CellInfo, type CellLink } from './cellLink';

export function cellsOf(notebook: vscode.NotebookDocument): CellInfo[] {
  return notebook.getCells().map((c) => ({
    id: typeof c.metadata?.id === 'string' ? c.metadata.id : undefined,
    source: c.document.getText(),
  }));
}

/** The Jupyter notebook in front of the user, if any. */
export function activeNotebook(): vscode.NotebookEditor | undefined {
  return [vscode.window.activeNotebookEditor, ...vscode.window.visibleNotebookEditors].find(
    (e) => e?.notebook.notebookType === 'jupyter-notebook' && e.notebook.uri.scheme === 'file',
  );
}

export function openedNotebook(uri: vscode.Uri): vscode.NotebookDocument | undefined {
  return vscode.workspace.notebookDocuments.find((n) => n.uri.toString() === uri.toString());
}

/** Shows the notebook where it is already open, else in the active group, scrolled to the cell. */
export async function revealCell(notebook: vscode.NotebookDocument, index: number): Promise<void> {
  const uri = notebook.uri.toString();
  const group = vscode.window.tabGroups.all.find((g) =>
    g.tabs.some((t) => t.input instanceof vscode.TabInputNotebook && t.input.uri.toString() === uri));
  const range = new vscode.NotebookRange(index, index + 1);
  const editor = await vscode.window.showNotebookDocument(notebook, {
    viewColumn: group?.viewColumn,
    preserveFocus: true,
    selections: [range],
  });
  editor.selections = [range];
  editor.revealRange(range, vscode.NotebookEditorRevealType.AtTop);
}

/** Asks for a cell, starting on the one selected in the notebook. */
export async function pickCell(notebook: vscode.NotebookDocument, link: CellLink | undefined): Promise<number | undefined> {
  const editor = vscode.window.visibleNotebookEditors.find((e) => e.notebook === notebook);
  const selected = editor?.selection.start ?? (link ? resolveCell(link, cellsOf(notebook)) : 0);
  const items = notebook.getCells().map((cell) => ({
    label: `Cell ${cell.index + 1}`,
    description: firstLine(cell.document.getText()) || '(empty)',
    iconPath: new vscode.ThemeIcon(cell.kind === vscode.NotebookCellKind.Markup ? 'markdown' : 'code'),
    detail: cell.index === selected && editor ? 'Selected in the notebook' : undefined,
    index: cell.index,
  }));
  const picker = vscode.window.createQuickPick<(typeof items)[number]>();
  picker.title = `Link to a cell in ${path.basename(notebook.uri.fsPath)}`;
  picker.placeholder = 'Type a cell number or some of its code';
  picker.matchOnDescription = true;
  picker.items = items;
  picker.activeItems = items.filter((i) => i.index === selected);
  try {
    return await new Promise((resolve) => {
      picker.onDidAccept(() => resolve(picker.selectedItems[0]?.index));
      picker.onDidHide(() => resolve(undefined));
      picker.show();
    });
  } finally {
    picker.dispose();
  }
}
