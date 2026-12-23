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
  /** @type {{ text: string, tip: string, broken: boolean } | undefined} */
  let link;

  function status(/** @type {string} */ message, error = false) {
    $('status').textContent = message;
    $('status').classList.toggle('error', error);
  }

  function setMode(/** @type {boolean} */ edit) {
    editing = edit;
    text.hidden = !edit;
    preview.hidden = edit;
    $('to-edit').setAttribute('aria-pressed', String(edit));
    $('to-preview').setAttribute('aria-pressed', String(!edit));
  }

  function setHtml(/** @type {string} */ html) {
    preview.innerHTML = html; // made by markdown-it with raw HTML turned off
    linkTitle();
  }

  /** Makes the note's opening heading clickable while the note is linked to a cell. */
  function linkTitle() {
    const heading = preview.firstElementChild;
    if (heading?.tagName !== 'H1') return;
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

  function show(/** @type {{ id: number, text: string, html: string, file: string, link: typeof link } | undefined} */ note, /** @type {boolean} */ focus) {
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
    if (focus || !same) setMode(focus);
    if (focus) text.focus();
  }

  text.addEventListener('input', () => {
    status('Saving…');
    vscode.postMessage({ type: 'edit', id, text: text.value });
  });
  $('to-edit').addEventListener('click', () => {
    setMode(true);
    text.focus();
  });
  $('to-preview').addEventListener('click', () => vscode.postMessage({ type: 'preview', id }));
  $('new').addEventListener('click', () => vscode.postMessage({ type: 'new' }));
  for (const action of ['link', 'unlink', 'go']) $(action).addEventListener('click', () => vscode.postMessage({ type: action }));
  window.addEventListener('message', ({ data }) => {
    if (data.type === 'show') show(data.note, data.focus);
    else if (data.id !== id) return;
    else if (data.type === 'status') status(data.text, data.error);
    else if (data.type === 'link') setLink(data.link);
    else if (data.type === 'html') {
      setHtml(data.html);
      setMode(false);
    }
  });
  setMode(editing);
  vscode.postMessage({ type: 'ready' });
})();
