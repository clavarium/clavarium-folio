// A file edited block by block from a page (a block editor): one path for the four formats Folio reads.
//
//   blocksOf(text, format)                 → { blocks: [{ type, data }], version }
//   applyBlocks(text, format, list, version) → the new text
//
// The page gets the blocks and a version (a short hash of the whole text), and sends back the list it wants: each
// item is { keep: i } (block i as read, unchanged) or { type, data } (new or changed; { from: i } with it keeps block
// i's place in the file: its notes, its spacing, its id in a page). THE RULE: a kept block is written back byte for
// byte from its original text; only changed and new blocks are written by the format; everything that is no block
// (a LaTeX preamble, \begin{document}, an HTML <head>, a doctype, comments, the spacing between untouched blocks)
// stays as it is. A list that keeps every block in order gives back the text unchanged, byte for byte.
//
// A raw block (what Folio does not understand) is shown read-only: it may be kept, moved or deleted, never made nor
// changed from a page. New blocks are checked as the AI's writes are (fresh: cleanBlock, the allowlists).
import { createHash } from 'node:crypto';
import { parse, noteMatch, noteLines } from './markdown.mjs';
import { texPieces, blockToLatex } from './latex.mjs';
import { fromEditorJs, toEditorJs } from './editorjs.mjs';
import { htmlPieces, blockToHtml } from './html.mjs';
import { fresh, textOf, checkImages } from './folio.mjs';

export const FORMATS = ['md', 'tex', 'json', 'html'];
/** The version of a text: a short hash of all of it. */
export const versionOf = (text) => createHash('sha256').update(String(text)).digest('hex').slice(0, 12);
const plain = (b) => ({ type: b.type, data: b.data });

// The blocks of a text, each knowing where it is: md and json keep their own objects; tex and html their [start, end)
// in the text, inside the region that holds blocks (the LaTeX document's body, the HTML <body>).
function read(text, format) {
  if (format === 'md') return { doc: parse(text) };
  if (format === 'tex') {
    const m = /\\begin\{document\}([\s\S]*?)\\end\{document\}/.exec(text);
    const start = m ? m.index + '\\begin{document}'.length : 0; const end = m ? start + m[1].length : text.length;
    return { start, end, pieces: texPieces(text.slice(start, end)).map((p) => ({ ...p, start: p.start + start, end: p.end + start })) };
  }
  if (format === 'html') { const r = htmlPieces(text, { edit: true }); return { ...r, pieces: r.pieces.filter((p) => !(p.block.type === 'raw' && noteMatch(text.slice(p.start, p.end).trim()))) }; }
  if (format === 'json') {
    let page; try { page = JSON.parse(text); } catch { page = null; }
    if (!page || typeof page !== 'object' || !Array.isArray(page.blocks)) throw new Error('this is not the JSON of a page (Editor.js): no list of blocks');
    // a page's block is typed when Folio takes it whole (its id aside); any other one is raw, kept as it is
    const blocks = page.blocks.map((b) => { const r = fromEditorJs({ blocks: [b] }); const changed = r.changed.filter((c) => !/^block ids/.test(c)); return r.blocks.length === 1 && !changed.length ? plain(r.blocks[0]) : { type: 'raw', data: { md: JSON.stringify(b) } }; });
    return { page, blocks };
  }
  throw new Error(`the format is one of ${FORMATS.join(', ')}`);
}
/* NOTES IN A LATEX OR HTML FILE (04-12): comment lines just before their block, as in Markdown: « % note Ann : … »
   (LaTeX), « <!-- note Ann : … --> » (HTML); « réponse » lines follow their note. → the notes of a gap, and which of
   its lines they are. */
