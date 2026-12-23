// The notes that have been opened, their unsaved text, and autosave. No VS Code imports.
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { CellLink } from './cellLink';
import { qualifyRefs, retargetRefs } from './cellRefs';
import { cellOf, freePath, notebookOf, readIfExists, slugify, splitNote, titleOf, withCell, withTitle, writeAtomic } from './noteFiles';

export interface NoteDocument {
  /** Stays the same when the note is renamed. */
  readonly id: number;
  path: string;
  header: string;
  /** What the editor shows: the note without its header, with \n line ends. */
  text: string;
  eol: '\n' | '\r\n';
  /** The file's content as last read or written, to notice changes made elsewhere. */
  onDisk: string;
  dirty: boolean;
}

export interface DocumentEvents {
  saved(doc: NoteDocument): void;
  saveFailed(doc: NoteDocument, error: Error): void;
  /** The file changed outside the editor and the document now holds the new text. */
  reloaded(doc: NoteDocument): void;
  removed(doc: NoteDocument): void;
  /** Both sides changed. The version that was on disk is kept in `copy`. */
  conflict(doc: NoteDocument, copy: string): void;
}

export class NoteDocuments {
  private readonly docs = new Map<number, NoteDocument>();
  private readonly timers = new Map<number, NodeJS.Timeout>();
  private nextId = 1;

  constructor(private readonly events: DocumentEvents, private readonly delay = 300) {}

  open(file: string): NoteDocument {
    for (const doc of this.docs.values()) if (doc.path === file) return doc;
    const doc: NoteDocument = { id: this.nextId++, path: file, header: '', text: '', eol: '\n', onDisk: '', dirty: false };
    this.load(doc, fs.readFileSync(file, 'utf8'));
    this.docs.set(doc.id, doc);
    return doc;
  }

  edit(id: number, text: string): void {
    const doc = this.docs.get(id);
    if (!doc || doc.text === text) return;
    doc.text = text;
    doc.dirty = true;
    clearTimeout(this.timers.get(id));
    this.timers.set(id, setTimeout(() => this.save(doc), this.delay));
  }

  /** Saves now if there is anything to save. Returns false if the text could not be written. */
  save(doc: NoteDocument): boolean {
    clearTimeout(this.timers.get(doc.id));
    this.timers.delete(doc.id);
    if (!doc.dirty) return true;
    const content = doc.header + (doc.eol === '\n' ? doc.text : doc.text.replace(/\n/g, doc.eol));
    try {
      const current = readIfExists(doc.path);
      if (current !== undefined && current !== doc.onDisk && current !== content) {
        const copy = freePath(path.dirname(doc.path), `${path.basename(doc.path, '.md')}-other-version`);
        writeAtomic(copy, current);
        this.events.conflict(doc, copy);
      }
      writeAtomic(doc.path, content);
    } catch (e) {
      this.events.saveFailed(doc, e as Error);
      return false;
    }
    doc.onDisk = content;
    doc.dirty = false;
    this.events.saved(doc);
    return true;
  }

  saveAll(): void {
    for (const doc of this.docs.values()) this.save(doc);
  }

  /** Picks up edits, deletions and checkouts made outside the editor. */
  syncFromDisk(): void {
    for (const doc of [...this.docs.values()]) {
      if (doc.dirty) continue; // save() deals with it
      const current = readIfExists(doc.path);
      if (current === undefined) {
        this.close(doc);
        this.events.removed(doc);
      } else if (current !== doc.onDisk) {
        this.load(doc, current);
        this.events.reloaded(doc);
      }
    }
  }

  rename(doc: NoteDocument, title: string): void {
    this.edit(doc.id, withTitle(doc.text, title));
    if (!this.save(doc)) throw new Error('The note could not be saved.');
    const target = freePath(path.dirname(doc.path), slugify(title), doc.path);
    if (target !== doc.path) {
      fs.renameSync(doc.path, target);
      doc.path = target;
    }
  }

  /** Links the note to a cell of a notebook, or removes the link. */
  setCell(doc: NoteDocument, notebook: string, cell: CellLink | undefined): boolean {
    doc.header = withCell(doc.header, notebook, cell);
    doc.dirty = true;
    return this.save(doc);
  }

  /** Files the note under another notebook, or none. Its links go on pointing to the cells they did. */
  moveTo(doc: NoteDocument, notebook: string | undefined): boolean {
    const old = notebookOf(doc.header);
    return this.replace(doc, withCell(doc.header, notebook, undefined), old ? qualifyRefs(doc.text, old) : doc.text);
  }

  replace(doc: NoteDocument, header: string, text: string): boolean {
    doc.header = header;
    doc.text = text;
    doc.dirty = true;
    return this.save(doc);
  }

  /** Follows a renamed notebook, in the header and in the text. True if the note mentioned it. */
  renameNotebook(doc: NoteDocument, rename: (notebook: string) => string | undefined): boolean {
    const own = notebookOf(doc.header);
    const renamed = own && rename(own);
    const text = retargetRefs(doc.text, rename);
    if (!renamed && text === doc.text) return false;
    if (renamed) doc.header = withCell(doc.header, renamed, cellOf(doc.header));
    doc.text = text;
    doc.dirty = true;
    this.save(doc);
    return true;
  }

  /** Forgets a document. Unsaved text is dropped, so save first if it matters. */
  close(doc: NoteDocument): void {
    clearTimeout(this.timers.get(doc.id));
    this.timers.delete(doc.id);
    this.docs.delete(doc.id);
  }

  title(doc: NoteDocument): string {
    return titleOf(doc.text, doc.path);
  }

  private load(doc: NoteDocument, raw: string): void {
    const { header, body } = splitNote(raw);
    doc.onDisk = raw;
    doc.header = header;
    doc.eol = body.includes('\r\n') ? '\r\n' : '\n';
    doc.text = body.replace(/\r\n/g, '\n');
    doc.dirty = false;
  }
}
