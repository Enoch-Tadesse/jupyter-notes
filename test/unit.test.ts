import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { linkTo, parseLink, resolveCell } from '../src/cellLink';
import { allRefs, appendRef, displayLabel, formatRef, parseRef, pinRefs, retargetRefs } from '../src/cellRefs';
import { renderMarkdown as render, setTask } from '../src/markdown';
import '../media/keys.js';
import { notesAt, readingCell } from '../src/section';
import { NoteDocuments } from '../src/noteDocuments';
import { cellOf, createNote, freePath, listNotes, notebookOf, NOTES_DIR, slugify, splitNote, titleOf, withCell, withTitle } from '../src/noteFiles';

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

const renderMarkdown = (text: string) => render(text, {
  label: (ref) => ({ text: displayLabel(ref), tip: 'tip', broken: false }),
  image: (src) => `resolved/${src}`,
});
const cells = (...list: string[]) => list.map((s) => {
  const [id, source] = s.split('|');
  return { id: id || undefined, source };
});

test('a link follows its cell through inserts, moves and edits', () => {
  const link = linkTo(cells('a|x = 1', 'b|# Setup\ny = 2'), 1);
  assert.deepEqual(link, { id: 'b', text: '# Setup' });
  assert.equal(resolveCell(link, cells('n|new', 'a|x = 1', 'm|', 'b|y = 3')), 3);
});

test('a link to a deleted cell is broken, never a wrong jump', () => {
  const link = linkTo(cells('a|x = 1', 'b|y = 2'), 1);
  assert.equal(resolveCell(link, cells('a|x = 1', 'c|z = 3')), -1);
  assert.equal(resolveCell(link, cells('a|x = 1', 'c|y = 2')), 1, 'cut and pasted back under a new id');
  assert.equal(resolveCell(link, cells('c|y = 2', 'd|y = 2')), -1, 'two candidates');
  assert.equal(resolveCell(linkTo(cells('b|'), 0), cells('c|')), -1, 'empty cells all look alike');
});

test('older notebooks without cell ids match on text', () => {
  const link = linkTo(cells('|a', '|plot()', '|b', '|plot()'), 3);
  assert.deepEqual(link, { nth: 1, text: 'plot()' });
  assert.equal(resolveCell(link, cells('|new', '|a', '|plot()', '|b', '|plot()')), 4);
  assert.equal(resolveCell(link, cells('|a', '|b')), -1);
});

test('the link is stored in the header and leaves other lines alone', () => {
  const cell = { id: 'b', text: 'say "hi": # x' };
  const header = withCell('---\r\nnotebook: a.ipynb\r\ntags: x\r\n---\r\n', 'sub/b.ipynb', cell);
  assert.deepEqual(cellOf(header), cell);
  assert.equal(notebookOf(header), 'sub/b.ipynb');
  assert.match(header, /\r\ntags: x\r\n---\r\n$/);
  assert.equal(splitNote(header + '# T').body, '# T');
  assert.equal(withCell(header, 'a.ipynb', undefined), '---\r\nnotebook: a.ipynb\r\ntags: x\r\n---\r\n');
  assert.equal(withCell('', 'a.ipynb', undefined), '---\nnotebook: a.ipynb\n---\n');
  assert.equal(withCell('---\nnotebook: a.ipynb\n---', 'a.ipynb', undefined), '---\nnotebook: a.ipynb\n---\n');
  assert.equal(parseLink('{broken'), undefined);
});

test('linking keeps the text of the note, and unlinking restores the file', () => {
  const file = createNote(dir, 'A', 'n.ipynb');
  const before = read(file);
  const doc = docs.open(file);
  docs.setCell(doc, 'n.ipynb', { id: 'b', text: 'y' });
  assert.equal(listNotes(dir)[0].cell?.id, 'b');
  assert.equal(doc.text, '# A\n\n');
  docs.setCell(doc, 'n.ipynb', undefined);
  assert.equal(read(file), before);
});

test('preview formats Markdown and math, and never runs HTML from a note', () => {
  const html = renderMarkdown('# T\n\n**b** `c`\n\n- x\n\n```\ncode\n```\n\n$\\sigma^2$\n\n$$x\' = x$$');
  for (const part of ['<h1 data-line="0">T</h1>', '<strong>b</strong>', '<code>c</code>', '<li data-line="4">x</li>', '<code data-line="6">code', 'class="katex"', 'katex-display']) assert.ok(html.includes(part), part);
  const unsafe = renderMarkdown('<img src=x onerror=alert(1)>\n\n[a](javascript:alert(1))');
  assert.ok(!unsafe.includes('<img') && !unsafe.includes('href="javascript'));
  assert.doesNotThrow(() => renderMarkdown('$\\broken{$'));
});

