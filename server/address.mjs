// Finding a block without any marker in the file: its chapter and its rank in it (« calendrier/2 »), and a short
// print of its text. The print is what makes a write safe: if the block changed since it was read (someone typed,
// a block was added above it), the address may point elsewhere or the text differs, and the write is refused; the
// writer reads the outline again. Never a write in the wrong place.
import { blockToMarkdown } from './blocks.mjs';

// Latin (and Greek) letters without their accents, digits, and the letters (with their marks) and digits of any
// other script (« Война и мир » is « война-и-мир », its « й » kept whole): a heading in Cyrillic, Greek, Arabic or
// Chinese gets an address a person reads, never an anonymous « sans-titre-N ». Fullwidth letters and digits are
// read as their plain forms (« 第２章 » is « 第2章 »), and a letter of no script (the Japanese long mark « ー ») stays.
// What is left (punctuation, symbols, emoji) separates words. Cut at 40 whole letters (grapheme clusters, after
// composing): a long Korean or Hindi heading never ends on half a syllable.
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
export const slug = (text) => {
  const s = String(text).replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).toLowerCase().normalize('NFD')
    .replace(/(?<![^\p{Script=Latin}\p{Script=Greek}\p{Script=Common}])[\u0300-\u036f]+/gu, '')
    .replace(/[*_`[\]()]/g, '').replace(/(?:(?![a-z0-9])(?!(?=\p{Script=Common})\p{L})[\p{Script=Latin}\p{Script=Common}]|[^\p{L}\p{N}\p{M}])+/gu, '-').replace(/^-|-$/g, '').normalize('NFC');
  if (s.length <= 40) return s || 'sans-titre';
  let out = ''; let n = 0;
  for (const { segment } of GRAPHEMES.segment(s)) { if (n === 40) break; out += segment; n += 1; }
  return out;
};

/** Every block's address, in order: a heading is its chapter's own address; the others are chapter/rank. Every
    address is unique: a chapter name already used (« debut » included, the chapter before the first heading, and « start », the word the tools take for the top of the file) gets
    the first free number (calendrier-2, then calendrier-2-2 for a heading « Calendrier 2 » after two « Calendrier »). */
export function addresses(blocks) {
  const used = new Set(['debut', 'start']); let chapter = 'debut'; let rank = 0;
  // the last number tried for each name: the numbers below it are all taken (used only grows), so the search goes on
  // from there; linear, never a search from 2 for each of thousands of twins
  const next = new Map();
  return blocks.map((b) => {
    if (b.type === 'header') {
      const base = slug(b.data.text); let n = next.get(base) ?? 1;
      chapter = base; while (used.has(chapter)) { n += 1; chapter = `${base}-${n}`; }
      next.set(base, n); used.add(chapter); rank = 0;
      return chapter;
    }
    rank += 1;
    return `${chapter}/${rank}`;
  });
}

const fnv = (text) => {
  let h = 0x811c9dc5;
  for (const c of text) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
};

/** A short print of a note (its author and text): a reply checks it, the notes being outside the block's print. */
export const notePrint = (note) => fnv(`${note.author}\u0000${note.text}`);

/** A short print of a block's text (FNV-1a, base 36): enough to tell it changed. */
export const print = (block) => fnv(blockToMarkdown(block));

/** The prints of all the blocks of a file. A block whose text appears more than once in the file (two headings
    « Calendrier », two paragraphs « Oui. ») has a print that also holds the blocks around it and its rank among them: when a twin is added
    above it and addresses shift, the print at its old address no longer matches, and the write is refused. */
export function prints(blocks) {
  const md = blocks.map(blockToMarkdown); const count = new Map();
  for (const t of md) count.set(t, (count.get(t) ?? 0) + 1);
  // and its rank among its twins: in a run of identical blocks, the neighbours alone would not tell them apart
  const seen = new Map();
  return md.map((t, i) => {
    if (count.get(t) === 1) return fnv(t);
    const k = (seen.get(t) ?? 0) + 1; seen.set(t, k);
    return fnv(`\u0001${md[i - 1] ?? ''}\u0000${t}\u0000${md[i + 1] ?? ''}\u0000${k}`);
  });
}

/** The block at an address, checked against its print; { index } or { error }. */
export function locate(blocks, address, expected) {
  const index = addresses(blocks).indexOf(address);
  if (index < 0) return { error: `no block at ${address}: read the outline again` };
  if (expected !== undefined && prints(blocks)[index] !== expected) return { error: `the block at ${address} changed since it was read: read it again` };
  return { index };
}
