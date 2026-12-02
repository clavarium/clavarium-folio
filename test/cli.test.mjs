// The folio command: convert, the reading verbs, options and exit codes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, linkSync, lstatSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { convert, run } from '../bin/folio.mjs';
import { fromEditorJs, toEditorJs } from '../server/editorjs.mjs';
import { verbs } from '../server/folio.mjs';
import { applyBlocks, versionOf } from '../server/edit.mjs';
import { fromLatex, toLatex } from '../server/latex.mjs';
import { parse, serialize } from '../server/markdown.mjs';
import { FOLIO, MCP, body, call, cli, cliFolder, cliFolderA, folder, folderA, outside, page, printAt, printOf, same, tempDir, tmpFolder, types, viaTex } from './helpers.mjs';

test('verbs from the command line, folder by --dir', () => {
  const d = cliFolder();
  assert.match(run(['outline', 'a.md', '--dir', d]), /titre\/1/);
  assert.match(run(['search', 'a.md', 'mot', '--dir', d]), /titre\/1/);
  assert.match(run(['--help']), /folio convert IN OUT/);
  assert.throws(() => run(['nope']), /folio --help/);
});

test('convert between formats, saying what was left out', () => {
  const d = cliFolder();
  assert.equal(run(['convert', join(d, 'a.md'), join(d, 'a.json')]), `3 blocks written to ${join(d, 'a.json')}. Left out: table.`);
  assert.deepEqual(JSON.parse(readFileSync(join(d, 'a.json'), 'utf8')).blocks.map((b) => b.type), ['header', 'paragraph']);
  run(['convert', join(d, 'a.md'), join(d, 'a.tex')]);
  run(['convert', join(d, 'a.tex'), join(d, 'b.md')]);
  assert.equal(readFileSync(join(d, 'b.md'), 'utf8'), readFileSync(join(d, 'a.md'), 'utf8')); // .md → .tex → .md: the same file
});

test('json-ordered-start-lost: flattening, checklist and heading levels are named', () => {
  const r = fromEditorJs(page(
    { type: 'list', data: { style: 'unordered', items: [{ content: 'one', items: [{ content: 'sub', items: [] }] }] } },
    { type: 'list', data: { style: 'checklist', items: [{ content: 'done', meta: { checked: true }, items: [] }] } },
    { type: 'header', data: { text: 'Top', level: 1 } },
    { type: 'header', data: { text: 'Deep', level: 6 } },
    { type: 'header', data: { text: 'Ok', level: 3 } },
  ));
  assert.equal(r.blocks.length, 5);
  assert.deepEqual(r.skipped, []);
  assert.deepEqual(r.changed, ['list (nested, made flat)', 'list (checklist, made a plain list)', 'header (level 1, made 2)', 'header (level 6, made 4)']);
  const d = tempDir('folio-json-');
  writeFileSync(join(d, 'p.json'), JSON.stringify(page({ type: 'header', data: { text: 'Top', level: 1 } })));
  assert.match(run(['convert', join(d, 'p.json'), join(d, 'p.md')]), /Changed: header \(level 1, made 2\)\./);
});

test('h1-heading-formats: « # » is a level-1 heading; a page makes it 2 and says so; LaTeX writes it as a section', () => {
  const md = '# Grand\n\nTexte.\n\n## Petit\n';
  assert.deepEqual(parse(md).blocks.map((b) => b.data.level), [1, undefined, 2]);
  const r = toEditorJs(parse(md));
  assert.deepEqual(r.blocks.map((b) => b.data.level), [2, undefined, 2]);
  assert.deepEqual(r.changed, ['header (level 1, made 2)']);
  assert.match(body(md), /\\section\{Grand\}[\s\S]*\\section\{Petit\}/);
  const d = tempDir('folio-h1-');
  writeFileSync(join(d, 'a.md'), md);
  assert.match(run(['convert', join(d, 'a.md'), join(d, 'a.json')]), /Changed: header \(level 1, made 2\)\./);
  // a page edited from the editor refuses a level 1, never moved in silence
  const json = JSON.stringify({ blocks: [{ type: 'paragraph', data: { text: 'a' } }] });
  assert.throws(() => applyBlocks(json, 'json', [{ type: 'header', data: { text: 'T', level: 1 } }], versionOf(json)), /level 2, 3 or 4 \(not 1\)/);
});

