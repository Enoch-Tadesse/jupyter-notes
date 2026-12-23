import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { NoteDocument, NoteDocuments } from './noteDocuments';

type FromWebview = { type: 'ready' } | { type: 'new' } | { type: 'edit'; id: number; text: string };

/** The panel under the list that shows one note. */
export class NoteEditor implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined;
  private doc: NoteDocument | undefined;
  private wantsFocus = false;

  constructor(private readonly media: vscode.Uri, private readonly documents: NoteDocuments) {}

  get current(): NoteDocument | undefined {
    return this.doc;
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [this.media] };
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
      note: doc && { id: doc.id, text: doc.text, file: vscode.workspace.asRelativePath(doc.path) },
      focus: this.wantsFocus,
    });
    this.wantsFocus = false;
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
  }

  private html(webview: vscode.Webview): string {
    const uri = (file: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.media, file)).toString();
    const nonce = randomBytes(16).toString('hex');
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'">
<link rel="stylesheet" href="${uri('editor.css')}">
</head>
<body>
<div id="empty" hidden><p>Pick a note from the list, or start a new one.</p><button type="button" id="new">New Note</button></div>
<div id="editor" hidden>
<textarea id="text" aria-label="Note text in Markdown" spellcheck="false"></textarea>
<footer><span id="file"></span><span id="status" role="status"></span></footer>
</div>
<script nonce="${nonce}" src="${uri('editor.js')}"></script>
</body>
</html>`;
  }
}
