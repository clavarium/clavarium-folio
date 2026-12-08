// Editing from a page (edit.mjs): kept blocks byte for byte, only what changed is written, raw blocks read-only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blocksOf, applyBlocks, versionOf, viewOf, boxesOf, applyBox } from '../server/edit.mjs';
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
  assert.deepEqual(types(TEX, 'tex'), ['raw', 'header', 'paragraph', 'paragraph', 'table', 'list', 'formule']);
  // (a block inside a box of the page, the div, is read too: 03-12)
  assert.deepEqual(types(HTML, 'html'), ['header', 'paragraph', 'raw', 'paragraph', 'list', 'raw', 'table', 'delimiter']);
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
  assert.ok(html.includes('  <blockquote>\n    <p>Cité</p>\n    <footer>— Moi</footer>\n  </blockquote>') && !html.includes('<table>'));
  assert.ok(html.indexOf('<p>Un') < html.indexOf('<h1>') && html.includes('<script>alert("<p>")</script>'));
  assert.deepEqual(blocksOf(html, 'html').blocks.map((b) => b.type), ['paragraph', 'header', 'raw', 'paragraph', 'list', 'raw', 'quote', 'delimiter']);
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

test('edit: an HTML page built of boxes (slides, columns, cards): its blocks read inside them, every box kept where it was', () => {
  const deck = '<!doctype html>\n<html><head><style>.slide{display:none}</style></head>\n<body>\n\n<section class="slide on">\n<h1>Vision <span class="k">produit</span></h1>\n<p class="sub">Où on va</p>\n</section>\n\n<section class="slide">\n<h2>Le problème</h2>\n<ul class="big">\n<li><b>Hybride</b> : intrusion</li>\n<li>Droits valides</li>\n</ul>\n</section>\n\n<section class="slide">\n<h2>Pour qui</h2>\n<div class="cols">\n<div class="col"><h3>Défense</h3><p>Administrations</p></div>\n<div class="col warm"><h3>Marques</h3><p><em>à confirmer</em></p></div>\n</div>\n</section>\n\n<div class="nav"><button id="p">‹</button></div>\n<script>go(0)</script>\n</body>\n</html>\n';
  const { blocks } = blocksOf(deck, 'html');
  assert.deepEqual(blocks.map((b) => b.type), ['header', 'paragraph', 'header', 'list', 'header', 'header', 'paragraph', 'header', 'paragraph', 'raw', 'raw']);
  assert.equal(blocks[0].data.text, 'Vision <span class="k">produit</span>', 'its coloured word, kept');
  assert.equal(blocks[1].data.text, 'Où on va');
  assert.deepEqual(blocks[3].data.items, ['**Hybride** : intrusion', 'Droits valides']);
  // kept whole: byte for byte
  assert.equal(edit(deck, 'html', keepAll), deck);
  // a text changed in a card: its look (class) kept, every box and the script as they were
  const one = edit(deck, 'html', (b) => b.map((x, i) => (i === 1 ? { type: 'paragraph', data: { text: 'Où **nous** allons' }, from: 1 } : i === 3 ? { type: 'list', data: { style: 'unordered', items: ['Hybride', 'Droits', 'Narratif'] }, from: 3 } : { keep: i })));
  assert.equal(one, deck.replace('<p class="sub">Où on va</p>', '<p class="sub">Où <strong>nous</strong> allons</p>').replace('<ul class="big">\n<li><b>Hybride</b> : intrusion</li>\n<li>Droits valides</li>\n</ul>', '<ul class="big">\n  <li>Hybride</li>\n  <li>Droits</li>\n  <li>Narratif</li>\n</ul>'));
  // a new paragraph after a card's title stays in that card; a block moved up goes after the one before it, in its box
  const two = edit(deck, 'html', (b) => [...b.slice(0, 8).map((_, i) => ({ keep: i })), { type: 'paragraph', data: { text: 'Nouveau' } }, { keep: 8 }, { keep: 9 }, { keep: 10 }]);
  assert.match(two, /<div class="col warm"><h3>Marques<\/h3>\n<p>Nouveau<\/p><p><em>à confirmer<\/em><\/p><\/div>/);
  assert.equal((two.match(/<section/g) ?? []).length, 3);
  // a whole card deleted: its box goes too, the others stay
  const three = edit(deck, 'html', (b) => b.map((_, i) => i).filter((i) => i !== 7 && i !== 8).map((i) => ({ keep: i })));
  assert.ok(!three.includes('col warm') && three.includes('<div class="col"><h3>Défense</h3>') && three.includes('<script>go(0)</script>'));
  assert.deepEqual(blocksOf(three, 'html').blocks.map((b) => b.type), ['header', 'paragraph', 'header', 'list', 'header', 'header', 'paragraph', 'raw', 'raw']);
  // an on… handler on a block, or a class on an image: still raw
  assert.deepEqual(blocksOf('<section><p onclick="x()">a</p><img class="c" src="x.png" alt="x"><p>b</p></section>', 'html').blocks.map((b) => b.type), ['raw', 'raw', 'paragraph']);
  // converting a page (not editing it) reads no box and keeps no class: nothing lost in silence
  assert.deepEqual(htmlPieces('<div class="x"><p class="y">a</p></div>').pieces.map((p) => p.block.type), ['raw']);
});

