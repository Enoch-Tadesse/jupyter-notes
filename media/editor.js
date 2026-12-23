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

  /** Makes the note's opening heading clickable while the note is linked to a cell. */
  function linkTitle() {
    const heading = preview.firstElementChild;
    if (heading?.tagName !== 'H1' || heading.querySelector('.ref')) return;
    const old = heading.querySelector(':scope > button');
    if (link && !old) {
      const button = document.createElement('button');
      button.type = 'button';
      button.append(...heading.childNodes);
      button.addEventListener('click', () => vscode.postMessage({ type: 'go' }));
      heading.append(button);
    } else if (!link && old) {
      old.replaceWith(...old.childNodes);
    }
    const button = heading.querySelector(':scope > button');
    if (button && link) button.setAttribute('title', link.tip);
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

  function show(/** @type {{ id: number, text: string, html: string, file: string, link: typeof link } | undefined} */ note, /** @type {boolean} */ focus, /** @type {string | undefined} */ mode) {
    $('empty').hidden = !!note;
    $('editor').hidden = !note;
    const same = note?.id === id;
    id = note?.id;
    if (!note) return;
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
    if (focus || !same || mode) setMode(focus);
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

  $('insert').addEventListener('click', () => vscode.postMessage({ type: 'pick', id }));
  preview.addEventListener('click', (e) => {
    const ref = /** @type {HTMLElement} */ (e.target).closest('.ref');
    if (ref instanceof HTMLElement) vscode.postMessage({ type: 'ref', id, ref: ref.dataset.ref });
  });

  function insert(/** @type {string | undefined} */ ref) {
    text.focus();
    if (!ref) return;
    const at = text.selectionStart;
    if (text.value.slice(0, at).endsWith('[[')) text.setSelectionRange(at - 2, text.selectionEnd);
    // Unlike setting the value, this can be undone, and it fires the input event that saves.
    document.execCommand('insertText', false, ref);
  }

  $('to-edit').addEventListener('click', () => {
    setMode(true);
    text.focus();
  });
  $('to-preview').addEventListener('click', () => vscode.postMessage({ type: 'preview', id }));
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
  });
  setMode(editing);
  vscode.postMessage({ type: 'ready' });
})();
