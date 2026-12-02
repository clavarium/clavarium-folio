#!/usr/bin/env node
// folio: the reading verbs of the MCP server (outline, read, search, notes, images), for scripts and for a tool
// without MCP; and conversions between formats (Markdown, LaTeX, the Editor.js JSON of a Boussole page), by the
// files' extensions. It only reads documents: the writes (replace, insert, move, delete, note, add_image) go through
// the MCP server (folio-mcp), where each one is checked against the print it was read with.
import { readFileSync, existsSync, realpathSync, statSync } from 'node:fs';
import { extname, dirname, basename, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verbs, VERSION, readText, writeFile } from '../server/folio.mjs';
import { parse, serialize, separateLists } from '../server/markdown.mjs';
import { blockToMarkdown, cleanBlock } from '../server/blocks.mjs';
import { htmlPieces, blockToHtml } from '../server/html.mjs';
import { fromLatex, toLatex } from '../server/latex.mjs';
import { fromEditorJs, toEditorJs } from '../server/editorjs.mjs';

const HELP = `folio ${VERSION}: a Markdown file, block by block.

  folio outline FILE.md             the blocks: address, type, print, start of the text
  folio read FILE.md ADDRESS        one block
  folio search FILE.md "text"       where a text appears, with its context
  folio notes FILE.md               the notes kept in the file
  folio images FILE.md              its images and the state of their files
  folio convert IN OUT              between .md, .tex, .json (a Boussole page) and .html; says what was left out
  folio convert --part IN OUT.tex   a .tex fragment (no preamble), for a master file to \input; a .tex that
                                    exists with no \documentclass is written as a fragment again

  --dir FOLDER   the folder files are taken from, convert's IN and OUT included (default: the current folder)
  folio-mcp      the MCP server (folio-mcp --help): the writes (replace, insert, move, delete, note, add_image)
                 are there only; this command reads documents and converts them
`;

/** A command given wrongly (a missing file name, an unknown command): exit code 2, apart from a refused operation (1). */
export class UsageError extends Error { constructor(message) { super(message); this.exitCode = 2; } }

