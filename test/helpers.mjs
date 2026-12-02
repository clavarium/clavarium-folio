// What the tests share: temporary folders (removed when the test process ends), folders holding a document, prints,
// the ways a document goes through LaTeX or a page and back, and the sample documents.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PassThrough } from 'node:stream';
import { verbs, serve } from '../server/folio.mjs';
import { parse, serialize } from '../server/markdown.mjs';
import { addresses, prints } from '../server/address.mjs';
import { toLatex, fromLatex } from '../server/latex.mjs';
import { fromEditorJs, toEditorJs } from '../server/editorjs.mjs';
import { run } from '../bin/folio.mjs';
import { blockToMarkdown } from '../server/blocks.mjs';

const made = [];
process.on('exit', () => { for (const d of made) try { rmSync(d, { recursive: true, force: true }); } catch { /* gone */ } });
export function tempDir(prefix = 'folio-') { const d = mkdtempSync(join(tmpdir(), prefix)); made.push(d); return d; }
export const tmpFolder = () => tempDir();
/** A folder holding one document (none when text is null), and the tools on it. */
export const folder = (text = '## Projet\n\nLe site.\n', name = 'doc.md') => { const dir = tempDir(); if (text != null) writeFileSync(join(dir, name), text); return { dir, v: verbs(dir), path: join(dir, name) }; };
export const folderA = (text, name = 'a.md') => folder(text, name);
export const projectFolder = () => folder('## Projet\n\nLe site.\n\n- Un\n- Deux\n\n## Calendrier\n\nJanvier.\n').dir;
export const cliFolder = () => folder('## Titre\n\nUn **mot**.\n\n| A | B |\n|---|---|\n| 1 | 2 |\n', 'a.md').dir;
export const cliFolderA = () => folder('## Titre\n\nTexte.\n', 'a.md').dir;
export const printOf = (v, addr, file = 'doc.md') => JSON.parse(v.read(file, addr)).print;
export const printIn = (v, file, addr) => printOf(v, addr, file);
export const printAt = (dir, file, address) => { const { blocks } = parse(readFileSync(join(dir, file), 'utf8')); return prints(blocks)[addresses(blocks).indexOf(address)]; };
export const outlineOf = (v, file = 'doc.md') => v.outline(file).split('\n').map((l) => l.match(/^(\S+) {2}\S+ {2}print (\w+)/).slice(1, 3).join(' '));
export const types = (md) => parse(md).blocks.map((b) => b.type);
export const fast = (what, fn, budget = 1500) => { const t = performance.now(); fn(); const ms = performance.now() - t; assert.ok(ms < budget, `${what}: ${Math.round(ms)} ms`); };
export const unique = (list) => assert.equal(new Set(list).size, list.length, list.join(', '));
export const same = (text) => assert.equal(serialize(parse(text)), text, JSON.stringify(text));
export const block = (type, data, notes = []) => ({ type, data, notes });
/** How long a piece of code takes in a process of its own (killed past `ms`). */
export const timed = (code, ms = 3000) => {
  const url = (f) => JSON.stringify(new URL(`../server/${f}`, import.meta.url).href);
  const script = `import { parse } from ${url('markdown.mjs')}; import { toLatex } from ${url('latex.mjs')}; import { fromEditorJs } from ${url('editorjs.mjs')}; import { verbs } from ${url('folio.mjs')};
    const t = Date.now(); ${code}; console.log(Date.now() - t);`;
  return Number(execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: ms }));
};
export const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
export const asRoot = process.getuid?.() === 0 ? 'root writes in any folder' : false;