const TEX_NOTE = /^%[^\S\n]*(note|réponse)\s([^:\n]*):(.*)$/;
const noteOf = (line, format) => { const t = line.trim(); if (format === 'tex') { const m = TEX_NOTE.exec(t); return m ? [t, m[1], m[2].trim(), m[3].trim()] : null; } return noteMatch(t); };
function gapNotes(gap, format) {
  const notes = []; const used = new Set();
  gap.split('\n').forEach((l, k) => {
    const m = noteOf(l, format); if (!m) return;
    if (m[1] === 'note') { notes.push({ author: m[2], text: m[3], replies: [] }); used.add(k); }
    else if (notes.length) { notes.at(-1).replies.push({ author: m[2], text: m[3] }); used.add(k); }
  });
  return { notes, used };
}
const commentOne = (s) => String(s).replace(/\s*[\r\n]+\s*/g, ' ').trim();
const noteText = (notes, format) => (format === 'tex' ? notes.flatMap((n) => [`% note ${commentOne(n.author)} : ${commentOne(n.text)}`, ...(n.replies ?? []).map((r) => `% réponse ${commentOne(r.author)} : ${commentOne(r.text)}`)]) : noteLines(notes));
// a gap with its notes replaced: its other lines as they were, the notes last, at the block's indentation
function withNotes(gap, notes, format) {
  const { used } = gapNotes(gap, format);
  const kept = gap.split('\n').filter((_, k) => !used.has(k)).join('\n');
  if (!notes.length) return kept;
  const indent = /[^\S\n]*$/.exec(kept)[0]; const body = kept.slice(0, kept.length - indent.length);
  return `${body}${body && !body.endsWith('\n') ? '\n' : ''}${noteText(notes, format).map((l) => `${indent}${l}\n`).join('')}${indent}`;
}
const listOf = (r) => r.doc?.blocks ?? r.blocks ?? r.pieces.map((p) => p.block);

/** A text → its blocks and its version. */
export function blocksOf(text, format) {
  const t = String(text ?? '');
  // a Markdown block's notes (04-12): given with it, for a page to show them under it
  const one = (b) => (format === 'md' && b.notes?.length ? { ...plain(b), notes: b.notes.map(noteOut) } : plain(b));
  const r = read(t, format);
  if (format === 'tex' || format === 'html') {
    return { blocks: r.pieces.map((p, i) => { const { notes } = gapNotes(t.slice(i ? r.pieces[i - 1].end : r.start, p.start), format); return notes.length ? { ...plain(p.block), notes: notes.map(noteOut) } : plain(p.block); }), version: versionOf(t) };
  }
  return { blocks: listOf(r).map(one), version: versionOf(t) };
}
const noteOut = (n) => ({ author: n.author, text: n.text, ...(n.replies?.length ? { replies: n.replies.map((r) => ({ author: r.author, text: r.text })) } : {}) });
/* The notes a page sent for a block: [{ author, text, replies: [{ author, text }] }], each text on one line in the file. */
function notesIn(notes) {
  const str = (x, most, what) => { if (typeof x !== 'string' || !x.trim() || x.length > most) throw new Error(`a note's ${what} is a text of 1 to ${most} characters`); return x.trim(); };
  if (!Array.isArray(notes) || notes.length > 200) throw new Error('the notes of a block are a list (200 at most)');
  return notes.map((n) => {
    const replies = n?.replies ?? [];
    if (!Array.isArray(replies) || replies.length > 200) throw new Error("a note's replies are a list (200 at most)");
    return { author: str(n?.author, 200, 'author'), text: str(n?.text, 4000, 'text'), replies: replies.map((r) => ({ author: str(r?.author, 200, 'author'), text: str(r?.text, 4000, 'text') })) };
  });
}
// a block's notes now: the ones it had written after it (at the end of the file) stay there
function notesNow(given, old) {
  const was = new Set((old ?? []).filter((n) => n.after).map((n) => JSON.stringify([n.author, n.text])));
  return given.map((n) => { if (was.has(JSON.stringify([n.author, n.text]))) Object.defineProperty(n, 'after', { value: true }); return n; });
}

