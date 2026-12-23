// Reading, naming and listing note files. No VS Code imports, so it can be tested on its own.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseLink, type CellLink } from './cellLink';
import { withoutRefs } from './cellRefs';

export const NOTES_DIR = '.jupyter-notes';

export interface NoteInfo {
  path: string;
  title: string;
  /** Notebook path relative to the workspace folder, or undefined. */
  notebook: string | undefined;
  /** The cell its title is linked to. */
  cell: CellLink | undefined;
  mtime: number;
  /** The note without its header. */
  body: string;
}

export interface NoteContent {
  /** The raw header block including its closing line, or ''. Never shown in the editor. */
  header: string;
  body: string;
}

/** A leading `---` block counts as our header only if it names a notebook. */
export function splitNote(raw: string): NoteContent {
  const m = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(raw);
  if (!m || !/^notebook:/m.test(m[0])) return { header: '', body: raw };
  return { header: m[0], body: raw.slice(m[0].length) };
}

export function notebookOf(header: string): string | undefined {
  const value = /^notebook:[ \t]*(.*?)[ \t]*\r?$/m.exec(header)?.[1];
  return value || undefined;
}

export function cellOf(header: string): CellLink | undefined {
  const value = /^cell:[ \t]*(.*?)[ \t]*\r?$/m.exec(header)?.[1];
  return value ? parseLink(value) : undefined;
}

/** The header with its notebook and cell lines replaced. Any other lines are kept. */
export function withCell(header: string, notebook: string | undefined, cell: CellLink | undefined): string {
  const eol = header.includes('\r\n') ? '\r\n' : '\n';
  const others = header.split(/\r?\n/).filter((l) => l && l !== '---' && !/^(notebook|cell):/.test(l));
  if (!notebook && !others.length) return '';
  const lines = [`notebook: ${notebook ?? ''}`.trimEnd(), ...(cell ? [`cell: ${JSON.stringify(cell)}`] : []), ...others];
  return ['---', ...lines, '---', ''].join(eol);
}

const HEADING = /^(\s*#[ \t]+)(\S.*?)[ \t]*(?=\r?\n|$)/;

/** The title is the note's opening `# Heading`, or its file name when there is none. */
export function titleOf(body: string, file: string): string {
  const heading = HEADING.exec(body)?.[2];
  return heading ? withoutRefs(heading) : path.basename(file, '.md');
}

/** Rewrites the opening heading. A note without one is left alone: its file name is its title. */
export function withTitle(body: string, title: string): string {
  return body.replace(HEADING, (_all, hash: string) => hash + title);
}

export function slugify(title: string): string {
  const slug = title.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-');
  return [...slug].slice(0, 60).join('').replace(/^-+|-+$/g, '') || 'note';
}

/** A free path for `slug` in `dir`: slug.md, slug-2.md, ... `own` may be reused by its own note. */
export function freePath(dir: string, slug: string, own?: string): string {
  for (let i = 1; ; i++) {
    const candidate = path.join(dir, i === 1 ? `${slug}.md` : `${slug}-${i}.md`);
    if (candidate === own || !fs.existsSync(candidate)) return candidate;
  }
}

export function readIfExists(file: string): string | undefined {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}

/** Writes beside the target and renames over it, so a crash cannot leave half a note. */
export function writeAtomic(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  try {
    fs.writeFileSync(temp, content, 'utf8');
    fs.renameSync(temp, file);
  } catch (e) {
    fs.rmSync(temp, { force: true });
    throw e;
  }
}

export function createNote(workspaceDir: string, title: string, notebook: string | undefined, cell?: CellLink): string {
  const file = freePath(path.join(workspaceDir, NOTES_DIR), slugify(title));
  writeAtomic(file, `${withCell('', notebook, cell)}# ${title}\n\n`);
  return file;
}

export function listNotes(workspaceDir: string): NoteInfo[] {
  const dir = path.join(workspaceDir, NOTES_DIR);
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
  const notes: NoteInfo[] = [];
  for (const name of names) {
    if (!name.endsWith('.md') || name.startsWith('.')) continue;
    const file = path.join(dir, name);
    try {
      const { header, body } = splitNote(fs.readFileSync(file, 'utf8'));
      notes.push({ path: file, title: titleOf(body, file), notebook: notebookOf(header), cell: cellOf(header), mtime: fs.statSync(file).mtimeMs, body });
    } catch {
      // Removed since the directory was read, or not a readable file.
    }
  }
  return notes.sort((a, b) => a.title.localeCompare(b.title));
}
