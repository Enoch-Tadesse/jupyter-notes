// Runs inside VS Code. See run.mjs.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { parseRef } from '../../src/cellRefs';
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
    // Fail from in here, so that VS Code closes. Stopping run.mjs would leave its window open.
    const tooLong = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('The suite took too long.')), 45_000));
    await Promise.race([suite(root), tooLong]);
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
  assert.equal(api.titleLabel(linked)?.text, 'Cell 41');

  const change = async (...edits: vscode.NotebookEdit[]) => {
    const edit = new vscode.WorkspaceEdit();
    edit.set(uri, edits);
    assert.ok(await vscode.workspace.applyEdit(edit));
  };
  const cell = (code: string) => new vscode.NotebookCellData(vscode.NotebookCellKind.Code, code, 'python');
  await change(vscode.NotebookEdit.insertCells(0, [cell('new'), cell('newer')]));
  await vscode.commands.executeCommand('jupyterNotes.openNote', renamed);
  await until('jump after insert', () => top() === 42);
  assert.equal(api.titleLabel(linked)?.text, 'Cell 43');

  // References inside the text: added from a cell, typed by number, and to another notebook.
  await vscode.commands.executeCommand('jupyterNotes.addToNote', notebook.cellAt(5));
  assert.match(linked.text, /\n- \[\[#cell-3 x3 = 3\]\]\n$/);
  api.editor.receive({ type: 'edit', id: linked.id, text: '# Renamed\nSee [[cell:12]], `[[cell:12]]`, [[cell:999]] and [[other.ipynb#cell:2]].' });
  api.editor.receive({ type: 'preview', id: linked.id });
  await until('numbers pinned', () => linked.text === '# Renamed\nSee [[#cell-9 x9 = 9]], `[[cell:12]]`, [[cell:999]] and [[other.ipynb#~1 plot()]].');
  const goTo = async (ref: string, name: string, index: number) => {
    api.editor.receive({ type: 'ref', id: linked.id, ref });
    await until(`jump to ${ref}`, () => top() === index && vscode.window.activeNotebookEditor!.notebook.uri.path.endsWith(name));
  };
  await goTo('[[other.ipynb#~1 plot()]]', 'other.ipynb', 1);
  await goTo('[[#cell-9 x9 = 9]]', 'demo.ipynb', 11);
  const label = (ref: string) => api.refLabel(linked, parseRef(ref)!);
  assert.deepEqual([label('[[#cell-9 x9 = 9]]').text, label('[[#cell-9 x9 = 9]]').broken], ['Cell 12: x9 = 9', false]);
  assert.equal(label('[[#gone Old]]').broken, true);
  await until('autosave of references', () => fs.readFileSync(renamed, 'utf8').endsWith(linked.text));

  await change(vscode.NotebookEdit.deleteCells(new vscode.NotebookRange(42, 43)));
  assert.equal(api.titleLabel(linked)?.broken, true);

  // Scrolling the notebook changes the note, unless one is being edited or the setting is off.
  api.create('Early');
  const early = api.editor.current!;
  api.link(early, notebook, 20);
  api.create('Late');
  const late = api.editor.current!;
  api.link(late, notebook, 30);
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const scroll = async (index: number) => {
    vscode.window.activeNotebookEditor!.revealRange(new vscode.NotebookRange(index, index + 1), vscode.NotebookEditorRevealType.AtTop);
    await wait(500);
  };
  await until('webview ready', () => !api.editor.canSwitch); // a new note opens in Edit
  await scroll(22);
  assert.equal(api.editor.current, late, 'stays while editing');
  api.editor.receive({ type: 'preview', id: late.id });
  await until('follows after editing', () => api.editor.current === early);
  await scroll(34);
  assert.equal(api.editor.current, late);
  await scroll(24);
  assert.equal(api.editor.current, early);
  await vscode.commands.executeCommand('jupyterNotes.followOff');
  await scroll(34);
  assert.equal(api.editor.current, early, 'stays when turned off');
  await vscode.commands.executeCommand('jupyterNotes.followOn');
  await until('follows when turned on', () => api.editor.current === late);
  // A clicked title keeps its note, and jumping to its cell does not bring up another one.
  await vscode.commands.executeCommand('jupyterNotes.openNote', early.path);
  await wait(1200);
  assert.equal(api.editor.current, early);
  await api.remove(early.path, false);
  await api.remove(late.path, false);

  await vscode.commands.executeCommand('jupyterNotes.unlinkNote', renamed);
  assert.equal(api.titleLabel(linked), undefined);
  await vscode.commands.executeCommand('workbench.action.files.revert');

  await api.remove(renamed, false); // no trash: the test folder is in /tmp, which has none
  assert.equal(api.editor.current, undefined);
  assert.deepEqual(fs.readdirSync(notes), ['loose.md']);
}
