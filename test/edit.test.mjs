// Editing from a page (edit.mjs): kept blocks byte for byte, only what changed is written, raw blocks read-only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blocksOf, applyBlocks, versionOf } from '../server/edit.mjs';
import { htmlPieces } from '../server/html.mjs';
import { run } from '../bin/folio.mjs';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempDir } from './helpers.mjs';

const MD = '---\ntitle: x\n---\n\n## Projet\n\n<!-- note Ann : vu -->\nLe  site,\nsur deux lignes.\n\n- un\n- deux\n\n```js\nx()\n```\n\n| A | B |\n|:-|-:|\n| 1 | 2 |\n';
const TEX = '\\documentclass{article}\n% préambule\n\\usepackage{amsmath}\n\\title{T}\n\\begin{document}\n\\maketitle\n\n\\section{Projet}\nLe site, \\textbf{gras}.\n\n% note Ann : vu\nSecond   paragraphe.\n\n\\begin{tabular}{l}\na \\\\\n\\end{tabular}\n\n\\begin{itemize}\n  \\item un\n  \\item deux\n\\end{itemize}\n\n\\[\nx^2\n\\]\n\\end{document}\n';
const TEX_CRLF = TEX.replace(/\n/g, '\r\n');
const HTML = '<!DOCTYPE html>\n<html>\n<head><meta charset="utf-8"><title>T</title>\n<style>p { color: red }</style></head>\n<body>\n  <h1>Titre</h1>\n  <p>Un <strong>mot</strong>, <a href="https://x.fr">lien</a>.</p>\n\n  <!-- commentaire -->\n  <div class="x"><p>dans</p></div>\n  <ul><li>a</li><li>b</li></ul>\n  <script>alert("<p>")</script>\n  <table><tr><th>A</th></tr><tr><td>1</td></tr></table>\n  <hr>\n</body>\n</html>\n';
const JSON_PAGE = `${JSON.stringify({ time: 1700000000000, blocks: [{ id: 'a1', type: 'header', data: { text: 'Titre', level: 2 } }, { id: 'b2', type: 'paragraph', data: { text: 'Un <b>mot</b>' } }, { id: 'c3', type: 'gallery', data: { x: 1 } }, { type: 'list', data: { style: 'unordered', items: [{ content: 'a', items: [] }] } }], version: '2.28.0' }, null, 2)}\n`;
const ALL = { md: MD, tex: TEX, html: HTML, json: JSON_PAGE };