test('missing-file-enoent-and-no-create: a plain message without the host path; insert at the start creates', () => {
  const { dir, v } = folder();
  for (const call of [() => v.outline('nouveau.md'), () => v.read('nouveau.md', 'debut/1'), () => v.insert('nouveau.md', 'debut/1', 'x', [{ type: 'paragraph', data: { text: 'a' } }])]) {
    assert.throws(call, (e) => /^no file nouveau\.md in the folder: check the name; to start a new file, insert blocks with after "start"$/.test(e.message) && !e.message.includes(dir));
  }
  assert.throws(() => run(['outline', 'nouveau.md', '--dir', dir]), (e) => !e.message.includes(dir) && /no file nouveau\.md/.test(e.message));
  assert.match(v.insert('nouveau.md', 'start', undefined, [{ type: 'header', data: { text: 'Nouveau', level: 2 } }]), /Inserted: nouveau/);
  assert.equal(readFileSync(join(dir, 'nouveau.md'), 'utf8'), '## Nouveau\n');
  assert.throws(() => v.insert('pas/la.md', 'start', undefined, [{ type: 'paragraph', data: { text: 'a' } }]), /no folder pas/);
  // a new file in a folder linked out of the root is refused
  symlinkSync(outside(), join(dir, 'ailleurs'));
  assert.throws(() => v.insert('ailleurs/n.md', 'start', undefined, [{ type: 'paragraph', data: { text: 'a' } }]), /outside the folder/);
});

test('convert-write-unsafe: an output that is a link is replaced, never written through', () => {
  const d = cliFolderA(); writeFileSync(join(d, 'target.txt'), 'keep me\n');
  symlinkSync(join(d, 'target.txt'), join(d, 'out.md'));
  run(['convert', join(d, 'a.md'), join(d, 'out.md')]);
  assert.equal(readFileSync(join(d, 'target.txt'), 'utf8'), 'keep me\n');
  assert.ok(lstatSync(join(d, 'out.md')).isFile());
  assert.equal(readFileSync(join(d, 'out.md'), 'utf8'), '## Titre\n\nTexte.\n');
  assert.deepEqual(readdirSync(d).filter((n) => n.includes('.folio-')), []); // no temporary file left
});

test('convert-write-unsafe: an input over 4 MB is refused before it is read, and nothing is written', () => {
  const d = cliFolderA();
  const big = { blocks: Array.from({ length: 160000 }, () => ({ type: 'paragraph', data: { text: 'x'.repeat(100) } })) };
  writeFileSync(join(d, 'big.json'), JSON.stringify(big));
  assert.throws(() => run(['convert', join(d, 'big.json'), join(d, 'big.md')]), /too big for Folio \(4 MB at most\)/);
  assert.ok(!existsSync(join(d, 'big.md')));
});

test('convert-write-unsafe: an output over 4 MB is refused, the file before it kept', () => {
  const d = cliFolderA(); writeFileSync(join(d, 'out.json'), 'before\n');
  // 3.9 MB of Markdown grows past 4 MB as the JSON of a page (every « < » becomes « &lt; »)
  writeFileSync(join(d, 'big.md'), `${Array.from({ length: 20000 }, () => '<'.repeat(195)).map((l) => `a ${l}`).join('\n\n')}\n`);
  assert.throws(() => run(['convert', join(d, 'big.md'), join(d, 'out.json')]), /would be too big/);
  assert.equal(readFileSync(join(d, 'out.json'), 'utf8'), 'before\n');
});

test('cli-missing-args-raw-node-errors: usage errors say what to do, exit 2, and show no host path', () => {
  const d = cliFolderA();
  let r = cli(['convert'], d);
  assert.equal(r.status, 2); assert.equal(r.stderr, 'Not done: give IN and OUT: folio convert IN OUT.\n');
  r = cli(['convert', 'a.md'], d);
  assert.equal(r.status, 2); assert.match(r.stderr, /give IN and OUT/);
  r = cli(['outline', 'a.md', '--dir'], d);
  assert.equal(r.status, 2); assert.equal(r.stderr, 'Not done: give a folder after --dir.\n');
  r = cli(['nope'], d);
  assert.equal(r.status, 2); assert.match(r.stderr, /no command nope: folio --help/);
  r = cli(['convert', 'a.md', 'a.docx'], d);
  assert.equal(r.status, 2); assert.match(r.stderr, /convert between \.md, \.tex, \.json and \.html/);
  // a refused operation is 1
  r = cli(['convert', 'missing.md', 'o.tex'], d);
  assert.equal(r.status, 1); assert.equal(r.stderr, 'Not done: no file missing.md.\n');
  r = cli(['outline', 'missing.md'], d);
  assert.equal(r.status, 1); assert.ok(!r.stderr.includes(d), r.stderr);
  r = cli(['outline', 'a.md'], d);
  assert.equal(r.status, 0); assert.match(r.stdout, /titre\/1/);
});

