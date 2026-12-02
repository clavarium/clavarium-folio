// A Markdown file ⇄ a document: the list of its blocks, with the notes kept on them.
//
// The file stays an ordinary Markdown file: no marker is added. A block is found by its chapter and its rank
// (see address.mjs). A note is the one thing written into the file besides the text, as an HTML comment that no
// reader shows, just before its block:
//
//   <!-- note Ann : source, les statuts 2024 (article 3) -->
//   <!-- réponse Bob : vu, merci -->
//   Le site d'une association…
//
// Requests to the AI are never written into the file: they go to the AI as messages.
import { markdownToBlock, blockToMarkdown, TABLE_RULE, RULE, frontMatterEnd } from './blocks.mjs';

// A note line, read without a backtracking pattern: a hostile line (« <!-- note a : » then thousands of spaces, never
// closed) is read in linear time, never freezing the server. → [line, kind, author, text] or null.
const NOTE_HEAD = /^(note|réponse)\s([^:\n]*):([\s\S]*)$/;
export const noteMatch = (line) => {
  if (!line.startsWith('<!--') || !line.endsWith('-->') || line.length < 7) return null;
  const m = line.slice(4, -3).trimStart().match(NOTE_HEAD);
  return m ? [line, m[1], m[2].trim(), m[3].trim()] : null;
};
const NOTE = { test: (line) => !!noteMatch(line) };
// a note is one line in the file: any line break (\n, \r, a lone \r included) becomes a space; and a run of dashes
// becomes a dash (—), so that nothing can end the comment early (HTML ends a comment at « --> » and at « --!> » too)
const oneLine = (s) => String(s).replace(/\s*[\r\n]+\s*/g, ' ').replace(/-{2,}/g, '—').trim();

/* A line that starts a new block even without a blank line before it: a heading, a fence, a rule, or a list,
   quote or table that interrupts something of another kind. A list marker followed by a tab starts a list, as one
   followed by a space does (CommonMark). The block then remembers it was « tight » (no blank
   line before it), so the file is written back as it was. */
