import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { NoteDocuments } from '../src/noteDocuments';
import { createNote, freePath, listNotes, notebookOf, NOTES_DIR, slugify, splitNote, titleOf, withTitle } from '../src/noteFiles';

let dir: string;
let log: string[];
let docs: NoteDocuments;
const read = (f: string) => fs.readFileSync(f, 'utf8');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jnotes-'));
  log = [];
  docs = new NoteDocuments({
    saved: () => log.push('saved'),
    saveFailed: () => log.push('failed'),
    reloaded: () => log.push('reloaded'),
    removed: () => log.push('removed'),
    conflict: (_d, copy) => log.push(`conflict ${path.basename(copy)}`),
  }, 20);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test('header is split off only when it names a notebook', () => {
  assert.deepEqual(splitNote('---\nnotebook: a b.ipynb\ntags: x\n---\n# T'), { header: '---\nnotebook: a b.ipynb\ntags: x\n---\n', body: '# T' });
  assert.equal(splitNote('---\ntags: x\n---\n# T').header, '');
  assert.equal(splitNote('---\nJust a rule').header, '');
  assert.equal(notebookOf('---\r\nnotebook: sub/a.ipynb\r\n---\r\n'), 'sub/a.ipynb');
  assert.equal(notebookOf(''), undefined);
});

test('title is the opening heading, else the file name', () => {
  assert.equal(titleOf('# Gaussian noise  \n\ntext', '/x/a.md'), 'Gaussian noise');
  assert.equal(titleOf('intro\n# comment', '/x/my-note.md'), 'my-note');
  assert.equal(titleOf('## Sub', '/x/a.md'), 'a');
  assert.equal(titleOf('', '/x/a.md'), 'a');
});

test('retitling rewrites only the opening heading and takes $ literally', () => {
  assert.equal(withTitle('# Old\n\n# Other', 'Cost $& $1'), '# Cost $& $1\n\n# Other');
  assert.equal(withTitle('no heading', 'New'), 'no heading');
});

test('slugs are safe file names in any script', () => {
  assert.equal(slugify('Seeds & determinism!'), 'seeds-determinism');
  assert.equal(slugify('../../etc/passwd'), 'etc-passwd');
  assert.equal(slugify('ጫጫታ ማስታወሻ'), 'ጫጫታ-ማስታወሻ');
  assert.equal(slugify('???'), 'note');
  assert.ok(slugify('x'.repeat(500)).length <= 60);
});

test('create and list notes, without overwriting a note of the same name', () => {
  const a = createNote(dir, 'Gaussian noise', 'sub/denoising.ipynb');
  const b = createNote(dir, 'Gaussian noise', undefined);
  assert.notEqual(a, b);
  assert.equal(read(a), '---\nnotebook: sub/denoising.ipynb\n---\n# Gaussian noise\n\n');
  fs.writeFileSync(path.join(dir, NOTES_DIR, 'other.txt'), 'x');
  assert.deepEqual(listNotes(dir).map((n) => [n.title, n.notebook]).sort(), [['Gaussian noise', 'sub/denoising.ipynb'], ['Gaussian noise', undefined]].sort());
  assert.equal(freePath(path.dirname(a), 'gaussian-noise', a), a);
  assert.deepEqual(listNotes(path.join(dir, 'missing')), []);
});

test('typing is saved after a pause, with the header kept and no stray files', async () => {
  const file = createNote(dir, 'A', 'n.ipynb');
  const doc = docs.open(file);
  docs.edit(doc.id, '# A\n1');
  docs.edit(doc.id, '# A\n12');
  assert.equal(doc.dirty, true);
  await sleep(80);
  assert.equal(read(file), '---\nnotebook: n.ipynb\n---\n# A\n12');
  assert.deepEqual(log, ['saved']);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['a.md']);
});

test('saveAll writes at once, as on shutdown', () => {
  const file = createNote(dir, 'A', undefined);
  docs.edit(docs.open(file).id, 'last words');
  docs.saveAll();
  assert.equal(read(file), 'last words');
});

test('Windows line ends survive an edit', () => {
  const file = path.join(dir, 'a.md');
  fs.writeFileSync(file, '---\r\nnotebook: n.ipynb\r\n---\r\n# A\r\nx\r\n');
  const doc = docs.open(file);
  assert.equal(doc.text, '# A\nx\n');
  docs.edit(doc.id, '# A\nxy\n');
  docs.save(doc);
  assert.equal(read(file), '---\r\nnotebook: n.ipynb\r\n---\r\n# A\r\nxy\r\n');
});

test('outside changes load when the note is clean', () => {
  const file = createNote(dir, 'A', undefined);
  const doc = docs.open(file);
  docs.syncFromDisk();
  assert.deepEqual(log, []);
  fs.writeFileSync(file, '# B');
  docs.syncFromDisk();
  assert.equal(doc.text, '# B');
  fs.rmSync(file);
  docs.syncFromDisk();
  assert.deepEqual(log, ['reloaded', 'removed']);
});

test('when both sides changed, neither version is lost', () => {
  const file = createNote(dir, 'A', undefined);
  const doc = docs.open(file);
  docs.edit(doc.id, 'mine');
  fs.writeFileSync(file, 'theirs');
  docs.syncFromDisk();
  docs.save(doc);
  assert.equal(read(file), 'mine');
  assert.equal(read(path.join(path.dirname(file), 'a-other-version.md')), 'theirs');
  assert.deepEqual(log, ['conflict a-other-version.md', 'saved']);
});

test('a failed save keeps the text and succeeds later', () => {
  const file = createNote(dir, 'A', undefined);
  const doc = docs.open(file);
  docs.edit(doc.id, 'keep me');
  const notes = path.dirname(file);
  fs.renameSync(notes, `${notes}-away`);
  fs.writeFileSync(notes, 'in the way');
  assert.equal(docs.save(doc), false);
  assert.equal(doc.dirty, true);
  fs.rmSync(notes);
  fs.renameSync(`${notes}-away`, notes);
  assert.equal(docs.save(doc), true);
  assert.equal(read(file), 'keep me');
});

test('rename changes heading and file, keeps the id and pending text', () => {
  const file = createNote(dir, 'Old', 'n.ipynb');
  createNote(dir, 'New', undefined);
  const doc = docs.open(file);
  docs.edit(doc.id, '# Old\nbody');
  docs.rename(doc, 'New');
  assert.equal(path.basename(doc.path), 'new-2.md');
  assert.equal(read(doc.path), '---\nnotebook: n.ipynb\n---\n# New\nbody');
  assert.equal(fs.existsSync(file), false);
  docs.edit(doc.id, '# New\nmore');
  docs.save(doc);
  assert.equal(fs.existsSync(file), false);
});

test('edits to a closed note are ignored, so a deleted note stays deleted', async () => {
  const file = createNote(dir, 'A', undefined);
  const doc = docs.open(file);
  docs.edit(doc.id, 'x');
  docs.close(doc);
  fs.rmSync(file);
  docs.edit(doc.id, 'y');
  await sleep(60);
  assert.equal(fs.existsSync(file), false);
});