// A block written to a .md must read back as the same one block (as the MCP tools require): a paragraph of a page
// or a .tex whose line would start a heading, a list, a fence or a note is escaped; what still would not read back
// is kept as a code block, shown as it is.
const readsBack = (b) => { const back = parse(blockToMarkdown(b)).blocks; return back.length === 1 && !back[0].notes.length && back[0].type === b.type && blockToMarkdown(back[0]) === blockToMarkdown(b); };
// only the lines that would start something else: a heading, a fence, a list, a quote, a tag or a note, a table, a rule,
// a formula, an image
const RISKY = /^(#{1,6}(\s|$)|```|~~~|[-*+][ \t]|>|<|\||=+\s*$|-+\s*$|\*{3,}\s*$|_{3,}\s*$|\$\$|!\[)/;
const escapeLine = (l) => (/^\d+[.)][ \t]/.test(l) ? l.replace(/^(\d+)([.)])/, '$1\\$2') : RISKY.test(l) ? `\\${l}` : l);
function settle(doc) {
  const changed = new Set();
  doc.blocks = doc.blocks.map((b) => {
    if (b.source || readsBack(b)) return b; // a block of a Markdown file, untouched, is written as it was
    if (b.type === 'paragraph') {
      const escaped = { type: 'paragraph', data: { text: b.data.text.split('\n').map(escapeLine).join('\n') }, notes: b.notes };
      if (readsBack(escaped)) { changed.add('paragraph (a line that reads as Markdown, escaped)'); return escaped; }
    }
    const md = blockToMarkdown(b); const fence = '`'.repeat(Math.max(3, ...(md.match(/^\s*`{3,}/gm) ?? []).map((r) => r.trim().length + 1)));
    changed.add(`${b.type} (would not read back as one block, kept as code)`);
    return { type: 'raw', data: { md: `${fence}text\n${md}\n${fence}` }, notes: b.notes };
  });
  // two lists side by side stay two lists to a Markdown reader: another bullet; two numbered lists are said to merge
  const { changed: relisted, numbered } = separateLists(doc.blocks);
  if (relisted.length) changed.add('list (another bullet, so that two lists side by side stay two)');
  if (numbered.length) changed.add('numbered lists side by side (a Markdown reader shows them as one list)');
  return [...changed];
}
// HTML: what is not understood stays raw, as code in a Markdown file (never live HTML there); a heading level Markdown
// has no chapter for (h5, h6) is moved and said so. Written: the blocks HTML has a form for, in a plain page.
const fenced = (lang, text) => { const f = '`'.repeat(Math.max(3, ...(text.match(/^\s*`{3,}/gm) ?? []).map((r) => r.trim().length + 1))); return `${f}${lang}\n${text}\n${f}`; };
const fromHtml = (t) => {
  const changed = [];
  const blocks = htmlPieces(t).pieces.map(({ block: b }) => {
    if (b.type === 'raw') return { type: 'raw', data: { md: fenced('html', b.data.md) }, notes: [] };
    const level = b.type === 'header' ? Math.max(1, Math.min(4, b.data.level)) : null;
    if (level && level !== b.data.level) changed.push(`header (level ${b.data.level}, made ${level})`);
    return { ...b, data: level ? { ...b.data, level } : b.data, notes: [] };
  });
  return { blocks, changed };
};
const toHtml = (d) => {
  const skipped = []; const parts = [];
  for (const b of d.blocks) { const c = b.type === 'raw' ? null : cleanBlock(b); try { if (!c) throw new Error(); parts.push(blockToHtml(c)); } catch { skipped.push(b.type); } }
  if (d.blocks.some((b) => b.notes?.length)) skipped.push('notes');
  return { text: `<!DOCTYPE html>\n<html>\n<head><meta charset="utf-8"></head>\n<body>\n${parts.join('\n\n')}\n</body>\n</html>\n`, skipped };
};
const READERS = { '.html': fromHtml, '.htm': fromHtml, '.md': (t) => parse(t), '.markdown': (t) => parse(t), '.tex': (t) => fromLatex(t), '.json': (t) => fromEditorJs(t) };
const WRITERS = { '.html': toHtml, '.htm': toHtml, '.md': (d) => ({ text: serialize(d) }), '.markdown': (d) => ({ text: serialize(d) }), '.tex': (d, { part, over }) => { const report = []; return { text: toLatex(d, { report, standalone: !part, over }), changed: report }; },
  '.json': (d) => { const r = toEditorJs(d); return { text: `${JSON.stringify({ blocks: r.blocks }, null, 2)}\n`, skipped: r.skipped, changed: r.changed }; } };

/** Converts IN to OUT. `part`: a .tex written as a fragment (no preamble); an OUT .tex that is one already stays one. */
export function convert(input, output, { part = false } = {}) {
  if (typeof input !== 'string' || typeof output !== 'string' || !input || !output) throw new UsageError('give IN and OUT: folio convert IN OUT');
  const read = READERS[extname(input).toLowerCase()]; const write = WRITERS[extname(output).toLowerCase()];
  if (!read || !write) throw new UsageError('convert between .md, .tex, .json and .html');
  if (!existsSync(input)) throw new Error(`no file ${input}`);
  if (!statSync(input).isFile()) throw new Error(`${input} is not a plain file`);
  if (existsSync(output) && realpathSync(output) === realpathSync(input)) throw new Error('give another file to write');
  // a file that is not UTF-8 (Latin-1, UTF-16…) is refused, as the reading verbs refuse it: read with replacement
  // characters, every accented letter would be lost in the file written
  const doc = read(readText(input));
  const settled = /^\.(md|markdown)$/i.test(extname(output)) ? settle(doc) : [];
  // a fragment never gets a preamble: a master file that \input's it would no longer compile
  const over = /\.tex$/i.test(output) && existsSync(output) && statSync(output).isFile() ? readText(output, output) : null;
  const fragment = /\.tex$/i.test(output) && (part || (over != null && !/\\documentclass/.test(over)));
  const { text, skipped = [], changed: shown = [] } = write(doc, { part: fragment, over });
  writeFile(output, text, { name: output, dir: dirname(output) });
  const left = [...(doc.skipped ?? []), ...skipped]; const changed = [...(doc.changed ?? []), ...settled, ...shown];
  // the files a master includes are never merged: named, for the reader to open each one
  const included = doc.includes?.length ? ` Includes ${doc.includes.join(', ')} (not read: convert each one).` : '';
  return `${doc.blocks.length} blocks written to ${output}${fragment ? ' (a fragment, no preamble)' : ''}.${left.length ? ` Left out: ${[...new Set(left)].join(', ')}.` : ''}${changed.length ? ` Changed: ${[...new Set(changed)].join(', ')}.` : ''}${included}`;
}

const WRITES = new Set(['replace', 'insert', 'move', 'delete', 'note', 'add_image']);
// With --dir, convert's files are taken in that folder, and stay in it (as the verbs' files do).
function under(dir, file, { input = false } = {}) {
  if (typeof file !== 'string' || !file) return file;
  const base = realpathSync(dir); const path = resolve(base, file);
  const real = existsSync(path) ? realpathSync(path) : existsSync(dirname(path)) ? join(realpathSync(dirname(path)), basename(path)) : path;
  if (real !== base && !real.startsWith(base + sep)) throw new Error(`${file} is outside the folder you were given`);
  // a hard link is the same file under another name, maybe outside the folder: refused as the reading verbs refuse it
  if (input && existsSync(real) && statSync(real).nlink > 1) throw new Error(`${file} has another name (a hard link), maybe outside the folder you were given: Folio does not read it`);
  return path;
}

export function run(argv, cwd = process.cwd()) {
  // --dir FOLDER or --dir=FOLDER (as folio-mcp takes it), only before « -- »: after it, « --dir » is a text
  const end = argv.indexOf('--'); const before = end >= 0 ? argv.slice(0, end) : argv;
  const at = before.findIndex((a) => a === '--dir' || a.startsWith('--dir='));
  const joined = at >= 0 && argv[at] !== '--dir';
  const dir = at < 0 ? cwd : joined ? argv[at].slice(6) : argv[at + 1];
  if (at >= 0 && (!dir || (!joined && (at + 1 >= before.length || dir.startsWith('--'))))) throw new UsageError('give a folder after --dir');
  if (at >= 0 && !existsSync(dir)) throw new UsageError(`no folder ${dir}`);
  if (at >= 0 && !statSync(dir).isDirectory()) throw new UsageError(`${dir} is not a folder`);
  const args = at >= 0 ? argv.filter((_, i) => i !== at && (joined || i !== at + 1)) : argv;
  // after « -- », everything is an argument (a text to search that starts with « -- »); before it, an option
  // other than --dir, --help and --version is refused, never ignored
  const stop = args.indexOf('--'); const opts = stop >= 0 ? args.slice(0, stop) : args;
  if (opts.includes('--help')) return HELP;
  const [verb] = opts;
  if (verb === '--version') return VERSION;
  const unknown = opts.find((a) => a.startsWith('--') && a !== '--version' && !(verb === 'convert' && a === '--part'));
  if (unknown) throw new UsageError(`Unknown option ${unknown}: folio --help`);
  const part = verb === 'convert' && opts.includes('--part');
  const [, ...rest] = (stop >= 0 ? [...opts, ...args.slice(stop + 1)] : args).filter((a, i) => !(part && a === '--part' && i < opts.length));
  if (!verb || verb === 'help') return HELP;
  // each command's arguments, all of them and no more: a word left over (« folio search a.md hello world ») is refused
  const USAGE = { outline: 'folio outline FILE.md', read: 'folio read FILE.md ADDRESS', search: 'folio search FILE.md "text"', notes: 'folio notes FILE.md', images: 'folio images FILE.md', convert: 'folio convert IN OUT' };
  if (Object.hasOwn(USAGE, verb)) {
    const want = USAGE[verb].split(' ').length - 2;
    if (rest.length > want) throw new UsageError(`too many arguments: ${USAGE[verb]}`);
    if (verb !== 'convert' && (rest.length < want || rest.some((a) => !a))) throw new UsageError(`missing arguments: ${USAGE[verb]}`);
  }
  if (verb === 'convert') { const [a, b] = at >= 0 ? rest.slice(0, 2).map((p, k) => under(dir, p, { input: k === 0 })) : rest; return convert(a, b, { part }); }
  const v = verbs(dir);
  const one = { outline: () => v.outline(rest[0], { all: true }), read: () => v.read(rest[0], rest[1], { all: true }), search: () => v.search(rest[0], rest[1]), notes: () => v.notes(rest[0], { all: true }), images: () => v.images(rest[0]) }[verb];
  if (!one && WRITES.has(verb)) throw new UsageError(`folio only reads: ${verb} is a write of the MCP server (folio-mcp), checked against a print`);
  if (!one) throw new UsageError(`no command ${verb}: folio --help`);
  return one();
}

const main = (() => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (main) {
  try { process.stdout.write(`${run(process.argv.slice(2))}\n`); } catch (error) { process.stderr.write(`Not done: ${error.message}.\n`); process.exit(error.exitCode ?? 1); }
}
