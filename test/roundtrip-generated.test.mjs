// Documents generated from the block registry, read and written in every format: what Folio says it keeps, it keeps.
// Deterministic (seeded); FOLIO_FUZZ=N runs N documents per seed instead of the default, FOLIO_SEED picks the seed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempDir } from './helpers.mjs';
import { parse, serialize } from '../server/markdown.mjs';
import { toLatex, fromLatex } from '../server/latex.mjs';
import { toEditorJs, fromEditorJs, inlineToHtml } from '../server/editorjs.mjs';
import { blockToMarkdown } from '../server/blocks.mjs';
// Two blocks are the same when they show the same: compared by their HTML as Folio writes it (an escape that changes
// nothing shown, « \\[ » for « [ » where no link can start, is the same block).
const shown = (b) => (b.type === 'table' ? JSON.stringify(b.data.content.map((r) => r.map((c) => inlineToHtml(c)))) : b.type === 'formule' ? b.data.tex
  : JSON.stringify(toEditorJs({ blocks: [{ ...b, notes: [] }] }).blocks.map((x) => [x.type, x.data])));
import { verbs } from '../server/folio.mjs';

const COUNT = Number(process.env.FOLIO_FUZZ) || 150;
const SEED = Number(process.env.FOLIO_SEED) || 20261202;
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; }; }

const WORDS = ['Le', 'site', 'été', 'association', 'Noël', 'œuvre', 'naïve', '2025', '100', 'ça', 'cœur', 'Zürich', 'déjà', 'à', 'et', 'pour', 'membres', 'année', 'x', 'y'];
const MARKS = ['.', ',', ';', ':', '!', '?', '%', '&', '#', '(', ')', '«', '»', '—', '–', '-', "'", '"', '/', '+', '=', '*', '_', '`', '$', '~', '^', '{', '}', '|', '\\', '<', '>', '[', ']', '@'];
function generator(r) {
  const pick = (a) => a[Math.floor(r() * a.length)];
  const word = () => (r() < 0.15 ? pick(MARKS) : '') + pick(WORDS) + (r() < 0.2 ? pick(MARKS) : '');
  const plainText = (n) => Array.from({ length: 1 + Math.floor(r() * n) }, word).join(' ');
  const inline = (n) => Array.from({ length: 1 + Math.floor(r() * n) }, () => {
    const k = r();
    if (k < 0.1) return `**${plainText(3)}**`;
    if (k < 0.18) return `*${plainText(3)}*`;
    if (k < 0.25) return `\`${plainText(2).replace(/`/g, '')}\``;
    if (k < 0.32) return `[${plainText(2).replace(/[[\]]/g, '')}](https://exemple.org/${pick(WORDS).normalize('NFD').replace(/[^\w]/g, '')})`;
    return word();
  }).join(' ');
  const block = () => {
    const k = r();
    if (k < 0.15) return { type: 'header', data: { text: plainText(5).replace(/[#*_`[\]\\<>]/g, ''), level: 2 + Math.floor(r() * 3) } };
    if (k < 0.5) return { type: 'paragraph', data: { text: inline(12) } };
    if (k < 0.62) return { type: 'list', data: { style: r() < 0.5 ? 'ordered' : 'unordered', items: Array.from({ length: 1 + Math.floor(r() * 4) }, () => inline(5)) } };
    if (k < 0.7) return { type: 'quote', data: { text: inline(8), caption: r() < 0.5 ? plainText(3).replace(/[*_`[\]\\<>]/g, '') : '' } };
    if (k < 0.75) return { type: 'delimiter', data: {} };
    if (k < 0.85) return { type: 'table', data: { withHeadings: true, content: Array.from({ length: 2 + Math.floor(r() * 3) }, () => Array.from({ length: 2 }, () => inline(3))) } };
    if (k < 0.9) return { type: 'formule', data: { tex: pick(['x^2', '\\frac{a}{b}', '\\sum_{i=1}^n i', '\\alpha + \\beta']) } };
    return { type: 'frise', data: { items: Array.from({ length: 1 + Math.floor(r() * 3) }, () => ({ date: String(1900 + Math.floor(r() * 125)), texte: plainText(4).replace(/[|\\`*_[\]<>]/g, '') })) } };
  };
  return () => Array.from({ length: 1 + Math.floor(r() * 8) }, block);
}

test('generated documents: the tools write what they accept, and it reads back the same', () => {
  const r = rng(SEED); const doc = generator(r); let written = 0;
  for (let n = 0; n < COUNT; n += 1) {
    const dir = tempDir('folio-gen-'); writeFileSync(join(dir, 'd.md'), ''); const v = verbs(dir);
    for (const b of doc()) {
      try { v.insert('d.md', 'start', undefined, [b]); written += 1; } catch { continue; } // refused: never half-written
      const file = readFileSync(join(dir, 'd.md'), 'utf8');
      assert.equal(serialize(parse(file)), file, `the file reads and writes back byte for byte:\n${file}`);
    }
  }
  assert.ok(written > COUNT, `most generated blocks are accepted (${written})`);
});

test('generated documents: Markdown → LaTeX → Markdown and Markdown → page → Markdown keep every block they do not name', () => {
  const r = rng(SEED + 1); const doc = generator(r); const problems = [];
  for (let n = 0; n < COUNT; n += 1) {
    const md = serialize({ blocks: doc().map((b) => ({ ...b, notes: [] })) });
    const blocks = parse(md).blocks;
    const report = []; const tex = toLatex({ blocks }, { report });
    if (!report.length) {
      const back = fromLatex(tex).blocks;
      const i = back.length !== blocks.length ? -1 : back.findIndex((b, k) => shown(b) !== shown(blocks[k]));
      if (back.length !== blocks.length || i >= 0) problems.push(i < 0 ? `tex: ${blocks.length} blocks → ${back.length}` : `tex: ${blockToMarkdown(blocks[i])}\n  → ${blockToMarkdown(back[i])}`);
    }
    const page = toEditorJs({ blocks });
    if (!page.skipped.length) {
      const again = fromEditorJs(JSON.stringify({ blocks: page.blocks }));
      if (!again.skipped.length && !again.changed?.length && (again.blocks.length !== blocks.length || again.blocks.some((b, i) => shown(b) !== shown(blocks[i])))) {
        const i = again.blocks.findIndex((b, k) => !blocks[k] || shown(b) !== shown(blocks[k]));
        problems.push(again.blocks.length !== blocks.length ? `page: ${blocks.length} blocks → ${again.blocks.length}` : `page: ${blockToMarkdown(blocks[i])}\n  → ${blockToMarkdown(again.blocks[i])}`);
      }
    }
  }
  assert.deepEqual(problems.slice(0, 12), [], `${problems.length} documents changed`);
});
