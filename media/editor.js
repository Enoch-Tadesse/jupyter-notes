// @ts-check
(() => {
  // @ts-ignore: provided by VS Code
  const vscode = acquireVsCodeApi();
  const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const text = /** @type {HTMLTextAreaElement} */ ($('text'));
  const preview = $('preview');
  /** @type {number | undefined} */
  let id;
  let editing = false;
  let lastHtml = '';
  let title = '';
  /** @type {{ text: string, tip: string, broken: boolean } | undefined} */
  let link;

  function status(/** @type {string} */ message, error = false) {
    $('status').textContent = message;
    $('status').classList.toggle('error', error);
  }

  function setMode(/** @type {boolean} */ edit) {
    if (edit !== editing) vscode.postMessage({ type: 'mode', editing: edit });
    editing = edit;
    text.hidden = !edit;
    preview.hidden = edit;
    $('insert').hidden = !edit;
    $('to-edit').setAttribute('aria-pressed', String(edit));
    $('to-preview').setAttribute('aria-pressed', String(!edit));
  }

  function setHtml(/** @type {string} */ html) {
    if (html === lastHtml) return; // keeps the scroll position and any selected text
    lastHtml = html;
    preview.innerHTML = html; // made by markdown-it with raw HTML turned off
    linkTitle();
  }

  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let goTimer;

  /** Makes the note's opening heading clickable while the note is linked to a cell. */
  function linkTitle() {
    const heading = preview.firstElementChild;
    if (heading?.tagName !== 'H1' || heading.querySelector('.ref')) return;
    const old = heading.querySelector(':scope > button');
    if (link && !old) {
      const button = document.createElement('button');
      button.type = 'button';
      button.append(...heading.childNodes);
      button.addEventListener('click', (e) => {
        clearTimeout(goTimer);
        // Wait to see whether this is the first half of a double-click, which renames.
        if (e.detail < 2) goTimer = setTimeout(() => vscode.postMessage({ type: 'go' }), e.detail ? 250 : 0);
      });
      heading.append(button);
    } else if (!link && old) {
      old.replaceWith(...old.childNodes);
    }
    const button = heading.querySelector(':scope > button');
    if (button && link) button.setAttribute('title', `${link.tip}. Double-click to rename.`);
  }

  function setLink(/** @type {typeof link} */ next) {
    link = next;
    $('link').hidden = !!link;
    $('go').hidden = !link;
    $('unlink').hidden = !link;
    $('go').textContent = link ? link.text : '';
    $('go').title = link ? link.tip : '';
    $('go').classList.toggle('error', !!link?.broken);
    linkTitle();
  }

  function show(/** @type {{ id: number, text: string, title: string, html: string, file: string, link: typeof link } | undefined} */ note, /** @type {boolean} */ focus, /** @type {string | undefined} */ mode) {
    $('empty').hidden = !!note;
    $('editor').hidden = !note;
    const same = note?.id === id;
    id = note?.id;
    if (!note) return;
    title = note.title;
    $('file').textContent = note.file;
    $('file').title = note.file;
    status('Saved');
    // Setting the value clears undo history, so leave it alone when nothing changed.
    if (!same || text.value !== note.text) {
      const at = same ? text.selectionStart : note.text.length;
      const scroll = same ? text.scrollTop : 0;
      text.value = note.text;
      text.setSelectionRange(at, at);
      text.scrollTop = scroll;
    }
    setHtml(note.html);
    setLink(note.link);
    if (!same) preview.scrollTop = 0;
    // Notes open formatted. A new note opens ready for typing.
    const back = same && mode && editing;
    if (focus || !same || mode) setMode(focus);
    if (back) {
      showLine(lineAt(text.selectionStart));
      preview.focus({ preventScroll: true }); // so that Ctrl+Enter goes back to editing
    }
    if (focus) text.focus();
  }

  text.addEventListener('input', (e) => {
    status('Saving…');
    vscode.postMessage({ type: 'edit', id, text: text.value });
    const before = text.value.slice(0, text.selectionStart);
    if (/** @type {InputEvent} */ (e).data === '[' && before.endsWith('[[') && !inCode(before)) vscode.postMessage({ type: 'pick', id });
  });
  /** So that typing np.array([[ in a code block does not ask for a cell. */
  function inCode(/** @type {string} */ before) {
    const fences = before.match(/^ *```/gm)?.length ?? 0;
    const ticks = before.slice(before.lastIndexOf('\n') + 1).match(/`/g)?.length ?? 0;
    return fences % 2 === 1 || ticks % 2 === 1;
  }

  function apply(/** @type {{ from: number, to: number, insert: string, start: number, end: number }} */ change) {
    text.setSelectionRange(change.from, change.to);
    // Unlike setting the value, this can be undone, and it fires the input event that saves.
    document.execCommand(change.insert ? 'insertText' : 'delete', false, change.insert);
    text.setSelectionRange(change.start, change.end);
  }

  text.addEventListener('keydown', (e) => {
    if (e.isComposing || e.altKey) return;
    // @ts-ignore: from keys.js
    const keys = globalThis.noteKeys;
    const { value, selectionStart: from, selectionEnd: to } = text;
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    let change;
    if (key === 'tab' && !ctrl) change = keys.tab(value, from, to, e.shiftKey);
    else if (key === 'enter' && !ctrl && !e.shiftKey) change = keys.enter(value, from, to);
    else if (ctrl && !e.shiftKey && (key === 'b' || key === 'i')) change = keys.wrap(value, from, to, key === 'b' ? '**' : '*');
    if (!change && key !== 'tab') return;
    e.preventDefault();
    e.stopPropagation(); // Ctrl+B would also hide the sidebar
    if (change) apply(change);
  });

  preview.addEventListener('change', (e) => {
    const box = /** @type {HTMLInputElement} */ (e.target);
    if (box.dataset.task) vscode.postMessage({ type: 'check', id, line: Number(box.dataset.task), done: box.checked });
  });

  /** Goes to a line found by searching the notes. */
  function find(/** @type {number} */ line) {
    if (editing) return editAt(text.value.split('\n').slice(0, line + 1).join('\n').length, 40);
    const block = [...preview.querySelectorAll('[data-line]')].filter((el) => lineOf(el) <= line).pop();
    block?.scrollIntoView({ block: 'center' });
    block?.classList.add('found');
    setTimeout(() => block?.classList.remove('found'), 1500);
  }

  $('insert').addEventListener('click', () => vscode.postMessage({ type: 'pick', id }));
  preview.addEventListener('click', (e) => {
    const ref = /** @type {HTMLElement} */ (e.target).closest('.ref');
    if (ref instanceof HTMLElement) vscode.postMessage({ type: 'ref', id, ref: ref.dataset.ref });
  });

  function insert(/** @type {string | undefined} */ ref) {
    text.focus();
    if (!ref) return;
    const at = text.selectionStart;
    const from = text.value.slice(0, at).endsWith('[[') ? at - 2 : at;
    apply({ from, to: text.selectionEnd, insert: ref, start: from + ref.length, end: from + ref.length });
  }

  const lineAt = (/** @type {number} */ offset) => text.value.slice(0, offset).split('\n').length - 1;
  const lineOf = (/** @type {Element} */ el) => Number(/** @type {HTMLElement} */ (el).dataset.line);

  /** Opens the editor with the cursor at `offset`, at the height `y` where that text was in the preview. */
  function editAt(/** @type {number} */ offset, /** @type {number} */ y) {
    setMode(true);
    text.focus({ preventScroll: true });
    text.setSelectionRange(offset, offset);
    // A text box cannot say where a character is, so lay out the text before it in a copy.
    const copy = document.createElement('div');
    const style = getComputedStyle(text);
    for (const p of ['font', 'padding', 'boxSizing', 'tabSize', 'letterSpacing']) copy.style[p] = style[p];
    Object.assign(copy.style, { position: 'absolute', visibility: 'hidden', top: 0, whiteSpace: 'pre-wrap', overflowWrap: 'break-word', width: `${text.clientWidth}px` });
    copy.textContent = text.value.slice(0, offset);
    const mark = copy.appendChild(document.createElement('span'));
    mark.textContent = '|';
    document.body.append(copy);
    text.scrollTop = mark.offsetTop - Math.min(Math.max(y, 0), text.clientHeight - 40);
    copy.remove();
  }

  /** Edits from the first block that is visible in the preview. */
  function editHere() {
    const top = preview.getBoundingClientRect().top;
    const block = [...preview.querySelectorAll('[data-line]')].find((el) => el.getBoundingClientRect().bottom > top + 8);
    const lines = text.value.split('\n');
    // At the very top, start after the text instead: that is where a short note goes on.
    if (!block || (preview.scrollTop === 0 && preview.scrollHeight <= preview.clientHeight)) return editAt(text.value.length, 0);
    const line = lines.slice(0, lineOf(block) + 1).join('\n');
    editAt(line.length, block.getBoundingClientRect().top - top);
  }

  /** Edits at a double-clicked word. */
  function editWord(/** @type {Element} */ block) {
    const selection = getSelection();
    const word = selection?.toString().trim() ?? '';
    const box = selection?.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : block.getBoundingClientRect();
    const y = (box.height ? box : block.getBoundingClientRect()).top - preview.getBoundingClientRect().top;
    const start = text.value.split('\n').slice(0, lineOf(block)).join('\n').length + (lineOf(block) ? 1 : 0);
    let at = -1;
    if (word && selection?.rangeCount) {
      // The same word can come up earlier in the block, so count to the one that was clicked.
      const before = document.createRange();
      before.setStart(block, 0);
      before.setEnd(selection.getRangeAt(0).startContainer, selection.getRangeAt(0).startOffset);
      at = start - 1;
      for (let n = before.toString().split(word).length; n > 0 && (at = text.value.indexOf(word, at + 1)) >= 0; n--);
    }
    editAt(at >= 0 ? at + word.length : start, y);
  }

  function showLine(/** @type {number} */ line) {
    const block = [...preview.querySelectorAll('[data-line]')].filter((el) => lineOf(el) <= line).pop();
    block?.scrollIntoView({ block: 'nearest' });
  }

  /** Turns the heading into a text box. */
  function editTitle(/** @type {Element} */ heading) {
    clearTimeout(goTimer);
    const html = lastHtml;
    const input = document.createElement('input');
    input.value = title;
    input.setAttribute('aria-label', 'Note title');
    heading.replaceChildren(input);
    input.select();
    let done = false;
    const finish = (/** @type {boolean} */ save) => {
      if (done) return;
      done = true;
      const next = input.value.trim();
      if (lastHtml === html) {
        lastHtml = '';
        setHtml(html);
      }
      if (save && next && next !== title) vscode.postMessage({ type: 'rename', id, title: next });
    };
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('keydown', (e) => {
      if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
      e.stopPropagation();
      finish(e.key === 'Enter');
      preview.focus();
    });
  }

  const toPreview = () => vscode.postMessage({ type: 'preview', id });
  $('to-edit').addEventListener('click', editHere);
  $('to-preview').addEventListener('click', toPreview);
  preview.addEventListener('dblclick', (e) => {
    const target = /** @type {Element} */ (e.target);
    if (target.closest('.ref, a, input')) return;
    const heading = target.closest('h1');
    if (heading && heading === preview.firstElementChild && !heading.querySelector('.ref')) return editTitle(heading);
    const block = target.closest('[data-line]');
    if (block) editWord(block);
    else editHere();
  });
  document.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key.toLowerCase() === 'n' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      vscode.postMessage({ type: 'new' });
    }
    if (id === undefined) return;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.stopPropagation();
      if (editing) toPreview();
      else editHere();
    } else if (e.key === 'Escape' && editing) {
      e.stopPropagation();
      toPreview();
    }
  });
  $('new').addEventListener('click', () => vscode.postMessage({ type: 'new' }));
  for (const action of ['link', 'unlink', 'go']) $(action).addEventListener('click', () => vscode.postMessage({ type: action }));
  window.addEventListener('message', ({ data }) => {
    if (data.type === 'show') show(data.note, data.focus, data.mode);
    else if (data.id !== id) return;
    else if (data.type === 'status') status(data.text, data.error);
    else if (data.type === 'links') {
      setHtml(data.html);
      setLink(data.link);
    } else if (data.type === 'insert') insert(data.text);
    else if (data.type === 'find') find(data.line);
  });
  setMode(editing);
  vscode.postMessage({ type: 'ready' });
})();
