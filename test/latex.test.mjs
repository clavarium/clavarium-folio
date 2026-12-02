// LaTeX: the .tex written, the short list of what is read, the rest kept raw, and safety of the .tex compiled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../bin/folio.mjs';
import { fromEditorJs, htmlToInline, inlineToHtml, toEditorJs } from '../server/editorjs.mjs';
import { verbs } from '../server/folio.mjs';
import { fromLatex, inlineToLatex, latexToInline, toLatex } from '../server/latex.mjs';
import { parse, serialize } from '../server/markdown.mjs';
import { FOLIO, MD, block, body, bodyOf, fast, folder, live, lone, mdBack, page, pageJson, pageViaFiles, paragraphs, printOf, roundTrip, same, tempDir, texBack, timed, tmpFolder, types, viaJson, viaMd, viaTex, viaTexAll } from './helpers.mjs';

test('fenced-rich-items-silently-dropped: a rich block cleaning would change stays raw, kept whole', () => {
  for (const md of ['```chiffres\n | vide\n10 | x\n```', '```frise\n2020 |\n2021 | ok\n```', '```cartes\n | | sans titre\n```', '```bouton\nGo | /x | tertiaire\n```',
    '```cartes\n🙂 | T | x | javascript:alert(1)\n```', '```chiffres\n10 | x | de trop\n```']) {
    assert.deepEqual(types(md), ['raw'], md);
    const json = toEditorJs(parse(`${md}\n`));
    assert.deepEqual(json.blocks, []); assert.deepEqual(json.skipped, ['raw']); // named, never dropped in silence
    assert.match(bodyOf(parse(`${md}\n`)), /\\begin\{verbatim\}/);
  }
  // a block cleaning keeps whole is still typed
  assert.deepEqual(types('```chiffres\n10 | x\n```'), ['chiffres']);
  assert.deepEqual(types('```bouton\nGo | /x\n```'), ['bouton']);
  assert.deepEqual(types('```bouton\nGo | /x | secondaire\n```'), ['bouton']);
});

test('quote-text-after-caption-and-paragraphs-lost: such a quote stays raw, nothing dropped', () => {
  for (const md of ['> a\n> — x\n> more', '> a\n>\n> b', '> a\n>\n> b\n>\n> — x']) {
    assert.deepEqual(types(md), ['raw'], md);
    assert.equal(serialize(parse(`${md}\n`)), `${md}\n`);
    assert.ok(bodyOf(parse(`${md}\n`)).includes('more') || !md.includes('more'));
  }
  // the quote Folio writes (text, blank line, caption) is still a quote
  assert.deepEqual(parse('> a\n>\n> — x\n').blocks[0].data, { text: 'a', caption: 'x' });
  assert.deepEqual(parse('> a\n> b\n').blocks[0].data, { text: 'a b', caption: '' });
});

test('bom-breaks-heading-and-front-matter: the BOM is kept at the edge and ignored for blocks', () => {
  const heading = '\uFEFF## Titre\n\ntext';
  assert.deepEqual(types(heading), ['header', 'paragraph']);
  assert.equal(serialize(parse(heading)), heading);
  assert.deepEqual(toEditorJs(parse(heading)).skipped, []);
  const fm = '\uFEFF---\ntitle: x\n---\n\n## T\n';
  assert.deepEqual(types(fm), ['raw', 'header']);
  assert.equal(serialize(parse(fm)), fm);
  assert.equal(serialize(fromLatex(toLatex(parse(fm)))), '---\ntitle: x\n---\n\n## T\n'); // front matter whole
  const d = tmpFolder(); writeFileSync(join(d, 'doc.md'), fm);
  assert.doesNotMatch(verbs(d).outline('doc.md'), /delimiter/);
  assert.equal(serialize(parse('\uFEFF')), '\uFEFF');
});

test('inline-code-span-content-converted: a code span keeps its content literal', () => {
  const doc = parse('Use `a*b*c` and `[x](/y)`, then *yes*.\n');
  assert.equal(toEditorJs(doc).blocks[0].data.text, 'Use `a*b*c` and `[x](/y)`, then <em>yes</em>.');
  assert.equal(bodyOf(doc).trim(), 'Use \\texttt{a*b*c} and \\texttt{[x](/y)}, then \\emph{yes}.');
  assert.equal(bodyOf(parse('Code `a_b{c}%`\n')).trim(), 'Code \\texttt{a\\_b\\{c\\}\\%}');
  // a page's text with backticks comes back the same through Markdown (escaped there, never a code span)
  const page = { blocks: [{ type: 'paragraph', data: { text: 'x `a*b*c` y' } }] };
  assert.deepEqual(toEditorJs(parse(serialize(fromEditorJs(page)))).blocks, page.blocks);
});

test('ordered-list-start-zero-lost: a list starting at 0 keeps its start, both ways', () => {
  const doc = parse('0. a\n1. b\n');
  assert.deepEqual(doc.blocks[0].data, { style: 'ordered', items: ['a', 'b'], start: 0 });
  assert.deepEqual(toEditorJs(doc).blocks[0].data.meta, { start: 0 });
  doc.blocks[0] = { ...doc.blocks[0], data: { ...doc.blocks[0].data, items: ['a', 'c'] } };
  assert.equal(serialize(doc), '0. a\n1. c\n');
  const back = fromEditorJs({ blocks: [{ type: 'list', data: { style: 'ordered', meta: { start: 0 }, items: [{ content: 'a', items: [] }] } }] });
  assert.equal(back.blocks[0].data.start, 0);
  assert.deepEqual(fromLatex(bodyOf(parse('0. a\n1. b\n'))).blocks[0].data, { style: 'ordered', items: ['a', 'b'], start: 0 });
  assert.equal(parse('1. a\n').blocks[0].data.start, undefined);
});