test('edit: an HTML page shown as it is, each block it reads marked with its place (never written)', () => {
  const page = '<html><body>\n<section class="s"><h1>Vision <span class="k">x</span></h1>\n<p class="sub">Où</p>\n<ul class="big"><li>a</li></ul></section>\n<script>go()</script>\n</body></html>';
  const { html, version } = viewOf(page);
  assert.equal(version, blocksOf(page, 'html').version);
  assert.equal(html, page.replace('<h1>', '<h1 data-folio="0">').replace('<p class="sub">', '<p data-folio="1" class="sub">').replace('<ul class="big">', '<ul data-folio="2" class="big">'));
});

test('edit: a coloured word of a page (<span class>) is read and written back by its block editor, and nowhere else', async () => {
  const page = '<body>\n<h1>Vision <span class="k">produit</span></h1>\n<p>Un <span style="color:red" title=\'t\'>mot</span> rouge</p>\n<p>Un <span onclick="x()">piège</span></p>\n</body>\n';
  const { blocks, version } = blocksOf(page, 'html');
  assert.deepEqual(blocks.slice(0, 2).map((b) => b.data.text), ['Vision <span class="k">produit</span>', 'Un <span style="color:red" title="t">mot</span> rouge']);
  assert.equal(blocks[2].type, 'raw', 'a span with a handler: raw, never a block');
  // changed inside the word, after it: the word keeps its look; the other blocks byte for byte
  const out = applyBlocks(page, 'html', [{ type: 'header', data: { text: 'Vision <span class="k">produit neuf</span> !', level: 1 }, from: 0 }, { keep: 1 }, { keep: 2 }], version);
  assert.equal(out, page.replace('<h1>Vision <span class="k">produit</span></h1>', '<h1>Vision <span class="k">produit neuf</span> !</h1>'));
  // the word taken away: a plain heading
  assert.match(applyBlocks(page, 'html', [{ type: 'header', data: { text: 'Vision produit', level: 1 }, from: 0 }, { keep: 1 }, { keep: 2 }], version), /<h1>Vision produit<\/h1>/);
  // never a handler, never a span left open
  assert.throws(() => applyBlocks(page, 'html', [{ type: 'header', data: { text: 'V <span onclick="x()">p</span>', level: 1 }, from: 0 }, { keep: 1 }, { keep: 2 }], version), /not HTML Folio writes/);
  assert.throws(() => applyBlocks(page, 'html', [{ type: 'header', data: { text: 'V <span class="k">p', level: 1 }, from: 0 }, { keep: 1 }, { keep: 2 }], version));
  // a Markdown file: a span is still not Folio's
  assert.throws(() => applyBlocks('# T\n', 'md', [{ type: 'paragraph', data: { text: 'a <span class="k">b</span>' } }], versionOf('# T\n')), /not HTML Folio writes/);
  // outside the editor (a page read as blocks, not edited), a span is what it was: raw
  assert.equal(htmlPieces('<h1>V <span class="k">p</span></h1>').pieces[0].block.type, 'raw');
});

