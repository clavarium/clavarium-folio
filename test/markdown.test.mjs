// Markdown: blocks read and written back byte for byte, notes, lists, tables, front matter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { addresses, locate, print, slug } from '../server/address.mjs';
import { KINDS, blockToMarkdown, cleanBlock, overLimit } from '../server/blocks.mjs';
import { parse, serialize } from '../server/markdown.mjs';
import { SAMPLE, block, fast, lone, same, types } from './helpers.mjs';

test('folio-mcp answers --version and --dir like the other tools', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(execFileSync(process.execPath, [new URL('../server/folio.mjs', import.meta.url).pathname, '--version'], { encoding: 'utf8' }).trim(), pkg.version);
});

test('a LaTeX formula is a block of its own, written between $$ lines', () => {
  const text = 'Avant.\n\n$$\n\\int_0^1 x^2\\,dx = \\frac{1}{3}\n$$\n\nAprès.\n';
  const doc = parse(text);
  assert.deepEqual(doc.blocks.map((b) => b.type), ['paragraph', 'formule', 'paragraph']);
  assert.equal(doc.blocks[1].data.tex, '\\int_0^1 x^2\\,dx = \\frac{1}{3}');
  doc.blocks[1].data.tex = 'a^2 + b^2 = c^2';
  assert.equal(serialize(doc), 'Avant.\n\n$$\na^2 + b^2 = c^2\n$$\n\nAprès.\n');
});

test('setext-h2-read-as-paragraph-and-rule: a dash underline stays with its text, never paragraph + rule', () => {
  for (const md of ['Intro text\n---\n\nPara\n', 'Intro\n-\n']) {
    const doc = parse(md);
    assert.ok(!doc.blocks.some((b) => b.type === 'delimiter'), JSON.stringify(doc.blocks));
    assert.equal(doc.blocks[0].type, 'raw');
    assert.equal(doc.blocks[0].data.md, md.split('\n\n')[0].replace(/\n$/, ''));
    assert.equal(serialize(doc), md);
  }
  // a rule after a blank line, or after a heading or a list, is still a rule
  assert.equal(parse('Para\n\n---\n').blocks[1].type, 'delimiter');
  assert.equal(parse('- a\n---\n').blocks[1].type, 'delimiter');
});

test('piped-table-column-count-unchecked: a piped table of a shape GFM does not read stays raw', () => {
  for (const md of [
    '| a | b |\n|---|\n| 1 | 2 |\n', // a rule of 1 column under 2
    '| a | b |\n|   |   |\n| 1 | 2 |\n', // rule cells without a dash
    '| a | b |\n| :: | -- |\n| 1 | 2 |\n', // an invalid rule cell
    '| a |\n|---|\n| 1 | 2 |\n', // a row past the header
    '| a |\n|---|\n| 1 | `x|y` |\n',
  ]) {
    const doc = parse(md);
    assert.deepEqual(doc.blocks.map((b) => b.type), ['raw'], md);
    assert.equal(serialize(doc), md);
  }
  // the good shapes are still tables, a short row padded as GFM does
  const t = parse('| a | b |\n|:--|--:|\n| 1 |\n').blocks[0];
  assert.equal(t.type, 'table');
  assert.deepEqual(t.data.content, [['a', 'b'], ['1', '']]);
  assert.deepEqual(t.data.align, ['l', 'r']);
});

test('joinbreaks-quadratic-long-list-or-quote: many continuation lines parse in linear time', () => {
  for (const md of [`- x\n${'y\n'.repeat(160000)}`, '> y\n'.repeat(160000), `- x\n${'y  \n'.repeat(80000)}`]) {
    fast('parse', () => assert.equal(serialize(parse(md)), md));
  }
  // the hard breaks still read as before
  assert.equal(parse('- a\\\n  b\n- c  \n  d\n').blocks[0].data.items.join('|'), 'a\\\nb|c\\\nd');
});

test('blank-run-trim-quadratic-in-fence-or-comment: a long blank run inside a fence or a comment', () => {
  for (const md of [`\`\`\`\n${'\n'.repeat(80000)}x\n\`\`\`\n`, `<!--\n${'\n'.repeat(80000)}x\n-->\n`]) {
    fast('parse', () => assert.equal(serialize(parse(md)), md));
  }
});