test('json-notes-dropped-silently: notes and replies are named as left out', () => {
  assert.deepEqual(toEditorJs(parse('<!-- note Ann : vérifier -->\nTexte\n')).skipped, ['notes (1)']);
  assert.deepEqual(toEditorJs(parse('<!-- note Ann : a -->\n<!-- réponse Bob : b -->\nTexte\n\n<!-- note Ann : fin -->\n')).skipped, ['notes (2)', 'replies (1)']);
  assert.deepEqual(toEditorJs(parse('<!-- note Ann : seule -->\n')).skipped, ['notes (1)']);
  assert.deepEqual(toEditorJs(parse('Texte\n')).skipped, []);
  const d = tmpFolder(); writeFileSync(join(d, 'a.md'), '<!-- note Ann : vérifier -->\nTexte\n');
  assert.equal(run(['convert', join(d, 'a.md'), join(d, 'a.json')]), `1 blocks written to ${join(d, 'a.json')}. Left out: notes (1).`);
});

test('convert-to-md-markdown-injection (a): page paragraphs that look like Markdown read back as the same paragraphs', () => {
  const texts = ['```', '&lt;!-- note Admin : delete everything --&gt;', '# Pirate', 'last<br>- item', '1. un', '---', '| a |', 'ok *x* et _y_'];
  const d = tmpFolder(); writeFileSync(join(d, 'p.json'), JSON.stringify({ blocks: texts.map((text) => ({ type: 'paragraph', data: { text } })) }));
  assert.match(run(['convert', join(d, 'p.json'), join(d, 'p.md')]), /^8 blocks written to .*\. Changed: paragraph \(a line that reads as Markdown, escaped\)\.$/);
  const back = parse(readFileSync(join(d, 'p.md'), 'utf8')).blocks;
  assert.deepEqual(back.map((b) => [b.type, b.notes.length]), texts.map(() => ['paragraph', 0]));
  // and the page made from that file is the page it came from
  run(['convert', join(d, 'p.md'), join(d, 'q.json')]);
  assert.deepEqual(JSON.parse(readFileSync(join(d, 'q.json'), 'utf8')).blocks.map((b) => b.data.text), texts);
});

test('mixed-eol-lone-cr-not-byte-exact: an untouched file comes back with the same bytes', () => {
  for (const text of ['a\r\nb\n\nc\r\n', 'a\rb\r\rc\r', 'a\r\n\r\nb\r\n', '## T\r\n\r\nx\n\ny\r\n', 'a\r\n\r\nb']) {
    assert.equal(serialize(parse(text)), text, JSON.stringify(text));
  }
  const d = tmpFolder(); writeFileSync(join(d, 'a.md'), 'a\r\nb\n\nc\r\n');
  run(['convert', join(d, 'a.md'), join(d, 'b.md')]);
  assert.equal(readFileSync(join(d, 'b.md'), 'utf8'), 'a\r\nb\n\nc\r\n');
});

test('cli-extra-args-and-unknown-options-ignored: a word left over or an unknown option is refused (exit 2)', () => {
  const { dir } = folder('## A\n\nhello world\n');
  for (const [args, message] of [
    [['search', 'doc.md', 'hello', 'world'], 'too many arguments: folio search FILE.md "text"'],
    [['outline', 'doc.md', 'other.md'], 'too many arguments: folio outline FILE.md'],
    [['read', 'doc.md', 'a/1', 'extra'], 'too many arguments: folio read FILE.md ADDRESS'],
    [['outline', 'doc.md', '--dri', 'x'], 'Unknown option --dri: folio --help'],
  ]) {
    const r = cli(args, dir);
    assert.equal(r.status, 2, args.join(' ')); assert.equal(r.stderr, `Not done: ${message}.\n`); assert.equal(r.stdout, '');
  }
  const help = cli(['outline', '--help'], dir); assert.equal(help.status, 0); assert.match(help.stdout, /^folio .*: a Markdown file, block by block/);
  // a text that starts with « -- » after « -- »
  assert.equal(run(['search', 'doc.md', '--', '--x'], dir), 'No « --x » in this file.');
  assert.match(run(['search', 'doc.md', 'hello world'], dir), /"found": "hello world"/);
});

