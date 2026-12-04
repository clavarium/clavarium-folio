// A document ⇄ LaTeX (.tex).
//
// Writing gives a clean, ordinary LaTeX document, or a fragment (no preamble) for a file a master \input's.
// Reading understands a short list, as allow.mjs lists what it lets through: sections, paragraphs, itemize and
// enumerate, display math (and, in the editor, a plain tabular), and in a text \textbf \emph \texttt \href \url and math. Anything else (a table, a figure,
// a quote, an accent command, \cite…) is kept as raw LaTeX, never interpreted: in the Markdown it is a ```latex
// block, and written back to .tex it is the same source, byte for byte.
//
// The blocks LaTeX has no form for in that list (quote, image, table, separator, key figures, timeline, cards,
// button, raw Markdown) are written with a visible form, preceded by their Markdown in % folio: comment lines, so
// that a .tex written by Folio reads back without loss. Notes are % note comments, as in Markdown.
import { cleanBlock as cleanAny, cleanInline, overLimit, blockToMarkdown, FRONT_MATTER } from './blocks.mjs';
import { safeMath } from './allow.mjs';
import { parse, noteLines, noteMatch } from './markdown.mjs';
import { parseInline, toLatex as nodesToLatex, fromLatex as latexNodes, toMarkdown, escapeTex, texUrl } from './inline.mjs';