test('slug-drops-cyrillic-breve-kana-long-mark-fullwidth-digits: those letters and digits stay in the address', () => {
  const doc = parse('## Война и мир\n\n## コーヒーの淹れ方\n\n## 第１章\n\n## 第２章\n\n## Chapitre ２\n\n## Ελληνικά\n\n## Café\n');
  assert.deepEqual(addresses(doc.blocks), ['война-и-мир', 'コーヒーの淹れ方', '第1章', '第2章', 'chapitre-2', 'ελληνικα', 'cafe']);
  // 第２章 keeps its address when 第１章 is gone
  assert.deepEqual(addresses(parse('## 第２章\n').blocks), ['第2章']);
});

test('slug-truncation-splits-hangul-syllables-and-graphemes: a long heading is cut on whole letters', () => {
  const ko = slug('대한민국의 역사와 문화에 관한 아주 긴 제목입니다 정말로 깁니다 그리고 조금 더 길게 써 봅니다');
  assert.equal(ko, ko.normalize('NFC'));
  assert.ok(!/[ᄀ-ᇿ]/.test(ko), ko); // no lone jamo
  assert.ok(ko.startsWith('대한민국의-역사와-문화에-관한-아주-긴-제목입니다'), ko);
  assert.equal([...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(ko)].length, 40);
  const long = 'भारत के बारे में एक बहुत लंबा शीर्षक जो चालीस अक्षरों से अधिक है';
  const whole = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(long.replace(/ /g, '-'))].map((s) => s.segment);
  assert.equal(slug(long), whole.slice(0, 40).join('')); // the first 40 whole letters, marks included
  // Latin is cut at 40 letters, as before
  assert.equal(slug('a'.repeat(60)), 'a'.repeat(40));
});

test('adjacent-same-marker-lists-merge-in-markdown-readers: a loose list in a file is one list block', () => {
  for (const [md, items] of [['- a\n\n- b\n\n- c\n', ['a', 'b', 'c']], ['1. a\n\n1. b\n', ['a', 'b']], ['* a\n* b\n\n\n* c\n', ['a', 'b', 'c']]]) {
    const doc = parse(md);
    assert.equal(doc.blocks.length, 1, md); assert.equal(doc.blocks[0].type, 'list', md); assert.deepEqual(doc.blocks[0].data.items, items, md);
  }
  // another bullet, or a note's comment line between them, makes two lists for a reader too
  assert.equal(parse('- a\n\n* b\n').blocks.length, 2);
  assert.equal(parse('- a\n\n<!-- note Ann : vu -->\n- b\n').blocks.length, 2);
  // a note on the list itself stays on it, and the list stays whole
  const noted = parse('<!-- note Ann : vu -->\n- a\n\n- b\n');
  assert.equal(noted.blocks.length, 1); assert.equal(noted.blocks[0].notes.length, 1); assert.deepEqual(noted.blocks[0].data.items, ['a', 'b']);
  // read in linear time: a loose list of thousands of items (the first way of joining them took over a minute)
  const t0 = Date.now(); const long = parse(Array.from({ length: 20000 }, (_, i) => `- item ${i}`).join('\n\n'));
  assert.equal(long.blocks.length, 1); assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
});

test('every kind of block is read', () => {
  const types = parse(SAMPLE).blocks.map((b) => b.type);
  assert.deepEqual(types, ['header', 'paragraph', 'list', 'list', 'quote', 'delimiter', 'image', 'table', 'chiffres', 'frise', 'cartes', 'bouton', 'raw', 'header', 'raw']);
});

test('a file read then written is the same file', () => {
  assert.equal(serialize(parse(SAMPLE)), SAMPLE);
});