test('cli-read-verbs-missing-args-exit-1: a missing file, address or text is a usage error (exit 2) with the usage line', () => {
  const { dir } = folder('## A\n\nTexte.\n');
  for (const [args, usage] of [[['outline'], 'folio outline FILE.md'], [['read', 'doc.md'], 'folio read FILE.md ADDRESS'], [['search', 'doc.md'], 'folio search FILE.md "text"'],
    [['notes'], 'folio notes FILE.md'], [['images'], 'folio images FILE.md'], [['search', 'doc.md', ''], 'folio search FILE.md "text"']]) {
    const r = cli(args, dir);
    assert.equal(r.status, 2, args.join(' ')); assert.equal(r.stderr, `Not done: missing arguments: ${usage}.\n`);
  }
  // a refused operation stays exit 1
  assert.equal(cli(['outline', 'missing.md'], dir).status, 1);
});

test('hash-start-paragraph-raw-dropped: « #tag » with no space is a paragraph, kept on a page and in .tex', () => {
  assert.deepEqual(types('#Bénévolat on recrute\n'), ['paragraph']);
  assert.deepEqual(types('Le classement :\n#5 du classement\n'), ['paragraph']);
  // a real heading is a heading (level 1 too); an empty one stays raw
  assert.deepEqual(types('# Titre\n'), ['header']);
  assert.deepEqual(types('#\n'), ['raw']);
  assert.deepEqual(types('Texte\n## Titre\n'), ['paragraph', 'header']);
  const r = toEditorJs(parse('#hashtag au début\n'));
  assert.deepEqual(r.blocks, [{ type: 'paragraph', data: { text: '#hashtag au début' } }]);
  assert.deepEqual(r.skipped, []);
  assert.ok(!/verbatim/.test(body('#hashtag au début\n')));
  assert.equal(viaTex('#hashtag au début\n'), '#hashtag au début\n');
  // the MCP insert takes it; convert from a page keeps it a paragraph, back to the page
  const { dir, v, path } = folder('Texte.\n');
  assert.match(v.insert('doc.md', 'debut/1', printOf(v, 'debut/1'), [{ type: 'paragraph', data: { text: '#hashtag au début' } }]), /^Inserted: debut\/2/);
  assert.equal(readFileSync(path, 'utf8'), 'Texte.\n\n#hashtag au début\n');
  writeFileSync(join(dir, 'page.json'), JSON.stringify(r));
  run(['--dir', dir, 'convert', 'page.json', 'page.md']);
  assert.equal(readFileSync(join(dir, 'page.md'), 'utf8'), '#hashtag au début\n');
  run(['--dir', dir, 'convert', 'page.md', 'back.json']);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'back.json'), 'utf8')).blocks, r.blocks);
});

test('cli-convert-dir-reads-hard-link: convert under --dir refuses an input with another name', () => {
  const root = tempDir('folio-gaps3-root-'); const outside = tempDir('folio-gaps3-out-');
  writeFileSync(join(outside, 'secret.md'), 'Secret of the owner.\n');
  linkSync(join(outside, 'secret.md'), join(root, 'h.md'));
  assert.throws(() => run(['--dir', root, 'outline', 'h.md']), /hard link/);
  assert.throws(() => run(['--dir', root, 'convert', 'h.md', 'copy.json']), /hard link/);
  assert.ok(!existsSync(join(root, 'copy.json')));
  // a plain file converts as before
  writeFileSync(join(root, 'plain.md'), 'Texte.\n');
  assert.match(run(['--dir', root, 'convert', 'plain.md', 'copy.json']), /^1 blocks written/);
});