// A block read from LaTeX that is over Folio's limits stays raw LaTeX (kept whole) rather than cut.
const cleanBlock = (b) => (overLimit(b) ? null : cleanAny(b));
// A path \includegraphics takes as it is (no character LaTeX reads as code), inside the document's folder (an absolute
// path or a « .. » step would embed a file from elsewhere in the PDF).
const texPath = (p) => !/[\\{}%#$&~^\s]/.test(p) && !p.startsWith('/') && !/^[a-z]:/i.test(p) && !/(^|\/)\.\.(\/|$)/.test(p);
// One line of a comment: a line break (\n, \r) would end the comment and make the rest live LaTeX.
const commentLine = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ');
/** The files a .tex includes (\input, \include), as LaTeX names them (.tex when no extension is given). */
export const includes = (tex) => [...String(tex).replace(/(^|[^\\])%.*$/gm, '$1').matchAll(/\\(?:input|include)\{([^{}]+)\}/g)].map((m) => (/\.[a-z]+$/i.test(m[1]) ? m[1] : `${m[1]}.tex`));

/* ---- inline: Markdown text ⇄ LaTeX text, by the shared reader and writers (inline.mjs) ---- */
// `oneLine`: a field LaTeX takes as one argument or one cell (a heading, a caption, a table cell): a line break (\\)
// there would end the table's row or break the command, so it is a space, and named in `lost`.
export const inlineToLatex = (md, { trusted = false, lost = null, oneLine = false } = {}) => nodesToLatex(parseInline(md), { trusted, lost, oneLine });

/** LaTeX text → Markdown text, or null if it uses a command Folio does not read (the block is then raw). */
export function latexToInline(tex, lost = null, { breaks = false } = {}) {
  const nodes = latexNodes(tex, lost, { breaks }); if (!nodes) return null;
  // spaces are one (as LaTeX shows them); a hard break at the start or the end of the text breaks nothing: left out
  const md = toMarkdown(nodes, { br: '\u0011' }).replace(/[ \t]+/g, ' ').replace(/^[\s\u0011]+|(?<![\s\u0011])[\s\u0011]+$/g, '');
  return cleanInline(md.replace(/(?<![ \t])[ \t]*\u0011\s*/g, '\\\n'));
}

/* ---- writing ---- */
// An HTML comment (a draft set aside, hidden from readers) and a front matter (the settings of a Markdown file) have no
// visible copy: they stay hidden in the PDF too. Any other block shown as text is in verbatim, where a line
// « \end{verbatim} » is broken so that it cannot end the verbatim early and make the rest live LaTeX.
const hidden = (md) => /^<!--(?:(?!-->)[\s\S])*-->$/.test(md) || FRONT_MATTER.test(md);
const verbatim = (md) => (hidden(md) ? [] : ['\\begin{verbatim}', md.replace(/\r/g, ' ').replace(/\\end\{verbatim\}/g, '\\ end{verbatim}'), '\\end{verbatim}']);
// A block of Folio's own: its Markdown in comment lines (what is read back), then what the PDF shows.
const folio = (b, visible) => [`% folio:${b.type}`, ...blockToMarkdown(b).split('\n').map((l) => `% | ${commentLine(l)}`), ...(visible ?? verbatim(blockToMarkdown(b))), '% folio:end'].join('\n');
const SECTION = { 1: 'section', 2: 'section', 3: 'subsection', 4: 'subsubsection' };
// A text right after \item or \\ that starts with [ or *: LaTeX would take it as an option (a label, a space) or a
// star; braced, it is the plain character.
const guardStart = (t) => t.replace(/^([[*])/, '{$1}');

export function blockToLatex(b, rawLatex = false, report = null, known = null) {
  const d = b.data;
  // LaTeX read from a .tex, or asked for, or already live in the .tex written over (`known`) is trusted; the math and
  // the raw LaTeX of a Markdown file are not
  const trusted = rawLatex || !!b.fromTex || !!known?.has(blockToMarkdown(b));
  const lost = new Set();
  // only a paragraph, a list item and a quote's text may hold a line break; any other field is one argument
  const il = (text, breaks = false) => inlineToLatex(text, { trusted, lost, oneLine: !breaks });
  const items = (env, rows) => [`\\begin{${env}}`, ...rows, `\\end{${env}}`];
  const visible = {
    quote: () => items('quote', [il(d.text, true), ...(d.caption ? ['', `--- ${il(d.caption)}`] : [])]),
    delimiter: () => ['\\par\\noindent\\rule{\\linewidth}{0.4pt}\\par'],
    image: () => (texPath(d.chemin) ? items('figure', ['  \\centering', `  \\includegraphics[width=\\linewidth]{${d.chemin}}`, ...(d.legende ? [`  \\caption{${il(d.legende)}}`] : [])]) : null),
    table: () => { const line = (r) => `  ${r.map((c, i) => (i ? il(c) : guardStart(il(c)))).join(' & ')} \\\\`; const [head, ...rest] = d.content; return [`\\begin{tabular}{${head.map((x, i) => d.align?.[i] || 'l').join('')}}`, '  \\hline', line(head), '  \\hline', ...rest.map(line), '  \\hline', '\\end{tabular}']; },
    chiffres: () => items('itemize', d.items.map((it) => `  \\item \\textbf{${il(it.valeur)}} ${il(it.libelle)}`)),
    frise: () => items('description', d.items.map((it) => `  \\item[${il(it.date)}] ${il(it.texte)}`)),
    cartes: () => items('description', d.items.map((it) => `  \\item[${il(it.titre)}] ${il(it.texte)}${it.lien ? ` \\href{${texUrl(it.lien)}}{${escapeTex(it.lien)}}` : ''}`)),
    bouton: () => [`\\href{${texUrl(d.lien)}}{\\textbf{${il(d.texte)}}}`],
  }[b.type];
  const latex = visible ? folio(b, visible()) : blockLatex(b, d, trusted, il);
  // what the PDF shows in another form, or not at all, is named (when a report is asked for)
  if (report) {
    if (lost.size) report.push(`${b.type} (${[...lost].join(', ')} left out)`);
    if (b.type !== 'raw' && latex.includes('\n\\begin{verbatim}')) report.push(`${b.type}${b.type === 'image' ? ` ${d.chemin}` : ''} (shown as text)`);
    if (b.type === 'raw' && FRONT_MATTER.test(d.md)) report.push('front matter (kept in comments, not printed)');
  }
  return latex;
}
function blockLatex(b, d, trusted, il) {
  switch (b.type) {
    case 'header': return `\\${SECTION[d.level]}{${il(d.text)}}`;
    case 'paragraph': return il(d.text, true);
    case 'list': {
      const env = d.style === 'ordered' ? 'enumerate' : 'itemize';
      return [`\\begin{${env}}`, ...(d.start !== undefined && d.start !== 1 ? [`  \\setcounter{enumi}{${d.start - 1}}`] : []), ...d.items.map((it) => `  \\item ${guardStart(il(it, true))}`), `\\end{${env}}`].join('\n');
    }
    case 'formule':
      // a formula of a Markdown file that reads or writes files: shown as text, never run; a « \] » inside would end
      // \[ … \] early
      if ((!trusted && !safeMath(d.tex)) || (d.tex.includes('\\]') && d.tex.includes('equation*'))) return folio(b, null);
      return d.tex.includes('\\]') ? `\\begin{equation*}\n${d.tex}\n\\end{equation*}` : `\\[\n${d.tex}\n\\]`;
    default: {
      const latex = d.md.match(/^(`{3,})latex\n([\s\S]*)\n\1$/);
      const replies = d.md.split('\n').map((l) => (/[\r\n]/.test(l) ? null : noteMatch(l))).map((m) => (m?.[1] === 'réponse' ? m : null));
      // a reply to no note, kept in the Markdown as a line of its own: a comment again
      if (replies.every(Boolean)) return replies.map((m) => `% ${m[1]} ${commentLine(m[2])} : ${commentLine(m[3])}`).join('\n');
      // raw LaTeX read from a .tex: back exactly as it was. A ```latex block of a Markdown file is not trusted (it
      // could run commands when the .tex is compiled): written as raw Markdown, unless the caller asks for it or the
      // .tex written over holds it already (the round trip .tex → .md → .tex gives back the same file).
      // Comment lines alone run nothing: they go back as they were.
      if (latex && (trusted || latex[2].split('\n').every((l) => /^\s*%/.test(l)))) return latex[2];
      return folio(b, null);
    }
  }
}

// What pdflatex prints with inputenc utf8 and the T1 font encoding: ASCII, Latin-1, most of Latin Extended-A, and
// the common punctuation (dashes, quotes, bullet, dots, per mille, guillemets, euro, trade mark). Any other character
// (Greek, CJK, an emoji, a check mark ✓, a combining accent) stops the compiling with « Unicode character … not set up
// for use with LaTeX »: such characters are named in the report, never left to fail the PDF build in silence.
const T1_EXTRA = new Set([0x2013, 0x2014, 0x2018, 0x2019, 0x201a, 0x201c, 0x201d, 0x201e, 0x2020, 0x2021, 0x2022, 0x2026, 0x2030, 0x2039, 0x203a, 0x20ac, 0x2122]);
const T1_NOT = new Set([0x126, 0x127, 0x138, 0x13f, 0x140, 0x149, 0x166, 0x167, 0x17f]);
const printable = (c) => c === 9 || c === 10 || c === 13 || (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0x17f && !T1_NOT.has(c)) || T1_EXTRA.has(c);
const unprintable = (tex) => {
  const found = new Map();
  // a comment is never compiled: only the text before an unescaped « % » counts
  for (const line of tex.split('\n')) for (const ch of line.replace(/(?<!\\)%.*$/, '')) { const c = ch.codePointAt(0); if (!printable(c) && !found.has(ch)) found.set(ch, `${ch} U+${c.toString(16).toUpperCase().padStart(4, '0')}`); }
  return [...found.values()];
};

/** Document → LaTeX. { standalone: true } wraps it in a complete document that compiles; false gives a fragment, for
    a master file to \input. `report` (an array, if given) gets what the PDF shows in another form or not at all.
    `over`: the .tex this one replaces; the blocks it holds as live LaTeX stay live (nothing new is let through). */
export function toLatex(doc, { standalone = true, title, rawLatex = false, report = null, over = null } = {}) {
  const known = over == null ? null : new Set(fromLatex(over).blocks.filter((b) => b.fromTex).map(blockToMarkdown));
  const comments = (notes) => notes.flatMap((n) => [`% note ${commentLine(n.author)} : ${commentLine(n.text)}`, ...(n.replies ?? []).map((r) => `% réponse ${commentLine(r.author)} : ${commentLine(r.text)}`)]);
  const parts = doc.blocks.map((b, i) => {
    // the notes after the last block (as Markdown keeps them) are written after it
    const all = b.notes ?? []; const last = i === doc.blocks.length - 1;
    return [...comments(last ? all.filter((n) => !n.after) : all), blockToLatex(b, rawLatex, report, known), ...comments(last ? all.filter((n) => n.after) : [])].join('\n');
  });
  // a file that holds only notes: the notes
  const orphans = doc.layout?.orphans ?? [];
  if (orphans.length) parts.push(comments(orphans).join('\n'));
  const body = parts.join('\n\n');
  if (report) {
    const odd = unprintable(`${title ? inlineToLatex(title, { oneLine: true }) : ''}\n${body}`);
    if (odd.length) report.push(`characters pdflatex cannot print with utf8 and T1 (${odd.slice(0, 12).join(', ')}${odd.length > 12 ? `, and ${odd.length - 12} more` : ''}): replace them, or compile with xelatex or lualatex`);
  }
  if (!standalone) return `${body}\n`;
  return ['\\documentclass{article}', '\\usepackage[utf8]{inputenc}', '\\usepackage[T1]{fontenc}', '\\usepackage{amsmath}', '\\usepackage{graphicx}', '\\usepackage{hyperref}',
    ...(title ? [`\\title{${inlineToLatex(title, { oneLine: true })}}`] : []), '', '\\begin{document}', ...(title ? ['\\maketitle', ''] : []), body, '', '\\end{document}', ''].join('\n');
}

/* ---- reading ---- */
// raw LaTeX read from a .tex: marked (not written in the data) so that toLatex gives it back as it was
// its fence is longer than any run of backticks inside, so that nothing in it can close the fence early in the Markdown
const rawLatex = (src) => {
  const body = src.replace(/^\n+|\n+$/g, '');
  const fence = '`'.repeat(Math.max(3, ...(body.match(/^\s*`{3,}/gm) ?? []).map((r) => r.trim().length + 1)));
  return Object.defineProperty({ type: 'raw', data: { md: `${fence}latex\n${body}\n${fence}` } }, 'fromTex', { value: true });
};

/** Splits a LaTeX body into top-level pieces: environments, display math, folio comments, notes, paragraphs. */
function chunks(body) {
  const lines = body.replace(/\r\n?/g, '\n').split('\n'); const out = []; let para = []; let paraAt = 0;
  // where each line starts in `body` as given (its own line endings): a piece knows its [start, end) there, for an
  // editor that writes back the pieces it did not change byte for byte (edit.mjs)
  const at = []; let p = 0; for (const [k, part] of body.split(/(\r\n|\r|\n)/).entries()) { if (k % 2 === 0) at.push(p); p += part.length; }
  const add = (c, a, b) => { b = Math.min(b, lines.length - 1); out.push({ ...c, start: at[a], end: at[b] + lines[b].length }); };
  const flushPara = () => { if (para.join('').trim()) add({ kind: 'para', src: para.join('\n') }, paraAt, paraAt + para.length - 1); para = []; };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]; const t = line.trim();
    const folio = t.match(/^% folio:([a-z]+)$/);
    if (folio && folio[1] !== 'end') {
      flushPara(); const meta = []; let j = i + 1;
      // a comment line keeps its spaces at the end (raw Markdown is given back byte for byte): only « % | » is taken off
      while (j < lines.length && /^% \| ?/.test(lines[j].trim())) { meta.push(lines[j].replace(/^\s*% \| ?/, '')); j += 1; }
      const start = j; const opens = (l) => /^% folio:[a-z]+$/.test(l.trim()) && l.trim() !== '% folio:end';
      while (j < lines.length && lines[j].trim() !== '% folio:end' && !opens(lines[j])) j += 1;
      if (j >= lines.length || opens(lines[j])) {
        // its « % folio:end » line is gone (edited by hand): the block stops at the next blank line, kept as raw
        // LaTeX and named; what follows is read as usual, never swallowed
        let e = start; while (e < lines.length && lines[e].trim() !== '' && !opens(lines[e])) e += 1;
        add({ kind: 'raw', src: lines.slice(i, e).join('\n'), why: `a folio:${folio[1]} block with no « % folio:end » line, kept as raw LaTeX` }, i, e - 1);
        i = e - 1; continue;
      }
      add({ kind: 'folio', type: folio[1], meta, src: lines.slice(i, j + 1).join('\n') }, i, j);
      i = j; continue;
    }
    const note = t.match(/^% (note|réponse) ([^:]*?) : (.*)$/);
    if (note) { flushPara(); add({ kind: 'note', which: note[1], author: note[2], text: note[3] }, i, i); continue; }
    if (t === '') { flushPara(); continue; }
    if (/^%/.test(t) && !para.length) {
      // plain comments between blocks: kept, as raw LaTeX (they go back to the .tex as they were)
      let j = i; while (j + 1 < lines.length && /^%/.test(lines[j + 1].trim()) && !/^% (folio:[a-z]+|note |réponse )/.test(lines[j + 1].trim())) j += 1;
      add({ kind: 'raw', src: lines.slice(i, j + 1).join('\n') }, i, j); i = j; continue;
    }
    const begin = t.match(/^\\begin\{([a-zA-Z*]+)\}/);
    if (begin && !para.length) {
      const name = begin[1]; let depth = 0; let j = i;
      for (; j < lines.length; j += 1) {
        depth += lines[j].split(`\\begin{${name}}`).length - 1;
        depth -= lines[j].split(`\\end{${name}}`).length - 1;
        if (depth <= 0) break;
      }
      add({ kind: 'env', name, src: lines.slice(i, j + 1).join('\n') }, i, j); i = j; continue;
    }
    if ((t === '\\[' || t === '$$') && !para.length) {
      const close = t === '\\[' ? '\\]' : '$$'; let j = i + 1; while (j < lines.length && lines[j].trim() !== close && lines[j].trim() !== '') j += 1;
      // never closed before a blank line (math cannot hold one): raw LaTeX up to there, the rest read as usual
      if (j >= lines.length || lines[j].trim() !== close) { add({ kind: 'raw', src: lines.slice(i, j).join('\n') }, i, j - 1); i = j - 1; continue; }
      add({ kind: 'env', name: 'math', tex: lines.slice(i + 1, j).join('\n'), src: lines.slice(i, j + 1).join('\n') }, i, j); i = j; continue;
    }
    if (/^\\(sub)*section\*?\{/.test(t) && !para.length) { add({ kind: 'section', src: line }, i, i); continue; }
    if (!para.length) paraAt = i;
    para.push(line);
  }
  flushPara();
  return out;
}

const inner = (src, name) => src.replace(new RegExp(`^\\s*\\\\begin\\{${name.replace('*', '\\*')}\\}`), '').replace(new RegExp(`\\\\end\\{${name.replace('*', '\\*')}\\}\\s*$`), '');
const lines = (x) => x.split('\n').map((l) => l.trim()).join('\n').trim();

function chunkToBlock(c, lost, edit = false) {
  if (c.kind === 'folio') {
    // Folio's own block: its Markdown, read back; kept only if the visible part is still what Folio writes from it (a
    // hand edit of the visible text is never thrown away: the block is then kept as raw LaTeX, and named)
    const md = c.meta.join('\n'); const back = parse(md).blocks;
    const b = back.length === 1 && !back[0].notes.length && blockToMarkdown(back[0]) === md ? { type: back[0].type, data: back[0].data } : { type: 'raw', data: { md } };
    if (lines(blockToLatex(b, false)) === lines(c.src)) return b;
    c.why = `a folio:${c.type} block whose visible text was edited, kept as raw LaTeX`; return rawLatex(c.src);
  }
  // a comment inside a piece: the piece is kept as written
  if (c.kind === 'raw' || /(^|[^\\])%/m.test(c.src)) return rawLatex(c.src);
  const formula = (tex) => cleanBlock({ type: 'formule', data: { tex: tex.trim() } });
  const listItems = (body) => body.split(/\\item\b/).slice(1).map((x) => latexToInline(x.trim(), lost, { breaks: true }));
  let m; let b = null;
  if (c.kind === 'section' && (m = c.src.trim().match(/^\\((?:sub){0,2})section\{(.*)\}$/))) { const text = latexToInline(m[2], lost); b = text && cleanBlock({ type: 'header', data: { text, level: 2 + m[1].length / 3 } }); }
  if (c.kind === 'para') { const text = latexToInline(c.src.split('\n').map((l) => l.trim()).join('\n'), lost, { breaks: true }); b = text && cleanBlock({ type: 'paragraph', data: { text } }); }
  if (c.name === 'math') b = formula(c.tex);
  if (/^(equation\*?|displaymath)$/.test(c.name)) b = formula(inner(c.src, c.name));
  if (/^align\*?$/.test(c.name)) b = formula(`\\begin{aligned}${inner(c.src, c.name)}\\end{aligned}`);
  // an item with a label of its own (\item[a)]) or a nested environment has no Markdown form: the list stays raw
  const body = c.name && inner(c.src, c.name);
  if (/^(itemize|enumerate)$/.test(c.name) && !/\\begin\{|\\item\s*\[/.test(body)) {
    const start = body.match(/^\s*\\setcounter\{enumi\}\{(-?\d+)\}/); const items = listItems(start ? body.slice(start[0].length) : body);
    if (items.length && items.every((x) => x)) b = cleanBlock({ type: 'list', data: { style: c.name === 'enumerate' ? 'ordered' : 'unordered', items, ...(start ? { start: Number(start[1]) + 1 } : {}) } });
  }
  // in the editor only (texPieces), a plain tabular written by hand (04-12): rows split by \\, cells by &, \hline lines; anything more
  // (\multicolumn, a nested environment, an optional row space) stays raw. Written back, a table changed takes
  // Folio's form (its Markdown in % folio: lines), as any table does.
  if (edit && c.name === 'tabular') {
    const spec = c.src.match(/^\\begin\{tabular\}\{([lcr|\s]+)\}/);
    const rest = spec ? c.src.slice(spec[0].length).replace(/\\end\{tabular\}\s*$/, '') : '';
    if (spec && !/\\begin\{|\\multi|\\\\\s*\[|\\cline/.test(rest)) {
      const lines = rest.split(/\\\\/).map((x) => x.trim());
      const last = lines.pop(); const rows = []; let headed = false;
      if (/^(\\hline\s*)*$/.test(last)) {
        for (const [k, l] of lines.entries()) {
          if (k === 1 && /^\s*\\hline/.test(l)) headed = true;
          rows.push(l.replace(/^(\s*\\hline)+\s*/, '').split('&').map((x) => latexToInline(x.trim(), lost)));
        }
        const width = rows[0]?.length;
        const align = spec[1].replace(/[|\s]/g, '').split('');
        if (rows.length && rows.every((r) => r.length === width) && align.length === width) b = cleanBlock({ type: 'table', data: { withHeadings: headed || rows.length > 1, content: rows, ...(align.some((a) => a !== 'l') ? { align } : {}) } });
      }
    }
  }
  return b ?? rawLatex(c.src);
}

/** A LaTeX body → its blocks, each with its [start, end) in `body` (notes and blank lines are between them). A piece
    read with something left out (an unsafe link…) is raw here: an editor could not write it back whole. */
export const texPieces = (body) => chunks(body).filter((c) => c.kind !== 'note').map((c) => {
  const lost = new Set(); const b = chunkToBlock(c, lost, true);
  return { start: c.start, end: c.end, block: lost.size ? rawLatex(c.src) : { type: b.type, data: b.data } };
});

/** LaTeX → document: a whole document (its preamble set aside, its \title a heading) or a fragment (no
    \documentclass: a file a master includes). What is set aside is named in `skipped`, what is kept in another form
    in `changed`, the files it includes in `includes` (never read: each is a document of its own). */
export function fromLatex(text) {
  const src = String(text ?? '');
  const docBody = src.match(/\\begin\{document\}([\s\S]*?)\\end\{document\}/);
  const body = (docBody ? docBody[1] : src).replace(/^\s*\\maketitle\s*$/m, '');
  const preamble = docBody ? src.slice(0, docBody.index) : '';
  const title = docBody && preamble.match(/\\title\{([^}]*)\}/);
  const blocks = []; let waiting = []; const skipped = []; const changed = [];
  for (const name of ['author', 'date']) if (new RegExp(`^[^%\\n]*\\\\${name}\\{`, 'm').test(preamble)) skipped.push(`\\${name}`);
  if (docBody && src.slice(docBody.index + docBody[0].length).replace(/^\s*%.*$/gm, '').trim()) skipped.push('text after \\end{document}');
  if (title && latexToInline(title[1])) blocks.push({ type: 'header', data: { text: latexToInline(title[1]), level: 2 }, notes: [] });
  for (const c of chunks(body)) {
    if (c.kind === 'note') {
      const note = { author: c.author, text: c.text };
      if (c.which === 'note') { waiting.push({ ...note, replies: [] }); continue; }
      const to = waiting.at(-1) ?? blocks.at(-1)?.notes.at(-1);
      if (to) { to.replies.push(note); continue; }
      // a reply to no note: kept as a line of its own, as Markdown keeps it, never dropped
      const line = noteLines([{ author: '', text: '', replies: [note] }])[1];
      const prev = blocks.at(-1);
      if (prev?.orphanReplies) prev.data.md += `\n${line}`;
      else blocks.push(Object.defineProperty({ type: 'raw', data: { md: line }, notes: [] }, 'orphanReplies', { value: true }));
      continue;
    }
    const lost = new Set(); const block = chunkToBlock(c, lost);
    if (c.why) changed.push(c.why);
    if (block.type !== 'raw' && lost.delete('unsafe link')) skipped.push(`${block.type} (unsafe link, its text kept)`);
    // what was read from a .tex is LaTeX of a .tex (trusted on the way back), except the data of Folio's own comment
    // blocks (a comment block kept as raw LaTeX is the .tex's own source: back as it was)
    blocks.push(Object.defineProperty({ ...block, notes: waiting }, 'fromTex', { value: c.kind !== 'folio' || !!block.fromTex })); waiting = [];
  }
  const doc = waiting.length && !blocks.length ? parse(`${noteLines(waiting).join('\n')}\n`) : { blocks }; // notes alone
  if (waiting.length && blocks.length) {
    // notes after the last block: kept on it and written back after it, where they were
    for (const n of waiting) Object.defineProperty(n, 'after', { value: true });
    blocks.at(-1).notes.push(...waiting);
  }
  return Object.assign(doc, { skipped, changed, includes: includes(body), fragment: !/\\documentclass/.test(src) });
}