test('references are written and read back, whatever the names contain', () => {
  const round = (notebook: string | undefined, link: { id?: string; nth?: number; text: string }) => {
    const ref = parseRef(formatRef(notebook, link))!;
    assert.equal(ref.notebook, notebook);
    return ref;
  };
  assert.equal(formatRef(undefined, { id: 'a1', text: 'x = 1' }), '[[#a1 x = 1]]');
  assert.deepEqual(round('My notes/a b #2 [x] 100%25.ipynb', { id: 'a1', text: 'x' }).target, { link: { id: 'a1', text: 'x' } });
  assert.deepEqual(round(undefined, { nth: 2, text: '' }).target, { link: { nth: 2, text: '' } });
  assert.deepEqual(parseRef('[[cell:12]]')?.target, { number: 12 });
  assert.deepEqual(parseRef('[[a b.ipynb#cell:3]]'), { notebook: 'a b.ipynb', target: { number: 3 }, label: '' });
  for (const no of ['[[1, 2]]', '[[cell:]]', '[[page]]', '[[a.md#x]]']) assert.equal(parseRef(no), undefined, no);
});

test('a reference to a line with brackets still finds its cell without ids', () => {
  const list = cells('|a', '|m = np.array([[1, 2], [3, 4]])  # ' + 'long '.repeat(30));
  const { target } = parseRef(formatRef(undefined, linkTo(list, 1)))!;
  assert.ok('link' in target);
  assert.equal(resolveCell(target.link, [...cells('|new'), ...list]), 2);
});

test('pinning swaps numbers for lasting references, but not in code', () => {
  const pin = (_r: unknown, n: number) => (n === 12 ? '[[#a1 x]]' : undefined);
  assert.equal(pinRefs('[[cell:12]] `[[cell:12]]` [[cell:9]]\n```\n[[cell:12]]\n```\n[[cell:12]]', pin), '[[#a1 x]] `[[cell:12]]` [[cell:9]]\n```\n[[cell:12]]\n```\n[[#a1 x]]');
});

test('references render as escaped buttons, also in tables, but not in code', () => {
  const html = renderMarkdown('[[#a1 # ---- Paths ----]] `[[#a1 x]]`\n\n|a|\n|-|\n|[[#b2 <b>"y"]]|');
  assert.ok(html.includes('data-ref="[[#a1 # ---- Paths ----]]"') && html.includes('>Paths</button>'), html);
  assert.ok(html.includes('<code>[[#a1 x]]</code>'));
  assert.ok(/<td[^>]*><button/.test(html) && html.includes('&lt;b&gt;&quot;y&quot;</button>') && !html.includes('<b>'));
  assert.equal(renderMarkdown('$[[cell:1]]$').includes('data-ref'), false);
});

test('adding a reference continues a list or starts one', () => {
  assert.equal(appendRef('# T\n\n', 'R'), '# T\n\n- R\n');
  assert.equal(appendRef('# T\n\n- a\n', 'R'), '# T\n\n- a\n- R\n');
  assert.equal(appendRef('', 'R'), '- R\n');
  assert.equal(titleOf('# Noise in [[#a1 step one]]', '/x/a.md'), 'Noise in step one');
});

test('every cell can be reached by scrolling, in order', () => {
  const seen = new Set<number>();
  let before = 0;
  for (let start = 0; start + 5 <= 60; start++) {
    const cell = readingCell(start, start + 5, 60)!;
    assert.ok(cell >= before && cell >= start && cell < start + 5);
    seen.add(before = cell);
  }
  assert.ok(seen.has(0) && seen.has(59));
  assert.equal(seen.size, 56);
  assert.equal(readingCell(0, 5, 5), undefined);
  assert.equal(readingCell(0, 0, 5), undefined);
});

test('a note stays until the next linked cell is reached', () => {
  const notes = [{ path: 'b', index: 27 }, { path: 'a', index: 22 }, { path: 'c', index: 27 }, { path: 'gone', index: -1 }];
  const at = (cell: number) => notesAt(notes, cell).map((n) => n.path);
  assert.deepEqual([at(21), at(22), at(26), at(27), at(50)], [[], ['a'], ['a'], ['b', 'c'], ['b', 'c']]);
});

test('a renamed notebook is followed in the header and the text, not in code', () => {
  const rename = (n: string) => (n === 'a.ipynb' ? 'sub/b #2.ipynb' : undefined);
  assert.equal(
    retargetRefs('[[a.ipynb#c1 x]] [[a.ipynb#cell:3]] [[#c1 x]] [[z.ipynb#c1 x]] `[[a.ipynb#c1 x]]`', rename),
    '[[sub/b %232.ipynb#c1 x]] [[sub/b %232.ipynb#cell:3]] [[#c1 x]] [[z.ipynb#c1 x]] `[[a.ipynb#c1 x]]`',
  );
  const file = createNote(dir, 'A', 'a.ipynb');
  const doc = docs.open(file);
  docs.setCell(doc, 'a.ipynb', { id: 'c1', text: 'x' });
  docs.edit(doc.id, '# A\n[[a.ipynb#c1 x]]');
  assert.equal(docs.renameNotebook(doc, rename), true);
  assert.equal(read(file), '---\nnotebook: sub/b #2.ipynb\ncell: {"id":"c1","text":"x"}\n---\n# A\n[[sub/b %232.ipynb#c1 x]]');
  assert.equal(docs.renameNotebook(doc, rename), false);
});

