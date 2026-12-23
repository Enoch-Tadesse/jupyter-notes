// @ts-check
// What Tab, Enter, Ctrl+B and Ctrl+I do in the note editor. Works on plain text, so it can be tested alone.
(() => {
  const ITEM = /^(\s*)([-*+]|(\d+)([.)]))(\s+)(\[[ xX]\]\s+)?/;

  /**
   * @typedef {{ from: number, to: number, insert: string, start: number, end: number }} Change
   * Replaces from..to by `insert`, then selects start..end.
   */

  const inFence = (/** @type {string} */ before) => (before.match(/^ *```/gm)?.length ?? 0) % 2 === 1;

  /** Continues a list, ends it on an empty item, and keeps the indentation of code.
   * @returns {Change | undefined} */
  function enter(/** @type {string} */ value, /** @type {number} */ start, /** @type {number} */ end) {
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const line = value.slice(lineStart, start);
    const put = (/** @type {string} */ insert) => ({ from: start, to: end, insert, start: start + insert.length, end: start + insert.length });
    if (inFence(value.slice(0, start))) {
      const indent = /^\s*/.exec(line)?.[0] ?? '';
      const deeper = /:\s*$/.test(line) ? '    ' : '';
      return indent || deeper ? put(`\n${indent}${deeper}`) : undefined;
    }
    const m = ITEM.exec(line);
    if (!m) return undefined;
    const lineEnd = value.indexOf('\n', start) < 0 ? value.length : value.indexOf('\n', start);
    if (start === end && line.length === m[0].length && start === lineEnd) return { from: lineStart, to: start, insert: '', start: lineStart, end: lineStart };
    const marker = m[3] ? `${Number(m[3]) + 1}${m[4]}` : m[2];
    return put(`\n${m[1]}${marker}${m[5]}${m[6] ? '[ ] ' : ''}`);
  }

  /** Indents or outdents. A list item moves by the width of its marker, which is what nests it.
   * @returns {Change | undefined} */
  function tab(/** @type {string} */ value, /** @type {number} */ start, /** @type {number} */ end, /** @type {boolean} */ back) {
    const from = value.lastIndexOf('\n', start - 1) + 1;
    const to = value.indexOf('\n', end) < 0 ? value.length : value.indexOf('\n', end);
    const block = value.slice(from, to);
    const item = inFence(value.slice(0, start)) ? null : ITEM.exec(block);
    if (!back && start === end && !item) return { from: start, to: end, insert: '    ', start: start + 4, end: start + 4 };
    const width = item ? item[2].length + 1 : 4;
    const lines = block.split('\n');
    const moved = lines.map((l) => (back ? l.replace(new RegExp(`^ {1,${width}}`), '') : l.trim() ? ' '.repeat(width) + l : l));
    const insert = moved.join('\n');
    if (insert === block) return undefined;
    const first = moved[0].length - lines[0].length;
    return { from, to, insert, start: Math.max(from, start + first), end: Math.max(from, end + insert.length - block.length) };
  }

  /** Puts `mark` around the selection, or takes it away.
   * @returns {Change} */
  function wrap(/** @type {string} */ value, /** @type {number} */ start, /** @type {number} */ end, /** @type {string} */ mark) {
    const n = mark.length;
    const stars = /\**$/.exec(value.slice(0, start))?.[0].length ?? 0;
    const wrapped = value.slice(end).startsWith(mark) && (n === 2 ? stars >= 2 : stars % 2 === 1);
    const text = value.slice(start, end);
    return wrapped
      ? { from: start - n, to: end + n, insert: text, start: start - n, end: end - n }
      : { from: start, to: end, insert: mark + text + mark, start: start + n, end: end + n };
  }

  Object.assign(globalThis, { noteKeys: { enter, tab, wrap } });
})();