test('the data is in the Boussole shape', () => {
  const b = parse(SAMPLE).blocks;
  assert.deepEqual(b[0], { type: 'header', data: { text: 'Projet', level: 2 }, notes: [] });
  assert.deepEqual(b[3].data, { style: 'ordered', items: ['un', 'deux'] });
  assert.deepEqual(b[4].data, { text: 'Un logiciel gratuit.', caption: 'La présidente' });
  assert.deepEqual(b[6].data, { alt: 'Le local', chemin: 'images/local.webp', legende: 'Notre local' });
  assert.deepEqual(b[7].data.content[2], ['1.1', 'juin | juillet']);
  assert.deepEqual(b[8].data.items[1], { valeur: '340', libelle: 'membres' });
  assert.deepEqual(b[10].data.items[1], { icone: '👥', titre: 'Membres', texte: 'Inscriptions', lien: '' });
  assert.deepEqual(b[11].data, { texte: 'Adhérer', lien: 'https://exemple.org/adherer', style: 'principal' });
});

test('a code block keeps its blank lines and stays raw', () => {
  const raw = parse(SAMPLE).blocks[12];
  assert.equal(raw.data.md, '```\nnpm install\n\nnpm test\n```');
});

test('notes and their replies belong to the block below them', () => {
  const p = parse(SAMPLE).blocks[1];
  assert.deepEqual(p.notes, [{ author: 'Ann', text: 'source, les statuts 2024 (article 3)', replies: [{ author: 'Bob', text: 'vu' }] }]);
});

test('a note on its own paragraph still goes to the next block', () => {
  const doc = parse('<!-- note Ann : à part -->\n\nUn texte.\n');
  assert.equal(doc.blocks.length, 1);
  assert.equal(doc.blocks[0].notes[0].text, 'à part');
});

test('a note cannot close its comment early', () => {
  const doc = parse('Texte.\n');
  doc.blocks[0].notes.push({ author: 'Ann', text: 'piège --> <script>', replies: [] });
  const again = parse(serialize(doc));
  assert.equal(again.blocks.length, 1);
  assert.equal(again.blocks[0].notes[0].text, 'piège —> <script>');
});

test('a block from outside is checked against its kind', () => {
  assert.equal(cleanBlock({ type: 'script', data: {} }), null);
  assert.equal(cleanBlock({ type: 'bouton', data: { texte: 'Go', lien: 'javascript:alert(1)' } }), null);
  assert.deepEqual(cleanBlock({ type: 'header', data: { text: 'T', level: 9 } }), { type: 'header', data: { text: 'T', level: 4 } });
  assert.equal(cleanBlock({ type: 'chiffres', data: { items: Array(9).fill({ valeur: '1', libelle: 'x' }) } }).data.items.length, 6);
  for (const type of Object.keys(KINDS)) assert.ok(KINDS[type].label, type);
});

test('addresses: chapter and rank, a heading named twice gets a number', () => {
  const doc = parse('Intro.\n\n## Calendrier\n\nUn.\n\nDeux.\n\n## Calendrier\n\nTrois.\n');
  assert.deepEqual(addresses(doc.blocks), ['debut/1', 'calendrier', 'calendrier/1', 'calendrier/2', 'calendrier-2', 'calendrier-2/1']);
});

test('a write on a changed block is refused, never misplaced', () => {
  const doc = parse('## A\n\nUn.\n\nDeux.\n');
  const seen = print(doc.blocks[2]);
  assert.deepEqual(locate(doc.blocks, 'a/2', seen), { index: 2 });
  doc.blocks.splice(1, 0, { type: 'paragraph', data: { text: 'Inséré.' }, notes: [] }); // someone added a block above
  assert.match(locate(doc.blocks, 'a/2', seen).error, /changed/);
  assert.match(locate(doc.blocks, 'z/9').error, /no block/);
});

test('an untouched block is written back exactly; a changed one in the clean form', () => {
  const text = '| a |  b|\n|:--|--:|\n| 1 | |\n\n> une citation\n> sur deux lignes\n';
  const doc = parse(text);
  assert.equal(serialize(doc), text);
  doc.blocks[1].data.text = 'changée';
  assert.equal(serialize(doc), '| a |  b|\n|:--|--:|\n| 1 | |\n\n> changée\n');
});