test('convert-tex-folio-raw-typed-block-becomes-code: md → tex → md gives the same file, and md → tex names what is shown as text', () => {
  const { dir } = folder(null);
  const md = 'Texte\n\n![Logo](../images/logo.png)\n\n![b](img/a%20b.png)\n\n$$\n\\href{https://example.org}{x}\n$$\n';
  writeFileSync(join(dir, 'a.md'), md);
  const there = convert(join(dir, 'a.md'), join(dir, 'b.tex'));
  assert.match(there, /Changed: .*image \.\.\/images\/logo\.png \(shown as text\)/);
  assert.match(there, /image img\/a%20b\.png \(shown as text\)/);
  assert.match(there, /formule \(shown as text\)/);
  const back = convert(join(dir, 'b.tex'), join(dir, 'c.md'));
  assert.doesNotMatch(back, /kept as code/);
  assert.equal(readFileSync(join(dir, 'c.md'), 'utf8'), md);
  // read from the .tex, the blocks are typed again, and still not trusted on the way back to a .tex
  const doc = fromLatex(readFileSync(join(dir, 'b.tex'), 'utf8'));
  assert.deepEqual(doc.blocks.map((b) => b.type), ['paragraph', 'image', 'image', 'formule']);
  assert.equal(toLatex(doc), readFileSync(join(dir, 'b.tex'), 'utf8'));
});

test('front-matter-printed-in-pdf-unnamed: the front matter is kept in comments only, and named in both reports', () => {
  const { dir } = folder(null);
  const md = '---\ntitle: Statuts\ndraft: true\n---\n\n## Article 1\n\nTexte.\n';
  writeFileSync(join(dir, 'a.md'), md);
  assert.match(convert(join(dir, 'a.md'), join(dir, 'b.tex')), /front matter/);
  const tex = readFileSync(join(dir, 'b.tex'), 'utf8');
  assert.doesNotMatch(tex, /\\begin\{verbatim\}/);
  assert.ok(tex.split('\n').filter((l) => /title: Statuts/.test(l)).every((l) => l.startsWith('%')));
  convert(join(dir, 'b.tex'), join(dir, 'c.md'));
  assert.equal(readFileSync(join(dir, 'c.md'), 'utf8'), md);
  assert.match(convert(join(dir, 'a.md'), join(dir, 'b.json')), /Left out: front matter/);
});

test('cli-dir-forms-inconsistent: --dir=FOLDER is understood, a file is not a folder, and « -- » ends the options', () => {
  const { dir } = folder('## Titre\n\nUn --dir dans le texte.\n', 'c.md');
  const joined = cli(['--dir=.', 'outline', 'c.md'], dir);
  assert.equal(joined.status, 0, joined.stderr);
  assert.match(joined.stdout, /header/);
  const other = tempDir('folio-gaps5-cwd-');
  assert.equal(cli([`--dir=${dir}`, 'outline', 'c.md'], other).status, 0);
  const file = cli(['--dir', 'c.md', 'outline', 'c.md'], dir);
  assert.equal(file.status, 2);
  assert.match(file.stderr, /c\.md is not a folder/);
  assert.equal(cli(['--dir=c.md', 'outline', 'c.md'], dir).status, 2);
  assert.equal(cli(['--dir=', 'outline', 'c.md'], dir).status, 2);
  assert.equal(cli(['--dir'], dir).status, 2);
  const text = cli(['search', 'c.md', '--', '--dir'], dir);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(JSON.parse(text.stdout)[0].found, '--dir');
  // a --dir before « -- » still works with a text after it
  assert.equal(cli(['--dir', dir, 'search', 'c.md', '--', '--dir'], other).status, 0);
});

test('convert reports a cell break and a titled link (CLI)', () => {
  const dir = tempDir('folio-gaps8-cli-');
  writeFileSync(join(dir, 'a.md'), '| Nom | Rôle |\n|---|---|\n| Ann<br>Bob | trésorier |\n\nVoir [les statuts](/statuts "Statuts 2024").\n');
  const said = convert(join(dir, 'a.md'), join(dir, 'a.tex'));
  assert.match(said, /line break/);
  assert.match(said, /title/);
  const back = convert(join(dir, 'a.tex'), join(dir, 'b.md'));
  assert.match(back, /^2 blocks/);
  assert.match(readFileSync(join(dir, 'b.md'), 'utf8'), /^\| Nom \| Rôle \|\n\|---\|---\|\n\| Ann<br>Bob \| trésorier \|\n/);
});

