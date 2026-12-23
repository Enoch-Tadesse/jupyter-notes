// @ts-check
(() => {
  // @ts-ignore: provided by VS Code
  const vscode = acquireVsCodeApi();
  const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const text = /** @type {HTMLTextAreaElement} */ ($('text'));
  /** @type {number | undefined} */
  let id;

  function status(/** @type {string} */ message, error = false) {
    $('status').textContent = message;
    $('status').classList.toggle('error', error);
  }

  function show(/** @type {{ id: number, text: string, file: string } | undefined} */ note, /** @type {boolean} */ focus) {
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
    if (focus) text.focus();
  }

  text.addEventListener('input', () => {
    status('Saving…');
    vscode.postMessage({ type: 'edit', id, text: text.value });
  });
  $('new').addEventListener('click', () => vscode.postMessage({ type: 'new' }));
  window.addEventListener('message', ({ data }) => {
    if (data.type === 'show') show(data.note, data.focus);
    else if (data.type === 'status' && data.id === id) status(data.text, data.error);
  });
  vscode.postMessage({ type: 'ready' });
})();
