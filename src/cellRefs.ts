// References to cells inside a note's text. No VS Code imports.
//
//   [[#a1b2c3 Noise generation]]               a cell of the note's own notebook
//   [[sub/denoising.ipynb#a1b2c3 Noise]]       a cell of another notebook
//   [[#~0 plot()]]                             a notebook without cell ids: the first cell starting "plot()"
//   [[cell:12]], [[denoising.ipynb#cell:12]]   typed by hand, turned into one of the above by pinRefs()
import { labelText, type CellLink } from './cellLink';

export interface CellRef {
  /** As written: undefined means the note's own notebook. */
  notebook: string | undefined;
  target: { number: number } | { link: CellLink };
  label: string;
}

const PATTERN = String.raw`\[\[([^\[\]#\n]+?\.ipynb)?(?:#?cell:(\d+)|#(~\d+|[\w-]+)(?: ([^\[\]\n]*))?)\]\]`;

export function parseRef(raw: string): CellRef | undefined {
  const m = new RegExp(`^${PATTERN}$`).exec(raw);
  return m ? fromMatch(m) : undefined;
}

/** Reads the reference starting exactly at `pos`, for the Markdown renderer. */
export function refAt(text: string, pos: number): string | undefined {
  const re = new RegExp(PATTERN, 'y');
  re.lastIndex = pos;
  return re.exec(text)?.[0];
}

export function formatRef(notebook: string | undefined, link: CellLink): string {
  const target = link.id ?? `~${link.nth ?? 0}`;
  return `[[${encode(notebook ?? '')}#${target} ${labelText(link.text)}]]`.replace(' ]]', ']]');
}

/** Replaces references by plain text, for titles. */
export function withoutRefs(text: string): string {
  return text.replace(new RegExp(PATTERN, 'g'), (...m) => {
    const ref = fromMatch(m as unknown as RegExpExecArray);
    return displayLabel(ref);
  });
}

/** Every reference in a note, leaving out those shown as code. */
export function allRefs(text: string): CellRef[] {
  const refs: CellRef[] = [];
  replaceRefs(text, (ref, raw) => { refs.push(ref); return raw; });
  return refs;
}

/** Writes the notebook into references that left it out, for a note that moves to another one. */
export function qualifyRefs(text: string, notebook: string): string {
  return replaceRefs(text, (ref, raw) => {
    if (ref.notebook !== undefined) return raw;
    const target = raw.slice(2);
    return `[[${encode(notebook)}${target.startsWith('#') ? '' : '#'}${target}`;
  });
}

/** Changes the notebook that references name, as after a rename. Undefined leaves one as it is. */
export function retargetRefs(text: string, rename: (notebook: string) => string | undefined): string {
  return replaceRefs(text, (ref, raw) => {
    const name = ref.notebook === undefined ? undefined : rename(ref.notebook);
    return name === undefined ? raw : `[[${encode(name)}${raw.slice(raw.indexOf('#'))}`;
  });
}

/** Swaps cell numbers for lasting references. `pin` returns undefined to leave one as it is. */
export function pinRefs(text: string, pin: (ref: CellRef, number: number) => string | undefined): string {
  return replaceRefs(text, (ref, raw) => ('number' in ref.target && pin(ref, ref.target.number)) || raw);
}

function replaceRefs(text: string, replace: (ref: CellRef, raw: string) => string): string {
  // Code is matched first so that references shown as code stay as typed.
  const re = new RegExp('(```[^]*?(?:```|$)|`[^`\\n]*`)|' + PATTERN, 'g');
  return text.replace(re, (all: string, code: string | undefined, ...m) => {
    if (code) return all;
    return replace(fromMatch([all, ...m] as unknown as RegExpExecArray), all);
  });
}

/** What to call the cell when its number is not known: "# ---- Paths ----" reads as "Paths". */
export function displayLabel(ref: CellRef): string {
  if ('number' in ref.target) return `Cell ${ref.target.number}`;
  return ref.label.replace(/^[#\s=-]+|[\s=-]+$/g, '') || ref.label || 'Cell';
}

/** Adds a reference as a list item at the end of a note. */
export function appendRef(text: string, ref: string): string {
  const body = text.trimEnd();
  const gap = !body ? '' : /(^|\n)[ \t]*[-*+] [^\n]*$/.test(body) ? '\n' : '\n\n';
  return `${body}${gap}- ${ref}\n`;
}

function fromMatch(m: ArrayLike<string | undefined>): CellRef {
  const [, notebook, number, id, label = ''] = Array.from(m);
  return {
    notebook: notebook === undefined ? undefined : decode(notebook),
    target: number
      ? { number: Number(number) }
      : { link: id!.startsWith('~') ? { nth: Number(id!.slice(1)), text: label } : { id: id!, text: label } },
    label,
  };
}

// Only the characters that would end a reference early.
const encode = (s: string) => s.replace(/[%#[\]]/g, (c) => encodeURIComponent(c));
const decode = (s: string) => s.replace(/%(25|23|5B|5D)/gi, (c) => decodeURIComponent(c));
