import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { renderMarkdown } from './markdown';
import type { NoteDocument, NoteDocuments } from './noteDocuments';

/** What the bar above the note says about its linked cell. */
export interface LinkLabel { text: string; tip: string; broken: boolean }

type FromWebview = { type: 'ready' | 'new' | 'link' | 'unlink' | 'go' } | { type: 'preview'; id: number } | { type: 'edit'; id: number; text: string };

/** The panel under the list that shows one note. */
export class NoteEditor implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined;
  private doc: NoteDocument | undefined;
  private wantsFocus = false;

  constructor(private readonly media: vscode.Uri, private readonly documents: NoteDocuments, private readonly linkLabel: (doc: NoteDocument) => LinkLabel | undefined) {}

  get current(): NoteDocument | undefined {
    return this.doc;
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [this.media, this.katex] };
    view.webview.onDidReceiveMessage((m: FromWebview) => this.receive(m));
    view.onDidChangeVisibility(() => this.documents.saveAll());
    view.onDidDispose(() => {
      this.documents.saveAll();
      this.view = undefined;
    });
    view.webview.html = this.html(view.webview);
  }

  show(doc: NoteDocument | undefined, focus = false): void {
    if (this.doc && this.doc !== doc) this.documents.save(this.doc);
    this.doc = doc;
    this.wantsFocus = focus;
    if (focus) void vscode.commands.executeCommand('jupyterNotes.editor.focus');
    this.render();
  }

  /** Sends the current note to the webview again, after a rename or an outside change. */
  render(): void {
    if (!this.view) return;
    const { doc } = this;
    this.view.title = doc ? this.documents.title(doc) : 'Note';
    void this.view.webview.postMessage({
      type: 'show',
      note: doc && {
        id: doc.id,
        text: doc.text,
        html: renderMarkdown(doc.text),
        file: vscode.workspace.asRelativePath(doc.path),
        link: this.linkLabel(doc),
      },
      focus: this.wantsFocus,
    });
    this.wantsFocus = false;
  }

  /** Updates only the link, so typing is not disturbed when the notebook changes. */
  renderLink(): void {
    if (this.doc) void this.view?.webview.postMessage({ type: 'link', id: this.doc.id, link: this.linkLabel(this.doc) });
  }

  saved(doc: NoteDocument): void {
    if (doc !== this.doc || !this.view) return;
    this.view.title = this.documents.title(doc);
    void this.view.webview.postMessage({ type: 'status', id: doc.id, text: 'Saved' });
  }

  saveFailed(doc: NoteDocument): void {
    if (doc === this.doc) void this.view?.webview.postMessage({ type: 'status', id: doc.id, text: 'Not saved', error: true });
  }

  receive(m: FromWebview): void {
    if (m.type === 'ready') this.render();
    else if (m.type === 'new') void vscode.commands.executeCommand('jupyterNotes.newNote');
    else if (m.type === 'edit') this.documents.edit(m.id, m.text);
    else if (m.type === 'preview') {
      if (this.doc?.id === m.id) void this.view?.webview.postMessage({ type: 'html', id: m.id, html: renderMarkdown(this.doc.text) });
    } else if (this.doc) {
      const command = { link: 'jupyterNotes.linkNote', unlink: 'jupyterNotes.unlinkNote', go: 'jupyterNotes.goToCell' }[m.type];
      void vscode.commands.executeCommand(command, this.doc.path);
    }
  }

  private get katex(): vscode.Uri {
    return vscode.Uri.joinPath(this.media, '..', 'dist', 'katex');
  }

  private html(webview: vscode.Webview): string {
    const uri = (file: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.media, file)).toString();
    const katexCss = webview.asWebviewUri(vscode.Uri.joinPath(this.katex, 'katex.min.css')).toString();
    // KaTeX places symbols with inline styles, which is why those are allowed.
    const nonce = randomBytes(16).toString('hex');
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; font-src ${webview.cspSource}; script-src 'nonce-${nonce}'">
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
<div id="modes"><button type="button" id="to-preview">Preview</button><button type="button" id="to-edit">Edit</button></div>
</div>
<article id="preview" tabindex="0" aria-label="Note preview"></article>
<textarea id="text" aria-label="Note text in Markdown" spellcheck="false"></textarea>
<footer><span id="file"></span><span id="status" role="status"></span></footer>
</div>
<script nonce="${nonce}" src="${uri('editor.js')}"></script>
</body>
</html>`;
  }
}
