// Editor.js pages (Boussole): blocks and inline HTML both ways, what is left out named.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../bin/folio.mjs';
import { addresses } from '../server/address.mjs';
import { fromEditorJs, htmlToInline, inlineToHtml, toEditorJs } from '../server/editorjs.mjs';
import { verbs } from '../server/folio.mjs';
import { parse, serialize } from '../server/markdown.mjs';
import { PAGE, block, folder, folderA, page, pageViaFiles, paragraphs, same, timed, tmpFolder, types, viaJson, viaMarkdown, viaMd } from './helpers.mjs';

test('json-backslash-escapes-leak: the page text comes back without Markdown escapes', () => {
  const text = '5 * 3 = 15, snake_case [note]';
  const back = viaMarkdown(page({ type: 'paragraph', data: { text } }));
  assert.equal(back.blocks[0].data.text, text);
  assert.equal(inlineToHtml('a \\*b\\* \\_c\\_'), 'a *b* _c_');
});

test('json-html-entities-double-escaped: entities decode and come back as the same visible text', () => {
  const back = viaMarkdown(page({ type: 'paragraph', data: { text: '&#8217; &eacute; &#x2014; caf&eacute;' } }));
  // the same text on the page: the characters themselves rather than their entities, never « &amp;#8217; »
  assert.equal(back.blocks[0].data.text, '’ é — café');
  // the literal text « &eacute; » is escaped in Markdown (a reader would show « é » otherwise): page-literal-lt-amp
  assert.equal(htmlToInline('&amp;eacute; &unknownname; &#0;'), '\\&eacute; \\&unknownname; \\&#0;');
});

test('json-ordered-start-lost: a list numbered from 3 stays so, both ways', () => {
  const back = viaMarkdown(page({ type: 'list', data: { style: 'ordered', meta: { start: 3 }, items: [{ content: 'a', items: [] }] } }));
  assert.deepEqual(back.blocks[0].data.meta, { start: 3 });
  assert.deepEqual(toEditorJs(parse('3. a\n4. b\n')).blocks[0].data.meta, { start: 3 });
  assert.equal(toEditorJs(parse('1. a\n')).blocks[0].data.meta, undefined);
});

test('json-nested-emphasis-misnested-html: valid nesting, equal to the original', () => {
  const html = '<strong>bold <em>both</em></strong>';
  assert.equal(htmlToInline(html), '**bold *both***');
  assert.equal(inlineToHtml(htmlToInline(html)), html);
  assert.equal(inlineToHtml('**[x](/a)**'), '<strong><a href="/a">x</a></strong>');
  assert.equal(inlineToHtml('*a **b** c*'), '<em>a <strong>b</strong> c</em>');
  assert.equal(inlineToHtml('**open only'), '**open only');
  assert.equal(inlineToHtml('5 * 3 * 2'), '5 * 3 * 2');
});

test('json-empty-paragraph-roundtrip: empty paragraphs are left out and named; md→json→md is stable', () => {
  const r = fromEditorJs(page({ type: 'paragraph', data: { text: 'Un.' } }, { type: 'paragraph', data: { text: '' } }, { type: 'paragraph', data: { text: 'Deux.' } }));
  assert.equal(r.blocks.length, 2);
  assert.deepEqual(r.skipped, ['paragraph (empty)']);
  const md = '## Sorties\n\nLe club **marche**, voir [l\'agenda](/agenda).\n\n- Un\n- Deux\n\n3. trois\n4. quatre\n\n> Ensemble.\n>\n> — La présidente\n\n---\n\n```bouton\nAdhérer | https://exemple.org/adherer\n```\n';
  assert.equal(serialize(fromEditorJs(toEditorJs(parse(md)))), md);
});

