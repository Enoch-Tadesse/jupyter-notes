import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { CellRef } from './cellRefs';
import { folderOfNote } from './locate';
import { renderMarkdown, setTask, type LinkLabel } from './markdown';
import type { NoteDocument, NoteDocuments } from './noteDocuments';

export interface CellHooks {
  /** What the bar above the note says about the cell its title is linked to. */
  titleLabel(doc: NoteDocument): LinkLabel | undefined;
  refLabel(doc: NoteDocument, ref: CellRef): LinkLabel;
  /** Turns cell numbers typed by hand into lasting references. True if the text changed. */
  pin(doc: NoteDocument): Promise<boolean>;
  goToRef(doc: NoteDocument, raw: string): void;
  /** Asks for a cell and returns a reference to it. */
  pickRef(doc: NoteDocument): Promise<string | undefined>;
  /** The panel was shown, or went from editing back to the preview. */
  ready(): void;
}

type FromWebview = { type: 'ready' | 'new' | 'link' | 'unlink' | 'go' } | { type: 'preview' | 'pick'; id: number } | { type: 'ref'; id: number; ref: string } | { type: 'mode'; editing: boolean } | { type: 'rename'; id: number; title: string } | { type: 'check'; id: number; line: number; done: boolean } | { type: 'edit'; id: number; text: string };

/** The part of VS Code that a note is shown in: the sidebar, or a tab. */
interface Surface {
  webview: vscode.Webview;
  visible: boolean;
  title?: string;
}

/** Shows one note, formatted or for editing. */
export class NoteView {
  protected view: Surface | undefined;
  /** The text the webview has, to notice edits made in another view of the same note. */
  private shown = '';
  private doc: NoteDocument | undefined;
  private wantsFocus = false;
  private editing = false;

  constructor(
    protected readonly media: vscode.Uri,
    protected readonly documents: NoteDocuments,
    protected readonly hooks: CellHooks,
    private readonly takeFocus: () => Thenable<unknown> | void,
  ) {}

  get current(): NoteDocument | undefined {
    return this.doc;
  }

  /** True when the panel is on screen and showing a preview, so another note can take its place. */
  get canSwitch(): boolean {
    return !!this.view?.visible && !this.editing;
  }

  get isEditing(): boolean {
    return this.editing;
  }

  attach(view: Surface): void {
    this.view = view;
    const folders = vscode.workspace.workspaceFolders?.map((f) => f.uri) ?? []; // for images
    view.webview.options = { enableScripts: true, localResourceRoots: [this.media, this.katex, ...folders] };
    view.webview.onDidReceiveMessage((m: FromWebview) => this.receive(m));
    view.webview.html = this.page(view.webview);
  }

  detach(): void {
    this.documents.saveAll();
    this.view = undefined;
    this.editing = false;
  }

  onVisibility(): void {
    this.documents.saveAll();
    if (this.view?.visible) this.hooks.ready();
  }

  show(doc: NoteDocument | undefined, focus = false): void {
    if (this.doc && this.doc !== doc) this.documents.save(this.doc);
    this.doc = doc;
    this.wantsFocus = focus;
    if (focus) void this.takeFocus();
    this.render();
    if (doc && !focus) void this.hooks.pin(doc).then((changed) => { if (changed && doc === this.doc) this.render(); });
  }

  /** Sends the current note to the webview again, after a rename or an outside change. */
  render(mode?: 'preview'): void {
    if (!this.view) return;
    const { doc } = this;
    this.shown = doc?.text ?? '';
    this.view.title = doc ? this.documents.title(doc) : 'Note';
    void this.view.webview.postMessage({
      type: 'show',
      note: doc && {
        id: doc.id,
        text: doc.text,
        title: this.documents.title(doc),
        html: this.html(doc),
        file: vscode.workspace.asRelativePath(doc.path),
        link: this.hooks.titleLabel(doc),
      },
      focus: this.wantsFocus,
      mode,
    });
    this.wantsFocus = false;
  }

  /** Updates only the links, so typing is not disturbed when the notebook changes. */
  renderLinks(): void {
    const { doc } = this;
    if (doc) void this.view?.webview.postMessage({ type: 'links', id: doc.id, link: this.hooks.titleLabel(doc), html: this.html(doc) });
  }

  /** Scrolls to a line of the note. */
  find(line: number): void {
    void this.view?.webview.postMessage({ type: 'find', id: this.doc?.id, line });
  }

  saved(doc: NoteDocument): void {
    if (doc !== this.doc || !this.view) return;
    if (doc.text !== this.shown) return this.render();
    this.view.title = this.documents.title(doc);
    void this.view.webview.postMessage({ type: 'status', id: doc.id, text: 'Saved' });
  }

  saveFailed(doc: NoteDocument): void {
    if (doc === this.doc) void this.view?.webview.postMessage({ type: 'status', id: doc.id, text: 'Not saved', error: true });
  }

