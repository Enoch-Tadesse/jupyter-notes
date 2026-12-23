import * as path from 'node:path';
import * as vscode from 'vscode';
import { NoteDocuments } from './noteDocuments';
import { NoteEditor } from './noteEditor';
import { createNote, NOTES_DIR } from './noteFiles';
import { NotesTree, type Node } from './notesTree';

const LAST_NOTE = 'lastNote';
let documents: NoteDocuments | undefined;

export function activate(context: vscode.ExtensionContext) {
  const tree = new NotesTree();
  const docs = (documents = new NoteDocuments({
    saved(doc) {
      editor.saved(doc);
      tree.refresh();
    },
    saveFailed(doc, error) {
      editor.saveFailed(doc);
      void vscode.window.showErrorMessage(`Could not save "${docs.title(doc)}": ${error.message}`);
    },
    reloaded(doc) {
      if (doc === editor.current) editor.render();
    },
    removed(doc) {
      if (doc === editor.current) editor.show(undefined);
    },
    conflict(doc, copy) {
      void vscode.window.showWarningMessage(
        `"${docs.title(doc)}" was also changed outside the notes panel. That version was kept as ${path.basename(copy)}.`,
      );
    },
  }));
  const editor = new NoteEditor(vscode.Uri.joinPath(context.extensionUri, 'media'), docs);
  const list = vscode.window.createTreeView('jupyterNotes.list', { treeDataProvider: tree });

  function open(file: string, focus = false): void {
    try {
      editor.show(docs.open(file), focus);
    } catch (e) {
      void vscode.window.showErrorMessage(`Could not open the note: ${(e as Error).message}`);
      tree.refresh();
      return;
    }
    void context.workspaceState.update(LAST_NOTE, file);
    select(file);
  }

  function select(file: string): void {
    const node = tree.find(file);
    if (node && list.visible) list.reveal(node, { select: true, focus: false }).then(undefined, () => undefined);
  }

  /** A command gets its note from the clicked row, or from the selection when run by key. */
  function target(node: Node | undefined): string | undefined {
    const picked = node ?? list.selection[0];
    return picked?.kind === 'note' ? picked.info.path : undefined;
  }

  async function newNote(): Promise<void> {
    const title = await askTitle('New note', '');
    if (title) create(title);
  }

  function create(title: string): void {
    const place = whereToCreate();
    if (!place) return;
    try {
      const file = createNote(place.folder, title, place.notebook);
      tree.refresh();
      open(file, true);
    } catch (e) {
      void vscode.window.showErrorMessage(`Could not create the note: ${(e as Error).message}`);
    }
  }

  async function renameNote(node?: Node): Promise<void> {
    const file = target(node);
    if (!file) return;
    const title = await askTitle('Rename note', docs.title(docs.open(file)));
    if (title) rename(file, title);
  }

  function rename(file: string, title: string): void {
    try {
      const doc = docs.open(file);
      docs.rename(doc, title);
      if (doc === editor.current) {
        editor.render();
        void context.workspaceState.update(LAST_NOTE, doc.path);
      }
    } catch (e) {
      void vscode.window.showErrorMessage(`Could not rename the note: ${(e as Error).message}`);
    }
    tree.refresh();
  }

  async function deleteNote(node?: Node): Promise<void> {
    const file = target(node);
    if (!file) return;
    const answer = await vscode.window.showWarningMessage(
      `Delete "${docs.title(docs.open(file))}"?`,
      { modal: true, detail: 'The note is moved to the trash.' },
      'Move to Trash',
    );
    if (!answer) return;
    try {
      await remove(file, true);
    } catch (e) {
      // Some drives and remote machines have no trash.
      const permanently = await vscode.window.showWarningMessage(
        'The note could not be moved to the trash. Delete it permanently?',
        { modal: true, detail: (e as Error).message },
        'Delete Permanently',
      );
      if (!permanently) return;
      await remove(file, false).catch((err: Error) =>
        vscode.window.showErrorMessage(`Could not delete the note: ${err.message}`));
    }
  }

  async function remove(file: string, useTrash: boolean): Promise<void> {
    const doc = docs.open(file);
    if (!docs.save(doc)) return; // the trashed file should hold the latest text
    await vscode.workspace.fs.delete(vscode.Uri.file(file), { useTrash });
    docs.close(doc);
    if (doc === editor.current) editor.show(undefined);
    tree.refresh();
  }

  let syncTimer: NodeJS.Timeout | undefined;
  function syncSoon(): void {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      docs.syncFromDisk();
      tree.refresh();
    }, 150);
  }
  let watchers: vscode.Disposable[] = [];
  function watch(): void {
    watchers.forEach((w) => w.dispose());
    watchers = (vscode.workspace.workspaceFolders ?? []).map((folder) => {
      const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, `${NOTES_DIR}/*.md`));
      w.onDidCreate(syncSoon);
      w.onDidChange(syncSoon);
      w.onDidDelete(syncSoon);
      return w;
    });
  }
  watch();

  context.subscriptions.push(
    list,
    { dispose: () => { clearTimeout(syncTimer); watchers.forEach((w) => w.dispose()); } },
    vscode.workspace.onDidChangeWorkspaceFolders(() => { watch(); tree.refresh(); }),
    list.onDidChangeVisibility((e) => { if (e.visible && editor.current) select(editor.current.path); }),
    // Keeping the webview alive keeps undo history and the cursor when switching sidebars.
    vscode.window.registerWebviewViewProvider('jupyterNotes.editor', editor, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand('jupyterNotes.newNote', newNote),
    vscode.commands.registerCommand('jupyterNotes.openNote', (file: string) => open(file)),
    vscode.commands.registerCommand('jupyterNotes.renameNote', renameNote),
    vscode.commands.registerCommand('jupyterNotes.deleteNote', deleteNote),
  );

  const last = context.workspaceState.get<string>(LAST_NOTE);
  if (last && tree.find(last)) open(last);

  // Used by test/vscode/suite.ts, which cannot answer input boxes and dialogs.
  return { docs, editor, tree, create, rename, remove };
}

export function deactivate(): void {
  documents?.saveAll();
}

export type TestApi = ReturnType<typeof activate>;

function whereToCreate(): { folder: string; notebook: string | undefined } | undefined {
  const folders = vscode.workspace.workspaceFolders?.filter((f) => f.uri.scheme === 'file');
  if (!folders?.length) return undefined;
  const editors = [vscode.window.activeNotebookEditor, ...vscode.window.visibleNotebookEditors];
  const uri = editors.find((e) => e?.notebook.notebookType === 'jupyter-notebook' && e.notebook.uri.scheme === 'file')?.notebook.uri;
  const folder = uri && vscode.workspace.getWorkspaceFolder(uri);
  if (!uri || !folder) return { folder: folders[0].uri.fsPath, notebook: undefined };
  const notebook = path.relative(folder.uri.fsPath, uri.fsPath).split(path.sep).join('/');
  return { folder: folder.uri.fsPath, notebook };
}

async function askTitle(prompt: string, value: string): Promise<string | undefined> {
  const title = await vscode.window.showInputBox({
    title: prompt,
    value,
    placeHolder: 'Title, for example Gaussian noise',
    validateInput: (v) => (v.trim() ? undefined : 'Enter a title.'),
  });
  return title?.trim() || undefined;
}