test('edit: a repeated box of a page (a card, a slide) copied, moved, removed; the rest byte for byte', () => {
  const page = '<body>\n<section class="slide on">\n<h2>Un</h2>\n<div class="cols">\n  <div class="col"><h3>A</h3><p>a</p></div>\n  <div class="col warm"><h3>B</h3><p>b</p></div>\n</div>\n</section>\n<section class="slide">\n<h2>Deux</h2>\n</section>\n<div class="nav"><button>›</button></div>\n</body>\n';
  const boxes = boxesOf(page); const v = versionOf(page);
  assert.deepEqual(boxes.map((b) => [b.tag, b.class, b.parent, b.repeated]), [['section', 'slide', -1, true], ['div', 'cols', 0, false], ['div', 'col', 1, true], ['div', 'col', 1, true], ['section', 'slide', -1, true]]);
  // its view marks each repeated box
  assert.equal((viewOf(page).html.match(/data-folio-box=/g) ?? []).length, 4);
  // a card copied right after it, with its indentation
  const c = applyBox(page, 2, 'copy', v);
  assert.equal(c.text, page.replace('<div class="col"><h3>A</h3><p>a</p></div>\n', '<div class="col"><h3>A</h3><p>a</p></div>\n  <div class="col"><h3>A</h3><p>a</p></div>\n'));
  assert.equal(c.box, 3);
  // the second card moved up: the two swapped, what is between them kept
  assert.equal(applyBox(page, 3, 'up', v).text, page.replace('<div class="col"><h3>A</h3><p>a</p></div>\n  <div class="col warm"><h3>B</h3><p>b</p></div>', '<div class="col warm"><h3>B</h3><p>b</p></div>\n  <div class="col"><h3>A</h3><p>a</p></div>'));
  // the first slide moved down: after the second
  const d = applyBox(page, 0, 'down', v);
  assert.ok(d.text.indexOf('<h2>Deux</h2>') < d.text.indexOf('<h2>Un</h2>'));
  assert.equal(boxesOf(d.text)[d.box].start, d.text.indexOf('<section class="slide on">'));
  // a card removed, its line with it
  assert.equal(applyBox(page, 3, 'remove', v).text, page.replace('\n  <div class="col warm"><h3>B</h3><p>b</p></div>', ''));
  // refused: a box that is not repeated, the first moved up, an old version
  assert.throws(() => applyBox(page, 1, 'copy', v), /not one of a kind repeated/);
  assert.throws(() => applyBox(page, 2, 'up', v), /already the first/);
  assert.throws(() => applyBox(page, 2, 'copy', 'old'), /changed since/);
});