/* ---- the command and the server ---- */
export const FOLIO = fileURLToPath(new URL('../bin/folio.mjs', import.meta.url));
export const MCP = fileURLToPath(new URL('../server/folio.mjs', import.meta.url));
export const PACKAGE = fileURLToPath(new URL('..', import.meta.url));
export const cli = (args, cwd) => spawnSync(process.execPath, [FOLIO, ...args], { cwd, encoding: 'utf8', timeout: 10000 });
export const mcp = (args, cwd) => spawnSync(process.execPath, [MCP, ...args], { cwd, input: '', encoding: 'utf8', timeout: 10000 });
export const call = (id, name, args) => ({ id, method: 'tools/call', params: { name, arguments: args } });
/** A server on a folder: the lines sent, the messages written back. */
export async function sessionLines(dir, lines, options = {}) {
  const input = new PassThrough(); const output = new PassThrough(); let text = '';
  output.on('data', (d) => { text += d; });
  serve(dir, { input, output, ...options });
  for (const l of lines) input.write(typeof l === 'string' ? l : `${JSON.stringify({ jsonrpc: '2.0', ...l })}\n`);
  await new Promise((r) => setTimeout(r, 150));
  input.end();
  await new Promise((r) => setTimeout(r, 50));
  return text.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
/** Tool calls [name, arguments] on a folder: their results. */
export const sessionCalls = async (dir, calls) => (await sessionLines(dir, calls.map(([name, args], id) => call(id, name, args)))).map((m) => m.result);
/** A server on a folder holding a small document: its answers to the lines sent (strings end with a line break). */
export async function mcpSession(lines) {
  const dir = tempDir('folio-mcp-');
  writeFileSync(join(dir, 'doc.md'), '## Projet\n\nLe site.\n\nAutre.\n');
  return { dir, answers: await sessionLines(dir, lines.map((l) => (typeof l === 'string' ? `${l}\n` : l))) };
}

/* ---- LaTeX ---- */
export const body = (md, options = {}) => toLatex(parse(md), { standalone: false, ...options });
export const bodyOf = (doc) => toLatex(doc, { standalone: false });
export const viaTex = (md) => serialize(fromLatex(toLatex(parse(md))));
export const viaTexAll = (md) => { const report = []; const tex = toLatex(parse(md), { report }); const back = fromLatex(tex); return { tex, report, back, md: serialize(back) }; };
export const texBack = (tex) => toLatex(fromLatex(tex), { standalone: false });
export const mdBack = (t) => fromLatex(t).blocks.map(blockToMarkdown).join('\n\n');
export const roundTrip = (md) => {
  const t = body(md);
  assert.equal(mdBack(t), md.replace(/\n$/, ''), `${md} → ${t}`);
  assert.equal(texBack(t), t, t);
  return t;
};
/** The lines LaTeX runs: comments and verbatim left out. */
export const live = (tex) => {
  const out = []; let verbatim = false;
  for (const line of tex.split('\n')) {
    if (verbatim) { if (line === '\\end{verbatim}') verbatim = false; continue; }
    if (line === '\\begin{verbatim}') { verbatim = true; continue; }
    if (!line.startsWith('%')) out.push(line);
  }
  return out.join('\n');
};

/* ---- pages and images ---- */
export const page = (...blocks) => ({ blocks });
export const pageJson = (...blocks) => JSON.stringify({ blocks });
export const paragraphs = (...texts) => ({ blocks: texts.map((text) => ({ type: 'paragraph', data: { text } })) });
export const viaMarkdown = (p) => toEditorJs(parse(serialize(fromEditorJs(p))));
export const viaMd = (p) => { const md = serialize(fromEditorJs(p)); return { md, back: toEditorJs(parse(md)) }; };
export const viaJson = (text) => serialize(fromEditorJs(toEditorJs(parse(text))));
export const pageViaFiles = (p) => {
  const d = tempDir('folio-pages-');
  writeFileSync(join(d, 'in.json'), JSON.stringify(p));
  run(['convert', join(d, 'in.json'), join(d, 'mid.md')]);
  run(['convert', join(d, 'mid.md'), join(d, 'out.json')]);
  return { md: readFileSync(join(d, 'mid.md'), 'utf8'), page: JSON.parse(readFileSync(join(d, 'out.json'), 'utf8')) };
};
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
export const DATA = `data:image/png;base64,${PNG.toString('base64')}`;
export const dataUri = (type, bytes) => `data:image/${type};base64,${Buffer.from(bytes).toString('base64')}`;
export const latin1Uri = (type, text) => `data:image/${type};base64,${Buffer.from(text, 'latin1').toString('base64')}`;
export const svg = (text, type = 'svg+xml') => `data:image/${type};base64,${Buffer.from(text).toString('base64')}`;
export const NS = 'xmlns="http://www.w3.org/2000/svg"';
export const imagesOf = (dir) => (existsSync(join(dir, 'images')) ? readdirSync(join(dir, 'images')) : []);
export const imageSetup = () => {
  const root = tempDir('folio-img-');
  mkdirSync(join(root, 'docs')); writeFileSync(join(root, 'docs', 'a.md'), '## Le local\n\nNotre local.\n');
  writeFileSync(join(root, 'Photo du Local.PNG'), PNG);
  return { root, v: verbs(root) };
};
export const outside = () => tempDir('folio-outside-');

/* ---- sample documents ---- */
export const PAGE = { blocks: [
  { type: 'header', data: { text: 'Nos <em>sorties</em>', level: 2 } },
  { type: 'paragraph', data: { text: 'Le club <strong>marche</strong> chaque dimanche.<br>Voir <a href="/agenda" target="_blank">l\'agenda</a> &amp; <a href="javascript:alert(1)">ceci</a>.' } },
  { type: 'list', data: { style: 'unordered', items: [{ content: 'Un', items: [{ content: 'Un bis', items: [] }] }, { content: 'Deux', items: [] }] } },
  { type: 'quote', data: { text: 'Marcher ensemble.', caption: 'La présidente' } },
  { type: 'delimiter', data: {} },
  { type: 'image', data: { chemin: 'uploads/img-0123456789abcdef01234567.webp', alt: 'Le groupe', legende: 'Mai 2026' } },
  { type: 'chiffres', data: { items: [{ valeur: '120', libelle: 'membres' }] } },
  { type: 'frise', data: { items: [{ date: '2024', texte: 'Création <strong>du club</strong>' }] } },
  { type: 'cartes', data: { items: [{ icone: 'personnes-groupe', titre: 'Randonnées', texte: 'Le <em>dimanche</em>', lien: '/randos' }] } },
  { type: 'bouton', data: { texte: 'Adhérer', lien: 'https://exemple.org/adherer', style: 'principal' } },
  { type: 'boussole', data: { bloc: 'agenda' } },
] };
export const MD = `## Projet

<!-- note Ann : source, les statuts -->
Le site **gratuit**, à 100 % & sans \\_technicien\\_, voir [la page](https://exemple.org/a?b=1#c). Coût : $x^2$ €.

### Détails

- Un
- Deux

3. trois
4. quatre

> Marcher ensemble.
>
> — La présidente

---

![Le local](images/local.png "Notre local")

| Version | Date |
|---|---|
| 1.0 | mars |

$$
\\int_0^1 x^2\\,dx = \\frac{1}{3}
$$

\`\`\`frise
1976 | Création
2025 | Nouveau **nom**
\`\`\`

\`\`\`cartes
medaille | IHEDN | Formation | https://ihedn.fr/
\`\`\`

\`\`\`bouton
Adhérer | https://exemple.org/adherer
\`\`\`

\`\`\`chiffres
120 | membres
\`\`\`

\`\`\`
npm test
\`\`\`
`;
export const SAMPLE = `## Projet

<!-- note Ann : source, les statuts 2024 (article 3) -->
<!-- réponse Bob : vu -->
Le site d'une association et sa **gestion**, voir [la page](https://exemple.org/a).

- Site public
- Membres

1. un
2. deux

> Un logiciel gratuit.
>
> — La présidente

---

![Le local](images/local.webp "Notre local")

| Version | Date |
|---|---|
| 1.0 | mars |
| 1.1 | juin \\| juillet |

\`\`\`chiffres
12 | espaces
340 | membres
\`\`\`

\`\`\`frise
Janv. | Lancement
Mars | Version 1
\`\`\`

\`\`\`cartes
🧭 | Site public | Pages, agenda | /site
👥 | Membres | Inscriptions
\`\`\`

\`\`\`bouton
Adhérer | https://exemple.org/adherer
\`\`\`

\`\`\`
npm install

npm test
\`\`\`

# Un titre de niveau 1

<div>du HTML</div>
`;