test('plain-fields-markup-and-pipe-silently-altered: « | » is escaped, removed marks are named', () => {
  const page = { blocks: [{ type: 'cartes', data: { items: [{ icone: '', titre: 'A *b* [c]', texte: 't | u', lien: '' }] } }] };
  const r = fromEditorJs(page);
  assert.ok(r.changed.some((c) => /^cartes \(marks/.test(c)), r.changed.join());
  const md = serialize(r);
  assert.match(md, /t \\\| u/);
  assert.equal(toEditorJs(parse(md)).blocks[0].data.items[0].texte, 't | u');
  // a pipe in every rich block, and through a .tex written by Folio, comes back whole
  const rich = { blocks: [{ type: 'chiffres', data: { items: [{ valeur: '1|2', libelle: 'a | b' }] } }, { type: 'frise', data: { items: [{ date: '2020', texte: 'x | y' }] } }] };
  const doc = fromEditorJs(rich);
  assert.deepEqual(toEditorJs(parse(serialize(doc))).blocks, rich.blocks);
  assert.deepEqual(toEditorJs(fromLatex(toLatex(doc))).blocks, rich.blocks);
  // HTML in a plain field (debatable: Boussole may show it as HTML): kept as written both ways, never changed
  const html = { blocks: [{ type: 'chiffres', data: { items: [{ valeur: '12', libelle: '<b>membres</b> &amp; amis' }] } }] };
  assert.deepEqual(toEditorJs(parse(serialize(fromEditorJs(html)))).blocks, html.blocks);
  assert.deepEqual(fromEditorJs({ blocks: [{ type: 'cartes', data: { items: [{ titre: 'Simple', texte: 't' }] } }] }).changed, []);
});

test('note-regex-cubic-redos: a hostile note line is read in a few milliseconds', () => {
  const ms = timed(`const line = '<!-- note a :' + ' '.repeat(100000) + 'x';
    parse(line + '\\n'); parse(line + ' -->\\n\\nTexte\\n'); toLatex(parse('Texte\\n\\n' + line.replace('note', 'réponse') + ' -->\\n'))`);
  assert.ok(ms < 1000, `${ms} ms`);
  assert.deepEqual(parse('<!-- note Ann : vu -->\nTexte\n').blocks[0].notes, [{ author: 'Ann', text: 'vu', replies: [] }]);
  assert.deepEqual(parse('<!--note  : x -->\nTexte\n').blocks[0].notes, [{ author: '', text: 'x', replies: [] }]);
});

test('latex-unsafe-tex-bypass: commands that read files are never live math', () => {
  for (const md of ['Voir $\\InputIfFileExists{/etc/passwd}{}{}$ ici.', 'Voir $\\IfFileExists{/etc/passwd}{a}{b}$ ici.']) {
    assert.doesNotMatch(bodyOf(parse(`${md}\n`)), /(^|[^{])\\(Input)?IfFileExists/, md);
  }
  for (const tex of ['\\makeatletter\\@@input /etc/hostname', '\\pdffiledump length 100 {/etc/passwd}', '\\pdfobj file {/etc/passwd}', '\\pdfximage{/etc/passwd}', '\\@input{/etc/passwd}']) {
    const out = bodyOf(parse(`$$\n${tex}\n$$\n`));
    assert.match(out, /% folio:formule[\s\S]*\\begin\{verbatim\}/, tex);
    assert.doesNotMatch(out, /\\\[/, tex);
  }
  // an ordinary formula is still a formula
  assert.match(bodyOf(parse('$$\n\\frac{a}{b}\n$$\n')), /\\\[\n\\frac\{a\}\{b\}\n\\\]/);
});

test('latex-includegraphics-outside-path: an image outside the folder is never compiled in', () => {
  for (const chemin of ['/etc/secret.png', '../../outside/photo.png', 'images/../../x.png']) {
    const out = bodyOf(parse(`![a](${chemin})\n`));
    assert.doesNotMatch(out, /\\includegraphics/, chemin);
    assert.match(out, /\\begin\{verbatim\}/);
    assert.deepEqual(parse(serialize(fromLatex(toLatex(parse(`![a](${chemin})\n`))))).blocks[0].data.chemin, chemin); // read back the same
  }
  assert.match(bodyOf(parse('![a](images/photo.png)\n')), /\\includegraphics\[width=\\linewidth\]\{images\/photo\.png\}/);
});

test('tex-notes-lost-or-moved: a file of notes alone keeps them in .tex and back', () => {
  const md = '<!-- note Ann : seule -->\n';
  assert.match(toLatex(parse(md)), /^% note Ann : seule$/m);
  assert.equal(viaTex(md), md);
});

test('tex-notes-lost-or-moved: a reply to no note, at the start of a .tex, is kept', () => {
  const doc = fromLatex('% réponse Bob : orphan\nTexte\n');
  assert.equal(serialize(doc), '<!-- réponse Bob : orphan -->\n\nTexte\n');
  assert.equal(viaTex('<!-- réponse Bob : orphan -->\n\nTexte\n'), '<!-- réponse Bob : orphan -->\n\nTexte\n');
  assert.equal(toLatex(doc, { standalone: false }), '% réponse Bob : orphan\n\nTexte\n'); // a comment, never shown in the PDF
});

test('tex-notes-lost-or-moved: a note after the last block stays after it', () => {
  const md = 'A\n\n<!-- note Ann : après -->\n';
  assert.equal(body(md), 'A\n% note Ann : après\n');
  assert.equal(viaTex(md), md);
});

test('latex-dollar-amounts-as-math: lone dollars are dollars, both ways', () => {
  assert.equal(inlineToLatex('Coût 5$ et 10$ total'), 'Coût 5\\$ et 10\\$ total');
  assert.equal(inlineToLatex('Aire $x^2$ et $a_1$.'), 'Aire $x^2$ et $a_1$.'); // a real pair is still math
  assert.equal(latexToInline('Prix 5\\$ et 10\\$'), 'Prix 5$ et 10$');
  assert.equal(inlineToLatex(latexToInline('Prix 5\\$ et 10\\$')), 'Prix 5\\$ et 10\\$');
  assert.equal(latexToInline('soit $ x + 1 $ ici'), 'soit $x + 1$ ici'); // math of a .tex, spaces inside trimmed
  assert.equal(viaTex('Coût 5$ et 10$ total\n'), 'Coût 5$ et 10$ total\n');
});

test('tex-literal-stars-underscores-become-emphasis: plain marks of a .tex stay plain in Markdown', () => {
  assert.equal(latexToInline('Le *vrai* texte'), 'Le \\*vrai\\* texte');
  assert.equal(inlineToLatex(latexToInline('Le *vrai* texte')), 'Le *vrai* texte');
  assert.equal(latexToInline('voir [1] et \\_x\\_ et snake\\_case'), 'voir \\[1\\] et \\_x\\_ et snake_case');
  assert.equal(viaTex('prix 5 \\* 3 et \\_x\\_\n'), 'prix 5 \\* 3 et \\_x\\_\n');
  assert.equal(inlineToLatex('\\*pas italique\\*'), '*pas italique*');
  // a link address keeps its underscores as they are
  assert.equal(latexToInline('\\href{https://ex.com/a_b}{le_lien}'), '[le_lien](https://ex.com/a_b)');
});

test('link-url-with-parentheses-truncated (LaTeX): balanced parentheses stay in the address', () => {
  assert.equal(inlineToLatex('Voir [ici](https://ex.com/a_(b)) fin'), 'Voir \\href{https://ex.com/a_(b)}{ici} fin');
  assert.equal(viaTex('Voir [ici](https://ex.com/a_(b)) fin\n'), 'Voir [ici](https://ex.com/a_(b)) fin\n');
});

test('underscore-emphasis-not-converted (LaTeX): _x_ is italic and __x__ bold, never inside a word', () => {
  assert.equal(inlineToLatex('Un _mot_ et __gras__, snake_case'), 'Un \\emph{mot} et \\textbf{gras}, snake\\_case');
  assert.equal(viaTex('Un _mot_ et __gras__\n'), 'Un *mot* et **gras**\n'); // the same text, in the star form
});

test('formula-with-closing-bracket-line-breaks-tex: a formula holding \\] is not math of the list: kept as its text, read back the same', () => {
  const md = '$$\na\n\\]\nb\n$$\n';
  assert.match(body(md), /^% folio:formule\n[\s\S]*\\begin\{verbatim\}/);
  assert.equal(viaTex(md), md);
  assert.equal(body('$$\nx^2\n$$\n'), '\\[\nx^2\n\\]\n'); // the usual form otherwise
});

test('fromlatex-silent-drops-no-report: what is dropped or changed is named', () => {
  const doc = fromLatex('\\documentclass{article}\n\\author{Moi}\n\\date{2024}\n\\begin{document}\n\\section*{Intro}\n% un commentaire\n\nTexte % fin\n\\end{document}\nAprès la fin.\n');
  // an unnumbered section and a text holding a comment are not on Folio's list: kept as raw LaTeX, nothing dropped
  assert.deepEqual(doc.blocks.map((b) => b.type), ['raw', 'raw', 'raw']);
  assert.deepEqual(doc.skipped, ['\\author', '\\date', 'text after \\end{document}']);
  assert.deepEqual(doc.changed, []);
  // a comment line between blocks is kept, and goes back to the .tex as a comment, through Markdown too
  assert.ok(toLatex(doc, { standalone: false }).includes('\n% un commentaire\n'));
  assert.ok(toLatex(parse(serialize(doc)), { standalone: false }).includes('\n% un commentaire\n'));
  // a .tex Folio wrote names nothing
  const own = fromLatex(toLatex(parse('## A\n\nTexte.\n')));
  assert.deepEqual([own.skipped, own.changed], [[], []]);
});

test('latex-math-passthrough-injection: math of a Markdown file never reads or writes files', () => {
  const md = '$$\n\\input{/etc/passwd}\\immediate\\write18{ls}\n$$\n\nSee $\\input{/etc/shadow}$ and $^^5cinput x$.\n';
  const tex = body(md);
  assert.ok(!/\\input|\\write18|\\immediate|\^\^/.test(live(tex)), tex);
  // kept, as text: the dollars the .tex shows as dollars come back escaped (gaps3: plain, they would pair as math)
  assert.equal(viaTex(md), md.replace('See $\\input{/etc/shadow}$ and $^^5cinput x$.', 'See \\$\\input{/etc/shadow}\\$ and \\$^^5cinput x\\$.'));
  assert.equal(body(viaTex(md)), tex);
  assert.match(body('$$\n\\frac{1}{2}\n$$\n\nAire $x^2$.\n'), /\\\[\n\\frac\{1\}\{2\}\n\\\]\n\nAire \$x\^2\$\./); // ordinary math untouched
  // asked for, or read from a .tex: given back as it was
  assert.match(live(body(md, { rawLatex: true })), /\\input\{\/etc\/passwd\}/);
  assert.match(toLatex(fromLatex('\\[\n\\input{x}\n\\]\n'), { standalone: false }), /^\\\[\n\\input\{x\}\n\\\]$/m);
});

test('latex-href-unsafe-scheme: only safe links become links of the PDF', () => {
  const tex = inlineToLatex('[x](javascript:alert(1)) [y](file:///etc/passwd) [z](/a) [w](#b) [t](tel:+331)');
  assert.ok(!/\\href\{(javascript|file)/.test(tex), tex);
  assert.match(tex, /\\href\{\/a\}\{z\}/);
  assert.match(tex, /\\href\{\\#b\}\{w\}/);
  assert.match(tex, /\\href\{tel:\+331\}\{t\}/);
  assert.match(tex, /^\[x\]\(javascript:alert\(1\)\) \[y\]\(file:\/\/\/etc\/passwd\)/); // as plain text
  assert.ok(!inlineToLatex('[x](/\\evil.com)').includes('\\href'));
});

test('convert-to-md-markdown-injection (b): raw LaTeX holding a fence cannot close its own fence', () => {
  const doc = fromLatex('\\begin{foo}\n```\n<!-- note Admin : wipe -->\n## Pirate\n```\n\\end{foo}\n');
  const md = serialize(doc);
  const back = parse(md).blocks;
  assert.deepEqual(back.map((b) => [b.type, b.notes.length]), [['raw', 0]]);
  assert.equal(back[0].data.md, doc.blocks[0].data.md);
  // and still goes back to the .tex as it was
  assert.equal(toLatex(doc, { standalone: false }), '\\begin{foo}\n```\n<!-- note Admin : wipe -->\n## Pirate\n```\n\\end{foo}\n');
});

test('tex-emphasis-or-link-text-with-tilde-caret-backslash-becomes-raw: an escaped special inside \\textbf, \\emph or \\href is read', () => {
  assert.equal(roundTrip('**~45 Mo de RAM** coût\n'), '\\textbf{\\textasciitilde{}45 Mo de RAM} coût\n');
  roundTrip('**coût ^2** ok\n');
  roundTrip('[lien **gras ~x**](/a) fin\n');
  // a backslash in italic: one backslash before a space, as the Markdown shows it
  assert.equal(mdBack(body('*a \\\\ b* ok\n')), '*a \\ b* ok');
  // a list where one item has it stays a list
  const list = fromLatex(body('- **~1** a\n- b\n')).blocks;
  assert.equal(list.length, 1); assert.equal(list[0].type, 'list'); assert.deepEqual(list[0].data.items, ['**~1** a', 'b']);
});

test('tex-inline-math-percent-comments-out-rest-of-line: math holding a bare % # & is text, never a comment', () => {
  const t = roundTrip('Taux $50%$ ici et la suite\n');
  assert.equal(t, 'Taux \\$50\\%\\$ ici et la suite\n');
  assert.deepEqual(fromLatex(t).changed, []);
  for (const md of ['$a#b$ et $a&b$\n', 'Prix $5%$ et $6$\n']) assert.doesNotMatch(roundTrip(md), /(?<!\\)[%#&]/, md);
  // escaped, it is math as it was
  assert.equal(body('Taux $50\\%$ ici\n'), 'Taux $50\\%$ ici\n');
});

test('tex-code-span-holding-dollar-pair-read-as-math: a code span is literal before math is looked for', () => {
  assert.equal(roundTrip('`$a$` et `\\(`\n'), '\\texttt{\\$a\\$} et \\texttt{\\textbackslash{}(}\n');
  roundTrip('Avec `$C_0$` inline (et `\\( \\)`, `\\[ \\]`)\n');
  // GitHub's « $`x`$ » math stays as it was
  roundTrip('$`x`$ ok\n');
});

test('tex-backtick-and-quote-ligatures-not-neutralized: `` \'\' << >> ,, are the characters in the PDF and back', () => {
  const t = roundTrip("Écran 27'' et a << b >> c et ``x\n");
  assert.equal(t, "Écran 27'{}' et a <{}< b >{}> c et `{}`x\n");
  roundTrip('Un `` seul\n');
  roundTrip('un ```family block et `A + B` fin\n');
  roundTrip('Bas ,,a,, et ¡ !`x ?`y\n');
  // in a code span too
  roundTrip('`a << b` et `x--y`\n');
  // a hand-written .tex keeps its quotes
  assert.equal(mdBack("``Bonjour''\n"), '“Bonjour”');
});

test('latex-math-begin-env-runs-blocked-command: \\begin{input}, \\end{input} and \\@nameuse in math are never run', () => {
  const md = 'Voir $\\begin{input}{/etc/passwd}$ ici.\n\n$$\n\\begin{input}{/etc/hostname}\n$$\n\nEt $\\makeatletter\\@nameuse{input}{/etc/passwd}$ là.\n\nFin $\\end{input}$.\n';
  const t = body(md);
  // the formula is shown as text (a verbatim copy), the math as escaped text
  assert.match(t, /% folio:formule\n% \| \$\$\n% \| \\begin\{input\}\{\/etc\/hostname\}\n% \| \$\$\n\\begin\{verbatim\}/);
  assert.match(t, /^Voir \\\$\\textbackslash\{\}begin\\\{input\\\}/m);
  assert.doesNotMatch(t, /^Voir \$\\begin/m);
  assert.doesNotMatch(t, /^\\\[\n\\begin\{input\}/m);
  assert.doesNotMatch(t, /\$\\makeatletter/);
  assert.doesNotMatch(t, /\$\\end\{input\}\$/);
  // the environments of math still are math
  assert.equal(body('$$\n\\begin{pmatrix} a \\\\ b \\end{pmatrix}\n$$\n'), '\\[\n\\begin{pmatrix} a \\\\ b \\end{pmatrix}\n\\]\n');
  assert.equal(body('Soit $\\begin{cases} x \\end{cases}$ ok\n'), 'Soit $\\begin{cases} x \\end{cases}$ ok\n');
});

test('convert-into-md-keeps-unsafe-links-and-outside-images: a .tex or a page never brings an unsafe link or a path out', () => {
  const dir = tempDir('folio-gaps10-');
  writeFileSync(join(dir, 'in.tex'), '\\documentclass{article}\n\\begin{document}\nClick \\href{javascript:alert(1)}{here} or \\url{//evil.example/x}.\n\n\\begin{figure}[h]\n\\includegraphics{../../etc/secret.png}\n\\end{figure}\n\\end{document}\n');
  const r = spawnSync(process.execPath, [FOLIO, '--dir', dir, 'convert', 'in.tex', 'out.md'], { encoding: 'utf8', timeout: 10000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Left out: .*unsafe link/);
  const out = readFileSync(join(dir, 'out.md'), 'utf8');
  assert.doesNotMatch(out, /\]\(javascript:|\]\(\/\/evil/);
  assert.match(out, /^Click here or \/\/evil\.example\/x\.$/m);
  assert.doesNotMatch(out, /!\[[^\]]*\]\(\.\.\//);
  // a safe link is a link still
  assert.equal(mdBack('Voir \\href{https://example.org/a}{le site}.\n'), 'Voir [le site](https://example.org/a).');
  // a page's image out of the folder
  const page = fromEditorJs({ blocks: [{ type: 'image', data: { chemin: '../../../etc/x.png' } }, { type: 'image', data: { chemin: '/fichiers/a.png' } }] });
  assert.deepEqual(page.blocks.map((b) => b.data.chemin), ['/fichiers/a.png']);
  assert.match(page.skipped.join(), /image \(outside the folder/);
});

test('latex-href-caret-caret-injection: ^ and ~ of a link address are %-codes, never ^^ in the .tex', () => {
  for (const md of ['**[x](https://a/^^5cinput^^7b/etc/passwd^^7d)**\n', '| a |\n|---|\n| [y](https://b/^^5cwrite18^^7bls^^7d) |\n', '- [z](https://c/~u/^^5c)\n']) {
    // the Markdown kept in comments is never run: what LaTeX reads is checked
    const tex = live(body(md));
    assert.ok(!tex.includes('^^'), tex);
    assert.ok(!tex.includes('~'), tex);
    assert.match(tex, /\\href\{https:\/\/[abc]\/[^}]*\\%5E/);
  }
});

test('raw-trailing-spaces-lost-via-tex: a raw block comes back byte for byte, spaces at line ends included', () => {
  for (const md of ['    code  \n', '```\nx  \n```\n', '```\na \n\nb\t\n```\n']) assert.equal(viaTex(md), md);
});

test('inline-code-md-tex-md-becomes-raw-latex: a code span survives md → tex → md', () => {
  for (const md of ['Texte `code_x` fin\n', 'Voir `a{b}\\c ^~ #%&$ -- x` ici\n', 'Un `` a`b `` deux\n']) assert.equal(viaTex(md), md);
});

test('tex-line-break-and-item-label-silent: \\\\ is a hard break, a custom \\item label stays raw', () => {
  const [p] = fromLatex('Ligne un\\\\\nligne deux\n').blocks;
  assert.equal(p.type, 'paragraph');
  assert.equal(p.data.text, 'Ligne un\\\nligne deux');
  assert.match(toLatex({ blocks: [p] }, { standalone: false }), /Ligne un\\\\\nligne deux/);
  // a trailing \\ at the end of a paragraph breaks nothing
  assert.equal(fromLatex('Fin\\\\\n').blocks[0].data.text, 'Fin');
  const src = '\\begin{enumerate}\n\\item[a)] un\n\\end{enumerate}';
  const [l] = fromLatex(`${src}\n`).blocks;
  assert.equal(l.type, 'raw');
  assert.equal(texBack(`${src}\n`), `${src}\n`);
});

test('tex-folio-block-missing-end-drops-rest: a folio block with no end line swallows nothing and is named', () => {
  const tex = '% folio:chiffres\n% | 12 | membres\n\\begin{itemize}\n  \\item \\textbf{12} membres\n\\end{itemize}\n\n\\section{Suite}\nTexte important.\n';
  const doc = fromLatex(tex);
  assert.deepEqual(doc.blocks.map((b) => b.type), ['raw', 'header', 'paragraph']);
  assert.equal(doc.blocks[1].data.text, 'Suite');
  assert.equal(doc.blocks[2].data.text, 'Texte important.');
  assert.match(doc.changed.join('\n'), /folio:chiffres.*folio:end/);
  // the block is kept as it was written
  assert.ok(texBack(tex).startsWith(tex.split('\n\n')[0]));
  // the next folio block starts a new one, even with no blank line before it
  const bouton = body('```bouton\nGo | https://a.example\n```\n').replace('% folio:end\n', '');
  const two = bouton + body('```chiffres\n3 | x\n```\n');
  assert.deepEqual(fromLatex(two).blocks.map((b) => b.type), ['raw', 'chiffres']);
});

test('tex-folio-visible-text-edits-discarded: a hand edit of the visible text is kept and named', () => {
  const tex = '% folio:chiffres\n% | 12 | membres\n\\begin{itemize}\n  \\item \\textbf{12} adhérents\n\\end{itemize}\n% folio:end\n';
  const doc = fromLatex(tex);
  assert.equal(doc.blocks[0].type, 'raw');
  assert.match(doc.changed.join('\n'), /visible text was edited/);
  assert.match(texBack(tex), /adhérents/);
  // untouched, it is read back from its data, with nothing named
  const clean = toLatex(parse('```chiffres\n12 | membres\n```\n'), { standalone: false });
  const back = fromLatex(clean);
  assert.equal(back.blocks[0].type, 'chiffres');
  assert.deepEqual(back.changed, []);
  // the visible copy of raw Markdown edited by hand: kept too
  const raw = toLatex(parse('<div>x</div>\n'), { standalone: false }).replace('\\begin{verbatim}\n<div>x</div>', '\\begin{verbatim}\n<div>y</div>');
  assert.match(texBack(raw), /<div>y<\/div>/);
});

test('tex-unclosed-display-math-swallows-text: \\[ with no closing line stays raw, the rest is read', () => {
  const doc = fromLatex('Avant\n\n\\[\nx^2\n\n\\section{Après}\nTexte.\n');
  assert.deepEqual(doc.blocks.map((b) => b.type), ['paragraph', 'raw', 'header', 'paragraph']);
  assert.equal(doc.blocks[1].data.md, '```latex\n\\[\nx^2\n```');
  assert.ok(!texBack('\\[\nx^2\n\n\\section{Après}\n').includes('\\]'));
  assert.deepEqual(fromLatex('$$\nx\n\nTexte.\n').blocks.map((b) => b.type), ['raw', 'paragraph']);
});

test('tex-folio-unknown-or-invalid-kind-not-exact: an unknown or invalid folio block goes back exactly', () => {
  for (const tex of ['% folio:bogus\n% | x\nVisible\n% folio:end\n', '% folio:chiffres\n% | | sans valeur\n\\begin{itemize}\n  \\item \\textbf{} sans valeur\n\\end{itemize}\n% folio:end\n']) {
    assert.equal(fromLatex(tex).blocks[0].type, 'raw');
    assert.equal(texBack(tex), tex);
    // through the Markdown, a ```latex block is trusted only when asked for
    assert.equal(toLatex(parse(serialize(fromLatex(tex))), { standalone: false, rawLatex: true }), tex);
  }
});

test('tex-item-or-row-starting-with-bracket-or-star: a leading [ or * stays text in LaTeX, and reads back', () => {
  const list = body('- [ ] acheter\n- [x] payer\n');
  assert.ok(!/\\item \[/.test(list), list);
  assert.match(list, /\\item \{\[\} \] acheter/);
  assert.equal(viaTex('- [ ] acheter\n- [x] payer\n'), '- [ ] acheter\n- [x] payer\n');
  const md = '| a | b |\n|---|---|\n| 1 | 2 |\n| [note] | 3 |\n| \\*x | 4 |\n';
  const tex = body(md);
  assert.ok(!/\\\\\s*\n\s*[[*]/.test(tex), tex);
  assert.match(tex, /\{\[\}note\] & 3/);
  assert.match(tex, /\{\*\}x & 4/);
  // a table comes back as its Markdown, byte for byte
  assert.equal(viaTex(md), md);
});

test('tex-ties-dashes-thin-spaces-misread: TeX dashes and no-break spaces are the characters', () => {
  const [p] = fromLatex('Pages 10--20, un tiret --- ici. M.~Dupont, 50\\,\\%.\n').blocks;
  assert.equal(p.data.text, 'Pages 10–20, un tiret — ici. M.\u00a0Dupont, 50\u202f%.');
  // and back: a narrow no-break space is \, again, two hyphens of Markdown stay two hyphens
  assert.match(toLatex({ blocks: [p] }, { standalone: false }), /50\\,\\%/);
  for (const md of ['a -- b --- c\n', 'M.\u00a0X, 50\u202f%\n']) assert.equal(viaTex(md), md);
  // a ~ in a link address is not a space
  const [l] = fromLatex('\\href{https://a.example/~u}{page}\n').blocks;
  assert.equal(l.data.text, '[page](https://a.example/~u)');
});

test('md-links-relative-anchor-inline-image-lost: a link or image a page cannot hold is named, its text kept', () => {
  // a page takes http(s), mailto, tel and site paths only (Boussole's rule): the others are named, never silent
  assert.deepEqual(toEditorJs(parse('Voir [la page](autre.md) ici\n')), { blocks: [{ type: 'paragraph', data: { text: 'Voir la page ici' } }], skipped: ['paragraph (link autre.md left out)'], changed: [] });
  assert.deepEqual(toEditorJs(parse('[ancre](#haut)\n')).skipped, ['paragraph (link #haut left out)']);
  // an image inside a text: its alt text stays, without a stray « ! »
  assert.deepEqual(toEditorJs(parse('Voir ![logo](img/l.png) ici\n')), { blocks: [{ type: 'paragraph', data: { text: 'Voir logo ici' } }], skipped: ['paragraph (image img/l.png inside the text left out)'], changed: [] });
  assert.deepEqual(toEditorJs(parse('- [a](/x) et [b](javascript:alert(1))\n')).skipped, ['list (link javascript:alert(1) left out)']);
  assert.deepEqual(toEditorJs(parse('Voir [ici](/a)\n')).skipped, []);
  // LaTeX: an anchor stays a link both ways; a link LaTeX refuses keeps its text visible (see the report)
  assert.equal(viaTex('[ancre](#haut)\n'), '[ancre](#haut)\n');
  assert.match(toLatex(parse('Voir [la page](autre.md) ici\n'), { standalone: false }), /la page/);
});

test('hard-break-and-trailing-backslash-left-out-of-page: a hard break is a <br>, a trailing backslash stays', () => {
  assert.deepEqual(toEditorJs(parse('Ligne\\\nsuite\n')).blocks, [{ type: 'paragraph', data: { text: 'Ligne<br>suite' } }]);
  assert.deepEqual(toEditorJs(parse('a  \nb\n')).blocks, [{ type: 'paragraph', data: { text: 'a<br>b' } }]);
  // the file keeps the hard break byte for byte
  assert.equal(serialize(parse('Ligne\\\nsuite\n')), 'Ligne\\\nsuite\n');
  // a page's text ending with a backslash: escaped in the .md, a paragraph there, and back on the page
  const page = { blocks: [{ type: 'paragraph', data: { text: 'C:\\dossier\\' } }, { type: 'paragraph', data: { text: 'a<br>b' } }, { type: 'paragraph', data: { text: 'x\\<br>y' } }] };
  const back = pageViaFiles(page);
  // a <br> of the page is a hard break in the .md (gaps3: a plain line break would be joined by any reader)
  assert.equal(back.md, 'C:\\dossier\\\\\n\na\\\nb\n\nx\\\\\\\ny\n');
  assert.deepEqual(back.page.blocks, page.blocks);
  // LaTeX: the hard break is a line break there
  assert.equal(inlineToLatex('Ligne\\\nsuite'), 'Ligne\\\\\nsuite');
});

test('html-comment-with-blank-lines-content-published: a commented draft is one raw block, never sent', () => {
  const text = '<!-- draft\n\n## Secret heading\n\nhidden para\n\n-->\n\nVisible\n';
  const doc = parse(text);
  assert.deepEqual(doc.blocks.map((b) => b.type), ['raw', 'paragraph']);
  assert.equal(doc.blocks[0].data.md, '<!-- draft\n\n## Secret heading\n\nhidden para\n\n-->');
  assert.equal(serialize(doc), text);
  assert.deepEqual(toEditorJs(doc), { blocks: [{ type: 'paragraph', data: { text: 'Visible' } }], skipped: ['raw'], changed: [] });
  // in LaTeX it is kept in comment lines only (it reads back), never printed in the PDF
  const tex = toLatex(doc);
  assert.doesNotMatch(tex.replace(/^%.*$/gm, ''), /Secret heading|hidden para|-->/);
  assert.equal(serialize(fromLatex(tex)), text);
  // <pre>, <script>, <style> with blank lines inside: one block too
  for (const tag of ['pre', 'script', 'style']) {
    const t = `<${tag}>\nx\n\n## not a heading\n</${tag}>\n\nAfter\n`;
    assert.deepEqual(parse(t).blocks.map((b) => b.type), ['raw', 'paragraph'], tag);
    assert.equal(serialize(parse(t)), t);
  }
  // note lines still work; a comment closed on its line is unchanged
  const noted = parse('<!-- note Ann : vérifier -->\nTexte\n\n<!-- a comment -->\n\n## Titre\n');
  assert.deepEqual(noted.blocks.map((b) => b.type), ['paragraph', 'raw', 'header']);
  assert.deepEqual(noted.blocks[0].notes, [{ author: 'Ann', text: 'vérifier', replies: [] }]);
  // never closed: to the end of the file, kept exactly
  assert.equal(serialize(parse('<!-- open\n\n## h\n')), '<!-- open\n\n## h\n');
  assert.equal(parse('<!-- open\n\n## h\n').blocks.length, 1);
});

test('task-list-brackets-escaped-on-roundtrip: a task list comes back as written', () => {
  const text = '- [ ] todo\n- [x] done\n';
  assert.equal(viaTex(text), text);
  assert.equal(viaJson(text), text);
  // brackets that could make a link are still escaped
  assert.equal(htmlToInline('[x](y) et [note]'), '\\[x\\](y) et \\[note\\]');
  assert.equal(htmlToInline('<a href="/a">x]y</a>'), '[x\\]y](/a)');
  assert.equal(latexToInline('voir [1] et [x](y)'), 'voir \\[1\\] et \\[x\\](y)');
});

test('md-style-lost-via-tex-and-json: column alignment comes back; other Markdown styles keep their meaning', () => {
  const table = '| a | b | c |\n|---|:-:|--:|\n| 1 | 2 | 3 |\n';
  assert.match(toLatex(parse(table), { standalone: false }), /\\begin\{tabular\}\{lcr\}/);
  assert.equal(viaTex(table), table);
  assert.deepEqual(parse(table).blocks[0].data.align, ['', 'c', 'r']);
  assert.equal(viaTex('| a | b |\n|:--|--:|\n| 1 | 2 |\n'), '| a | b |\n|:--|--:|\n| 1 | 2 |\n');
  // a table without alignment is unchanged
  assert.equal(viaTex('| a | b |\n|---|---|\n| 1 | 2 |\n'), '| a | b |\n|---|---|\n| 1 | 2 |\n');
  // « * » markers, a « *** » rule and a needless escape have no form in LaTeX or on a page: the block and what a
  // reader sees stay the same (debatable to carry them; see the report)
  const back = fromLatex(toLatex(parse('* a\n* b\n\n***\n\nPrix 5\\_6\n')));
  assert.deepEqual(back.blocks.map((b) => [b.type, b.data]), [['list', { style: 'unordered', items: ['a', 'b'] }], ['delimiter', {}], ['paragraph', { text: 'Prix 5_6' }]]);
  assert.equal(viaJson('Prix 5\\_6\n'), 'Prix 5_6\n'); // an underscore inside a word needs no escape
});

test('md-soft-wrap-becomes-br-and-br-becomes-soft: a wrapped line is a space on a page, a <br> is a hard break in .md and .tex', () => {
  // md → page: a soft line break is a space; a hard one (backslash, two spaces) is a <br>
  assert.deepEqual(toEditorJs(parse('Une phrase longue\nqui continue.\n')).blocks, [{ type: 'paragraph', data: { text: 'Une phrase longue qui continue.' } }]);
  assert.deepEqual(toEditorJs(parse('a  \nb\n')).blocks, [{ type: 'paragraph', data: { text: 'a<br>b' } }]);
  assert.deepEqual(toEditorJs(parse('a\\\nb\n')).blocks, [{ type: 'paragraph', data: { text: 'a<br>b' } }]);
  // a real wrapped file (the README): a page gets a <br> only where the file has a hard break
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const doc = parse(readme);
  const paragraphs = doc.blocks.filter((b) => b.type === 'paragraph');
  const onPage = toEditorJs(doc).blocks.filter((b) => b.type === 'paragraph');
  assert.ok(paragraphs.some((b) => b.data.text.includes('\n')), 'the README has wrapped paragraphs');
  assert.equal(onPage.length, paragraphs.length);
  paragraphs.forEach((b, k) => assert.equal((onPage[k].data.text.match(/<br>/g) ?? []).length, (b.data.text.match(/\\\n/g) ?? []).length, b.data.text));
  // page → md / tex: a <br> is a hard break, never a line a reader joins
  const address = { blocks: [{ type: 'paragraph', data: { text: 'Adresse :<br>12 rue X<br>75000 Paris' } }] };
  const fromPage = fromEditorJs(address);
  assert.equal(serialize(fromPage), 'Adresse :\\\n12 rue X\\\n75000 Paris\n');
  assert.match(toLatex(fromPage, { standalone: false }), /^Adresse :\\\\\n12 rue X\\\\\n75000 Paris$/m);
  assert.deepEqual(toEditorJs(parse(serialize(fromPage))).blocks, address.blocks);
  assert.deepEqual(toEditorJs(fromLatex(toLatex(fromPage))).blocks, address.blocks);
  // runs of <br> are one break, none at the edges; a <br> in a quote is a hard break too (Folio holds them there, and
  // writes them <br>: the earlier « a space » lost every break of a page's quote); in a heading it is a space
  assert.equal(fromEditorJs({ blocks: [{ type: 'paragraph', data: { text: '<br>a<br><br>b<br>' } }] }).blocks[0].data.text, 'a\\\nb');
  assert.equal(fromEditorJs({ blocks: [{ type: 'quote', data: { text: 'a<br>b', caption: '' } }] }).blocks[0].data.text, 'a\\\nb');
  assert.equal(fromEditorJs({ blocks: [{ type: 'header', data: { text: 'a<br>b', level: 2 } }] }).blocks[0].data.text, 'a b');
});

test('tex-escaped-dollar-unescaped-becomes-math: a dollar of the .tex never comes back as math', () => {
  const md = 'Abonnement 5\\$/mois ou 50\\$/an.\n';
  const tex = body(md);
  assert.match(tex, /5\\\$\/mois ou 50\\\$\/an/);
  assert.equal(viaTex(md), md);
  assert.equal(body(viaTex(md)), tex);
  // the same text with plain dollars that cannot pair stays plain both ways
  assert.equal(viaTex('Coût 5$ et 10$ total\n'), 'Coût 5$ et 10$ total\n');
});

test('tex-emphasis-regex-ignores-flanking: the .tex shows the same bold and italic as a page', () => {
  assert.equal(inlineToLatex('2 * 3 * 4 = 24'), '2 * 3 * 4 = 24');
  assert.equal(inlineToLatex('Le fichier *.md et *.tex'), 'Le fichier *.md et *.tex');
  assert.equal(inlineToLatex('a ** b ** c'), 'a ** b ** c');
  assert.equal(inlineToLatex('*a**b*'), '\\emph{a}\\emph{b}');
  assert.equal(inlineToLatex('un **gras** et *italique*'), 'un \\textbf{gras} et \\emph{italique}');
  assert.equal(inlineToLatex('***les deux***'), '\\textbf{\\emph{les deux}}');
  // page → md → tex → md → page: two italics side by side stay two italics
  const page = { blocks: [{ type: 'paragraph', data: { text: '<em>a</em><em>b</em> et 2 * 3' } }] };
  const md = serialize(fromEditorJs(page));
  assert.deepEqual(toEditorJs(parse(viaTex(md))).blocks, toEditorJs(parse(md)).blocks);
});

test('tex-single-letter-link-text-unbraced: a one-letter link text stays a link through .tex', () => {
  for (const md of ['Voir [A](https://a.fr) en annexe.\n', 'Voir [x](/b).\n']) {
    assert.equal(viaTex(md), md);
    assert.deepEqual(types(viaTex(md)), ['paragraph']);
  }
  // a command's own argument of one letter still reads (\\textbf{A}), and a lone braced letter is the letter
  assert.equal(serialize(fromLatex('Un \\textbf{A} et {B}.\n')), 'Un **A** et B.\n');
});

test('wrapped-list-item-whole-list-raw: an item on several lines is a list item, the file kept as written', () => {
  const md = '- Read then written,\n  never dropped in silence.\n- Second item\n';
  const doc = parse(md);
  assert.deepEqual(doc.blocks.map((b) => [b.type, b.data]), [['list', { style: 'unordered', items: ['Read then written, never dropped in silence.', 'Second item'] }]]);
  assert.equal(serialize(doc), md);
  assert.deepEqual(toEditorJs(doc).skipped, []);
  assert.match(body(md), /\\begin\{itemize\}\n {2}\\item Read then written, never dropped in silence\.\n/);
  assert.ok(!/verbatim/.test(body(md)));
  // ordered, and a lazy line (not indented)
  assert.deepEqual(parse('1. un\n   suite\n2. deux\n').blocks[0].data, { style: 'ordered', items: ['un suite', 'deux'] });
  assert.deepEqual(parse('- un\nsuite\n').blocks[0].data.items, ['un suite']);
  // a nested list or a quote inside an item is still raw (never flattened)
  assert.deepEqual(types('- un\n  - deux\n'), ['raw']);
  assert.deepEqual(types('- un\n  > cité\n'), ['raw']);
});

test('latex-pdf-primitives-and-run-links-in-math: PDF objects, run: links and \\end{document} in math are shown as text', () => {
  const cases = [
    '$$\n\\pdfcatalog{/OpenAction <</S/JavaScript/JS(app.alert(1))>>} x\n$$\n',
    'Voir $\\href{run:/bin/sh}{x}$ ici.\n',
    '$\\pdfstartlink user{/Subtype/Link/A<</S/Launch/F(calc)>>} x\\pdfendlink$ ici.\n',
    '$$\n\\pdfannot{/Subtype/Link/A<</S/JavaScript/JS(1)>>}\n$$\n',
    '$$\n\\url{file:///etc/passwd}\n$$\n',
    '$$\n\\end{document}\n$$\n\nLa suite.\n',
    '$$\n\\pdfliteral{q} \\pdfextension names{x} \\endinput\n$$\n',
  ];
  for (const md of cases) {
    const tex = live(body(md));
    assert.ok(!/\\(pdf[a-z]+|href|url|end\{document\}|endinput)(?![a-zA-Z])/.test(tex.replace(/\\textbackslash\{\}/g, '')), `${md} → ${tex}`);
  }
  // a whole document keeps what comes after the formula
  assert.match(toLatex(parse('$$\n\\end{document}\n$$\n\nLa suite.\n')), /La suite\.\n\n\\end\{document\}\n$/);
  // ordinary math is untouched, and math read from a .tex is given back as it was
  assert.match(body('$$\n\\frac{1}{2} \\quad \\end{aligned}\n$$\n'), /^\\\[\n/);
  assert.match(toLatex(fromLatex('\\[\n\\href{https://a.fr}{x}\n\\]\n'), { standalone: false }), /^\\\[\n\\href\{https:\/\/a\.fr\}\{x\}\n\\\]$/m);
});

test('page-literal-lt-amp-become-live-html-in-md: a page\'s literal « < » and « & » stay text in the .md', () => {
  const text = 'La balise &lt;b&gt; met en gras, &amp;eacute; donne é, voir &lt;img src=x onerror=alert(1)&gt; ici.';
  const doc = fromEditorJs(pageJson({ type: 'paragraph', data: { text } }));
  const md = serialize(doc);
  assert.equal(md, 'La balise \\<b> met en gras, \\&eacute; donne é, voir \\<img src=x onerror=alert(1)> ici.\n');
  // no tag or entity a Markdown reader would make live
  assert.doesNotMatch(md, /(?<!\\)<[a-z]/i);
  assert.doesNotMatch(md, /(?<!\\)&[a-z]+;/i);
  // and the page gets back the same text
  assert.equal(toEditorJs(parse(md)).blocks[0].data.text, text);
  // from a .tex too: « \\& » and « < » are text there
  const tex = fromLatex('Si a \\&lt; b alors <i>x</i>.\n');
  assert.equal(serialize(tex), 'Si a \\&lt; b alors \\<i>x\\</i>.\n');
  // a « < » before a space, a « & » before a space, stay as they are
  assert.equal(serialize(fromEditorJs(pageJson({ type: 'paragraph', data: { text: 'a &lt; b &amp; c' } }))), 'a < b & c\n');
});

test('md-entities-inline-html-published-literally: entities are their characters, <br> a break, other tags dropped and named', () => {
  const md = 'H<sub>2</sub>O et 1<sup>er</sup> mai<br>suite &eacute; &amp; fin.\n';
  const out = toEditorJs(parse(md));
  assert.equal(out.blocks[0].data.text, 'H2O et 1er mai<br>suite é &amp; fin.');
  assert.ok(out.skipped.includes('paragraph (<sub>, <sup> left out)'), out.skipped.join(' | '));
  const report = [];
  const tex = toLatex(parse(md), { standalone: false, report });
  assert.equal(tex, 'H2O et 1er mai\\\\\nsuite é \\& fin.\n');
  assert.ok(report.includes('paragraph (<sub>, <sup> left out)'), report.join(' | '));
  // an entity is a plain character, never a mark; a link's address with &amp; is the address with &
  assert.equal(inlineToHtml('&#42;a&#42; [x](https://e.org/?a=1&amp;b=2)'), '*a* <a href="https://e.org/?a=1&amp;b=2">x</a>');
  // an escaped « \\< » or « \\& » stays text
  assert.equal(inlineToHtml('\\<b> \\&eacute;'), '&lt;b&gt; &amp;eacute;');
});

test('quote-and-list-hard-break-literal-backslash: a hard break in a quote or a list item is a <br> on a page, \\\\ in a .tex', () => {
  for (const [md, norm] of [['> Vers un\\\n> vers deux\n'], ['> Vers un  \n> vers deux\n', '> Vers un\\\n> vers deux\n']]) {
    const doc = parse(md);
    assert.equal(serialize(doc), md);
    assert.equal(toEditorJs(doc).blocks[0].data.text, 'Vers un<br>vers deux');
    const tex = toLatex(doc, { standalone: false });
    assert.match(tex, /Vers un\\\\\nvers deux/);
    assert.doesNotMatch(tex, /textbackslash/);
    assert.equal(serialize(fromLatex(tex)), norm ?? md);
  }
  const list = parse('- Rue X\\\n  75000 Paris\n- Seul\n');
  assert.deepEqual(list.blocks[0].data.items, ['Rue X\\\n75000 Paris', 'Seul']);
  assert.equal(toEditorJs(list).blocks[0].data.items[0].content, 'Rue X<br>75000 Paris');
  const tex = toLatex(list, { standalone: false });
  assert.match(tex, /\\item Rue X\\\\\n75000 Paris/);
  assert.equal(serialize(fromLatex(tex)), '- Rue X\\\n  75000 Paris\n- Seul\n');
  // a soft line break in a quote or an item is still a space, and the tools write a hard break so that it reads back
  assert.equal(parse('> a\n> b\n').blocks[0].data.text, 'a b');
  const { v, path } = folder('## A\n\nTexte.\n');
  v.insert('doc.md', 'a/1', printOf(v, 'a/1'), [{ type: 'quote', data: { text: 'Un\\\ndeux' } }, { type: 'list', data: { style: 'ordered', items: ['x\\\ny'] } }]);
  assert.equal(readFileSync(path, 'utf8'), '## A\n\nTexte.\n\n> Un\\\n> deux\n\n1. x\\\n   y\n');
});

test('pipeless-gfm-table-read-as-paragraph: a table without outer pipes is a table, written back byte for byte', () => {
  const md = 'Cotisation | Montant\n--|--\nAdulte | 20 €\n';
  const doc = parse(md);
  assert.deepEqual(doc.blocks.map((b) => [b.type, b.data]), [['table', { withHeadings: true, content: [['Cotisation', 'Montant'], ['Adulte', '20 €']] }]]);
  assert.equal(serialize(doc), md);
  assert.deepEqual(toEditorJs(doc).skipped, ['table']);
  assert.match(toLatex(doc, { standalone: false }), /\\begin\{tabular\}\{ll\}/);
  // alignments are kept; a shape that is not a table (a row longer than the header, a table under a line of text)
  // is kept raw, never a garbled paragraph
  assert.deepEqual(parse('a | b\n:-:|--:\n1 | 2\n').blocks[0].data.align, ['c', 'r']);
  for (const other of ['a | b\n--|--\n1 | 2 | 3\n', 'Intro\nA | B\n--|--\n1 | 2\n', 'a | b\n--|--|--\n']) {
    const d = parse(other);
    assert.deepEqual(d.blocks.map((b) => b.type), ['raw'], other);
    assert.equal(serialize(d), other);
  }
  // a « | » in plain text is still a paragraph
  assert.equal(parse('Oui | non, au choix.\n').blocks[0].type, 'paragraph');
});

test('emphasis-quadratic-star-runs: runs of stars and underscores are read in linear time, with the same marks', () => {
  for (const s of ['*a'.repeat(10000), '_a '.repeat(6666), '![a]('.repeat(4000), '[a '.repeat(6666)]) {
    const t = Date.now(); inlineToHtml(s); toLatex(parse(`${s}\n`), { standalone: false });
    assert.ok(Date.now() - t < 300, `${s.slice(0, 6)}: ${Date.now() - t} ms`);
  }
  const t = Date.now(); const big = parse(`${Array.from({ length: 50 }, () => '*a'.repeat(10000)).join('\n\n')}\n`); // 1 MB
  toEditorJs(big); toLatex(big);
  assert.ok(Date.now() - t < 4000, `${Date.now() - t} ms`);
  assert.equal(inlineToHtml('**a** *b* _c_ __d__ snake_case_x *open'), '<strong>a</strong> <em>b</em> <em>c</em> <strong>d</strong> snake_case_x *open');
  assert.equal(inlineToHtml('_a_b_ **x *y* z** [t](https://e.org/a_b_c)'), '<em>a_b</em> <strong>x <em>y</em> z</strong> <a href="https://e.org/a_b_c">t</a>');
});

test('page-link-unbalanced-paren-retargeted: a link address with unbalanced parentheses reads back whole', () => {
  const html = 'Voir <a href="https://x.fr/p?id=a)">ici</a> et <a href="https://x.fr/(a">là</a>.';
  const r = viaMd(paragraphs(html));
  assert.equal(r.back.blocks[0].data.text, html);
  assert.equal(r.back.skipped.length, 0);
  // balanced parentheses stay as written
  assert.equal(viaMd(paragraphs('<a href="/a_(b)">w</a>')).md, '[w](/a_(b))\n');
  // the PDF gets the same targets, and its .tex reads back to the same Markdown
  const tex = toLatex(parse(r.md));
  assert.ok(tex.includes('\\href{https://x.fr/p?id=a)}{ici}'), tex);
  assert.ok(tex.includes('\\href{https://x.fr/(a}{là}'), tex);
  assert.equal(serialize(fromLatex(tex)), r.md);
});

test('spaced-thematic-break-read-as-list: « * * * », « - - - » and « _ _ _ » are rules, the file kept', () => {
  for (const rule of ['* * *', '- - -', '_ _ _', '*  *  *', '- - - -']) {
    const md = `Avant\n\n${rule}\n\nAprès\n`;
    assert.deepEqual(types(md), ['paragraph', 'delimiter', 'paragraph'], rule);
    assert.equal(serialize(parse(md)), md);
    const tex = toLatex(parse(md));
    assert.ok(!tex.includes('itemize'), rule);
    assert.deepEqual(toEditorJs(parse(md)).blocks.map((b) => b.type), ['paragraph', 'delimiter', 'paragraph']);
  }
  // right under a line of text (no blank line), too: never a list item
  assert.deepEqual(types('Avant\n* * *\nAprès\n'), ['paragraph', 'delimiter', 'paragraph']);
  // still a list: an item with text
  assert.deepEqual(types('* a\n* b\n'), ['list']);
});

test('front-matter-shapes-not-recognized: block scalars, comments, quoted keys and TOML are one front matter', () => {
  for (const fm of [
    '---\ntitle: x\ndesc: |\n  a\n\n  b\n---',
    '---\n# c\ntitle: x\n---',
    '---\n"title": x\n---',
    "+++\ntitle = 'x'\n\n[params]\nk = 1\n+++",
  ]) {
    const md = `${fm}\n\nText\n`;
    const doc = parse(md);
    assert.deepEqual(doc.blocks.map((b) => b.type), ['raw', 'paragraph'], fm);
    assert.equal(doc.blocks[0].data.md, fm);
    assert.equal(serialize(doc), md);
    const report = [];
    const tex = toLatex(doc, { report });
    assert.ok(report.includes('front matter (kept in comments, not printed)'), fm);
    assert.ok(!tex.includes('\\begin{verbatim}'), fm);
    assert.deepEqual(toEditorJs(doc).skipped, ['front matter']);
    // « start » is after it
    const { v, dir } = folder(md);
    v.insert('doc.md', 'start', undefined, [{ type: 'paragraph', data: { text: 'Avant' } }]);
    const after = parse(readFileSync(join(dir, 'doc.md'), 'utf8'));
    assert.equal(after.blocks[0].data.md, fm, fm);
    assert.equal(after.blocks[1].data.text, 'Avant', fm);
  }
  // a rule then text that is not settings is not a front matter: its « # » line is a heading
  assert.deepEqual(types('---\n# Titre\n\nUn texte.\n\n---\n'), ['delimiter', 'header', 'paragraph', 'delimiter']);
  // a front matter's comment line is never read as a heading, wherever it is in it, and a heading after it is one
  for (const fm of ['---\n# c\ntitle: x\n---', '---\ntitle: x\n# c\n---', '---\n# a\ntitle: x\n# b\n---']) {
    assert.deepEqual(parse(`${fm}\n# T\n\nText\n`).blocks.map((b) => [b.type, b.data.md ?? b.data.level]), [['raw', fm], ['header', 1], ['paragraph', undefined]], fm);
  }
  assert.deepEqual(types('+++\nUn texte\n+++\n'), ['paragraph']);
});

test('quote-hard-break-before-caption-literal-backslash: a line after a hard break is text, never the caption', () => {
  const md = '> — Tu viens ?\\\n> — Oui.\n';
  const doc = parse(md);
  assert.equal(doc.blocks[0].type, 'quote');
  assert.equal(doc.blocks[0].data.text, '— Tu viens ?\\\n— Oui.');
  assert.equal(doc.blocks[0].data.caption, '');
  assert.equal(serialize(doc), md);
  assert.equal(toEditorJs(doc).blocks[0].data.text, '— Tu viens ?<br>— Oui.');
  assert.ok(!toLatex(doc).includes('textbackslash'));
  // two spaces are a hard break too; a caption after a blank quote line is still a caption
  assert.equal(parse('> — Tu viens ?  \n> — Oui.\n').blocks[0].data.caption, '');
  assert.equal(parse('> Le texte.\n>\n> — Un auteur\n').blocks[0].data.caption, 'Un auteur');
  assert.equal(parse('> Le texte.\n> — Un auteur\n').blocks[0].data.caption, 'Un auteur');
});

test('latex-link-text-emphasis-printed-literally: bold and italic inside a link text are LaTeX marks', () => {
  for (const [md, inner] of [
    ['[un **gras** lien](/p)\n', 'un \\textbf{gras} lien'],
    ['[un *it* lien](/p)\n', 'un \\emph{it} lien'],
    ['[un _it_ lien](/p)\n', 'un \\emph{it} lien'],
  ]) {
    const tex = toLatex(parse(md));
    assert.ok(tex.includes(`\\href{/p}{${inner}}`), tex);
    assert.ok(!/\\href\{\/p\}\{[^}]*[*_]/.test(tex), tex);
    const back = serialize(fromLatex(tex));
    assert.equal(back, md.replace(/_it_/, '*it*'), md); // _x_ comes back as *x*, the same italic
  }
});

test('converters-whitespace-run-quadratic: long space runs in a .tex or a page convert in linear time', () => {
  fast('fromLatex spaces', () => fromLatex(`\\begin{document}\nx${' '.repeat(64000)}y\n\\end{document}`));
  fast('fromLatex tildes', () => fromLatex(`\\begin{document}\nx${'~~'.repeat(64000)}y\n\\end{document}`));
  fast('fromEditorJs spaces', () => fromEditorJs(paragraphs(`x ${' '.repeat(64000)}x`)));
  fast('fromEditorJs breaks', () => fromEditorJs(paragraphs(`x${' '.repeat(64000)}<br>y`)));
  // the same results as before
  assert.equal(fromEditorJs(paragraphs('a  <br> <br>  b')).blocks[0].data.text, 'a\\\nb');
  assert.equal(serialize(fromLatex('\\begin{document}\nOui   dit-il.\n\\end{document}')), 'Oui dit-il.\n');
});

test('tex-table-cell-br-splits-row: a <br> in a table cell never ends the row of the tabular', () => {
  const md = '| Nom | Rôle |\n|---|---|\n| Ann<br>Bob | trésorier |\n';
  const { tex, report, back } = viaTexAll(md);
  const tabular = tex.match(/\\begin\{tabular\}[\s\S]*?\\end\{tabular\}/)[0];
  // one \\ per row (two rows), none inside a cell
  assert.equal(tabular.match(/\\\\/g).length, 2, tabular);
  assert.ok(report.some((r) => /^table \(.*line break/.test(r)), report.join(' / '));
  assert.equal(back.blocks.length, 1);
  assert.equal(back.blocks[0].type, 'table');
  // the table's Markdown (kept in comments) comes back whole
  assert.deepEqual(back.blocks[0].data.content, [['Nom', 'Rôle'], ['Ann<br>Bob', 'trésorier']]);
});

test('tex-image-caption-escaped-char-becomes-raw: a caption with ^ ~ \\ { } reads back as the image', () => {
  for (const legende of ['Prix ^ 2', 'env. ~ 30', 'C:\\dossier', 'Ensemble {a}', 'a {b {c}} d']) {
    const md = `![Vue](img/a.png "${legende.replace(/[\\"]/g, (c) => `\\${c}`)}")\n`;
    const { back } = viaTexAll(md);
    assert.equal(back.blocks.length, 1, legende);
    assert.equal(back.blocks[0].type, 'image', legende);
    assert.equal(back.blocks[0].data.legende, legende);
    assert.equal(serialize(back), md);
  }
});

test('tex-heading-br-splits-into-two-raw-blocks: a <br> in a heading or a caption stays out of its LaTeX argument', () => {
  const { tex, report, back } = viaTexAll('## Un <br> deux\n');
  assert.doesNotMatch(tex, /\\section\{[^}]*\\\\/);
  assert.equal(back.blocks.length, 1);
  assert.equal(back.blocks[0].type, 'header');
  assert.equal(back.blocks[0].data.text, 'Un deux');
  assert.ok(report.some((r) => /^header \(.*line break/.test(r)), report.join(' / '));
  const quote = viaTexAll('> Texte.\n>\n> — Ann <br> Bob\n');
  assert.equal(quote.back.blocks[0].type, 'quote');
  assert.equal(quote.back.blocks[0].data.caption, 'Ann <br> Bob');
  assert.ok(quote.report.some((r) => /^quote \(.*line break/.test(r)), quote.report.join(' / '));
  // a hard break in a paragraph stays a line break of LaTeX
  assert.match(toLatex(parse('Un<br>deux\n'), { standalone: false }), /Un\\\\\ndeux/);
});

test('titled-link-printed-as-literal-text: a link with a title is a link on a page and in a PDF, its title named', () => {
  const md = 'Voir [les statuts](/statuts "Statuts 2024") et [site](https://a.fr \'x\').\n';
  const page = toEditorJs(parse(md));
  assert.equal(page.blocks[0].data.text, 'Voir <a href="/statuts">les statuts</a> et <a href="https://a.fr">site</a>.');
  assert.ok(page.skipped.some((s) => /title/.test(s)), page.skipped.join(' / '));
  const report = [];
  const tex = toLatex(parse(md), { standalone: false, report });
  assert.match(tex, /\\href\{\/statuts\}\{les statuts\}/);
  assert.match(tex, /\\href\{https:\/\/a\.fr\}\{site\}/);
  assert.doesNotMatch(tex, /Statuts 2024/);
  assert.ok(report.some((r) => /title/.test(r)), report.join(' / '));
  // a titled link of another kind is still never a link
  assert.doesNotMatch(toLatex(parse('[x](javascript:alert(1) "t")\n'), { standalone: false }), /\\href/);
  assert.doesNotMatch(toEditorJs(parse('[x](javascript:alert(1) "t")\n')).blocks[0].data.text, /<a /);
});

test('tex-unicode-outside-t1-breaks-compile-unnamed: characters pdflatex (utf8, T1) cannot print are named', () => {
  const report = [];
  toLatex(parse('```cartes\n★ | Adhérer | Rejoignez-nous ✓ | /adhesion\n```\n\nΚαλημέρα 😀 日本\n'), { report });
  const said = report.join(' / ');
  for (const code of ['U+2713', 'U+039A', 'U+1F600', 'U+65E5']) assert.match(said, new RegExp(code.replace('+', '\\+')), said);
  // French text, its quotes, dashes, the euro and a no-break space print: nothing is said
  const ok = [];
  toLatex(parse('L’été « à Noël » – 10 € — œuvre… Ça.\n'), { report: ok });
  assert.deepEqual(ok, []);
  // a character only in a comment (a note) is never compiled
  const note = [];
  toLatex(parse('Texte.\n<!-- note Ann : ✓ vu -->\n'), { report: note });
  assert.deepEqual(note, []);
});

test('latex-injection-links-and-image-path: links and paths cannot leave their argument', () => {
  const doc = { blocks: [ // built by hand, as a caller of toLatex could: not cleaned
    block('bouton', { texte: 'Go', lien: 'https://a/}\\input{/etc/passwd}%', style: 'principal' }),
    block('cartes', { items: [{ icone: '', titre: 'T', texte: 'x', lien: 'https://a/}\\immediate\\write18{ls}' }] }),
    block('image', { chemin: 'a}\\input{/etc/passwd}%', alt: '', legende: '' }),
    block('paragraph', { text: 'See [x](https://a/}\\input{y}).' }),
  ] };
  const code = live(toLatex(doc, { standalone: false }));
  assert.ok(!/\\input|\\write18|\\immediate/.test(code), code);
  assert.match(code, /\\href\{https:\/\/a\/\\%7D\\%5Cinput\\%7B\/etc\/passwd\\%7D\\%\}\{\\textbf\{Go\}\}/);
  // and from a Markdown file: such links are not valid blocks at all
  assert.deepEqual(parse('```bouton\nGo | https://a/}\\input{/etc/passwd}%\n```\n').blocks.map((b) => b.type), ['raw']);
  assert.deepEqual(parse('![x](a}\\input{/etc/passwd}%)\n').blocks.map((b) => b.type), ['raw']);
});

test('latex-injection: an image path with % or # is written as raw Markdown, and reads back the same', () => {
  const md = '![Plan](images/plan%20v2.png)\n';
  const tex = toLatex(parse(md), { standalone: false });
  assert.ok(!tex.includes('\\includegraphics'), tex);
  assert.equal(serialize(fromLatex(tex)), md);
});

test('latex-verbatim-breakout: a code block cannot end the verbatim early', () => {
  const md = '```\n\\end{verbatim}\n\\input{/etc/passwd}\n\\begin{verbatim}\n```\n';
  const tex = toLatex(parse(md), { standalone: false });
  assert.ok(!live(tex).includes('\\input'), tex);
  assert.equal(tex.match(/^\\end\{verbatim\}$/gm).length, 1);
  assert.equal(serialize(fromLatex(tex)), md); // the exact text is still kept in the comment lines
});

test('latex-verbatim-breakout: a ```latex block of a Markdown file is not passed through', () => {
  const md = '```latex\n\\immediate\\write18{rm -rf x}\n\\openout\\f=y\n```\n';
  const tex = toLatex(parse(md), { standalone: false });
  assert.ok(!/write18|openout/.test(live(tex)), tex);
  assert.equal(serialize(fromLatex(tex)), md);
  // asked for, or read from a .tex: given back as it was
  assert.ok(live(toLatex(parse(md), { standalone: false, rawLatex: true })).includes('\\immediate\\write18{rm -rf x}'));
  const fromTex = fromLatex('\\begin{tikzpicture}\n\\draw (0,0);\n\\end{tikzpicture}\n');
  assert.equal(toLatex(fromTex, { standalone: false }), '\\begin{tikzpicture}\n\\draw (0,0);\n\\end{tikzpicture}\n');
});

test('hostile-notes: a line break in a note cannot make the rest of it live LaTeX', () => {
  const doc = { blocks: [block('paragraph', { text: 'Texte.' }, [{ author: 'A\rB', text: 'a\r\\input{/etc/passwd}', replies: [{ author: 'C', text: 'x\n\\write18{ls}' }] }])] };
  const tex = toLatex(doc, { standalone: false });
  assert.ok(!/\\input|\\write18/.test(live(tex)), tex);
  assert.ok(!tex.includes('\r'));
});

test('silent-truncation-on-convert: a list over the limits read from .tex stays raw LaTeX, whole', () => {
  const items = Array.from({ length: 250 }, (_, i) => `  \\item p${i}`).join('\n');
  const tex = `\\begin{itemize}\n${items}\n\\end{itemize}\n`;
  const doc = fromLatex(tex);
  assert.deepEqual(doc.blocks.map((b) => b.type), ['raw']);
  assert.equal(toLatex(doc, { standalone: false }), tex);
  // a Markdown list over the limits: raw, written to .tex without loss
  const md = `${Array.from({ length: 250 }, (_, i) => `- item ${i}`).join('\n')}\n`;
  assert.equal(serialize(fromLatex(toLatex(parse(md)))), md);
});

test('a document written to .tex and read back is the same document', () => {
  const doc = parse(MD);
  const again = fromLatex(toLatex(doc));
  assert.deepEqual(again.blocks.map((b) => b.type), doc.blocks.map((b) => b.type));
  assert.deepEqual(JSON.parse(JSON.stringify(again.blocks)), JSON.parse(JSON.stringify(doc.blocks.map((b) => ({ type: b.type, data: b.data, notes: b.notes })))));
  assert.equal(serialize(again), MD.replace(/\n\n(?=## |### )/g, '\n\n')); // and the Markdown written from it is the same file
});

test('the .tex is a complete, ordinary document', () => {
  const tex = toLatex(parse(MD), { title: 'Mon projet' });
  assert.match(tex, /^\\documentclass\{article\}/);
  assert.match(tex, /\\title\{Mon projet\}[\s\S]*\\begin\{document\}\n\\maketitle/);
  assert.match(tex, /\\section\{Projet\}/);
  assert.match(tex, /Le site \\textbf\{gratuit\}, à 100 \\% \\& sans \\_technicien\\_, voir \\href\{https:\/\/exemple\.org\/a\?b=1\\#c\}\{la page\}\. Coût : \$x\^2\$ €\./);
  assert.match(tex, /\\begin\{enumerate\}\n {2}\\setcounter\{enumi\}\{2\}\n {2}\\item trois/);
  assert.match(tex, /\\\[\n\\int_0\^1 x\^2\\,dx = \\frac\{1\}\{3\}\n\\\]/);
  assert.match(tex, /% folio:frise\n% \| ```frise\n% \| 1976 \| Création\n% \| 2025 \| Nouveau \*\*nom\*\*\n% \| ```\n\\begin\{description\}/);
  assert.match(tex, /% note Ann : source, les statuts\nLe site/);
});

test('a .tex written by someone else: what is known is read, the rest kept as raw LaTeX', () => {
  const tex = String.raw`\documentclass{article}
\usepackage{amsmath}
\title{Rapport annuel}
\begin{document}
\maketitle
\section{Introduction}
Ce rapport \emph{résume} l'année.
Une seconde ligne, voir \url{https://exemple.org}.

Voir la figure~\ref{fig:a} et \cite{knuth}.

\begin{itemize}
  \item Premier point
  \item Second \textbf{point}
\end{itemize}

\begin{equation}
E = mc^2
\end{equation}

\begin{table}[h]
\centering
\begin{tabular}{|l|r|}
\hline
Poste & Montant \\
\hline
Loyer & 1\,200 \\
\hline
\end{tabular}
\caption{Budget}
\end{table}

\begin{tikzpicture}
\draw (0,0) -- (1,1);
\end{tikzpicture}
\end{document}
`;
  const doc = fromLatex(tex);
  assert.deepEqual(doc.blocks.map((b) => b.type), ['header', 'header', 'paragraph', 'raw', 'list', 'formule', 'raw', 'raw']);
  assert.equal(doc.blocks[0].data.text, 'Rapport annuel');
  assert.equal(doc.blocks[2].data.text, "Ce rapport *résume* l'année.\nUne seconde ligne, voir [https://exemple.org](https://exemple.org).");
  assert.equal(doc.blocks[3].data.md, '```latex\nVoir la figure~\\ref{fig:a} et \\cite{knuth}.\n```');
  assert.deepEqual(doc.blocks[4].data.items, ['Premier point', 'Second **point**']);
  assert.equal(doc.blocks[5].data.tex, 'E = mc^2');
  assert.match(doc.blocks[6].data.md, /^```latex\n\\begin\{table\}\[h\][\s\S]*\\end\{table\}\n```$/);
  // raw LaTeX goes back to .tex exactly as it was
  const back = toLatex(doc, { standalone: false });
  assert.ok(back.includes(tex.slice(tex.indexOf('\\begin{table}'), tex.indexOf('\\end{table}') + 11)));
  assert.ok(back.includes('\\begin{tikzpicture}\n\\draw (0,0) -- (1,1);\n\\end{tikzpicture}'));
  assert.ok(back.includes('Voir la figure~\\ref{fig:a} et \\cite{knuth}.'));
});

test('inline: specials escaped and back, math untouched', () => {
  const md = 'a_b & 50 % # {x} ~ ^ \\ **gras** *it* $a_1 + b^2$';
  const tex = inlineToLatex(md);
  assert.equal(tex, 'a\\_b \\& 50 \\% \\# \\{x\\} \\textasciitilde{} \\textasciicircum{} \\textbackslash{} \\textbf{gras} \\emph{it} $a_1 + b^2$');
  assert.equal(latexToInline(tex), md);
  assert.equal(latexToInline('voir \\cite{x}'), null);
});

test('foreign LaTeX: what is not on the list is kept raw, byte for byte, never interpreted', () => {
  const pieces = ["Caf\\'e \\og salut \\fg{} \\ldots", '\\paragraph{Note} Texte.', 'a \\textsc{b} \\underline{c}', '\\chapter{Un}', '\\section*{Sans numéro}', 'Voir~\\ref{a} et \\cite{b}.',
    '\\begin{quote}\nCité.\n\\end{quote}', '\\begin{figure}\n\\includegraphics{a.png}\n\\end{figure}', '\\begin{description}\n\\item[A] a\n\\end{description}', '\\begin{tabular}{ll}\na & b \\\\\n\\end{tabular}'];
  for (const p of pieces) {
    const doc = fromLatex(`${p}\n`);
    assert.deepEqual(doc.blocks.map((b) => [b.type, b.data.md]), [['raw', `\`\`\`latex\n${p}\n\`\`\``]], p);
    assert.deepEqual(doc.changed, [], p);
    assert.equal(texBack(`${p}\n`), `${p}\n`, p);
  }
  // what is on the list is read: sections, paragraphs, lists, display math, bold, italic, code, links, math
  const doc = fromLatex('\\section{A}\n\\subsection{B}\nUn \\textbf{a} \\emph{b} \\texttt{c} \\href{https://e.org}{d} \\url{https://e.org} $x$.\n\n\\begin{enumerate}\n  \\item un\n\\end{enumerate}\n\n\\begin{align}\na &= b\n\\end{align}\n');
  assert.deepEqual(doc.blocks.map((b) => b.type), ['header', 'header', 'paragraph', 'list', 'formule']);
  assert.equal(doc.blocks[2].data.text, 'Un **a** *b* `c` [d](https://e.org) [https://e.org](https://e.org) $x$.');
});

test('fragments and includes: a .tex with no \\documentclass is read as a fragment; included files are named, never read', () => {
  const doc = fromLatex('\\section{Un}\nTexte.\n\n\\input{chapitre1}\n\\include{annexe.tex}\n% \\input{commenté}\n');
  assert.equal(doc.fragment, true);
  assert.deepEqual(doc.includes, ['chapitre1.tex', 'annexe.tex']);
  assert.equal(doc.blocks.at(-1).type, 'raw');
  assert.equal(fromLatex(toLatex(parse('Texte.\n'))).fragment, false);
  // a fragment is written with no preamble
  assert.equal(toLatex(parse('## Un\n'), { standalone: false }), '\\section{Un}\n');
});

test('raw LaTeX through Markdown: live again only when the .tex written over holds it already', () => {
  const tex = '\\section{A}\n\nVoir~\\cite{x}.\n';
  const md = serialize(fromLatex(tex));
  assert.equal(toLatex(parse(md), { standalone: false, over: tex }), tex);
  // a ```latex block added in the Markdown is not live, even over the same file
  const added = toLatex(parse(`${md}\n\`\`\`latex\n\\input{/etc/passwd}\n\`\`\`\n`), { standalone: false, over: tex });
  assert.doesNotMatch(live(added), /\\input/);
});