test('md-bytes-not-exact-file-edges: empty file, no final newline, CRLF, blank lines kept', () => {
  for (const text of ['', 'abc', '# T\r\n\r\npara\r\n', '\n\na\n', 'a\n\n\nb\n', 'a\n\n', 'a  \n  \nb\n', '## A\r\n\r\nUn.\r\n\r\n- x\r\n- y']) same(text);
});

test('md-bytes-not-exact-file-edges: fences unclosed, longer, indented closer', () => {
  for (const text of ['```js\ncode\n\nmore\n', '````\n```\nx\n```\n````\n', '```\na\n  ```\n\nb\n', '```js\ncode\n\nmore\n\n\n']) same(text);
  assert.deepEqual(parse('````\n```\nx\n```\n````\n').blocks.map((b) => b.type), ['raw']);
  assert.deepEqual(parse('```\na\n  ```\n\nb\n').blocks.map((b) => b.type), ['raw', 'paragraph']);
});

test('md-bytes-not-exact-file-edges: a changed block keeps the line endings and the edges of the file', () => {
  const doc = parse('\r\nUn.\r\n\r\n\r\nDeux.');
  doc.blocks[1].data.text = 'Trois.';
  assert.equal(serialize(doc), '\r\nUn.\r\n\r\n\r\nTrois.');
});

test('notes-misplaced-or-lost: a note after the last block stays after it', () => {
  same('a\n\n<!-- note A : x -->\n');
  const doc = parse('a\n\n<!-- note A : x -->\n');
  assert.equal(doc.blocks[0].notes[0].text, 'x'); // the tools see it, on the last block
});

test('notes-misplaced-or-lost: a file of notes only keeps them', () => {
  same('<!-- note A : x -->\n');
  same('\n<!-- note A : x -->\n<!-- réponse B : y -->\n\n');
});

test('notes-misplaced-or-lost: a reply to no note is kept where it is', () => {
  same('<!-- réponse B : y -->\na\n');
  same('<!-- note A : x -->\na\n\n<!-- réponse B : y -->\nb\n');
  const doc = parse('<!-- note A : x -->\na\n\n<!-- réponse B : y -->\nb\n');
  assert.deepEqual(doc.blocks[0].notes[0].replies, []); // not moved onto the note of another block
  assert.match(serialize(doc), /<!-- réponse B : y -->\nb/);
});

test('notes-misplaced-or-lost: a note line inside a paragraph is a note on the block below it', () => {
  same('a\n<!-- note A : x -->\nb\n');
  const doc = parse('a\n<!-- note A : x -->\nb\n');
  assert.deepEqual(doc.blocks.map((b) => [b.type, b.notes.length]), [['paragraph', 0], ['paragraph', 1]]);
  assert.equal(doc.blocks[1].data.text, 'b');
  // a note added later on that block still reads back on it
  doc.blocks[1].notes.push({ author: 'C', text: 'z', replies: [] });
  assert.deepEqual(parse(serialize(doc)).blocks[1].notes.map((n) => n.text), ['x', 'z']);
});

test('notes: a note on a moved or deleted neighbour is never carried onto another block', () => {
  const doc = parse('<!-- note A : x -->\nUn.\n\nDeux.\n\n<!-- note B : y -->\n');
  doc.blocks.push({ type: 'paragraph', data: { text: 'Trois.' }, notes: [] }); // the noted block is no longer the last
  const again = parse(serialize(doc));
  assert.deepEqual(again.blocks.map((b) => b.notes.map((n) => n.text)), [['x'], ['y'], []]);
});

test('front-matter-and-tilde-fence-misread: one raw block each', () => {
  for (const text of ['---\ntitle: x\n---\n\n# H\n', '~~~\na\n\nb\n~~~\n', '- item\n\n  ```\n  code\n\n  more\n  ```\n', 'Texte.\n~~~\na\n\nb\n~~~\n']) same(text);
  assert.deepEqual(parse('---\ntitle: x\n---\n\n## H\n').blocks.map((b) => b.type), ['raw', 'header']);
  assert.equal(parse('---\ntitle: x\n---\n').blocks[0].data.md, '---\ntitle: x\n---');
  assert.deepEqual(parse('~~~\na\n\nb\n~~~\n').blocks.map((b) => b.data.md), ['~~~\na\n\nb\n~~~']);
  const listed = parse('- item\n\n  ```\n  code\n\n  more\n  ```\n').blocks;
  assert.deepEqual(listed.map((b) => b.type), ['list', 'raw']);
  assert.equal(listed[1].data.md, '  ```\n  code\n\n  more\n  ```');
  // a rule, a paragraph and a rule are not a front matter
  assert.deepEqual(parse('---\n\nUn.\n\n---\n').blocks.map((b) => b.type), ['delimiter', 'paragraph', 'delimiter']);
});

