import katex from '@vscode/markdown-it-katex';
import MarkdownIt from 'markdown-it';
import { parseRef, refAt, type CellRef } from './cellRefs';

/** How a link to a cell is shown. */
export interface LinkLabel { text: string; tip: string; broken: boolean }

// html stays off: a note is shown as text and formatting, never as live HTML.
const md = new MarkdownIt({ html: false, linkify: true }).use(katex, { throwOnError: false });

// Marks each block with its line in the note, so that editing can start where the reader was.
md.core.ruler.push('source_lines', (state) => {
  for (const token of state.tokens) if (token.map && token.nesting >= 0) token.attrSet('data-line', String(token.map[0]));
});

md.inline.ruler.before('link', 'cell_ref', (state, silent) => {
  const raw = refAt(state.src, state.pos);
  if (!raw || state.pos + raw.length > state.posMax) return false;
  if (!silent) state.push('cell_ref', '', 0).content = raw;
  state.pos += raw.length;
  return true;
});
md.renderer.rules.cell_ref = (tokens, i, _options, env) => {
  const raw = tokens[i].content;
  const { text, tip, broken } = (env as { label: (ref: CellRef) => LinkLabel }).label(parseRef(raw)!);
  const esc = md.utils.escapeHtml;
  return `<button type="button" class="ref${broken ? ' error' : ''}" data-ref="${esc(raw)}" title="${esc(tip)}">${esc(text)}</button>`;
};

export function renderMarkdown(text: string, label: (ref: CellRef) => LinkLabel): string {
  return md.render(text, { label });
}
