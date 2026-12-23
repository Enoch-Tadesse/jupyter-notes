import katex from '@vscode/markdown-it-katex';
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import python from 'highlight.js/lib/languages/python';
import r from 'highlight.js/lib/languages/r';
import sql from 'highlight.js/lib/languages/sql';
import yaml from 'highlight.js/lib/languages/yaml';
import MarkdownIt from 'markdown-it';
import { parseRef, refAt, type CellRef } from './cellRefs';

/** How a link to a cell is shown. */
export interface LinkLabel { text: string; tip: string; broken: boolean }

export type RenderEnv = {
  label(ref: CellRef): LinkLabel;
  /** Turns the address of an image into one the panel can load. */
  image(src: string): string;
};

for (const [name, language] of Object.entries({ bash, javascript, json, python, r, sql, yaml })) hljs.registerLanguage(name, language);

function highlight(code: string, language: string): string {
  return hljs.getLanguage(language) ? hljs.highlight(code, { language }).value : ''; // '' leaves it plain
}

// html stays off: a note is shown as text and formatting, never as live HTML.
const md = new MarkdownIt({ html: false, linkify: true, highlight }).use(katex, { throwOnError: false });

// Marks each block with its line in the note, so that editing can start where the reader was.
md.core.ruler.push('source_lines', (state) => {
  for (const token of state.tokens) if (token.map && token.nesting >= 0) token.attrSet('data-line', String(token.map[0]));
});

// "- [ ] text" becomes a checkbox that knows its line.
md.core.ruler.push('tasks', ({ tokens, Token }) => {
  for (let i = 2; i < tokens.length; i++) {
    const item = tokens[i - 2];
    const text = tokens[i].children?.[0];
    const box = tokens[i].type === 'inline' && item.type === 'list_item_open' && /^\[([ xX])\] /.exec(tokens[i].content);
    if (!box || !item.map || text?.type !== 'text') continue;
    text.content = text.content.slice(box[0].length);
    const task = new Token('task', 'input', 0);
    task.attrs = [['type', 'checkbox'], ['data-task', String(item.map[0])], ['aria-label', 'Done']];
    if (box[1] !== ' ') task.attrPush(['checked', '']);
    tokens[i].children!.unshift(task);
    item.attrJoin('class', 'task');
  }
});

/** Ticks or clears the checkbox on a line. */
export function setTask(text: string, line: number, done: boolean): string {
  const lines = text.split('\n');
  lines[line] = lines[line]?.replace(/^([\s>]*(?:[-*+]|\d+[.)])\s+\[)[ xX](?=\] )/, `$1${done ? 'x' : ' '}`);
  return lines.join('\n');
}

const image = md.renderer.rules.image!;
md.renderer.rules.image = (tokens, i, options, env, self) => {
  tokens[i].attrSet('src', (env as unknown as RenderEnv).image(tokens[i].attrGet('src')?.toString() ?? ''));
  return image(tokens, i, options, env, self);
};

md.inline.ruler.before('link', 'cell_ref', (state, silent) => {
  const raw = refAt(state.src, state.pos);
  if (!raw || state.pos + raw.length > state.posMax) return false;
  if (!silent) state.push('cell_ref', '', 0).content = raw;
  state.pos += raw.length;
  return true;
});
md.renderer.rules.cell_ref = (tokens, i, _options, env) => {
  const raw = tokens[i].content;
  const { text, tip, broken } = (env as unknown as RenderEnv).label(parseRef(raw)!);
  const esc = md.utils.escapeHtml;
  return `<button type="button" class="ref${broken ? ' error' : ''}" data-ref="${esc(raw)}" title="${esc(tip)}">${esc(text)}</button>`;
};

export function renderMarkdown(text: string, env: RenderEnv): string {
  return md.render(text, env);
}