  receive(m: FromWebview): void {
    const { doc } = this;
    if (m.type === 'ready') this.render();
    else if (m.type === 'new') void vscode.commands.executeCommand('jupyterNotes.newNote');
    else if (m.type === 'mode') {
      this.editing = m.editing;
      if (!m.editing) this.hooks.ready();
    } else if (m.type === 'edit') {
      if (m.id === doc?.id) this.shown = m.text;
      this.documents.edit(m.id, m.text);
    }
    else if (!doc || ('id' in m && m.id !== doc.id)) return;
    else if (m.type === 'preview') void this.hooks.pin(doc).then(() => { if (doc === this.doc) this.render('preview'); });
    else if (m.type === 'check') {
      this.documents.edit(doc.id, setTask(doc.text, m.line, m.done));
      this.documents.save(doc);
    } else if (m.type === 'ref') this.hooks.goToRef(doc, m.ref);
    else if (m.type === 'rename') void vscode.commands.executeCommand('jupyterNotes.renameNote', doc.path, m.title);
    else if (m.type === 'pick') void this.pick(doc);
    else {
      const command = { link: 'jupyterNotes.linkNote', unlink: 'jupyterNotes.unlinkNote', go: 'jupyterNotes.goToCell' }[m.type];
      void vscode.commands.executeCommand(command, doc.path);
    }
  }

  private async pick(doc: NoteDocument): Promise<void> {
    const ref = await this.hooks.pickRef(doc);
    if (doc !== this.doc) return;
    await this.takeFocus();
    void this.view?.webview.postMessage({ type: 'insert', id: doc.id, text: ref });
  }

  private get katex(): vscode.Uri {
    return vscode.Uri.joinPath(this.media, '..', 'dist', 'katex');
  }

  private html(doc: NoteDocument): string {
    return renderMarkdown(doc.text, {
      label: (ref) => this.hooks.refLabel(doc, ref),
      image: (src) => this.image(doc, src),
    });
  }

  /** Image paths are relative to the note, or to the project folder. */
  private image(doc: NoteDocument, src: string): string {
    if (!this.view || /^[a-z][\w+.-]+:/i.test(src)) return src;
    let name = src;
    try {
      name = decodeURIComponent(src);
    } catch {
      // A stray % in a file name.
    }
    const file = [path.dirname(doc.path), folderOfNote(doc.path)].map((d) => path.join(d, name)).find((f) => fs.existsSync(f));
    return file ? this.view.webview.asWebviewUri(vscode.Uri.file(file)).toString() : src;
  }

  private page(webview: vscode.Webview): string {
    const uri = (file: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.media, file)).toString();
    const katexCss = webview.asWebviewUri(vscode.Uri.joinPath(this.katex, 'katex.min.css')).toString();
    // KaTeX places symbols with inline styles, which is why those are allowed.
    const nonce = randomBytes(16).toString('hex');
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; font-src ${webview.cspSource}; img-src ${webview.cspSource} https: data:; script-src 'nonce-${nonce}'">
<link rel="stylesheet" href="${katexCss}">
<link rel="stylesheet" href="${uri('editor.css')}">
</head>
<body>
<div id="empty" hidden><p>Pick a note from the list, or start a new one.</p><button type="button" id="new">New Note</button></div>
<div id="editor" hidden>
<div id="bar">
<button type="button" id="link">Link to cell</button>
<button type="button" id="go" hidden></button>
<button type="button" id="unlink" aria-label="Remove cell link" title="Remove cell link" hidden>×</button>
<button type="button" id="insert" aria-label="Insert a link to a cell" title="Insert a link to a cell, or type [[" hidden>[[ ]]</button>
<div id="modes"><button type="button" id="to-preview" title="Preview (Esc)">Preview</button><button type="button" id="to-edit" title="Edit (Ctrl+Enter, or double-click the text)">Edit</button></div>
</div>
<article id="preview" tabindex="0" aria-label="Note preview"></article>
<textarea id="text" aria-label="Note text in Markdown" spellcheck="false"></textarea>
<footer><span id="file"></span><span id="status" role="status"></span></footer>
</div>
<script nonce="${nonce}" src="${uri('keys.js')}"></script>
<script nonce="${nonce}" src="${uri('editor.js')}"></script>
</body>
</html>`;
  }
}

/** The panel under the list. */
export class NoteEditor extends NoteView implements vscode.WebviewViewProvider {
  constructor(media: vscode.Uri, documents: NoteDocuments, hooks: CellHooks) {
    super(media, documents, hooks, () => vscode.commands.executeCommand('jupyterNotes.editor.focus'));
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.attach(view);
    view.onDidChangeVisibility(() => this.onVisibility());
    view.onDidDispose(() => this.detach());
  }
}

/** Notes opened in tabs. Each tab keeps its note, whatever the sidebar shows. */
export class NoteTabs {
  private readonly tabs = new Map<NoteDocument, { panel: vscode.WebviewPanel; view: NoteView }>();

  constructor(private readonly media: vscode.Uri, private readonly documents: NoteDocuments, private readonly hooks: CellHooks) {}

  get views(): NoteView[] {
    return [...this.tabs.values()].map((t) => t.view);
  }

  open(doc: NoteDocument): void {
    const known = this.tabs.get(doc);
    if (known) return known.panel.reveal();
    const panel = vscode.window.createWebviewPanel('jupyterNotes.tab', this.documents.title(doc), vscode.ViewColumn.Beside, {
      enableFindWidget: true,
      retainContextWhenHidden: true,
    });
    const view = new NoteView(this.media, this.documents, this.hooks, () => panel.reveal());
    this.tabs.set(doc, { panel, view });
    panel.onDidChangeViewState(() => view.onVisibility());
    panel.onDidDispose(() => {
      this.tabs.delete(doc);
      view.detach();
    });
    view.attach(panel);
    view.show(doc);
  }

  close(doc: NoteDocument): void {
    this.tabs.get(doc)?.panel.dispose();
  }
}