/** AN HTML PAGE SHOWN AS IT IS, ITS BLOCKS EDITED IN IT (03-12): a copy of the text with « data-folio="i" » in the
    opening tag of each block Folio reads (i: its place in blocksOf's list), for a page to show it and find them. The
    copy is only ever shown, never written: what is saved goes through applyBlocks. */
export function viewOf(text) {
  const t = String(text ?? ''); const { pieces } = read(t, 'html');
  // where each mark goes: a block's « data-folio="i" », a repeated box's « data-folio-box="k" » (boxesOf)
  const marks = [];
  pieces.forEach((p, i) => { if (p.block.type !== 'raw') marks.push([p.start, ` data-folio="${i}"`]); });
  boxesOf(t).forEach((b, k) => { if (b.repeated) marks.push([b.start, ` data-folio-box="${k}"`]); });
  let out = ''; let at = 0;
  for (const [start, mark] of marks.sort((a, b) => a[0] - b[0])) {
    const name = /^<[a-zA-Z][a-zA-Z0-9-]*/.exec(t.slice(start, start + 40));
    if (!name) continue;
    const cut = start + name[0].length;
    out += `${t.slice(at, cut)}${mark}`; at = cut;
  }
  return { html: out + t.slice(at), version: versionOf(t) };
}

/** THE BOXES OF A PAGE (04-12, « macro-blocks »): each box holding blocks (a slide, a card, a column), in the order of
    the file: its [start, end), its tag and first class (its kind: « slide » for « slide on », « col » for « col warm »),
    the box it is in (`parent`, -1: none), and whether it is REPEATED (another box of the same tag and first class in
    the same parent: a card among cards, a slide among slides). */