const keepAll = (blocks) => blocks.map((_, i) => ({ keep: i }));
const edit = (text, format, f) => { const { blocks, version } = blocksOf(text, format); return applyBlocks(text, format, f(blocks), version); };
// the bytes before and after a change are the original's, at both ends
const onlyBetween = (a, b, inserted) => {
  let s = 0; while (s < a.length && a[s] === b[s]) s += 1;
  let e = 0; while (e < a.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e += 1;
  assert.ok(b.slice(s, b.length - e).includes(inserted) || b.length - e - s <= inserted.length + 4, JSON.stringify(b.slice(s, b.length - e)));
  return [a.slice(s, a.length - e), b.slice(s, b.length - e)];
};

test('edit: a list that keeps every block in order gives the text back, byte for byte, in each format', () => {
  for (const [format, text] of Object.entries({ ...ALL, crlf: TEX_CRLF, frag: 'Un.\n\n\\begin{quote}x\\end{quote}\n', bare: '<p>a</p><p>b</p>' })) {
    const f = { crlf: 'tex', frag: 'tex', bare: 'html' }[format] ?? format;
    const { blocks, version } = blocksOf(text, f);
    assert.equal(version, versionOf(text));
    assert.ok(blocks.length > 1, format);
    assert.equal(applyBlocks(text, f, keepAll(blocks), version), text, format);
  }
});

test('edit: blocks read in each format, the rest raw', () => {
  const types = (text, f) => blocksOf(text, f).blocks.map((b) => b.type);
  assert.deepEqual(types(MD, 'md'), ['raw', 'header', 'paragraph', 'list', 'raw', 'table']);
  assert.deepEqual(types(TEX, 'tex'), ['raw', 'header', 'paragraph', 'paragraph', 'raw', 'list', 'formule']);
  assert.deepEqual(types(HTML, 'html'), ['header', 'paragraph', 'raw', 'raw', 'list', 'raw', 'table', 'delimiter']);
  assert.deepEqual(types(JSON_PAGE, 'json'), ['header', 'paragraph', 'raw', 'list']);
  assert.equal(blocksOf(HTML, 'html').blocks[1].data.text, 'Un **mot**, [lien](https://x.fr).');
});

test('edit: one change rewrites only its block; the bytes before and after stay', () => {
  for (const [format, text] of Object.entries({ md: MD, tex: TEX, crlf: TEX_CRLF, html: HTML })) {
    const f = format === 'crlf' ? 'tex' : format;
    const out = edit(text, f, (blocks) => blocks.map((b, i) => (b.type === 'paragraph' && i === blocks.findIndex((x) => x.type === 'paragraph') ? { type: 'paragraph', data: { text: 'Nouveau **texte**' }, from: i } : { keep: i })));
    const [was, now] = onlyBetween(text, out, 'Nouveau');
    assert.match(now, { md: /^Nouveau \*\*texte\*\*$/, tex: /^Nouveau \\textbf\{texte\}$/, crlf: /^Nouveau \\textbf\{texte\}$/, html: /^Nouveau <strong>texte<\/strong>$/ }[format], format);
    assert.ok(!/Nouveau/.test(was), format);
  }
  // json: the page's other fields and blocks unchanged, the changed one keeps its id
  const out = JSON.parse(edit(JSON_PAGE, 'json', (blocks) => blocks.map((b, i) => (i === 1 ? { type: 'paragraph', data: { text: 'Deux **mots**' }, from: 1 } : { keep: i }))));
  const was = JSON.parse(JSON_PAGE);
  assert.deepEqual(out.blocks[1], { id: 'b2', type: 'paragraph', data: { text: 'Deux <strong>mots</strong>' } });
  assert.deepEqual({ ...out, blocks: null }, { ...was, blocks: null });
  assert.deepEqual([out.blocks[0], ...out.blocks.slice(2)], [was.blocks[0], ...was.blocks.slice(2)]);
});

test('edit: insert, delete and move; the preamble, the head and what is between untouched blocks stay', () => {
  // tex: a new paragraph at the start, the formula deleted, the list moved before the section
  const tex = edit(TEX, 'tex', () => [{ type: 'paragraph', data: { text: 'Avant.' } }, { keep: 0 }, { keep: 5 }, { keep: 1 }, { keep: 2 }, { keep: 3 }, { keep: 4 }]);
  assert.ok(tex.startsWith('\\documentclass{article}\n% préambule\n\\usepackage{amsmath}\n\\title{T}\n\\begin{document}\nAvant.\n\n\\maketitle\n\n\\begin{itemize}'), tex);
  assert.ok(!tex.includes('x^2') && tex.endsWith('\\end{tabular}\n\\end{document}\n'), tex);
  assert.ok(tex.includes('% note Ann : vu\nSecond   paragraphe.'));
  // a moved paragraph never runs into another one: a blank line before it
  const swap = edit('A.\nB.\n\n\\section{S}\nC.\n', 'tex', () => [{ keep: 2 }, { keep: 1 }, { keep: 0 }]);
  assert.equal(swap, 'C.\n\n\\section{S}\n\nA.\nB.\n');
  // html: a block moved, one deleted, one inserted; the head and the script untouched
  const html = edit(HTML, 'html', (b) => [{ keep: 1 }, { keep: 0 }, ...b.slice(2, 6).map((_, i) => ({ keep: i + 2 })), { type: 'quote', data: { text: 'Cité', caption: 'Moi' } }, { keep: 7 }]);
  assert.ok(html.startsWith(HTML.slice(0, HTML.indexOf('<body>') + 6)));
  assert.ok(html.includes('<blockquote>\n  <p>Cité</p>\n  <footer>— Moi</footer>\n</blockquote>') && !html.includes('<table>'));
  assert.ok(html.indexOf('<p>Un') < html.indexOf('<h1>') && html.includes('<script>alert("<p>")</script>'));
  assert.deepEqual(blocksOf(html, 'html').blocks.map((b) => b.type), ['paragraph', 'header', 'raw', 'raw', 'list', 'raw', 'quote', 'delimiter']);
  // md: notes move with their block; a block inserted between two kept ones
  const md = edit(MD, 'md', () => [{ keep: 0 }, { keep: 2 }, { keep: 1 }, { type: 'header', data: { text: 'Nouveau', level: 3 } }, { keep: 3 }]);
  assert.equal(md, '---\ntitle: x\n---\n\n<!-- note Ann : vu -->\nLe  site,\nsur deux lignes.\n\n## Projet\n\n### Nouveau\n\n- un\n- deux\n');
  // json: a block Folio does not know stays where it is in the list, as it was
  const json = JSON.parse(edit(JSON_PAGE, 'json', () => [{ keep: 2 }, { type: 'delimiter', data: {} }, { keep: 0 }]));
  assert.deepEqual(json.blocks, [{ id: 'c3', type: 'gallery', data: { x: 1 } }, { type: 'delimiter', data: {} }, { id: 'a1', type: 'header', data: { text: 'Titre', level: 2 } }]);
});

test('edit: refused when the file changed since it was read, or the list is not valid', () => {
  for (const [format, text] of Object.entries(ALL)) {
    const { blocks, version } = blocksOf(text, format);
    assert.throws(() => applyBlocks(`${text} `, format, keepAll(blocks), version), /changed since it was read/);
    assert.throws(() => applyBlocks(text, format, keepAll(blocks), undefined), /changed since it was read/);
    assert.throws(() => applyBlocks(text, format, [{ keep: 0 }, { keep: 0 }], version), /given twice/);
    assert.throws(() => applyBlocks(text, format, [{ keep: blocks.length }], version), /not a block/);
    assert.throws(() => applyBlocks(text, format, [{ type: 'paragraph', data: { text: '<script>x</script>' } }], version), /not HTML Folio writes/);
    assert.throws(() => applyBlocks(text, format, [{ type: 'paragraph', data: { text: '[x](javascript:alert(1))' } }], version), /not safe/);
  }
  assert.throws(() => blocksOf('{}', 'json'), /not the JSON of a page/);
  assert.throws(() => blocksOf('x', 'docx'), /format is one of/);
  assert.throws(() => edit(HTML, 'html', () => [{ type: 'frise', data: { items: [{ date: '2020', texte: 'x' }] } }]), /no HTML form/);
  assert.throws(() => edit(JSON_PAGE, 'json', () => [{ type: 'formule', data: { tex: 'x' } }]), /page holds no formule/);
  // html keeps its six heading levels
  assert.match(edit(HTML, 'html', () => [{ type: 'header', data: { text: 'Cinq', level: 5 } }]), /<h5>Cinq<\/h5>/);
});

test('edit: a raw block can only be kept, moved or deleted: never made nor changed from a page', () => {
  for (const [format, text] of Object.entries(ALL)) {
    const { blocks, version } = blocksOf(text, format);
    const r = blocks.findIndex((b) => b.type === 'raw');
    assert.ok(r >= 0, format);
    assert.throws(() => applyBlocks(text, format, blocks.map((b, i) => (i === r ? { type: 'raw', data: { md: 'changé' } } : { keep: i })), version), /raw block is kept as it is/);
    assert.throws(() => applyBlocks(text, format, [...keepAll(blocks), { type: 'raw', data: { md: '<script>x</script>' } }], version), /raw block is kept as it is/);
    // kept elsewhere, it is the same bytes
    const moved = applyBlocks(text, format, [{ keep: r }, ...keepAll(blocks).filter((x) => x.keep !== r)], version);
    if (format !== 'json') assert.ok(moved.includes(blocks[r].data.md.replace(/^`+latex\n|\n`+$/g, '')), format);
  }
});

test('edit: in HTML, script, style, on… attributes and unknown tags stay raw, never a block', () => {
  const html = '<p onclick="x()">a</p>\n<p style="color:red">b</p>\n<p>c <span>d</span></p>\n<p>e <a href="javascript:alert(1)">f</a></p>\n<p>g <a href="/x" onmouseover="y()">h</a></p>\n<script>document.write("<p>i</p>")</script>\n<style>p{}</style>\n<img src="x.png" onerror="z()">\n<img src="javascript:alert(1)">\n<iframe src="https://x.fr"></iframe>\n<form><input name="q"></form>\n<ul><li class="x">j</li></ul>\n<SCRIPT>unclosed <p>k</p>';
  const { pieces } = htmlPieces(html);
  assert.equal(pieces.length, 13);
  assert.deepEqual(pieces.map((p) => p.block.type), Array(13).fill('raw'));
  for (const p of pieces) assert.equal(p.block.data.md, html.slice(p.start, p.end));
  // the script that never closes runs to the end of the file, as a browser reads it
  assert.ok(pieces.at(-1).block.data.md.endsWith('<p>k</p>'));
  assert.equal(edit(html, 'html', keepAll), html);
  // the allowed form of each stays a block
  assert.deepEqual(htmlPieces('<p>a <b>b</b> <a href="/x">c</a></p><img src="x.png" alt="x"><ol start="2"><li>a</li></ol>').pieces.map((p) => p.block.type), ['paragraph', 'image', 'list']);
});

test('edit: folio convert reads and writes .html', () => {
  const dir = tempDir();
  writeFileSync(join(dir, 'a.html'), HTML);
  const said = run(['--dir', dir, 'convert', 'a.html', 'a.md']);
  assert.match(said, /blocks written to .*a\.md/);
  const md = readFileSync(join(dir, 'a.md'), 'utf8');
  assert.match(md, /^# Titre\n\nUn \*\*mot\*\*/); // an h1 is a « # » heading
  assert.match(md, /```html\n<script>alert\("<p>"\)<\/script>\n```/); // raw HTML kept as code in Markdown, never live
  run(['--dir', dir, 'convert', 'a.md', 'b.html']);
  const back = readFileSync(join(dir, 'b.html'), 'utf8');
  assert.match(back, /<h1>Titre<\/h1>\n\n<p>Un <strong>mot<\/strong>/);
  assert.ok(!back.includes('<script>'));
});