// In these, | is the cursor and <...> a selection.
type Change = { from: number; to: number; insert: string; start: number; end: number };
const keys = (globalThis as unknown as { noteKeys: Record<'enter' | 'tab' | 'wrap', (...a: unknown[]) => Change | undefined> }).noteKeys;
function press(key: 'enter' | 'tab' | 'wrap', marked: string, ...rest: unknown[]): string {
  const start = marked.search(/[|<]/);
  const value = marked.replace(/[|<>]/g, '');
  const end = marked.includes('<') ? marked.indexOf('>') - 1 : start;
  const c = keys[key](value, start, end, ...rest);
  if (!c) return 'nothing';
  const text = value.slice(0, c.from) + c.insert + value.slice(c.to);
  return c.start === c.end ? `${text.slice(0, c.start)}|${text.slice(c.start)}` : `${text.slice(0, c.start)}<${text.slice(c.start, c.end)}>${text.slice(c.end)}`;
}

test('Enter continues and ends lists, and keeps code indented', () => {
  assert.equal(press('enter', '- a|'), '- a\n- |');
  assert.equal(press('enter', '- a|b'), '- a\n- |b');
  assert.equal(press('enter', '  9. a|\nx'), '  9. a\n  10. |\nx');
  assert.equal(press('enter', '- [x] a|'), '- [x] a\n- [ ] |');
  assert.equal(press('enter', '- a\n- |'), '- a\n|');
  assert.equal(press('enter', 'plain|'), 'nothing');
  assert.equal(press('enter', '|- a'), 'nothing');
  assert.equal(press('enter', '```\ndef f():|'), '```\ndef f():\n    |');
  assert.equal(press('enter', '```\n    x|\n```'), '```\n    x\n    |\n```');
});

test('Tab nests list items and indents, Shift+Tab undoes it', () => {
  assert.equal(press('tab', '- a\n- b|', false), '- a\n  - b|');
  assert.equal(press('tab', '1. a\n2. b|', false), '1. a\n   2. b|');
  assert.equal(press('tab', 'x|y', false), 'x    |y');
  assert.equal(press('tab', '- a\n  - b|', true), '- a\n- b|');
  assert.equal(press('tab', 'x|', true), 'nothing');
  assert.equal(press('tab', '```\n<a\n\nb>\n```', false), '```\n    <a\n\n    b>\n```');
});

test('Ctrl+B and Ctrl+I add and remove their marks', () => {
  assert.equal(press('wrap', 'a <b> c', '**'), 'a **<b>** c');
  assert.equal(press('wrap', 'a **<b>** c', '**'), 'a <b> c');
  assert.equal(press('wrap', 'a **<b>** c', '*'), 'a ***<b>*** c');
  assert.equal(press('wrap', 'a ***<b>*** c', '*'), 'a **<b>** c');
  assert.equal(press('wrap', 'a |', '**'), 'a **|**');
});

test('checkboxes, images and code colors', () => {
  const html = renderMarkdown('- [ ] a **b**\n- [x] c\n- [y] d\n\n![alt](fig%201.png)\n\n```python\ndef f(): return "<b>"\n```\n\n```nope\n<x>\n```');
  assert.match(html, /<li data-line="0" class="task"><input type="checkbox" data-task="0" aria-label="Done">a <strong>/);
  assert.match(html, /data-task="1" aria-label="Done" checked="">c/);
  assert.ok(html.includes('[y] d') && html.includes('src="resolved/fig%201.png"'));
  assert.ok(html.includes('hljs-keyword') && html.includes('&lt;b&gt;') && html.includes('&lt;x&gt;'));
  assert.equal(setTask('- [ ] a [ ] b\n1. [x] c', 0, true), '- [x] a [ ] b\n1. [x] c');
  assert.equal(setTask('- [ ] a\n1. [x] c', 1, false), '- [ ] a\n1. [ ] c');
  assert.equal(setTask('no box', 0, true), 'no box');
});

test('moving a note keeps its links pointing at the same cells', () => {
  const file = createNote(dir, 'A', 'a b.ipynb', { id: 'c1', text: 'x' });
  const doc = docs.open(file);
  docs.edit(doc.id, '[[#c1 x]] [[cell:2]] [[z.ipynb#c3 y]] `[[#c1 x]]`');
  docs.moveTo(doc, 'z.ipynb');
  assert.equal(read(file), '---\nnotebook: z.ipynb\n---\n[[a b.ipynb#c1 x]] [[a b.ipynb#cell:2]] [[z.ipynb#c3 y]] `[[#c1 x]]`');
  assert.deepEqual(allRefs(doc.text).map((r) => r.notebook), ['a b.ipynb', 'a b.ipynb', 'z.ipynb']);
  docs.moveTo(doc, undefined);
  assert.ok(read(file).startsWith('[[a b.ipynb'));
  // Header lines that are not ours survive, and stay out of the text.
  docs.replace(doc, '---\nnotebook: a.ipynb\ntags: t\n---\n', 'x');
  docs.moveTo(doc, undefined);
  assert.equal(read(file), '---\nnotebook:\ntags: t\n---\nx');
  assert.equal(listNotes(dir)[0].notebook, undefined);
  assert.equal(splitNote(read(file)).body, 'x');
});