const kindOf = (l) => (/^#{1,6}\s/.test(l) ? 'h' : /^(```|~~~)/.test(l) ? 'f' : RULE.test(l.trimEnd()) ? 'r' : /^([-*+]|\d+\.)[ \t]/.test(l) ? 'l' : /^>/.test(l) ? 'q' : /^\s*\|/.test(l) ? 't' : /^\s/.test(l) ? 'i' : 'p');
// A fence opens with ``` or ~~~ (indented or not, inside a list item too) and closes with the same mark, as long.
const fenceOpen = (l) => { const m = l.match(/^\s*(`{3,}|~{3,})(.*)$/); return m && !(m[1][0] === '`' && m[2].includes('`')) ? m[1] : null; };
const fenceCloses = (l, open) => { const m = l.match(/^\s*(`{3,}|~{3,})\s*$/); return !!m && m[1][0] === open[0] && m[1].length >= open.length; };
// An HTML block that runs until its closing mark, blank lines included (as Markdown reads it): a comment, or a
// <pre>, <script>, <style> or <textarea> element. → the closing mark, or null when the line closes it itself.
const htmlOpen = (l) => {
  const m = l.match(/^ {0,3}(<!--|<(pre|script|style|textarea)(?=[\s>]|$))/i);
  if (!m) return null;
  const end = m[2] ? new RegExp(`</${m[2]}>`, 'i') : /-->/;
  return end.test(l.slice(m[0].length)) ? null : end;
};
/** The most blocks a file may hold: each block costs far more memory than its text (a file of 4 MB made of « a » and
    blank lines took over a gigabyte and seconds for every call, the server keeping nothing between calls). A file
    with more is refused, with a plain message, before its blocks are made. */
export const MAX_BLOCKS = 100000;
/** Splits the text into pieces: one per block; a fence keeps its blank lines. Each piece knows the exact blank
    lines before it (gap), and the file its blank lines before the first piece (lead) and after the last (tail). */
function pieces(src) {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const out = []; let current = []; let fence = null; let html = null; let tight = false; let prev = null; let blanks = []; let before = null;
  const flush = (nextTight) => {
    if (current.length) { out.push({ text: current.join('\n'), tight, blanks: before }); if (out.length > MAX_BLOCKS) throw new Error(`this file has too many blocks for Folio (${MAX_BLOCKS} at most)`); }
    current = []; tight = nextTight;
  };
  const push = (line) => { if (!current.length) { before = blanks; blanks = []; } current.push(line); };
  let start = 0;
  const fm = frontMatterEnd(lines);
  if (fm > 0) { lines.slice(0, fm + 1).forEach(push); flush(false); prev = 'r'; start = fm + 1; }
  for (let j = start; j < lines.length; j += 1) {
    const line = lines[j];
    if (fence) { push(line); if (fenceCloses(line, fence)) fence = null; continue; }
    // inside an HTML block (a draft commented out over blank lines…): one piece, kept whole, to its closing mark
    if (html) { push(line); if (html.test(line)) { html = null; prev = 'r'; } continue; }
    if (line.trim() === '') { flush(false); prev = null; blanks.push(line); continue; }
    let k = kindOf(line);
    // inside a paragraph, only a list that starts at 1 and a table (a « | » line with its rule under it) start a new
    // block, as in CommonMark: « né en\n1984. Puis » and « de\n| 5 euros | environ. » are lines of the paragraph
    if (prev === 'p' && current.length && ((k === 'l' && /^\d/.test(line) && !/^0*1\.[ \t]/.test(line)) || (k === 't' && !TABLE_RULE.test(lines[j + 1] ?? '')))) k = 'p';
    const isNote = NOTE.test(line.trim());
    const afterNote = current.length && NOTE.test(current.at(-1).trim());
    // a line of dashes right under a paragraph line is a heading underline (setext), never a rule: it stays with
    // its text (a raw block, kept exactly), and the heading ends there
    if (current.length && !afterNote && prev === 'p' && /^ {0,3}-+[ \t]*$/.test(line)) { push(line); prev = 'h'; continue; }
    // a note line inside a block's text starts a new piece: the note belongs to the block below it
    if (current.length && isNote && !afterNote) flush(true);
    else if (current.length && !isNote && prev && !afterNote
      && (k === 'h' || k === 'f' || k === 'r' || prev === 'h' || prev === 'r' || ((k === 'l' || k === 'q' || k === 't') && k !== prev && prev !== 'i'))) flush(true);
    push(line);
    if (!isNote) { fence = fenceOpen(line); html = fence ? null : htmlOpen(line); prev = k === 'i' ? prev ?? 'p' : k; }
  }
  // a fence (or an HTML block) never closed: the blank lines at the end of the file are not part of it
  if (fence || html) while (current.length > 1 && current.at(-1).trim() === '') blanks.unshift(current.pop());
  flush(false);
  return { pieces: looseLists(out), tail: blanks };
}
/* A loose list: items with a blank line between them are one list to every Markdown reader (CommonMark, GitHub,
   pandoc), so one block here too. A piece that starts with an item of the same list (the same bullet, or a number
   followed by « . ») right after a list piece and blank lines only is joined to it, its blank lines kept. A note line
   between them ends the list, as an HTML comment does for a reader. */
const listMark = (l) => { const m = /^(?:([-*+])|\d+(\.)) \S/.exec(l ?? ''); return m ? m[1] ?? m[2] : null; };
function looseLists(list) {
  const out = []; let open = null; // the mark of the list the last piece is, when more items may join it
  // each piece is looked at once (a list of thousands of loose items is read in linear time)
  const clean = (ls) => !ls.some((l) => NOTE.test(l.trim()) || /^(```|~~~)/.test(l.trim()));
  for (const p of list) {
    const ls = p.text.split('\n'); const mark = listMark(ls[0]);
    if (open && mark === open && !p.tight && clean(ls)) { out[out.length - 1].parts.push(`\n${lines(p.blanks ?? [])}`, p.text); continue; }
    // its notes first (they belong to the list), then list lines only, with no note or fence
    let k = 0; while (k < ls.length && NOTE.test(ls[k].trim())) k += 1;
    open = listMark(ls[k]) && clean(ls.slice(k)) ? listMark(ls[k]) : null;
    out.push({ ...p, parts: [p.text] });
  }
  return out.map(({ parts, ...p }) => ({ ...p, text: parts.join('') }));
}

const lines = (list) => list.map((l) => `${l}\n`).join('');
const LAYOUT = 'layout';
/** Notes as the comment lines of a Markdown file. */
export const noteLines = (notes) => notes.flatMap((n) => [`<!-- note ${oneLine(n.author)} : ${oneLine(n.text)} -->`, ...(n.replies ?? []).map((r) => `<!-- réponse ${oneLine(r.author)} : ${oneLine(r.text)} -->`)]);

/** Markdown → { blocks: [{ type, data, notes: [{ author, text, replies: [{ author, text }] }] }] } */
export function parse(text) {
  const file = String(text ?? '');
  // a byte-order mark is a byte of the file's edge, never part of the first block
  const bom = file.startsWith('\uFEFF');
  const src = bom ? file.slice(1) : file;
  const { pieces: list, tail } = pieces(src);
  const blocks = []; let waiting = []; let inNotes = false; let gap = null; let notesText = '';
  list.forEach(({ text: piece, tight, blanks }, p) => {
    const sep = p === 0 ? null : `\n${lines(blanks)}`; // the exact text between the previous piece and this one
    if (!inNotes) { gap = sep; notesText = ''; inNotes = true; } else notesText += sep;
    const ls = piece.split('\n'); let i = 0;
    for (; i < ls.length; i += 1) {
      const m = noteMatch(ls[i].trim());
      if (!m) break;
      if (m[1] === 'note') waiting.push({ author: m[2], text: m[3], replies: [] });
      else if (waiting.length) waiting.at(-1).replies.push({ author: m[2], text: m[3] });
      else break; // a reply to no note: kept in the text as it is, never dropped nor moved
    }
    notesText += ls.slice(0, i).join('\n');
    const rest = ls.slice(i).join('\n');
    if (!rest.trim()) return; // notes alone: they belong to the next block
    if (i) notesText += '\n';
    const block = { ...markdownToBlock(rest), notes: waiting, ...(tight && !waiting.length ? { tight: true } : {}) };
    // The text as it was written: a block nobody changed is written back exactly so (spacing, wrapping, table
    // alignment, blank lines, notes…), so that only what changed moves in the file and in git.
    Object.defineProperty(block, 'source', { value: { md: rest, key: JSON.stringify([block.type, block.data]), gap, notes: { key: JSON.stringify(waiting), text: notesText }, prev: blocks.at(-1) ?? null, prevType: blocks.at(-1)?.type ?? null }, writable: true });
    blocks.push(block);
    waiting = []; inNotes = false;
  });
  const lead = list.length ? lines(list[0].blanks ?? []) : '';
  const layout = { lead, tail: tail.length ? `\n${tail.join('\n')}` : '', bom, src };
  if (!blocks.length) Object.assign(layout, { whole: file, orphans: waiting });
  else if (waiting.length) {
    // Notes after the last block: kept on it (the tools see them) and written back after it, where they were.
    for (const n of waiting) Object.defineProperty(n, 'after', { value: true });
    blocks.at(-1).notes.push(...waiting);
    layout.trailer = { key: JSON.stringify(waiting), text: `${gap ?? ''}${notesText}` };
  }
  const doc = { blocks };
  Object.defineProperty(doc, LAYOUT, { value: layout, writable: true });
  return doc;
}

/** Document → Markdown: each block's notes, then the block; a blank line between blocks. What was not changed is
    written back byte for byte: blank lines, line endings, the final newline (or its absence). */
export function serialize(doc) {
  const layout = doc[LAYOUT] ?? {};
  const { blocks } = doc;
  if (!blocks.length) return layout.whole ?? (layout.bom ? '\uFEFF' : '');
  let out = layout.lead ?? '';
  blocks.forEach((b, i) => {
    const last = i === blocks.length - 1;
    const all = b.notes ?? [];
    const before = last ? all.filter((n) => !n.after) : all; const after = last ? all.filter((n) => n.after) : [];
    const s = b.source;
    const md = s && s.key === JSON.stringify([b.type, b.data]) ? s.md : blockToMarkdown(b);
    const notes = s?.notes && s.notes.key === JSON.stringify(before) ? s.notes.text : lines(noteLines(before));
    // a block without a blank line before it keeps it only next to the same kind of block it was next to
    const gap = i === 0 ? '' : s && s.gap != null && (s.gap !== '\n' || s.prev === blocks[i - 1] || s.prevType === blocks[i - 1].type) ? s.gap : '\n\n';
    out += gap + notes + md;
    if (after.length) out += layout.trailer?.key === JSON.stringify(after) ? layout.trailer.text : `\n\n${noteLines(after).join('\n')}`;
  });
  if (layout.orphans?.length) out += `\n\n${noteLines(layout.orphans).join('\n')}`;
  out += layout.tail ?? '\n';
  return (layout.bom ? '\uFEFF' : '') + endings(out, layout.src ?? '');
}

/* The line endings of the file as it was read (CRLF, LF, a lone CR, or a mix of them): the lines before and after
   what changed keep theirs, byte for byte; the lines written anew take the file's most common one. Linear: the
   common start and end of the old and new lines, compared once. */
function endings(out, src) {
  if (!/\r/.test(src)) return out;
  const old = src.split(/(\r\n|\r|\n)/); const lines = out.split('\n');
  const was = []; const eols = [];
  for (let k = 0; k < old.length; k += 2) { was.push(old[k]); if (k + 1 < old.length) eols.push(old[k + 1]); }
  const count = {}; for (const e of eols) count[e] = (count[e] ?? 0) + 1;
  const common = Object.keys(count).sort((a, b) => count[b] - count[a])[0] ?? '\n';
  const end = new Array(lines.length - 1).fill(common);
  let a = 0; while (a < end.length && a < eols.length && lines[a] === was[a]) { end[a] = eols[a]; a += 1; }
  // the end: a matched line keeps the ending after it (the last line has none)
  for (let b = 1; lines.length - b >= a && was.length - b >= a && lines[lines.length - b] === was[was.length - b]; b += 1) if (b > 1) end[lines.length - b] = eols[was.length - b];
  return lines.map((l, k) => (k < end.length ? l + end[k] : l)).join('');
}

/** Two lists side by side that a Markdown reader would show as one (the same bullet, or both numbered with « . »,
    and no note between them, since a note's comment line ends a list): the one written anew (or the second) takes
    another bullet, as CommonMark advises; the one kept from the file stays as the person wrote it. The blocks
    changed are new objects, each knowing the block it replaces. Two numbered lists cannot be kept apart this way
    (Folio writes « 1. » only): they are returned, for the caller to refuse or to report.
    → { changed: [index…], numbered: [index of the second list…] } */
export function separateLists(blocks) {
  const changed = []; const numbered = [];
  const mark = (b) => (b?.type === 'list' ? (b.data.style === 'ordered' ? '.' : b.data.marker ?? '-') : null);
  const kept = (b) => !!b.source && b.source.key === JSON.stringify([b.type, b.data]);
  for (let i = 1; i < blocks.length; i += 1) {
    const a = blocks[i - 1]; const b = blocks[i];
    if (!mark(a) || mark(a) !== mark(b) || (b.notes ?? []).some((n) => !n.after)) continue;
    // two blocks untouched and side by side in the file already: they stay as written
    if (kept(a) && kept(b) && b.source.prev === a) continue;
    if (mark(b) === '.') { numbered.push(i); continue; }
    const k = kept(b) && !kept(a) ? i - 1 : i;
    const near = new Set([mark(blocks[k - 1]), mark(blocks[k + 1])]);
    const marker = ['-', '*', '+'].find((m) => !near.has(m));
    const { marker: _old, ...data } = blocks[k].data;
    const copy = { ...blocks[k], data: { ...data, ...(marker === '-' ? {} : { marker }) } };
    Object.defineProperty(copy, 'replaces', { value: blocks[k].replaces ?? blocks[k] });
    blocks[k] = copy; changed.push(k);
  }
  return { changed, numbered };
}