export function boxesOf(text) {
  const t = String(text ?? '');
  const list = htmlPieces(t, { edit: true }).boxes.slice().sort((a, b) => a.start - b.start).map((b) => {
    const open = /^<([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/.exec(t.slice(b.start, Math.min(b.end, b.start + 2000)));
    const cls = /\sclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(open?.[2] ?? '');
    return { start: b.start, end: b.end, tag: (open?.[1] ?? '').toLowerCase(), class: (cls?.[1] ?? cls?.[2] ?? cls?.[3] ?? '').trim().split(/\s+/)[0] };
  });
  list.forEach((b, k) => {
    let parent = -1;
    for (let j = 0; j < list.length; j++) if (j !== k && list[j].start < b.start && list[j].end >= b.end && (parent < 0 || list[j].start > list[parent].start)) parent = j;
    b.parent = parent;
  });
  const key = (b) => `${b.parent}|${b.tag}|${b.class}`; const counts = new Map();
  for (const b of list) counts.set(key(b), (counts.get(key(b)) ?? 0) + 1);
  return list.map((b) => ({ ...b, repeated: counts.get(key(b)) > 1 }));
}

/** One repeated box copied (right after it), moved before or after the box of its kind next to it, or removed (never the
    last of its kind). The text around and inside stays byte for byte. Refused when `version` is not the text's.
    Gives the new text and the place of the box in boxesOf's new list (the copy, the one moved; -1 when removed). */
export function applyBox(text, k, op, version) {
  const t = String(text ?? '');
  if (version !== versionOf(t)) throw new Error('the file changed since it was read: read it again; nothing was written');
  const list = boxesOf(t); const b = list[k];
  if (!Number.isInteger(k) || !b) throw new Error(`box ${k} is not a box of the page`);
  if (!b.repeated) throw new Error(`box ${k} is not one of a kind repeated (a card, a slide): it is copied or moved with the page's text`);
  const kin = list.filter((x) => x.parent === b.parent && x.tag === b.tag && x.class === b.class);
  const at = kin.indexOf(b); const src = t.slice(b.start, b.end);
  // the spacing before a box: from the end of the line before it (its indentation)
  const gapOf = (x) => { let i = x.start; while (i > 0 && /[^\S\n]/.test(t[i - 1])) i -= 1; return t[i - 1] === '\n' ? t.slice(i - 1, x.start) : t.slice(i, x.start); };
  let out; let pos;
  if (op === 'copy') { const gap = gapOf(b); out = t.slice(0, b.end) + gap + src + t.slice(b.end); pos = b.end + gap.length; }
  else if (op === 'up' || op === 'down') {
    const o = kin[op === 'up' ? at - 1 : at + 1];
    if (!o) throw new Error(`box ${k} is already the ${op === 'up' ? 'first' : 'last'} of its kind`);
    const [x, y] = op === 'up' ? [o, b] : [b, o];
    out = t.slice(0, x.start) + t.slice(y.start, y.end) + t.slice(x.end, y.start) + t.slice(x.start, x.end) + t.slice(y.end);
    pos = op === 'up' ? x.start : x.start + (y.end - y.start) + (y.start - x.end);
  } else if (op === 'remove') {
    if (kin.length < 2) throw new Error('the last box of its kind is kept: change its text instead');
    const gap = gapOf(b); out = t.slice(0, b.start - gap.length) + t.slice(b.end); pos = -1;
  } else throw new Error('a box is copied, moved up or down, or removed (op: copy, up, down, remove)');
  const now = boxesOf(out);
  return { text: out, box: pos < 0 ? -1 : now.findIndex((x) => x.start === pos) };
}

/** The list a page sent, checked against the blocks read: [{ keep } | { block, from }]. `opts.root`/`opts.path`: the
    folder and the file, to check its image files as the AI's writes are (checkImages). */
function checked(list, blocks, format, opts) {
  if (!Array.isArray(list)) throw new Error('give the list of blocks');
  const seen = new Set();
  const index = (i, what) => {
    if (!Number.isInteger(i) || i < 0 || i >= blocks.length) throw new Error(`${what} ${i} is not a block of the file (0 to ${blocks.length - 1})`);
    if (seen.has(i)) throw new Error(`block ${i} is given twice`);
    seen.add(i); return i;
  };
  const out = list.map((item) => {
    const notes = item?.notes === undefined ? undefined : format !== 'json' ? notesIn(item.notes) : (() => { throw new Error("a page's notes are kept beside it, never in its JSON"); })();
    if (item?.keep !== undefined) return { keep: index(item.keep, 'keep'), notes };
    if (item?.type === 'raw') throw new Error('a raw block is kept as it is: it cannot be made or changed from a page (edit it as text)');
    // a page's headings are of level 2 to 4: a level 1 is refused, never moved in silence
    if (format === 'json' && item?.type === 'header' && Number(item.data?.level) === 1) throw new Error("a page's headings are of level 2, 3 or 4 (not 1)");
    // HTML has six heading levels: checked as a level-2 heading, its own level put back
    const level = format === 'html' && item?.type === 'header' && [1, 2, 3, 4, 5, 6].includes(Number(item.data?.level)) ? Number(item.data.level) : null;
    const [b] = fresh(level ? { ...item, data: { ...item.data, level: 2 } } : item, { spans: format === 'html' });
    if (level) b.data.level = level;
    return { block: b, from: item.from === undefined ? null : index(item.from, 'from'), notes };
  });
  if (opts.root && opts.path) checkImages(opts.root, opts.path, out.filter((x) => x.block).map((x) => x.block));
  return out;
}

/** The new text: the blocks of `list`, kept ones byte for byte. Refused when `version` is not the text's (the file
    changed since the page read it). */
export function applyBlocks(text, format, list, version, opts = {}) {
  const t = String(text ?? '');
  if (version !== versionOf(t)) throw new Error('the file changed since it was read: read it again; nothing was written');
  const r = read(t, format); const blocks = listOf(r);
  const items = checked(list, blocks, format, opts);
  if (format === 'md') {
    const old = r.doc.blocks;
    r.doc.blocks = items.map((x) => {
      if (x.keep !== undefined) { const b = old[x.keep]; if (x.notes) b.notes = notesNow(x.notes, b.notes); return b; }
      const was = x.from == null ? [] : old[x.from].notes;
      return { ...x.block, notes: x.notes ? notesNow(x.notes, was) : was };
    });
    return textOf(r.doc).text;
  }
  if (format === 'json') {
    if (items.every((x, k) => x.keep === k) && items.length === blocks.length) return t;
    const out = items.map((x) => {
      if (x.keep !== undefined) return r.page.blocks[x.keep]; // the same object, as it was
      const [b] = toEditorJs({ blocks: [x.block] }).blocks;
      if (!b) throw new Error(`a page holds no ${x.block.type} block`);
      const id = x.from == null ? undefined : r.page.blocks[x.from]?.id;
      return id === undefined ? b : { id, ...b };
    });
    // the page's other fields (time, version…) as they were, its indentation and its last line break too
    const indent = /^[{[][^\S\n]*\n([ \t]+)/.exec(t)?.[1] ?? (t.trim().includes('\n') ? 2 : 0);
    return JSON.stringify({ ...r.page, blocks: out }, null, indent) + (/\n$/.test(t) ? '\n' : '');
  }
  // tex and html: the text up to the first block, then each block with what was before it in the file (its notes,
  // its blank lines) or a blank line when it is new, then what followed the last block, to the end of the file
  const { pieces } = r;
  // a block changed in its place keeps its own opening tag when it had one with its look (a class, a style)
  const render = format === 'tex' ? (b) => blockToLatex(b) : (b, from) => {
    const html = blockToHtml(b, { spans: true }); const open = from == null ? null : pieces[from].block.open;
    if (!open || pieces[from].block.type !== b.type) return html;
    /* an element of text (a span, a cell…: html.mjs leaf): its own tags around the new text */
    const leafName = pieces[from].block.leaf;
    if (leafName && b.type === 'paragraph') return `${open}${html.replace(/^<p>/, '').replace(/<\/p>$/, '')}</${leafName}>`;
    const was = /^<([a-zA-Z0-9]+)/.exec(open)[1].toLowerCase(); const now = /^<([a-zA-Z0-9]+)[^>]*>/.exec(html);
    return now && now[1].toLowerCase() === was ? open + html.slice(now[0].length) : html;
  };
  if (r.nested) return readsBack(boxed(t, r, items, render, format), format, items, pieces);
  const lead = (i) => t.slice(i ? pieces[i - 1].end : r.start, pieces[i].start);
  // the first block takes the spacing the file had before its first block
  const edge = pieces.length ? /^\s*/.exec(lead(0))[0] : r.start ? '\n' : '';
  let out = t.slice(0, r.start); let prev = null;
  items.forEach((x, k) => {
    const i = x.keep ?? x.from;
    let before = i == null ? (k ? '\n\n' : edge) : k || !i ? lead(i) : edge + lead(i).trimStart();
    // a block that no longer follows the one it followed: a blank line before it, so that it never runs into the one
    // now before it (two LaTeX paragraphs would become one)
    // (a block changed in its place, of the same type, keeps its spacing)
    const inPlace = prev === i - 1 && (x.keep !== undefined || x.block.type === pieces[i].block.type);
    if (i != null && k && !inPlace && !/\n[^\S\n]*\n/.test(before)) before = `\n\n${before.trimStart()}`;
    if (x.notes) before = withNotes(before, x.notes, format);
    out += before + (x.keep !== undefined ? t.slice(pieces[i].start, pieces[i].end) : render(x.block, x.from));
    prev = i ?? null;
  });
  out += t.slice(pieces.length ? pieces.at(-1).end : r.start, r.end) + t.slice(r.end);
  return readsBack(out, format, items, pieces);
}
// the text must read back as the same blocks, in the same places (as the AI's writes are checked)
function readsBack(out, format, items, pieces) {
  const back = listOf(read(out, format));
  if (back.length !== items.length || items.some((x, k) => back[k].type !== (x.block ?? pieces[x.keep].block).type)) throw new Error('this list would not read back as written (a block would run into another one); nothing was written');
  return out;
}

/* AN HTML PAGE BUILT OF BOXES (03-12: slides, columns, cards): what lies between its blocks holds the boxes' own tags,
   so it never travels with a block. Every piece of it stays where it was, in order; each block goes into a slot
   between them. The blocks that keep their order (the longest run of them in the file's order) stay in their own
   slot; one moved or new goes right after the block before it in the list, in that block's box (the first ones of the
   list, before the first that stayed). A deleted block leaves its box as it was. */
function boxed(t, r, items, render, format) {
  const { pieces } = r; const n = pieces.length;
  const origin = items.map((x) => x.keep ?? x.from ?? null);
  // the longest run of original places in increasing order (patience sorting), by item
  const tails = []; const link = new Array(items.length).fill(-1);
  origin.forEach((o, k) => {
    if (o == null) return;
    let lo = 0; let hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (origin[tails[mid]] < o) lo = mid + 1; else hi = mid; }
    if (lo) link[k] = tails[lo - 1];
    tails[lo] = k;
  });
  const stays = new Set(); for (let k = tails.length ? tails.at(-1) : -1; k >= 0; k = link[k]) stays.add(k);
  const slot = new Array(items.length).fill(null);
  items.forEach((_, k) => { slot[k] = stays.has(k) ? origin[k] : k ? slot[k - 1] : null; });
  const first = Math.min(...[...stays].map((k) => origin[k]), n ? n - 1 : 0);
  for (let k = 0; k < items.length && slot[k] == null; k += 1) slot[k] = stays.size ? first : 0;
  const slots = Math.max(n, 1);
  const bySlot = Array.from({ length: slots }, () => []);
  items.forEach((x, k) => bySlot[slot[k]].push(x));
  // a box left with no block (all of its blocks deleted) goes as a whole: its tags would read as a raw block
  const filled = new Set(); items.forEach((_, k) => filled.add(slot[k]));
  const gone = (r.boxes ?? []).filter((b) => { const inside = pieces.map((p, j) => (p.start >= b.start && p.end <= b.end ? j : -1)).filter((j) => j >= 0); return !inside.some((j) => filled.has(j)); });
  const cut = (a, z) => { let text = ''; let at = a; for (const b of gone.filter((g) => g.end > a && g.start < z).sort((x, y) => x.start - y.start)) { if (b.start > at) text += t.slice(at, b.start); at = Math.max(at, b.end); } return text + (at < z ? t.slice(at, z) : ''); };
  const gap = (j) => cut(j ? pieces[j - 1].end : r.start, j < n ? pieces[j].start : r.end);
  let out = t.slice(0, r.start);
  // a block's notes go with it (the gap before it, in the file, holds them): a gap whose first block is no longer its
  // own loses them; each block that moved or is new gets its own written before it
  const own = (x) => { if (x.notes) return x.notes; const o = x.keep ?? x.from; return o == null ? [] : gapNotes(t.slice(o ? pieces[o - 1].end : r.start, pieces[o].start), format).notes; };
  for (let j = 0; j < slots; j += 1) {
    let g = n ? gap(j) : t.slice(r.start, r.end);
    const head = bySlot[j][0];
    if (n && !(head && (head.keep ?? head.from) === j && !head.notes)) g = withNotes(g, head ? own(head) : [], format);
    out += g;
    const indent = /\n([^\S\n]*)$/.exec(g)?.[1] ?? '';
    bySlot[j].forEach((x, k) => {
      if (k) { out += `\n${indent}`; for (const l of noteText(own(x), format)) out += `${l}\n${indent}`; }
      out += x.keep !== undefined ? t.slice(pieces[x.keep].start, pieces[x.keep].end) : render(x.block, x.from).replace(/\n/g, `\n${indent}`);
    });
  }
  if (n) out += gap(n);
  return out + t.slice(r.end);
}
