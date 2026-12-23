import katex from '@vscode/markdown-it-katex';
import MarkdownIt from 'markdown-it';

// html stays off: a note is shown as text and formatting, never as live HTML.
const md = new MarkdownIt({ html: false, linkify: true }).use(katex, { throwOnError: false });

export function renderMarkdown(text: string): string {
  return md.render(text);
}