test('edit: the notes of a Markdown block read, answered, added, removed; the rest byte for byte', () => {
  const md = '# Titre\n\n<!-- note Toi : source, les statuts 2024 -->\nUn paragraphe.\n\nDeux.\n';
  const { blocks, version } = blocksOf(md, 'md');
  assert.deepEqual(blocks[1].notes, [{ author: 'Toi', text: 'source, les statuts 2024' }]);
  assert.equal(blocks[0].notes, undefined);
  // a reply added to it, a note added on « Deux. »
  const out = applyBlocks(md, 'md', [{ keep: 0 }, { keep: 1, notes: [{ ...blocks[1].notes[0], replies: [{ author: 'IA', text: 'vu,\nmerci' }] }] }, { keep: 2, notes: [{ author: 'Toi', text: 'à relire' }] }], version);
  assert.equal(out, '# Titre\n\n<!-- note Toi : source, les statuts 2024 -->\n<!-- réponse IA : vu, merci -->\nUn paragraphe.\n\n<!-- note Toi : à relire -->\nDeux.\n');
  // removed, and a block changed keeps its notes unless told
  const back = blocksOf(out, 'md');
  assert.equal(applyBlocks(out, 'md', [{ keep: 0 }, { keep: 1, notes: [] }, { keep: 2 }], back.version), '# Titre\n\nUn paragraphe.\n\n<!-- note Toi : à relire -->\nDeux.\n');
  assert.match(applyBlocks(out, 'md', [{ keep: 0 }, { keep: 1 }, { type: 'paragraph', data: { text: 'Trois.' }, from: 2 }], back.version), /<!-- note Toi : à relire -->\nTrois\.\n$/);
  // refused: an empty text, notes in another format
  assert.throws(() => applyBlocks(md, 'md', [{ keep: 0, notes: [{ author: 'Toi', text: ' ' }] }, { keep: 1 }, { keep: 2 }], version), /a note's text/);
  const html = '<body><p>Un.</p></body>';
  assert.equal(applyBlocks(html, 'html', [{ keep: 0, notes: [] }], versionOf(html)), html);
});

test('edit: a plain LaTeX tabular is a table to edit; one with more (\\multicolumn) stays raw', () => {
  const tex = '\\begin{document}\n\\begin{tabular}{lr}\n\\hline\nA & B \\\\\n\\hline\n1 & 2 \\\\\n\\hline\n\\end{tabular}\n\n\\begin{tabular}{ll}\n\\multicolumn{2}{c}{X} \\\\\n\\end{tabular}\n\\end{document}\n';
  const { blocks, version } = blocksOf(tex, 'tex');
  assert.deepEqual(blocks.map((b) => b.type), ['table', 'raw']);
  assert.deepEqual(blocks[0].data, { withHeadings: true, content: [['A', 'B'], ['1', '2']], align: ['l', 'r'] });
  // kept, byte for byte; changed, written as Folio writes a table, and read back the same
  assert.equal(applyBlocks(tex, 'tex', [{ keep: 0 }, { keep: 1 }], version), tex);
  const out = applyBlocks(tex, 'tex', [{ type: 'table', data: { ...blocks[0].data, content: [['A', 'B'], ['1', '2b']] }, from: 0 }, { keep: 1 }], version);
  assert.deepEqual(blocksOf(out, 'tex').blocks[0].data.content, [['A', 'B'], ['1', '2b']]);
});

test('edit: notes of a LaTeX or HTML file are comment lines before their block; they move with it, a new one is written', () => {
  const html = '<!doctype html>\n<html><body>\n<!-- note Toi : vérifier -->\n<!-- réponse IA : vu -->\n<h2>Titre</h2>\n<p>Un.</p>\n</body></html>\n';
  const tex = '\\documentclass{article}\n\\begin{document}\n% note Toi : vérifier\n% réponse IA : vu\n\\section{Titre}\n\nUn.\n\\end{document}\n';
  for (const [f, text, line] of [['html', html, '<!-- note Toi : nouvelle -->'], ['tex', tex, '% note Toi : nouvelle']]) {
    const { blocks, version } = blocksOf(text, f);
    assert.deepEqual(blocks.map((b) => b.type), ['header', 'paragraph'], f);
    assert.deepEqual(blocks[0].notes, [{ author: 'Toi', text: 'vérifier', replies: [{ author: 'IA', text: 'vu' }] }], f);
    assert.equal(applyBlocks(text, f, [{ keep: 0 }, { keep: 1 }], version), text, f);
    const added = applyBlocks(text, f, [{ keep: 0 }, { keep: 1, notes: [{ author: 'Toi', text: 'nouvelle' }] }], version);
    assert.ok(added.includes(`${line}\n`), added);
    assert.deepEqual(blocksOf(added, f).blocks[1].notes, [{ author: 'Toi', text: 'nouvelle' }], f);
    // moved: its notes with it; removed: gone
    const moved = blocksOf(applyBlocks(text, f, [{ keep: 1 }, { keep: 0 }], version), f).blocks;
    assert.equal(moved[1].notes[0].text, 'vérifier', f);
    const gone = applyBlocks(text, f, [{ keep: 0, notes: [] }, { keep: 1 }], version);
    assert.ok(!gone.includes('vérifier') && !gone.includes('vu'), gone);
  }
  // in a page of boxes, a note moved with its block into another box
  const cards = '<body>\n<div class="c"><h3>A</h3><!-- note X : a --><p>a</p></div>\n<div class="c"><h3>B</h3><p>b</p></div>\n</body>\n';
  const r = blocksOf(cards, 'html');
  const out = applyBlocks(cards, 'html', [{ keep: 0 }, { keep: 2 }, { keep: 3 }, { keep: 1 }], r.version);
  const back = blocksOf(out, 'html').blocks;
  assert.deepEqual(back.map((b) => b.notes?.[0]?.text ?? null), [null, null, null, 'a'], out);
  assert.throws(() => applyBlocks('{"blocks":[{"type":"paragraph","data":{"text":"a"}}]}', 'json', [{ keep: 0, notes: [] }], versionOf('{"blocks":[{"type":"paragraph","data":{"text":"a"}}]}')), /beside/);
});

test('a page: every element of text is edited -- a span, a div, a cell of a table it cannot read whole -- its own tags written back as they were; nothing else moves (08-12)', () => {
  const page = '<!doctype html>\n<html><body>\n<div class="card">\n<span class="tag" data-x="1">Nouveau</span>\n<div class="price">12 <b>€</b></div>\n</div>\n<table class="t">\n<tr><td colspan="2" class="w">Total</td></tr>\n<tr><td>A</td><td style="color:red">B</td></tr>\n</table>\n<button onclick="go()">Go</button>\n<svg><text>x</text></svg>\n</body></html>\n';
  const { blocks, version } = blocksOf(page, 'html');
  const texts = blocks.filter((b) => b.type === 'paragraph').map((b) => b.data.text);
  assert.deepEqual(texts, ['Nouveau', '12 **€**', 'Total', 'A', 'B'], 'a span, a div of text, each cell (bold as Folio writes it)');
  assert.ok(!texts.some((x) => /Go|x/.test(x)), 'never a button, never an svg');
  /* the view marks them: a page can make them editable */
  assert.equal((viewOf(page).html.match(/data-folio="/g) ?? []).length, blocks.filter((b) => b.type !== 'raw').length);
  /* each changed: its own tag kept, every other byte as it was */
  const change = (from, to) => blocks.map((b, i) => (b.type === 'paragraph' && b.data.text === from ? { type: 'paragraph', data: { text: to }, from: i } : { keep: i }));
  let out = applyBlocks(page, 'html', change('Nouveau', 'Neuf'), version);
  assert.equal(out, page.replace('>Nouveau<', '>Neuf<'));
  out = applyBlocks(page, 'html', change('Total', 'Somme *HT*'), version);
  assert.equal(out, page.replace('>Total<', '>Somme <em>HT</em><'));
  out = applyBlocks(page, 'html', change('B', 'Bé'), version);
  assert.equal(out, page.replace('red">B<', 'red">Bé<'));
  /* nothing changed: the page byte for byte */
  assert.equal(applyBlocks(page, 'html', blocks.map((_, i) => ({ keep: i })), version), page);
});

test('a page: a table read whole stays one table; an element with a handler or no text is never edited (08-12)', () => {
  const page = '<table><tr><th>a</th></tr><tr><td>b</td></tr></table>\n<span onclick="x()">no</span>\n<span class="e"></span>\n';
  const { blocks } = blocksOf(page, 'html');
  assert.deepEqual(blocks.map((b) => b.type), ['table', 'raw', 'raw']);
});