test('silent-truncation-on-convert: nothing over the limits is sent cut, and it is named', () => {
  const list = `${Array.from({ length: 250 }, (_, i) => `- item ${i}`).join('\n')}\n`;
  const long = `${'mot '.repeat(6250).trim()}\n`;
  const rows = `\`\`\`chiffres\n${Array.from({ length: 8 }, (_, i) => `${i} | x`).join('\n')}\n\`\`\`\n`;
  const out = toEditorJs(parse(`${list}\n${long}\n${rows}\nCourt.\n`));
  assert.deepEqual(out.blocks, [{ type: 'paragraph', data: { text: 'Court.' } }]);
  assert.deepEqual(out.skipped, ['raw', 'raw', 'raw']);
  const from = fromEditorJs(page(
    { type: 'list', data: { style: 'unordered', items: Array.from({ length: 250 }, (_, i) => ({ content: `i${i}`, items: [] })) } },
    { type: 'chiffres', data: { items: [{ valeur: '1234567890123456', libelle: 'x' }] } },
  ));
  assert.equal(from.blocks.length, 0);
  assert.match(from.skipped[0], /^list \(over Folio's limits: 250 items, 200 at most\)$/);
  assert.match(from.skipped[1], /^chiffres \(over Folio's limits: a valeur of 16 characters, 12 at most\)$/);
});

test('unsafe-links-protocol-relative-and-image-src: never sent to a page', () => {
  const doc = { blocks: [
    { type: 'bouton', data: { texte: 'Go', lien: '//evil.com/x', style: 'principal' }, notes: [] },
    { type: 'cartes', data: { items: [{ icone: '', titre: 'T', texte: '', lien: '//evil.com' }] }, notes: [] },
    { type: 'image', data: { chemin: 'javascript:alert`1`', alt: '', legende: '' }, notes: [] },
    { type: 'image', data: { chemin: 'data:image/png;base64,AAAA', alt: '', legende: '' }, notes: [] },
    { type: 'image', data: { chemin: 'uploads/a.webp', alt: '', legende: '' }, notes: [] },
  ] };
  const out = toEditorJs(doc);
  const json = JSON.stringify(out.blocks);
  assert.ok(!json.includes('//evil'), json);
  assert.ok(!/javascript:|data:/.test(json), json);
  assert.deepEqual(out.blocks.map((b) => b.type), ['cartes', 'image']);
  assert.equal(out.blocks[0].data.items[0].lien, '');
  assert.deepEqual(out.skipped, ['bouton (not valid)', 'image (not valid)', 'image (not valid)']);
  assert.equal(fromEditorJs(page({ type: 'bouton', data: { texte: 'Go', lien: '//evil.com' } })).blocks.length, 0);
  assert.equal(fromEditorJs(page({ type: 'bouton', data: { texte: 'Go', lien: '/\\evil.com' } })).blocks.length, 0);
  assert.equal(fromEditorJs(page({ type: 'image', data: { chemin: 'javascript:alert(1)' } })).blocks.length, 0);
  assert.equal(fromEditorJs(page({ type: 'image', data: { chemin: 'https://exemple.org/a.png' } })).blocks.length, 1);
});

test('malformed-editorjs-crash: a malformed block is skipped and named, never a crash', () => {
  const r = fromEditorJs(page(
    { type: 'table', data: { content: ['x'] } },
    { type: 'cartes', data: { items: 'x' } },
    { type: 'frise', data: { items: [null, 3] } },
    { type: 'toString', data: {} },
    null,
    { type: 'paragraph', data: { text: 'Ok.' } },
  ));
  assert.deepEqual(r.blocks.map((b) => b.type), ['paragraph']);
  assert.equal(r.skipped.length, 5);
  let deep = { content: 'leaf', items: [] };
  for (let i = 0; i < 20000; i += 1) deep = { content: `l${i}`, items: [deep] };
  const nested = fromEditorJs(page({ type: 'list', data: { style: 'unordered', items: [deep] } }));
  assert.deepEqual(nested.skipped, ['list (nested more than 20 levels)']);
  assert.throws(() => fromEditorJs('{not json'), /^Error: this is not the JSON of a page/);
});

test('a page is read: text to Markdown, unsafe links dropped, unknown blocks listed', () => {
  const { blocks, skipped } = fromEditorJs(JSON.stringify(PAGE));
  assert.deepEqual(skipped, ['boussole']);
  assert.equal(blocks[0].data.text, 'Nos *sorties*');
  assert.equal(blocks[1].data.text, "Le club **marche** chaque dimanche.\\\nVoir [l'agenda](/agenda) & ceci.");
  assert.deepEqual(blocks[2].data.items, ['Un', 'Un bis', 'Deux']);
  assert.equal(blocks[7].data.items[0].texte, 'Création **du club**');
});

test('a page read, written to Markdown, read again and sent back is the same page', () => {
  const doc = fromEditorJs(PAGE);
  const again = toEditorJs(parse(serialize(doc)));
  assert.deepEqual(again.skipped, []);
  const kept = PAGE.blocks.filter((b) => b.type !== 'boussole');
  assert.equal(again.blocks.length, kept.length);
  assert.equal(again.blocks[1].data.text, 'Le club <strong>marche</strong> chaque dimanche.<br>Voir <a href="/agenda">l\'agenda</a> &amp; ceci.');
  assert.deepEqual(again.blocks[9].data, kept[9].data);
  assert.deepEqual(again.blocks[6].data, kept[6].data);
});

test('blocks a page does not know are left out and said', () => {
  const doc = parse('| a | b |\n|---|---|\n| 1 | 2 |\n\n$$\nE = mc^2\n$$\n\nTexte.\n');
  const { blocks, skipped } = toEditorJs(doc);
  assert.deepEqual(skipped, ['table', 'formule']);
  assert.deepEqual(blocks, [{ type: 'paragraph', data: { text: 'Texte.' } }]);
});

test('inline: escapes, links, a star in the text stays a star', () => {
  assert.equal(inlineToHtml('a < b & [x](https://e.org/?a=1&b=2)'), 'a &lt; b &amp; <a href="https://e.org/?a=1&amp;b=2">x</a>');
  assert.equal(htmlToInline('5 * 3 = 15'), '5 \\* 3 = 15');
  assert.equal(htmlToInline('<script>alert(1)</script>ok'), 'alert(1)ok');
});

test('link-url-with-parentheses-truncated (page): balanced parentheses stay in the address', () => {
  assert.equal(inlineToHtml('Voir [ici](https://ex.com/a_(b)) fin'), 'Voir <a href="https://ex.com/a_(b)">ici</a> fin');
  const back = viaMarkdown({ blocks: [{ type: 'paragraph', data: { text: 'Voir <a href="https://ex.com/a_(b)">ici</a> fin' } }] });
  assert.equal(back.blocks[0].data.text, 'Voir <a href="https://ex.com/a_(b)">ici</a> fin');
});

test('underscore-emphasis-not-converted (page): _x_ and __x__ are italic and bold, never inside a word or an address', () => {
  assert.equal(inlineToHtml('Un _mot_ et __gras__, snake_case, [l](/a_b_)'), 'Un <em>mot</em> et <strong>gras</strong>, snake_case, <a href="/a_b_">l</a>');
  // md → page → md: the same text, in the star form (the page never shows the underscores)
  assert.equal(serialize(fromEditorJs(toEditorJs(parse('Un _mot_ et __gras__\n')))), 'Un *mot* et **gras**\n');
  const again = parse('Un *mot* et **gras**\n');
  assert.equal(serialize(fromEditorJs(toEditorJs(again))), 'Un *mot* et **gras**\n'); // and stable from there
});

test('boussole-adhesion-link-lost: the « adhesion » link of a button or a card is kept, both ways', () => {
  const page = { blocks: [{ type: 'bouton', data: { texte: 'Adhérer', lien: 'adhesion', style: 'principal' } }, { type: 'cartes', data: { items: [{ icone: '', titre: 'Rejoindre', texte: 'x', lien: 'adhesion' }] } }] };
  const doc = fromEditorJs(page);
  assert.deepEqual([doc.skipped, doc.changed], [[], []]);
  assert.equal(doc.blocks[0].data.lien, 'adhesion');
  assert.equal(doc.blocks[1].data.items[0].lien, 'adhesion');
  assert.deepEqual(viaMarkdown(page).blocks, page.blocks);
  // any other bare word is still not a link
  assert.deepEqual(fromEditorJs({ blocks: [{ type: 'bouton', data: { texte: 'X', lien: 'javascript' } }] }).skipped, ['bouton']);
});

test('json-inline-formatting-lost-unnamed: what a page loses on the way in is named', () => {
  const page = { blocks: [
    { type: 'list', data: { style: 'unordered', items: [{ content: 'un<br>deux', items: [] }] } },
    { type: 'header', data: { text: 'Titre<br>suite', level: 2 } },
    { type: 'paragraph', data: { text: '<u>souligné</u> <code>x</code> <mark>m</mark> <a href="javascript:alert(1)">lien</a>' } },
  ] };
  const { changed } = fromEditorJs(page);
  // a list item's <br> is a hard break now (Folio holds them in list items): only the heading's is made a space
  assert.deepEqual(changed, ['header (line break, made a space)', 'paragraph (<u>, <code>, <mark>, unsafe link left out)']);
});

test('json-inline-formatting-lost-unnamed: a real page goes through Markdown and comes back the same', () => {
  const page = { blocks: [
    { type: 'header', data: { text: 'Nos <strong>activités</strong>', level: 2 } },
    { type: 'paragraph', data: { text: 'Le club compte 1&nbsp;000 membres. Bonjour&nbsp;! Voir <a href="/agenda">l\'agenda</a>,<br>et <em>venez</em>.' } },
    { type: 'list', data: { style: 'ordered', items: [{ content: '<strong>Lundi</strong> : marche', items: [] }, { content: 'Mardi : 5 * 3 km, snake_case', items: [] }] } },
    { type: 'quote', data: { text: 'Marcher ensemble.', caption: 'La présidente' } },
    { type: 'delimiter', data: {} },
    { type: 'bouton', data: { texte: 'Adhérer', lien: 'adhesion', style: 'principal' } },
  ] };
  const doc = fromEditorJs(page);
  assert.deepEqual([doc.skipped, doc.changed], [[], []]);
  assert.match(doc.blocks[1].data.text, /1 000 membres\. Bonjour !/); // a no-break space is kept as one
  assert.deepEqual(viaMarkdown(page).blocks, page.blocks);
});

test('editorjs-backslash-host-link: an inline link with a backslash, a space or a control character is refused, both ways', () => {
  assert.equal(inlineToHtml('[x](/\\evil.com)'), 'x');
  assert.equal(htmlToInline('<a href="/\\evil.com">x</a>'), 'x');
  assert.equal(htmlToInline('<a href="/a&#9;b">x</a>'), 'x');
  assert.equal(htmlToInline('<a href="/a b">x</a>'), 'x');
  assert.equal(inlineToHtml('[x](/a)'), '<a href="/a">x</a>'); // an ordinary path of the site still is a link
  const back = viaMarkdown({ blocks: [{ type: 'paragraph', data: { text: 'Voir <a href="/\\evil.com">ici</a>.' } }] });
  assert.equal(back.blocks[0].data.text, 'Voir ici.');
});

test('json-br-runs-and-nbsp-edges-collapsed-silently: what cleaning takes from a page is named', () => {
  const r = fromEditorJs({ blocks: [{ type: 'paragraph', data: { text: 'a<br><br>b' } }, { type: 'paragraph', data: { text: '&nbsp;Bonjour' } }, { type: 'paragraph', data: { text: '1&nbsp;000 a<br>b' } }] });
  assert.ok(r.changed.some((c) => /^paragraph \(.*empty line/.test(c)), r.changed.join());
  assert.ok(r.changed.some((c) => /^paragraph \(.*no-break space/.test(c)), r.changed.join());
  // a no-break space inside a line and a single line break are kept (a hard break of Markdown), and not named
  assert.equal(r.blocks[2].data.text, '1\u00a0000 a\\\nb');
  assert.deepEqual(fromEditorJs({ blocks: [{ type: 'paragraph', data: { text: '1&nbsp;000 a<br>b' } }] }).changed, []);
});

test('quadratic-regex-search-and-html: search and a page of « < » run in bounded time', () => {
  const d = tmpFolder(); writeFileSync(join(d, 'a.md'), `\`\`\`\n${'['.repeat(400000)}\n\`\`\`\n`);
  const ms = timed(`verbs(${JSON.stringify(d)}).search('a.md', 'zz'); fromEditorJs({ blocks: [{ type: 'paragraph', data: { text: '<'.repeat(400000) } }] })`, 5000);
  assert.ok(ms < 2000, `${ms} ms`);
  assert.equal(fromEditorJs({ blocks: [{ type: 'paragraph', data: { text: 'a << <b>b</b>' } }] }).blocks[0].data.text, 'a << **b**');
});

test('json-quote-and-list-br-made-space-though-folio-holds-hard-breaks: a <br> in a quote or a list item is a hard break', () => {
  const page = { blocks: [
    { type: 'quote', data: { text: 'Vers un<br>vers deux', caption: '' } },
    { type: 'list', data: { style: 'unordered', items: [{ content: 'Rue X<br>75000 Paris', items: [] }] } },
  ] };
  const doc = fromEditorJs(page);
  assert.equal(doc.blocks[0].data.text, 'Vers un\\\nvers deux');
  assert.deepEqual(doc.blocks[1].data.items, ['Rue X\\\n75000 Paris']);
  assert.deepEqual(doc.changed, []);
  // page → Folio → page, and through the file
  assert.deepEqual(toEditorJs(doc).blocks, page.blocks);
  assert.deepEqual(toEditorJs(parse(serialize(doc))).blocks, page.blocks);
  // a Folio quote with a break, sent to a page and fetched back
  const quote = parse('> Vers un\\\n> vers deux\n');
  assert.deepEqual(fromEditorJs(toEditorJs(quote)).blocks[0].data, quote.blocks[0].data);
});

test('lone-cr-in-page-or-tool-text-glues-words: a lone CR is a line break, never deleted', () => {
  const { blocks } = fromEditorJs({ blocks: [
    { type: 'paragraph', data: { text: 'Ligne\r\nsuite et mot\rcollé' } },
    { type: 'header', data: { text: 'A\rB', level: 2 } },
    { type: 'list', data: { style: 'unordered', items: ['x\ry'] } },
  ] });
  assert.equal(blocks[0].data.text, 'Ligne\nsuite et mot\ncollé');
  assert.equal(blocks[1].data.text, 'A B');
  assert.deepEqual(blocks[2].data.items, ['x y']);
  const { dir, v } = folderA('one\n');
  v.insert('a.md', 'start', undefined, [{ type: 'paragraph', data: { text: 'mot\rcollé' } }]);
  assert.doesNotMatch(readFileSync(join(dir, 'a.md'), 'utf8'), /motcollé/);
});

test('json-adjacent-bold-space-eaten: the space between two bold runs stays, both ways', () => {
  assert.equal(htmlToInline('<strong>Paris</strong> <strong>Lyon</strong>'), '**Paris** **Lyon**');
  assert.equal(htmlToInline('<b>1</b>&nbsp;<b>000</b>'), '**1**\u00a0**000**');
  // only runs with nothing between them are merged; a bold run of spaces alone keeps its space, without marks
  assert.equal(htmlToInline('<b>a</b><b>b</b>'), '**ab**');
  assert.equal(htmlToInline('a<b> </b>b'), 'a b');
  assert.equal(inlineToHtml('**a** **b**'), '<strong>a</strong> <strong>b</strong>');
  assert.equal(viaJson('**a** **b**\n'), '**a** **b**\n');
  const back = pageViaFiles({ blocks: [{ type: 'paragraph', data: { text: '<b>1</b>&nbsp;<b>000</b>' } }] });
  assert.equal(back.page.blocks[0].data.text, '<strong>1</strong>&nbsp;<strong>000</strong>');
});

test('json-table-cell-tag-whole-table-malformed: the table is taken in, what a cell lost is named', () => {
  const r = fromEditorJs({ blocks: [{ type: 'table', data: { withHeadings: true, content: [['a', '<span>b</span>'], ['c', 'd<br><br>e']] } }] });
  assert.deepEqual(r.skipped, []);
  assert.deepEqual(r.blocks[0].data.content, [['a', 'b'], ['c', 'd e']]);
  assert.ok(r.changed.some((c) => c.startsWith('table (') && c.includes('<span>') && c.includes('empty line')), r.changed.join(' / '));
});

test('json-quote-starting-with-em-dash-lost: a line of dialogue quoted comes back unchanged', () => {
  const page = { blocks: [{ type: 'quote', data: { text: '— Non, dit-il.', caption: 'Hugo' } }, { type: 'quote', data: { text: '— Oui.', caption: '' } }] };
  const once = fromEditorJs(page);
  assert.deepEqual(once.blocks.map((b) => b.data), [{ text: '— Non, dit-il.', caption: 'Hugo' }, { text: '— Oui.', caption: '' }]);
  assert.deepEqual(toEditorJs(parse(serialize(once))), { blocks: page.blocks, skipped: [], changed: [] });
  assert.deepEqual(pageViaFiles(page).page.blocks, page.blocks);
  // a caption-like line in the middle still stays raw (kept exactly), as before
  assert.equal(parse('> a\n> — x\n> more\n').blocks[0].type, 'raw');
});

test('json-items-dropped-silently: each item cleaning drops is named', () => {
  const r = fromEditorJs({ blocks: [
    { type: 'chiffres', data: { items: [{ valeur: '12', libelle: 'a' }, { valeur: '', libelle: 'b' }] } },
    { type: 'cartes', data: { items: [{ titre: 'T', texte: 'x' }, { titre: '', texte: 'y' }] } },
    { type: 'frise', data: { items: [{ date: '2024', texte: 'a' }, { date: '2025', texte: '' }] } },
    { type: 'list', data: { style: 'unordered', items: [{ content: 'a', items: [] }, { content: '', items: [] }, { content: '', items: [{ content: 'c', items: [] }] }] } },
  ] });
  assert.deepEqual(r.skipped, []);
  assert.equal(r.blocks.length, 4);
  for (const want of ['chiffres (1 item without valeur, left out)', 'cartes (1 item without titre, left out)', 'frise (1 item without date or texte, left out)', 'list (2 empty items, left out)']) assert.ok(r.changed.includes(want), `${want} in ${r.changed.join(' / ')}`);
  assert.deepEqual(r.blocks[3].data.items, ['a', 'c']);
  // nothing dropped: nothing said
  assert.deepEqual(fromEditorJs({ blocks: [{ type: 'chiffres', data: { items: [{ valeur: '1', libelle: 'a' }] } }] }).changed, []);
});

test('json-page-ids-tunes-unknown-fields-dropped: what a page held and Folio cannot is named', () => {
  // Folio's blocks have no place for ids, tunes or another editor's fields: the safe behaviour is to name them
  const r = fromEditorJs({ time: 1, version: '2.28', blocks: [
    { id: 'abc', type: 'paragraph', data: { text: 'Hi' }, tunes: { align: 'center' } },
    { id: 'def', type: 'image', data: { chemin: '/a.png', alt: '', legende: '', withBorder: true, stretched: false } },
    { type: 'bouton', data: { texte: 'Go', lien: '/a', style: 'tertiaire' } },
  ] });
  assert.equal(r.blocks.length, 3);
  for (const want of ['paragraph (tune align left out)', 'image (fields withBorder, stretched left out)', 'bouton (style tertiaire, made principal)', 'block ids (2), left out']) assert.ok(r.changed.includes(want), `${want} in ${r.changed.join(' / ')}`);
  // a page with only what Folio keeps: nothing said
  const plain = { blocks: [{ type: 'paragraph', data: { text: 'Hi' } }, { type: 'bouton', data: { texte: 'Go', lien: '/a', style: 'secondaire' } }] };
  assert.deepEqual(fromEditorJs(plain).changed, []);
  assert.deepEqual(toEditorJs(fromEditorJs(plain)).blocks, plain.blocks);
});

test('json-card-link-emptied-silently: an unsafe card link is named', () => {
  for (const lien of ['/a b', 'javascript:alert(1)', '//host']) {
    const r = fromEditorJs({ blocks: [{ type: 'cartes', data: { items: [{ titre: 'T', texte: 'x', lien }] } }] });
    assert.equal(r.blocks[0].data.items[0].lien, '');
    assert.ok(r.changed.includes('cartes (unsafe link left out)'), `${lien}: ${r.changed.join(' / ')}`);
  }
  assert.deepEqual(fromEditorJs({ blocks: [{ type: 'cartes', data: { items: [{ titre: 'T', texte: 'x', lien: '/ok' }] } }] }).changed, []);
});

test('image-caption-double-quote-rewritten: a caption with « " » or a backslash reads back as written', () => {
  for (const legende of ['Il dit "oui"', 'C:\\dossier', 'a \\" b']) {
    const page = { blocks: [{ type: 'image', data: { chemin: '/a.png', alt: 'x', legende } }] };
    const text = serialize(fromEditorJs(page));
    assert.deepEqual(parse(text).blocks[0].data, { chemin: '/a.png', alt: 'x', legende }, text);
    assert.deepEqual(toEditorJs(parse(text)).blocks, page.blocks);
  }
  assert.equal(serialize(fromEditorJs({ blocks: [{ type: 'image', data: { chemin: '/a.png', alt: 'x', legende: 'Il dit "oui"' } }] })), '![x](/a.png "Il dit \\"oui\\"")\n');
  // a title written by others the usual way still reads
  assert.equal(parse('![x](/a.png "Légende")\n').blocks[0].data.legende, 'Légende');
});

test('lazy-numbered-ordered-list-raw-and-dropped: « 1. 1. 1. » is an ordered list, written back as it was', () => {
  for (const [text, start] of [['1. a\n1. b\n1. c\n', undefined], ['0. a\n0. b\n', 0]]) {
    const doc = parse(text);
    assert.deepEqual(doc.blocks[0].data, { style: 'ordered', items: text.trim().split('\n').map((l) => l.slice(3)), ...(start !== undefined ? { start } : {}) });
    assert.equal(serialize(doc), text);
    assert.equal(toEditorJs(doc).blocks[0].type, 'list');
  }
  // numbers out of order other than that stay raw
  assert.equal(parse('1. a\n3. b\n').blocks[0].type, 'raw');
  // a tab after the hashes is a heading
  assert.deepEqual(parse('##\tTitle\n').blocks[0].data, { text: 'Title', level: 2 });
  assert.equal(serialize(parse('##\tTitle\n')), '##\tTitle\n');
});

test('hostile inputs for the new rules: nested bold runs, open links and unclosed comments stay linear', () => {
  const t = Date.now();
  htmlToInline('<b>'.repeat(100000) + '</b>'.repeat(100000));
  htmlToInline('<a href="/x">'.repeat(50000) + '[a]');
  parse('<!--\n' + 'x\n\n'.repeat(50000));
  assert.ok(Date.now() - t < 3000, `${Date.now() - t} ms`);
});

test('wrapped-line-starting-with-number-or-pipe-split: a wrapped line that starts with a number or « | » stays in its paragraph', () => {
  for (const md of ['Il est né en\n1984. Puis il part.\n', 'Le prix est de\n| 5 euros | environ.\n', 'Voir la note\n2) suite\n']) {
    const doc = parse(md);
    assert.deepEqual(doc.blocks.map((b) => b.type), ['paragraph'], md);
    assert.equal(serialize(doc), md);
    assert.deepEqual(toEditorJs(doc).skipped, [], md);
    assert.deepEqual(addresses(doc.blocks), ['debut/1']);
  }
  // a list that starts at 1, and a real table, still start a block after a paragraph
  assert.deepEqual(types('Texte\n1. un\n2. deux\n'), ['paragraph', 'list']);
  assert.deepEqual(types('Texte\n- un\n'), ['paragraph', 'list']);
  assert.deepEqual(types('Texte\n| a | b |\n|---|---|\n| 1 | 2 |\n'), ['paragraph', 'table']);
  // a numbered line after a blank line is still a list
  assert.deepEqual(types('Texte\n\n1984. Puis il part.\n'), ['paragraph', 'list']);
});

test('page-bold-italic-edge-space-becomes-literal-stars: a space at the edge of a mark goes outside it', () => {
  const cases = [
    ['Entrée <b>gratuite </b>pour tous.', 'Entrée **gratuite** pour tous.\n', 'Entrée <strong>gratuite</strong> pour tous.'],
    ['x<b> gras </b>y', 'x **gras** y\n', 'x <strong>gras</strong> y'],
    ['<i> Note</i> importante', '*Note* importante\n', '<em>Note</em> importante'],
    ['a<strong><em>x </em></strong>b', 'a***x*** b\n', 'a<strong><em>x</em></strong> b'],
    ['x<i> </i>y', 'x y\n', 'x y'],
  ];
  for (const [html, md, back] of cases) {
    const r = viaMd(paragraphs(html));
    assert.equal(r.md, md, html);
    assert.equal(r.back.blocks.length, 1, html);
    assert.equal(r.back.blocks[0].type, 'paragraph', html); // never a list item (« * Note* importante »)
    assert.equal(r.back.blocks[0].data.text, back, html);
  }
});

test('md-link-entity-encoded-slash-protocol-relative: an entity that makes a link to another site is refused', () => {
  const { dir, v } = folder('Texte.\n');
  for (const text of ['[x](/&#47;evil.example)', '[x](/&#x2f;evil.example)', '[x](/&sol;evil.example)', '[x](/&#92;evil.example)', '[x](/&bsol;evil.example)', '[r]: /&#47;evil.example', 'a [x](java&#115;cript&colon;alert(1)) b']) {
    assert.throws(() => v.insert('doc.md', 'start', null, [{ type: 'paragraph', data: { text } }]), /a link is not safe/, text);
  }
  assert.throws(() => v.insert('doc.md', 'start', null, [{ type: 'image', data: { chemin: '/&#47;evil.example/x.png' } }]), /not valid|not safe|outside|add_image/);
  // a path with a plain « & » stays a link
  assert.match(v.insert('doc.md', 'start', null, [{ type: 'paragraph', data: { text: '[x](/a?b=1&c=2)' } }]), /^Inserted/);
  assert.equal(readFileSync(join(dir, 'doc.md'), 'utf8').includes('evil'), false);
  // a page that holds such a link: left out of the Markdown, and named
  const r = fromEditorJs({ blocks: [{ type: 'paragraph', data: { text: '<a href="/&amp;#47;evil.example">x</a>' } }] });
  assert.doesNotMatch(serialize(r), /evil/);
  assert.ok(r.changed.some((c) => /unsafe link/.test(c)), r.changed.join(' / '));
});