test('silent-truncation-on-convert: a block over the limits stays raw, never cut', () => {
  const list = Array.from({ length: 250 }, (_, i) => `- item ${i}`).join('\n') + '\n';
  const long = `${'mot '.repeat(6250).trim()}\n`;
  const chiffres = `\`\`\`chiffres\n${Array.from({ length: 8 }, (_, i) => `${i} | x`).join('\n')}\n\`\`\`\n`;
  const valeur = '```chiffres\n1234567890123456 | x\n```\n';
  for (const text of [list, long, chiffres, valeur]) {
    const doc = parse(text);
    assert.deepEqual(doc.blocks.map((b) => b.type), ['raw'], text.slice(0, 30));
    assert.equal(serialize(doc), text);
  }
  assert.match(overLimit({ type: 'list', data: { items: Array(250).fill('x') } }), /250 items, 200 at most/);
  assert.match(overLimit({ type: 'paragraph', data: { text: 'x'.repeat(25000) } }), /25000 characters, 20000 at most/);
  assert.match(overLimit({ type: 'chiffres', data: { items: [{ valeur: '1234567890123456', libelle: 'x' }] } }), /valeur of 16 characters, 12 at most/);
  assert.match(overLimit({ type: 'table', data: { content: Array(201).fill(['a']) } }), /201 rows/);
  assert.equal(overLimit({ type: 'list', data: { items: ['a', 'b'] } }), '');
  // within the limits: read as usual
  assert.equal(parse('```chiffres\n123456789012 | x\n```\n').blocks[0].type, 'chiffres');
});

test('markdown-injection-newlines-in-fields: one-line fields stay one line', () => {
  const header = cleanBlock({ type: 'header', data: { text: 'A\n# evil', level: 2 } });
  assert.deepEqual(parse(blockToMarkdown(header)).blocks.map((b) => b.type), ['header']);
  const frise = cleanBlock({ type: 'frise', data: { items: [{ date: '2024', texte: 'a\n```\n# evil' }] } });
  const back = parse(`${blockToMarkdown(frise)}\n`).blocks;
  assert.deepEqual(back.map((b) => b.type), ['frise']);
  assert.ok(!/\n#/.test(blockToMarkdown(frise)));
  const quote = cleanBlock({ type: 'quote', data: { text: 'a\n## evil', caption: 'b\n- c' } });
  assert.deepEqual(parse(blockToMarkdown(quote)).blocks.map((b) => b.type), ['quote']);
  const table = cleanBlock({ type: 'table', data: { content: [['a\n## evil', 'b'], ['c', 'd']] } });
  assert.deepEqual(parse(blockToMarkdown(table)).blocks.map((b) => b.type), ['table']);
  const cartes = cleanBlock({ type: 'cartes', data: { items: [{ titre: 'T', texte: '```' }] } });
  assert.deepEqual(parse(blockToMarkdown(cartes)).blocks.map((b) => b.type), ['cartes']);
});

test('hostile-notes-forged-and-unframed: a lone \\r in a note cannot open a block', () => {
  const doc = parse('Texte.\n');
  doc.blocks[0].notes.push({ author: 'A\rB', text: 'a\r## injected', replies: [{ author: 'C', text: 'x\r\n- y' }] });
  const again = parse(serialize(doc));
  assert.deepEqual(again.blocks.map((b) => b.type), ['paragraph']);
  assert.equal(again.blocks[0].notes[0].text, 'a ## injected');
  assert.equal(again.blocks[0].notes[0].replies[0].text, 'x - y');
});