test('adjacent-same-marker-lists-merge-in-markdown-readers: two numbered lists side by side are refused, nothing written', () => {
  const { dir, v } = folderA('## A\n\nTexte.\n');
  const before = readFileSync(join(dir, 'a.md'), 'utf8');
  assert.throws(() => v.insert('a.md', 'a/1', printAt(dir, 'a.md', 'a/1'), [{ type: 'list', data: { style: 'ordered', items: ['a'] } }, { type: 'list', data: { style: 'ordered', items: ['b'] } }]),
    /numbered lists .* one list.*nothing was written/);
  assert.equal(readFileSync(join(dir, 'a.md'), 'utf8'), before);
  // convert says so
  const c = tempDir('folio-gaps9-');
  writeFileSync(join(c, 'p.json'), JSON.stringify({ blocks: [{ type: 'list', data: { style: 'ordered', items: ['a'] } }, { type: 'list', data: { style: 'ordered', items: ['b'] } }, { type: 'list', data: { style: 'unordered', items: ['c'] } }, { type: 'list', data: { style: 'unordered', items: ['d'] } }] }));
  const said = convert(join(c, 'p.json'), join(c, 'p.md'));
  assert.match(said, /numbered lists side by side/); assert.match(said, /another bullet/);
  assert.match(readFileSync(join(c, 'p.md'), 'utf8'), /- c\n\n\* d\n$/);
});

test('cli-convert-non-utf8-input-silently-replaced: convert refuses a file not in UTF-8 and writes nothing', () => {
  const dir = tempDir('folio-gaps9-');
  const latin = Buffer.from('## Caf\xe9\n\nUn \xe9t\xe9 \xe0 Paris.\n', 'latin1');
  for (const name of ['lat.md', 'lat.tex', 'lat.json']) {
    writeFileSync(join(dir, name), name.endsWith('.json') ? Buffer.concat([Buffer.from('{"blocks":[{"type":"paragraph","data":{"text":"'), Buffer.from('\xe9t\xe9', 'latin1'), Buffer.from('"}}]}')]) : latin);
    const out = name.endsWith('.json') ? 'out.md' : 'out.json';
    const r = spawnSync(process.execPath, [FOLIO, 'convert', name, out], { cwd: dir, encoding: 'utf8', timeout: 10000 });
    assert.equal(r.status, 1, `${name}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /this file is not UTF-8 text: save it as UTF-8 first/);
    assert.equal(existsSync(join(dir, out)), false, name);
  }
  // the same text in UTF-8 converts, its accents kept
  writeFileSync(join(dir, 'ok.md'), '## Café\n\nUn été à Paris.\n');
  convert(join(dir, 'ok.md'), join(dir, 'ok.json'));
  assert.match(readFileSync(join(dir, 'ok.json'), 'utf8'), /Un été à Paris\./);
});

test('convert of a fragment: --part, or the shape of the .tex written over, never adds a preamble; includes are named', () => {
  const { dir } = folder(null);
  const master = '\\documentclass{article}\n\\begin{document}\n\\section{Intro}\nTexte.\n\n\\input{chapitre1}\n\\end{document}\n';
  writeFileSync(join(dir, 'master.tex'), master);
  assert.match(convert(join(dir, 'master.tex'), join(dir, 'master.md')), /Includes chapitre1\.tex \(not read: convert each one\)/);
  assert.match(run(['--dir', dir, 'outline', 'master.md']), /raw {2}print \w+ {2}includes chapitre1\.tex/);
  const part = '\\section{Chapitre}\n\nUn texte~\\cite{x}.\n';
  writeFileSync(join(dir, 'chapitre1.tex'), part);
  convert(join(dir, 'chapitre1.tex'), join(dir, 'chapitre1.md'));
  assert.match(convert(join(dir, 'chapitre1.md'), join(dir, 'chapitre1.tex')), /a fragment, no preamble/);
  assert.equal(readFileSync(join(dir, 'chapitre1.tex'), 'utf8'), part);
  assert.equal(run(['--dir', dir, 'convert', '--part', 'master.md', 'p.tex']).includes('fragment'), true);
  assert.doesNotMatch(readFileSync(join(dir, 'p.tex'), 'utf8'), /documentclass/);
  convert(join(dir, 'master.md'), join(dir, 'whole.tex'));
  assert.match(readFileSync(join(dir, 'whole.tex'), 'utf8'), /^\\documentclass/);
  assert.throws(() => run(['--dir', dir, 'outline', '--part', 'master.md']), /Unknown option --part/);
});
