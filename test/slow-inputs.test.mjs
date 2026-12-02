// One test for every reader: text built to be slow (each special character or opening, repeated) is read quickly.
// A new reader is added to READERS; a new special character to PIECES. Rule of the code: no pattern that can go back
// over the text it reads (nested or overlapping repeats) on text that comes from outside.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempDir } from './helpers.mjs';
import { parse, serialize } from '../server/markdown.mjs';
import { toLatex, fromLatex, inlineToLatex, latexToInline } from '../server/latex.mjs';
import { fromEditorJs, toEditorJs, inlineToHtml, htmlToInline } from '../server/editorjs.mjs';
import { safeMath, svgProblem, allowedLink } from '../server/allow.mjs';
import { verbs } from '../server/folio.mjs';

const PIECES = ['<a ', '<a href="', '<!--', '<![CDATA[', '<?', '[', '](', '[a](', '![', '`', '``', '*', '**', '_', '__', '~~', '$', '$$', '\\', '\\\\',
  '&#', '&#x', '&amp;', '{', '}', '|', ' ', '\t', '\n', '\n\n', '- ', '\n- ', '1. ', '> ', '\n> ', '# ', '---', '```', '~~~', '<svg ', '<style>', 'url(', '%', '^^', '\\begin{', '\\textbf{', '\\href{', ':', '"', "'", '<b>', '</b>', '  \n', 'a ', 'é'];
const N = 20000;
const inputs = () => PIECES.flatMap((p) => [p.repeat(Math.ceil(N / p.length)), `x${p}`.repeat(Math.ceil(N / (p.length + 1))), `${p}a${p}`.repeat(Math.ceil(N / (2 * p.length + 1)))]);
const READERS = {
  'markdown parse+serialize': (t) => serialize(parse(t)),
  'latex from': (t) => fromLatex(t), 'latex to': (t) => toLatex(parse(t)), 'latex inline': (t) => latexToInline(inlineToLatex(t)),
  'editor.js': (t) => toEditorJs(fromEditorJs(JSON.stringify({ blocks: [{ type: 'paragraph', data: { text: t } }] }))), 'html inline': (t) => htmlToInline(inlineToHtml(t)),
  'math list': (t) => safeMath(t), 'svg list': (t) => svgProblem(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg">${t}</svg>`)), 'link list': (t) => allowedLink(t, ['web', 'relative']),
};

for (const [name, read] of Object.entries(READERS)) {
  test(`slow inputs: ${name} reads every built text quickly`, () => {
    for (const t of inputs()) {
      const start = process.hrtime.bigint();
      try { read(t); } catch { /* refused is fine: quickly */ }
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      assert.ok(ms < 1500, `${name}: ${JSON.stringify(t.slice(0, 24))}… took ${Math.round(ms)} ms`);
    }
  });
}

test('slow inputs: the tools refuse or write every built text quickly', () => {
  const dir = tempDir('folio-slow-'); writeFileSync(join(dir, 'd.md'), '## T\n\nx\n'); const v = verbs(dir);
  for (const t of inputs()) {
    const start = process.hrtime.bigint();
    try { const p = JSON.parse(v.read('d.md', 't/1')).print; v.replace('d.md', 't/1', p, { type: 'paragraph', data: { text: t } }); writeFileSync(join(dir, 'd.md'), '## T\n\nx\n'); } catch { /* refused */ }
    try { v.search('d.md', t.slice(0, 200)); } catch { /* refused */ }
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    assert.ok(ms < 1500, `tools: ${JSON.stringify(t.slice(0, 24))}… took ${Math.round(ms)} ms`);
  }
});
