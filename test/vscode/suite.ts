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
  await api.remove(renamed, false); // no trash: the test folder is in /tmp, which has none
  assert.equal(api.editor.current, undefined);
  assert.deepEqual(fs.readdirSync(notes), ['loose.md']);
}
