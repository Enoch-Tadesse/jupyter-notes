import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { firstLine, resolveCell, type CellInfo, type CellLink } from './cellLink';

export function cellsOf(notebook: vscode.NotebookDocument): CellInfo[] {
  return notebook.getCells().map((c) => ({
    id: typeof c.metadata?.id === 'string' ? c.metadata.id : undefined,
    source: c.document.getText(),
  }));
}

const fileCache = new Map<string, { stamp: string; cells: CellInfo[] | undefined }>();

/** The cells of a notebook, read from its file when it is not open. Undefined if that is not possible. */
export function cellsIn(uri: vscode.Uri): CellInfo[] | undefined {
  const open = openedNotebook(uri);
  if (open) return cellsOf(open);
  try {
    const { mtimeMs, size } = fs.statSync(uri.fsPath);
    const stamp = `${mtimeMs} ${size}`;
    const known = fileCache.get(uri.fsPath);
    if (known?.stamp === stamp) return known.cells;
    // Reading a notebook full of large outputs would hold up the list for no more than cell numbers.
    const cells = size > 30_000_000 ? undefined : parseCells(fs.readFileSync(uri.fsPath, 'utf8'));
    fileCache.set(uri.fsPath, { stamp, cells });
    return cells;
  } catch {
    return undefined;
  }
}

function parseCells(json: string): CellInfo[] | undefined {
  const { cells } = JSON.parse(json) as { cells?: { id?: string; source: string | string[] }[] };
  return cells?.map((c) => ({ id: c.id, source: Array.isArray(c.source) ? c.source.join('') : c.source }));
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
    // Do not cover a note that is open in a tab.
    viewColumn: group?.viewColumn
      ?? (vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputWebview ? vscode.ViewColumn.One : undefined),
    preserveFocus: true,
    selections: [range],
  });
  editor.selections = [range];
  editor.revealRange(range, vscode.NotebookEditorRevealType.AtTop);
}

/** Asks for a cell, starting on the one selected in the first notebook. */
export async function pickCell(
  title: string,
  notebooks: vscode.NotebookDocument[],
  link?: CellLink,
): Promise<{ notebook: vscode.NotebookDocument; index: number } | undefined> {
  type Item = vscode.QuickPickItem & { notebook?: vscode.NotebookDocument; index?: number };
  const editor = vscode.window.visibleNotebookEditors.find((e) => e.notebook === notebooks[0]);
  const selected = editor?.selection.start ?? (link ? resolveCell(link, cellsOf(notebooks[0])) : 0);
  const items = notebooks.flatMap((notebook): Item[] => [
    { label: path.basename(notebook.uri.fsPath), kind: vscode.QuickPickItemKind.Separator },
    ...notebook.getCells().map((cell): Item => ({
      label: `Cell ${cell.index + 1}`,
      description: firstLine(cell.document.getText()) || '(empty)',
      iconPath: new vscode.ThemeIcon(cell.kind === vscode.NotebookCellKind.Markup ? 'markdown' : 'code'),
      detail: editor?.notebook === notebook && cell.index === selected ? 'Selected in the notebook' : undefined,
      notebook,
      index: cell.index,
    })),
  ]);
  const picker = vscode.window.createQuickPick<Item>();
  picker.title = title;
  picker.placeholder = 'Type a cell number or some of its code';
  picker.matchOnDescription = true;
  picker.items = items;
  picker.activeItems = items.filter((i) => i.notebook === notebooks[0] && i.index === selected);
  try {
    const item = await new Promise<Item | undefined>((resolve) => {
      picker.onDidAccept(() => resolve(picker.selectedItems[0]));
      picker.onDidHide(() => resolve(undefined));
      picker.show();
    });
    return item?.notebook && item.index !== undefined ? { notebook: item.notebook, index: item.index } : undefined;
  } finally {
    picker.dispose();
  }
}
