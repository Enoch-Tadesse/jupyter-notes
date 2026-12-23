import { existsSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { labelText, linkTo, resolveCell, type CellInfo } from './cellLink';
import { CellMarks, plain } from './cellMarks';
import { appendRef, displayLabel, formatRef, parseRef, pinRefs, withoutRefs, type CellRef } from './cellRefs';
import type { LinkLabel } from './markdown';
import { Follower, setFollowing } from './follower';
import { NoteDocuments, type NoteDocument } from './noteDocuments';
import { findRef, folderOfNote, notebookPath } from './locate';
import { activeNotebook, cellsIn, cellsOf, pickCell, revealCell } from './notebooks';
import { NoteEditor, NoteTabs, type NoteView } from './noteEditor';
import { cellOf, createNote, listNotes, notebookOf, NOTES_DIR, type NoteInfo } from './noteFiles';
import { NotesTree, type Node } from './notesTree';

const LAST_NOTE = 'lastNote';
let documents: NoteDocuments | undefined;

export function activate(context: vscode.ExtensionContext) {
  const tree = new NotesTree();
  const docs = (documents = new NoteDocuments({
    saved(doc) {
      views().forEach((v) => v.saved(doc));
      tree.refresh();
    },
    saveFailed(doc, error) {
      views().forEach((v) => v.saveFailed(doc));
      void vscode.window.showErrorMessage(`Could not save "${docs.title(doc)}": ${error.message}`);
    },
    reloaded(doc) {
      render(doc);
    },
    removed(doc) {
      closed(doc);
    },
    conflict(doc, copy) {
      void vscode.window.showWarningMessage(
        `"${docs.title(doc)}" was also changed outside the notes panel. That version was kept as ${path.basename(copy)}.`,
      );
    },
  }));
  const media = vscode.Uri.joinPath(context.extensionUri, 'media');
  const hooks = { titleLabel, refLabel, pin, goToRef, pickRef, ready: () => follower.soon() };
  const editor = new NoteEditor(media, docs, hooks);
  const tabs = new NoteTabs(media, docs, hooks);
  const marks = new CellMarks(() => tree.notes());
  const list = vscode.window.createTreeView('jupyterNotes.list', { treeDataProvider: tree });

  const follower = new Follower({
    notesOf: (notebook) => tree.notes().filter((n) => n.cell && notebookPath(n) === notebook.uri.fsPath),
    currentPath: () => editor.current?.path,
    canSwitch: () => editor.canSwitch,
    open: (file) => open(file),
  });

  function views(): NoteView[] {
    return [editor, ...tabs.views];
  }

  function render(doc: NoteDocument): void {
    views().filter((v) => v.current === doc).forEach((v) => v.render());
  }

  function closed(doc: NoteDocument): void {
    tabs.close(doc);
    if (doc === editor.current) editor.show(undefined);
  }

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
  function target(node: Node | string | undefined): string | undefined {
    if (typeof node === 'string') return node; // from the note panel
    const picked = node ?? list.selection[0];
    return picked?.kind === 'note' ? picked.info.path : undefined;
  }

  /** Clicking a title opens the note and, if it is linked, scrolls the notebook to its cell. */
  let lastClick = { file: '', at: 0 };
  async function openAndGo(file: string): Promise<void> {
    // The list has no double-click event. It runs this command for each of the two clicks.
    const double = lastClick.file === file && Date.now() - lastClick.at < 400;
    lastClick = { file: double ? '' : file, at: Date.now() };
    if (double) {
      latestJump++; // the first click's jump would take the focus from the rename box
      return renameNote(file);
    }
    open(file);
    if (editor.current?.path === file && cellOf(editor.current.header)) await goToCell(file);
  }

  async function goToCell(file: string): Promise<void> {
    const doc = docs.open(file);
    const link = cellOf(doc.header);
    const notebook = notebookOf(doc.header);
    if (!link || !notebook) return;
    if ((await jump(doc, notebook, (cells) => resolveCell(link, cells))) !== 'missing') return;
    const again = await vscode.window.showWarningMessage(`The linked cell is no longer in ${notebook}.`, 'Link to Another Cell');
    if (again) await linkNote(doc.path);
  }

  async function goToRef(doc: NoteDocument, raw: string): Promise<void> {
    const ref = parseRef(raw);
    const notebook = ref && (ref.notebook ?? notebookOf(doc.header));
    if (!ref || !notebook) return;
    if ((await jump(doc, notebook, (cells) => findRef(ref, cells))) === 'missing') {
      void vscode.window.showWarningMessage(`${displayLabel(ref)} is no longer in ${notebook}.`);
    }
  }

  let latestJump = 0;
  async function jump(doc: NoteDocument, name: string, find: (cells: CellInfo[]) => number): Promise<'missing' | undefined> {
    const current = ++latestJump;
    follower.pause();
    const notebook = await openNotebook(notebookUri(doc, name));
    if (current !== latestJump) return undefined; // another link was clicked meanwhile
    if (!notebook) {
      void findNotebook(doc, name);
      return undefined;
    }
    const index = find(cellsOf(notebook));
    if (index < 0) return 'missing';
    follower.pause(); // opening the notebook may have taken a while
    await revealCell(notebook, index);
    follower.pause();
    return undefined;
  }

  /** For a notebook that was renamed outside VS Code, where nothing tells us its new name. */
  async function findNotebook(doc: NoteDocument, name: string): Promise<void> {
    const find = await vscode.window.showWarningMessage(`Could not find ${name}. If it was renamed or moved, choose it to repair its notes.`, 'Choose Notebook...');
    if (!find) return;
    const [uri] = (await vscode.window.showOpenDialog({
      defaultUri: vscode.Uri.file(folderOfNote(doc.path)),
      filters: { 'Jupyter notebooks': ['ipynb'] },
      openLabel: 'Use This Notebook',
    })) ?? [];
    if (uri) notebookMoved(notebookUri(doc, name).fsPath, uri.fsPath);
  }

  /** Updates every note that mentions a notebook, or a folder of notebooks, that has moved. */
  function notebookMoved(from: string, to: string): void {
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const root = folder.uri.fsPath;
      const rename = (name: string): string | undefined => {
        const old = path.join(root, name);
        if (old !== from && !old.startsWith(from + path.sep)) return undefined;
        return path.relative(root, to + old.slice(from.length)).split(path.sep).join('/');
      };
      for (const { path: file } of listNotes(root)) {
        const doc = docs.open(file);
        if (docs.renameNotebook(doc, rename)) render(doc);
      }
    }
    tree.refresh();
  }

  async function pin(doc: NoteDocument): Promise<boolean> {
    // First see which notebooks are needed, then replace in one step so no typing is lost.
    const names = new Set<string>();
    pinRefs(doc.text, (ref) => { names.add(ref.notebook ?? notebookOf(doc.header) ?? ''); return undefined; });
    names.delete('');
    if (!names.size) return false;
    const opened = new Map<string, CellInfo[]>();
    for (const name of names) {
      const notebook = await openNotebook(notebookUri(doc, name));
      if (notebook) opened.set(name, cellsOf(notebook));
    }
    const text = pinRefs(doc.text, (ref, number) => {
      const cells = opened.get(ref.notebook ?? notebookOf(doc.header) ?? '');
      return cells?.[number - 1] && formatRef(ref.notebook, linkTo(cells, number - 1));
    });
    if (text === doc.text) return false;
    docs.edit(doc.id, text);
    return true;
  }

  async function pickRef(doc: NoteDocument): Promise<string | undefined> {
    const own = notebookOf(doc.header);
    const first = own ? await openNotebook(notebookUri(doc, own)) : undefined;
    const inFolder = (n: vscode.NotebookDocument) =>
      n.notebookType === 'jupyter-notebook' && n.uri.scheme === 'file' && !relativeTo(doc, n).startsWith('..');
    const notebooks = [...new Set([first, activeNotebook()?.notebook, ...vscode.workspace.notebookDocuments])]
      .filter((n): n is vscode.NotebookDocument => !!n && inFolder(n));
    if (!notebooks.length) {
      void vscode.window.showInformationMessage('Open the notebook you want to link to, then try again.');
      return undefined;
    }
    const picked = await pickCell('Insert a link to a cell', notebooks);
    return picked && refTo(doc, picked.notebook, picked.index);
  }

  /**
   * The note to add a cell to. Scrolling can have changed the open note, so this asks,
   * unless the note is being edited.
   */
  async function noteFor(cell: vscode.NotebookCell): Promise<string | undefined> {
    const { notebook } = cell;
    const current = editor.current?.path;
    const notes = tree.notes();
    if (current && editor.isEditing) return current;
    if (notes.length) {
      const rank = (n: NoteInfo) => (n.path === current ? 0 : notebookPath(n) === notebook.uri.fsPath ? 1 : 2);
      const picked = await vscode.window.showQuickPick(
        [
          ...[...notes].sort((a, b) => rank(a) - rank(b)).map((n) => ({
            label: `$(note) ${plain(n.title)}`,
            description: [n.notebook, n.path === current && 'open now'].filter(Boolean).join(', '),
            file: n.path,
          })),
          { label: '$(add) New Note About This Cell...', description: '', file: undefined },
        ],
        { title: 'Add the cell to which note?', placeHolder: 'Press Enter for the first one, or type a title' },
      );
      if (!picked) return undefined;
      if (picked.file) return picked.file;
    }
    await newNoteFromCell(cell);
    return undefined; // the new note's title is linked to the cell already
  }

  /** Commands get the cell from its toolbar. From the command palette, it is the selected one. */
  function cellFrom(cell: vscode.NotebookCell | undefined): vscode.NotebookCell | undefined {
    const active = activeNotebook();
    return cell?.notebook ? cell : active?.notebook.cellAt(active.selection.start);
  }

  async function newNoteFromCell(cell?: vscode.NotebookCell): Promise<void> {
    const target = cellFrom(cell);
    if (!target) return;
    const name = labelText(target.document.getText()).replace(/^[#\s=-]+|[\s=:-]+$/g, '');
    const title = await askTitle(`New note about cell ${target.index + 1}`, name);
    if (title) create(title, target);
  }

  /** Files a note under another notebook. */
  async function moveNote(node?: Node): Promise<void> {
    const file = target(node);
    if (!file) return;
    const doc = docs.open(file);
    const own = notebookOf(doc.header);
    const folder = folderOfNote(file);
    const found = await vscode.workspace.findFiles(
      new vscode.RelativePattern(folder, '**/*.ipynb'),
      '**/{node_modules,.venv,venv,site-packages,.ipynb_checkpoints}/**',
    );
    const names = found.map((uri) => path.relative(folder, uri.fsPath).split(path.sep).join('/')).filter((n) => n !== own).sort();
    const picked = await vscode.window.showQuickPick(
      [
        ...names.map((name) => ({ label: `$(notebook) ${name}`, name: name as string | undefined })),
        ...(own ? [{ label: '$(circle-slash) No notebook', name: undefined }] : []),
      ],
      { title: `Move "${docs.title(doc)}" to`, placeHolder: names.length ? 'Choose a notebook' : 'There are no other notebooks in this folder' },
    );
    if (picked) moveTo(doc, picked.name);
  }

  function moveTo(doc: NoteDocument, notebook: string | undefined): void {
    const linked = cellOf(doc.header) ? ' Its title is no longer linked to a cell.' : '';
    withUndo(doc, `Moved "${docs.title(doc)}" to ${notebook ?? 'no notebook'}.${linked}`, () => docs.moveTo(doc, notebook));
  }

  /** Changes a note's header and offers to change it back. */
  function withUndo(doc: NoteDocument, message: string, change: () => boolean): void {
    const { header, text } = doc;
    if (!change()) return;
    const changed = doc.text;
    render(doc);
    void vscode.window.showInformationMessage(message, 'Undo').then((undo) => {
      if (!undo) return;
      // Keep what was typed since. Its links still work, as they name their notebook.
      docs.replace(doc, header, doc.text === changed ? text : doc.text);
      render(doc);
    });
  }

  function openInTab(node?: Node | string): void {
    const file = (typeof node === 'object' && node?.kind === 'note' ? target(node) : undefined) ?? editor.current?.path;
    if (file) tabs.open(docs.open(file));
  }

  /** From the mark under a cell. The sidebar may be closed or show something else. */
  async function showNote(file: string): Promise<void> {
    open(file);
    await vscode.commands.executeCommand('jupyterNotes.editor.focus');
  }

  /** Looks through the text of all notes. VS Code's own search skips them if git ignores them. */
  async function searchNotes(): Promise<void> {
    type Item = vscode.QuickPickItem & { file: string; line: number };
    const items = tree.notes().flatMap((note): Item[] => [
      { label: `$(note) ${plain(note.title)}`, description: note.notebook, file: note.path, line: 0 },
      ...note.body.split('\n').flatMap((text, line): Item[] => {
        const words = withoutRefs(text).trim();
        return line && /[\p{L}\p{N}]/u.test(words) ? [{ label: plain(words), description: note.title, file: note.path, line }] : [];
      }),
    ]);
    const picked = await vscode.window.showQuickPick(items, { title: 'Search notes', placeHolder: 'Type part of a title or of the text', matchOnDescription: true });
    if (!picked) return;
    await showNote(picked.file);
    if (picked.line) editor.find(picked.line);
  }

  /** The button on a notebook cell: adds a link to that cell at the end of the open note. */
  async function addToNote(cell?: vscode.NotebookCell): Promise<void> {
    const target = cellFrom(cell);
    if (!target) return;
    const file = await noteFor(target);
    if (!file) return;
    if (editor.current?.path !== file) open(file);
    const doc = docs.open(file);
    docs.edit(doc.id, appendRef(doc.text, refTo(doc, target.notebook, target.index)));
    if (!docs.save(doc)) return;
    render(doc);
    vscode.window.setStatusBarMessage(`Added cell ${target.index + 1} to "${docs.title(doc)}"`, 4000);
  }

  async function linkNote(node?: Node | string): Promise<void> {
    const file = target(node);
    if (!file) return;
    const doc = docs.open(file);
    const own = notebookOf(doc.header);
    let notebook = own ? await openNotebook(notebookUri(doc, own)) : undefined;
    // The note has no notebook, or its notebook is gone: take the one being looked at.
    notebook ??= activeNotebook()?.notebook;
    if (!notebook) {
      void vscode.window.showInformationMessage('Open the notebook you want to link to, then try again.');
      return;
    }
    const picked = await pickCell(`Link "${docs.title(doc)}" to a cell`, [notebook], cellOf(doc.header));
    if (picked) link(doc, picked.notebook, picked.index);
  }

  function link(doc: NoteDocument, notebook: vscode.NotebookDocument, index: number): void {
    docs.setCell(doc, relativeTo(doc, notebook), linkTo(cellsOf(notebook), index));
    render(doc);
  }

  function unlinkNote(node?: Node | string): void {
    const file = target(node);
    if (!file) return;
    const doc = docs.open(file);
    const notebook = notebookOf(doc.header);
    if (notebook && cellOf(doc.header)) withUndo(doc, `"${docs.title(doc)}" is no longer linked to a cell.`, () => docs.setCell(doc, notebook, undefined));
  }

  async function newNote(): Promise<void> {
    const title = await askTitle('New note', '');
    if (title) create(title);
  }

  function create(title: string, cell?: vscode.NotebookCell): void {
    const place = whereToCreate(cell?.notebook ?? activeNotebook()?.notebook);
    if (!place) return;
    try {
      const file = createNote(place.folder, title, place.notebook, cell && place.notebook ? linkTo(cellsOf(cell.notebook), cell.index) : undefined);
      tree.refresh();
      open(file, true);
    } catch (e) {
      void vscode.window.showErrorMessage(`Could not create the note: ${(e as Error).message}`);
    }
  }

  /** `newTitle` comes from the note panel. Menus pass the selected rows there instead. */
  async function renameNote(node?: Node | string, newTitle?: unknown): Promise<void> {
    const file = target(node);
    if (!file) return;
    const title = typeof newTitle === 'string' ? newTitle.trim() : await askTitle('Rename note', docs.title(docs.open(file)));
    if (title) rename(file, title);
  }

  function rename(file: string, title: string): void {
    try {
      const doc = docs.open(file);
      docs.rename(doc, title);
      render(doc);
      if (doc === editor.current) {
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
    closed(doc);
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
  let linkTimer: NodeJS.Timeout | undefined;
  function linksSoon(): void {
    clearTimeout(linkTimer);
    linkTimer = setTimeout(() => {
      views().forEach((v) => v.renderLinks());
      tree.refresh(); // sorted by cell, and shows its number
    }, 200);
  }

  // Keeps "5m" in the list true.
  const clock = setInterval(() => { if (list.visible) tree.refresh(); }, 60_000);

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
    follower,
    { dispose: () => { clearInterval(clock); clearTimeout(syncTimer); clearTimeout(linkTimer); watchers.forEach((w) => w.dispose()); } },
    vscode.workspace.onDidChangeWorkspaceFolders(() => { watch(); tree.refresh(); }),
    vscode.workspace.onDidRenameFiles((e) => e.files.forEach((f) => notebookMoved(f.oldUri.fsPath, f.newUri.fsPath))),
    list.onDidChangeVisibility((e) => {
      if (!e.visible) return;
      tree.refresh();
      if (editor.current) select(editor.current.path);
    }),
    tree.onDidChangeTreeData(() => marks.refresh()),
    vscode.notebooks.registerNotebookCellStatusBarItemProvider('jupyter-notebook', marks),
    // Keeping the webview alive keeps undo history and the cursor when switching sidebars.
    vscode.window.registerWebviewViewProvider('jupyterNotes.editor', editor, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand('jupyterNotes.newNote', newNote),
    vscode.commands.registerCommand('jupyterNotes.openNote', openAndGo),
    vscode.commands.registerCommand('jupyterNotes.showNote', showNote),
    vscode.commands.registerCommand('jupyterNotes.searchNotes', searchNotes),
    vscode.commands.registerCommand('jupyterNotes.newNoteFromCell', newNoteFromCell),
    vscode.commands.registerCommand('jupyterNotes.moveNote', moveNote),
    vscode.commands.registerCommand('jupyterNotes.openInTab', openInTab),
    vscode.commands.registerCommand('jupyterNotes.goToCell', goToCell),
    vscode.commands.registerCommand('jupyterNotes.followOn', () => setFollowing(true)),
    vscode.commands.registerCommand('jupyterNotes.followOff', () => setFollowing(false)),
    vscode.commands.registerCommand('jupyterNotes.addToNote', addToNote),
    vscode.commands.registerCommand('jupyterNotes.linkNote', linkNote),
    vscode.commands.registerCommand('jupyterNotes.unlinkNote', unlinkNote),
    // Cell numbers shift as the notebook is opened and edited.
    vscode.workspace.onDidOpenNotebookDocument(linksSoon),
    vscode.workspace.onDidCloseNotebookDocument(linksSoon),
    vscode.workspace.onDidChangeNotebookDocument((e) => { if (e.contentChanges.length) linksSoon(); }),
    vscode.commands.registerCommand('jupyterNotes.renameNote', renameNote),
    vscode.commands.registerCommand('jupyterNotes.deleteNote', deleteNote),
  );

  const last = context.workspaceState.get<string>(LAST_NOTE);
  if (last && tree.find(last)) open(last);

  // Used by test/vscode/suite.ts, which cannot answer input boxes and dialogs.
  return { docs, editor, tree, create, rename, remove, link, titleLabel, refLabel, marks, tabs, moveTo };
}

export function deactivate(): void {
  documents?.saveAll();
}

export type TestApi = ReturnType<typeof activate>;

function whereToCreate(notebook: vscode.NotebookDocument | undefined): { folder: string; notebook: string | undefined } | undefined {
  const folders = vscode.workspace.workspaceFolders?.filter((f) => f.uri.scheme === 'file');
  if (!folders?.length) return undefined;
  const uri = notebook?.uri;
  const folder = uri && vscode.workspace.getWorkspaceFolder(uri);
  if (!uri || !folder) return { folder: folders[0].uri.fsPath, notebook: undefined };
  return { folder: folder.uri.fsPath, notebook: path.relative(folder.uri.fsPath, uri.fsPath).split(path.sep).join('/') };
}

function notebookUri(doc: NoteDocument, name: string): vscode.Uri {
  return vscode.Uri.file(path.join(folderOfNote(doc.path), name));
}

function relativeTo(doc: NoteDocument, notebook: vscode.NotebookDocument): string {
  return path.relative(folderOfNote(doc.path), notebook.uri.fsPath).split(path.sep).join('/');
}

/** Loads a notebook without showing it. Undefined if there is no such file, even if a tab still shows the old one. */
async function openNotebook(uri: vscode.Uri): Promise<vscode.NotebookDocument | undefined> {
  if (!existsSync(uri.fsPath)) return undefined;
  try {
    return await vscode.workspace.openNotebookDocument(uri);
  } catch {
    return undefined;
  }
}

function refTo(doc: NoteDocument, notebook: vscode.NotebookDocument, index: number): string {
  const name = relativeTo(doc, notebook);
  return formatRef(name === notebookOf(doc.header) ? undefined : name, linkTo(cellsOf(notebook), index));
}

function titleLabel(doc: NoteDocument): LinkLabel | undefined {
  const link = cellOf(doc.header);
  const name = notebookOf(doc.header);
  if (!link || !name) return undefined;
  const cells = cellsIn(notebookUri(doc, name));
  if (!cells) return { text: 'Go to cell', tip: link.text, broken: false };
  const index = resolveCell(link, cells);
  return index < 0
    ? { text: 'Cell not found', tip: link.text, broken: true }
    : { text: `Cell ${index + 1}`, tip: `Go to: ${link.text}`, broken: false };
}

function refLabel(doc: NoteDocument, ref: CellRef): LinkLabel {
  const name = ref.notebook ?? notebookOf(doc.header);
  const label = displayLabel(ref);
  if (!name) return { text: label, tip: 'This note has no notebook', broken: true };
  const cells = cellsIn(notebookUri(doc, name));
  if (!cells) return { text: label, tip: `Go to this cell in ${name}`, broken: false };
  const index = findRef(ref, cells);
  if (index < 0) return { text: `${label} (not found)`, tip: `This cell is no longer in ${name}`, broken: true };
  const number = `Cell ${index + 1}`;
  return { text: label === number || label === 'Cell' ? number : `${number}: ${label}`, tip: `Go to cell ${index + 1} in ${name}`, broken: false };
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
