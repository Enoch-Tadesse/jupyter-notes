// Runs inside VS Code. See run.mjs.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { TestApi } from '../../src/extension';

async function until(what: string, ok: () => boolean): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out waiting: ${what}`);
}

export async function run(): Promise<void> {
  const root = vscode.workspace.workspaceFolders![0].uri.fsPath;
  const result = path.join(root, '..', 'result.txt');
  try {
    await suite(root);
    fs.writeFileSync(result, 'passed');
  } catch (e) {
    fs.writeFileSync(result, String((e as Error).stack));
    throw e;
  }
}

async function suite(root: string): Promise<void> {
  const notes = path.join(root, '.jupyter-notes');
  const api = (await vscode.extensions.getExtension<TestApi>('local.jupyter-notes')!.activate());
  const groups = () => (api.tree.getChildren() as { label: string; notes: { info: { title: string } }[] }[]).map((g) => [g.label, g.notes.map((n) => n.info.title)]);

  await vscode.commands.executeCommand('workbench.view.extension.jupyterNotes');
  assert.deepEqual(groups(), []);

  // A note made while a notebook is open belongs to that notebook.
  const uri = vscode.Uri.file(path.join(root, 'sub', 'demo.ipynb'));
  await vscode.window.showNotebookDocument(await vscode.workspace.openNotebookDocument(uri));
  api.create('Gaussian noise');
  const file = path.join(notes, 'gaussian-noise.md');
  assert.equal(fs.readFileSync(file, 'utf8'), '---\nnotebook: sub/demo.ipynb\n---\n# Gaussian noise\n\n');
  assert.deepEqual(groups(), [['sub/demo.ipynb', ['Gaussian noise']]]);

  // Typing saves by itself and updates the title in the list.
  const doc = api.editor.current!;
  api.editor.receive({ type: 'edit', id: doc.id, text: '# Noise\nMean: 0' });
  await until('autosave', () => fs.readFileSync(file, 'utf8').endsWith('# Noise\nMean: 0'));
  assert.deepEqual(groups(), [['sub/demo.ipynb', ['Noise']]]);

  // Changes made outside are picked up by the watcher.
  fs.writeFileSync(file, '---\nnotebook: sub/demo.ipynb\n---\n# Changed elsewhere\n');
  await until('outside change', () => api.editor.current?.text === '# Changed elsewhere\n');

  api.rename(file, 'Renamed');
  const renamed = path.join(notes, 'renamed.md');
  assert.equal(api.editor.current?.path, renamed);
  assert.deepEqual(fs.readdirSync(notes), ['renamed.md']);

  // Without a notebook open, the note stands alone.
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  await until('notebook closed', () => vscode.window.visibleNotebookEditors.length === 0);
  api.create('Loose');
  assert.deepEqual(groups(), [['sub/demo.ipynb', ['Renamed']], ['No notebook', ['Loose']]]);

  await vscode.commands.executeCommand('jupyterNotes.openNote', renamed);
  assert.equal(api.editor.current?.path, renamed);
  // A linked title jumps to its cell, wherever the cell has moved to.
  const notebook = await vscode.workspace.openNotebookDocument(uri);
  const linked = api.editor.current!;
  api.link(linked, notebook, 40);
  assert.match(fs.readFileSync(renamed, 'utf8'), /^cell: \{"id":"cell-40",/m);
  const top = () => vscode.window.activeNotebookEditor?.selection.start;
  await vscode.commands.executeCommand('jupyterNotes.openNote', renamed);
  await until('jump to cell', () => top() === 40);
  await until('cell on screen', () => vscode.window.activeNotebookEditor!.visibleRanges.some((r) => r.start <= 40 && 40 < r.end));
  assert.equal(vscode.window.tabGroups.all.flatMap((g) => g.tabs).length, 1);
  assert.equal(api.linkLabel(linked)?.text, 'Cell 41');

  const change = async (...edits: vscode.NotebookEdit[]) => {
    const edit = new vscode.WorkspaceEdit();
    edit.set(uri, edits);
    assert.ok(await vscode.workspace.applyEdit(edit));
  };
  const cell = (code: string) => new vscode.NotebookCellData(vscode.NotebookCellKind.Code, code, 'python');
  await change(vscode.NotebookEdit.insertCells(0, [cell('new'), cell('newer')]));
  await vscode.commands.executeCommand('jupyterNotes.openNote', renamed);
  await until('jump after insert', () => top() === 42);
  assert.equal(api.linkLabel(linked)?.text, 'Cell 43');

  await change(vscode.NotebookEdit.deleteCells(new vscode.NotebookRange(42, 43)));
  assert.equal(api.linkLabel(linked)?.broken, true);
  await vscode.commands.executeCommand('jupyterNotes.unlinkNote', renamed);
  assert.equal(api.linkLabel(linked), undefined);
  await vscode.commands.executeCommand('workbench.action.files.revert');

  await api.remove(renamed, false); // no trash: the test folder is in /tmp, which has none
  assert.equal(api.editor.current, undefined);
  assert.deepEqual(fs.readdirSync(notes), ['loose.md']);
}
