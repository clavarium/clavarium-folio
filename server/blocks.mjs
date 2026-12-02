import { allowedLink, decodeRefs } from './allow.mjs';
export { decodeRefs };
// The block registry: every kind of block is described once, here: its data (checked and cleaned), how it is
// written in Markdown, how it is read back. The editor, the AI tools and every output work on the same list of
// blocks; none of them converts Markdown to HTML directly.
//
// The kinds and their data shapes ({ type, data }) come from Boussole (boussole-asso, app/core/blocs.php), whose
// pages are made of the same blocks (the Editor.js format): a block written here can be taken as is into a
// Boussole page, and back. Two Boussole blocks are left out, because they read the website itself and mean nothing
// in a file: the team of a space and the dynamic blocks (agenda, contact form…).

// Text inside a block: bold, italic, link, and nothing else (the same rule as Boussole's). Stored as Markdown.
// Line breaks inside a paragraph are kept as written (a wrapped paragraph stays wrapped in the file); a reader
// joins them with a space, as Markdown does.
// A lone CR is a line break too (as the Markdown reader takes it), never deleted: « mot\rcollé » keeps its two words.
export const cleanInline = (value, max = 20000) => String(value ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean).join('\n').slice(0, max);
const plain = (value, max) => cleanInline(value, Infinity).replace(/\n/g, ' ').replace(/[*_`[\]]/g, '').slice(0, max);
// A field written on one line (a heading, a table cell, a field of a fenced block): a line break would end the line
// and start another block in the file, so it becomes a space.
const oneLine = (value, max) => cleanInline(value, Infinity).replace(/\n/g, ' ').slice(0, max);
// A field of a fenced block: one line, and no run of backticks that could close the fence.
const rowText = (value, max) => oneLine(String(value ?? '').replace(/`{3,}/g, '``'), max);
// A quote or a list item: one line, except a hard break (a line ending with an odd run of backslashes, as Markdown
// reads it), kept so that a page shows its <br> and a PDF its \\; any other line break becomes a space.
const breakLines = (value, max) => cleanInline(value, Infinity).replace(/(?<=(?:^|[^\\])(?:\\\\)*)\n/g, ' ').slice(0, max);
// The lines of a quote or a list item as read from a file: a hard break (a backslash, or two spaces, at the end of a
// line) is kept as « \ » and a line break; a soft one (a wrapped line) is a space.
// Checked on each line alone, never on the whole text read so far (a list item or a quote of many lines took minutes).
const trailing = (s, c) => { let n = 0; while (n < s.length && s[s.length - 1 - n] === c) n += 1; return n; };
const joinBreaks = (lines) => {
  const out = [];
  lines.forEach((l, i) => {
    if (i > 0) {
      const p = lines[i - 1];
      if (trailing(p, '\\') % 2) out.push('\n');
      else if (trailing(p, ' ') >= 2) { out[out.length - 1] = p.trimEnd(); out.push('\\\n'); } else out.push(' ');
    }
    out.push(l);
  });
  return out.join('');
};
// Links and image paths: the forms allowed are listed in allow.mjs, one function for all.
// « adhesion » is Boussole's own link value for its membership form (bloc_lien_bouton): kept as it is.
export const safeLink = (value) => (String(value ?? '').trim() === 'adhesion' ? 'adhesion' : allowedLink(value, ['web', 'site', 'anchor', 'mail'], { max: 300 }));
/** A link inside a text (paragraph, quote, list item, card); null when it is not allowed. */
export const safeHref = (value) => allowedLink(value, ['web', 'mail', 'tel', 'anchor', 'site']) || null;
// An image: a file beside the document, a path of the site, or a web address.
const safeImage = (value) => allowedLink(value, ['relative', 'site', 'web'], { parens: false, max: 500 });
const size = (value) => cleanInline(value, Infinity).length;

// A rich block in Markdown: a fenced block named after its kind, one line per item, fields separated by « | ».
// An ordinary Markdown reader shows it as a small code box; nothing is lost.
// A « | » inside a field is written « \| » (as in a table), never changed into something else.
export const escapePipes = (c) => String(c).replace(/\|/g, '\\|');
export const splitPipes = (l) => l.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
const fence = (type, rows) => ['```' + type, ...rows.map((r) => r.map(escapePipes).join(' | ').replace(/( \| )+$/, '')), '```'].join('\n');
const fenced = (text) => {
  const m = text.match(/^```([a-z]+)\n([\s\S]*?)\n?```$/);
  return m ? { kind: m[1], rows: m[2].split('\n').filter((l) => l.trim()).map(splitPipes) } : null;
};
const items = (fields, max, keep) => ({
  check: (d) => {
    const list = (Array.isArray(d?.items) ? d.items : []).slice(0, max)
      .map((it) => Object.fromEntries(fields.map(([name, clean, limit]) => [name, clean(it?.[name], limit)])))
      .filter(keep);
    return list.length ? { items: list } : null;
  },
  over: (d) => {
    const list = Array.isArray(d?.items) ? d.items : [];
    if (list.length > max) return `${list.length} items, ${max} at most`;
    for (const it of list) for (const [name, , limit] of fields) if (limit && size(it?.[name]) > limit) return `a ${name} of ${size(it?.[name])} characters, ${limit} at most`;
    return '';
  },
  write: (type) => (d) => fence(type, d.items.map((it) => fields.map(([name]) => it[name]))),
  read: (rows) => ({ items: rows.map((r) => Object.fromEntries(fields.map(([name], i) => [name, r[i] ?? '']))) }),
  // read from a file, the block is typed only if cleaning keeps every row and every field as written
  same: (rows, data) => rows.every((r) => r.length <= fields.length) && JSON.stringify(data.items) === JSON.stringify(rows.map((r) => Object.fromEntries(fields.map(([name], i) => [name, r[i] ?? ''])))),
});

const chiffres = items([['valeur', plain, 12], ['libelle', plain, 80]], 6, (it) => it.valeur);
const frise = items([['date', plain, 20], ['texte', rowText, 400]], 20, (it) => it.date && it.texte);
const cartes = items([['icone', plain, 40], ['titre', plain, 80], ['texte', rowText, 600], ['lien', safeLink, 0]], 12, (it) => it.titre);

const itemText = (it) => (typeof it === 'object' ? it?.content : it);
const listItems = (value) => (Array.isArray(value) ? value : []).slice(0, 200).map((it) => breakLines(itemText(it), 5000)).filter(Boolean);
const tooLong = (pairs) => { for (const [what, value, max] of pairs) if (size(value) > max) return `${what} of ${size(value)} characters, ${max} at most`; return ''; };

/** kind → { label, check(data) → clean data | null, write(data) → Markdown, read? } */
export const KINDS = {
  header: {
    label: 'Titre',
    check: (d) => (oneLine(d?.text, 500) ? { text: oneLine(d.text, 500), level: Math.max(2, Math.min(4, Number(d.level) || 2)) } : null),
    over: (d) => tooLong([['a heading', d?.text, 500]]),
    write: (d) => `${'#'.repeat(d.level)} ${d.text}`,
  },
  paragraph: {
    label: 'Texte',
    check: (d) => (cleanInline(d?.text) ? { text: cleanInline(d.text) } : null),
    over: (d) => tooLong([['a paragraph', d?.text, 20000]]),
    write: (d) => d.text,
  },
  list: {
    label: 'Liste',
    check: (d) => {
      const list = listItems(d?.items); if (!list.length) return null;
      const ordered = d?.style === 'ordered'; const n = d?.start == null || d.start === '' ? 1 : Number(d.start); const start = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 1;
      return { style: ordered ? 'ordered' : 'unordered', items: list, ...(ordered && start !== 1 ? { start } : {}), ...(d?.marker && /^[-*+]$/.test(d.marker) && d.marker !== '-' ? { marker: d.marker } : {}) };
    },
    over: (d) => {
      const list = Array.isArray(d?.items) ? d.items : [];
      return list.length > 200 ? `${list.length} items, 200 at most` : tooLong(list.map((it) => ['an item', itemText(it), 5000]));
    },
    // a hard break inside an item: its next line is indented under the item's text
    write: (d) => d.items.map((it, i) => { const mark = d.style === 'ordered' ? `${(d.start ?? 1) + i}. ` : `${d.marker ?? '-'} `; return mark + it.replace(/\n/g, `\n${' '.repeat(mark.length)}`); }).join('\n'),
  },
  quote: {
    label: 'Citation',
    check: (d) => (breakLines(d?.text, 20000) ? { text: breakLines(d.text, 20000), caption: oneLine(d?.caption, 500) } : null),
    over: (d) => tooLong([['a quote', d?.text, 20000], ['a caption', d?.caption, 500]]),
    write: (d) => `> ${d.text.replace(/\n/g, '\n> ')}` + (d.caption ? `\n>\n> — ${d.caption}` : ''),
  },
  delimiter: { label: 'Séparateur', check: () => ({}), write: () => '---' },
  image: {
    label: 'Image',
    check: (d) => (safeImage(d?.chemin) ? { chemin: safeImage(d.chemin), alt: plain(d?.alt, 300), legende: plain(d?.legende, 300) } : null),
    over: (d) => tooLong([['an alt text', d?.alt, 300], ['a caption', d?.legende, 300]]),
    // a « " » or a backslash in the caption is escaped, as Markdown reads a title: it reads back as written
    write: (d) => `![${d.alt}](${d.chemin}${d.legende ? ` "${d.legende.replace(/[\\"]/g, (c) => `\\${c}`)}"` : ''})`,
  },
  // Not a Boussole block (it has none): the table of Editor.js, so that Boussole could take it too.
  table: {
    label: 'Tableau',
    check: (d) => {
      const rows = (Array.isArray(d?.content) ? d.content : []).slice(0, 200).map((r) => (Array.isArray(r) ? r : []).slice(0, 20).map((c) => oneLine(c, 2000)));
      const width = Math.max(0, ...rows.map((r) => r.length));
      // the alignment of each column (l, c, r, or '' when none is given), kept only when one is given
      const align = Array.from({ length: width }, (_, i) => (Array.isArray(d?.align) && ['l', 'c', 'r'].includes(d.align[i]) ? d.align[i] : ''));
      return rows.length && width ? { withHeadings: d?.withHeadings !== false, content: rows.map((r) => [...r, ...Array(width - r.length).fill('')]), ...(align.some(Boolean) ? { align } : {}) } : null;
    },
    over: (d) => {
      const rows = (Array.isArray(d?.content) ? d.content : []).map((r) => (Array.isArray(r) ? r : []));
      if (rows.length > 200) return `${rows.length} rows, 200 at most`;
      if (rows.some((r) => r.length > 20)) return 'more than 20 columns';
      return tooLong(rows.flat().map((c) => ['a cell', c, 2000]));
    },
    write: (d) => {
      const line = (r) => `| ${r.map((c) => c.replace(/\|/g, '\\|')).join(' | ')} |`;
      const [head, ...rest] = d.content;
      const rule = { l: ':--', c: ':-:', r: '--:' };
      return [line(head), `|${head.map((c, i) => rule[d.align?.[i]] ?? '---').join('|')}|`, ...rest.map(line)].join('\n');
    },
  },
  chiffres: { label: 'Chiffres clés', check: chiffres.check, over: chiffres.over, write: chiffres.write('chiffres'), read: chiffres.read, same: chiffres.same },
  frise: { label: 'Frise', check: frise.check, over: frise.over, write: frise.write('frise'), read: frise.read, same: frise.same },
  cartes: { label: 'Cartes', check: cartes.check, over: cartes.over, write: cartes.write('cartes'), read: cartes.read, same: cartes.same },
  bouton: {
    label: 'Bouton',
    check: (d) => (plain(d?.texte, 60) && safeLink(d?.lien) ? { texte: plain(d.texte, 60), lien: safeLink(d.lien), style: d?.style === 'secondaire' ? 'secondaire' : 'principal' } : null),
    over: (d) => (plain(d?.texte, Infinity).length > 60 ? `a text of ${plain(d?.texte, Infinity).length} characters, 60 at most` : ''),
    write: (d) => fence('bouton', [[d.texte, d.lien, d.style === 'secondaire' ? 'secondaire' : '']]),
    read: (rows) => ({ texte: rows[0]?.[0] ?? '', lien: rows[0]?.[1] ?? '', style: rows[0]?.[2] ?? '' }),
    same: (rows, d) => rows.length === 1 && rows[0].length <= 3 && d.texte === rows[0][0] && d.lien === (rows[0][1] ?? '') && d.style === (rows[0][2] || 'principal'),
  },
  // Not a Boussole block either: a formula in LaTeX, written between $$ lines as most Markdown readers expect;
  // shown rendered in the preview. A formula inside a sentence ($x^2$) stays in the text.
  formule: {
    label: 'Formule',
    check: (d) => { const tex = String(d?.tex ?? '').replace(/\r/g, '').trim().slice(0, 5000); return tex && !/^\$\$|\n\$\$/.test(tex) ? { tex } : null; },
    over: (d) => (String(d?.tex ?? '').trim().length > 5000 ? `a formula of ${String(d?.tex ?? '').trim().length} characters, 5000 at most` : ''),
    write: (d) => `$$\n${d.tex}\n$$`,
  },
  // What is none of the above (code, raw HTML, a heading of level 1 or 5…): kept as it was written, never touched.
  raw: { label: 'Brut', check: (d) => ({ md: String(d?.md ?? '') }), write: (d) => d.md },
};

/** A block from outside (the AI, a Boussole page): checked against its kind, cleaned; null if it is not one. */
export function cleanBlock(block) {
  const kind = KINDS[block?.type];
  const data = kind ? kind.check(block.data ?? {}) : null;
  return data ? { type: block.type, data } : null;
}

/** What in a block from outside is over Folio's limits (and would be cut by cleanBlock): '' when nothing is. */
export function overLimit(block) {
  const over = KINDS[block?.type]?.over?.(block.data ?? {});
  return over ? `${block.type}: ${over}` : '';
}

/** One block, written in Markdown. */
export const blockToMarkdown = (block) => KINDS[block.type].write(block.data);

/** A link's address as Markdown reads it back whole: its parentheses escaped, unless they are balanced (one level,
    as Folio's readers take them). « https://x.fr/p?id=a) » would otherwise end the link early. */
export const linkAddress = (href) => (/^(?:[^()\s]|\([^()\s]*\))*$/.test(href) ? href : href.replace(/[()]/g, '\\$&'));

// A front matter: the settings at the top of a Markdown file, not its text. YAML between « --- » and « --- » (or
// « ... »), or TOML between « +++ » lines (Hugo). The shape known from the start (« key: » on the second line, no
// blank line) takes any line after it; any other (a comment first, a quoted key, a blank line inside a block scalar,
// TOML) only lines a settings block holds: keys, comments, indented lines, YAML list items, blank lines.
// → the index of its closing line, or -1.
const YAML_KEY = /^(?:[\w-]+|"[^"\n]*"|'[^'\n]*')[ \t]*:(?:\s|$)/;
const TOML_KEY = /^(?:[\w.-]+|"[^"\n]*"|'[^'\n]*')[ \t]*=|^\[/;
export function frontMatterEnd(lines) {
  const open = lines[0]?.trimEnd();
  if (open !== '---' && open !== '+++') return -1;
  const toml = open === '+++';
  const close = toml ? /^\+\+\+\s*$/ : /^(---|\.\.\.)\s*$/;
  let end = -1;
  for (let j = 1; j < lines.length; j += 1) if (close.test(lines[j])) { end = j; break; }
  if (end < 2) return -1;
  const body = lines.slice(1, end);
  if (!toml && /^[\w-]+\s*:/.test(body[0]) && body.every((l) => l.trim())) return end;
  const key = toml ? TOML_KEY : YAML_KEY;
  const first = body.find((l) => l.trim());
  if (!first || !(key.test(first) || first.startsWith('#'))) return -1;
  const fits = (l) => !l.trim() || key.test(l) || /^\s/.test(l) || l.startsWith('#') || (!toml && /^- /.test(l));
  return body.some((l) => key.test(l)) && body.every(fits) ? end : -1;
}
/** A raw block that is a front matter, whole. */
export const isFrontMatter = (md) => { const lines = String(md ?? '').split('\n'); return lines.length >= 3 && frontMatterEnd(lines) === lines.length - 1; };
export const FRONT_MATTER = { test: isFrontMatter };
// A table's rule line (under its first row): « |---|:-:| ».
// Only « | », « - », « : » and spaces, with at least one « | » and one « - »; checked without backtracking (the older
// pattern took quadratic time on a long rule-like line that fails at its end).
export const TABLE_RULE = /^(?=[^|]*\|)(?=[^-]*-)[\s:|-]*$/;
// A thematic break: three or more « - », « * » or « _ », the same, spaces allowed between them (« * * * »).
export const RULE = /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
// The items of a list piece: each marker line with its continuation lines (indented, or plain text with no marker),
// joined with a space. null when a continuation line could be something else (a nested list, a quote, code…).
const listEntries = (lines) => {
  if (!/^([-*+]|\d+\.) \S/.test(lines[0])) return null;
  const out = [];
  for (const [k, l] of lines.entries()) {
    if (/^([-*+]|\d+\.) \S/.test(l)) { out.push([l]); continue; }
    const t = l.trim();
    // a loose list (a blank line between its items, as Markdown reads it): blank lines only right before an item
    if (!t && k + 1 < lines.length && (!lines[k + 1].trim() || /^([-*+]|\d+\.) \S/.test(lines[k + 1]))) continue;
    if (!t || /^([-*+]|\d+[.)])(\s|$)|^[#>|<`~$!]|^(=+|-+|\*{3,}|_{3,})$/.test(t)) return null;
    out[out.length - 1].push(t);
  }
  // a hard break at the end of an item's line is kept (a backslash and a line break); a soft one is a space
  return out.map(joinBreaks);
};

/** One piece of Markdown (no blank line inside, except in a fence), read as a block. */
export function markdownToBlock(text) {
  // the blank lines at its edges left out, in linear time (a pattern retried from every line of a long blank run)
  let a = 0; let z = text.length; while (a < z && text[a] === '\n') a += 1; while (z > a && text[z - 1] === '\n') z -= 1;
  const t = text.slice(a, z);
  const lines = t.split('\n');
  const raw = { type: 'raw', data: { md: t } };
  // a block over the limits stays raw (kept exactly) rather than cut: nothing is lost on the way to another format
  const typed = (type, data) => (overLimit({ type, data }) ? null : cleanBlock({ type, data }));
  let m;
  const rich = fenced(t);
  if (rich) {
    const kind = KINDS[rich.kind]; const b = kind?.read ? typed(rich.kind, kind.read(rich.rows)) : null;
    // an item cleaning would drop or a field it would change (no valeur, an unknown style…): raw, kept exactly
    return b && kind.same(rich.rows, b.data) ? b : raw;
  }
  if (/^(```|~~~)/.test(t) || /^---\n/.test(t) || isFrontMatter(t)) return raw; // code, or a front matter
  if ((m = t.match(/^\$\$\n([\s\S]+?)\n\$\$$/))) return typed('formule', { tex: m[1] }) ?? raw;
  if ((m = t.match(/^(#{2,4})[ \t]+(.+)$/))) return typed('header', { level: m[1].length, text: m[2] }) ?? raw;
  if (RULE.test(t)) return { type: 'delimiter', data: {} };
  if ((m = t.match(/^!\[([^\]]*)\]\((\S+?)(?: "((?:[^"\\]|\\.)*)")?\)$/))) return typed('image', { alt: m[1], chemin: m[2], legende: (m[3] ?? '').replace(/\\(["\\])/g, '$1') }) ?? raw;
  // A flat list, one item per marker line; an item may run over several lines (its next lines indented, as a
  // wrapped item is written), joined with a space; the file keeps them as written. A nested list is kept raw for now
  // (never flattened).
  const entries = listEntries(lines);
  if (entries && entries.every((l) => /^[-*+] \S/.test(l)) && new Set(entries.map((l) => l[0])).size === 1) return typed('list', { style: 'unordered', marker: entries[0][0], items: entries.map((l) => l.slice(2)) }) ?? raw;
  if (entries && entries.every((l) => /^\d+\. \S/.test(l))) {
    const nums = entries.map((l) => parseInt(l, 10));
    // numbered in order, or all with the same number (« 1. 1. 1. », a common lazy way): an ordered list
    if (nums.every((n, i) => n === nums[0] + i) || nums.every((n) => n === nums[0])) return typed('list', { style: 'ordered', start: nums[0], items: entries.map((l) => l.replace(/^\d+\. /, '')) }) ?? raw;
    return raw;
  }
  if (lines.every((l) => /^>/.test(l))) {
    const body = lines.map((l) => l.replace(/^> ?/, ''));
    // the caption is the last line, when it starts with « — » after the text (a quote may start with a dash itself:
    // a line of dialogue)
    // (a line right after a hard break is a line of the text, never the caption: « — Tu viens ?\\ » then « — Oui. »)
    const broken = (l) => trailing(l, '\\') % 2 === 1 || trailing(l, ' ') >= 2;
    const by = body.length > 1 && /^— /.test(body.at(-1)) && !broken(body.at(-2)) ? body.length - 1 : -1;
    const part = by < 0 ? body : body.slice(0, by);
    while (by >= 0 && part.length && !part.at(-1).trim()) part.pop();
    // a caption-like line that is not the last one, or several paragraphs: raw, never a line or a break lost
    if (body.some((l, i) => i > 0 && i < body.length - 1 && /^— /.test(l)) || part.some((l) => !l.trim())) return raw;
    const text = joinBreaks(part);
    return typed('quote', { text, caption: by < 0 ? '' : body[by].slice(2) }) ?? raw;
  }
  // A table, its outer pipes written or not (« a | b » over « --|-- »), as GFM reads it: a table when its rule has as
  // many cells as the header, each a rule (« :?-+:? »), every row holds a « | » and none runs past the header (a
  // reader drops those cells); any other shape is kept raw, never a garbled paragraph.
  if (lines.length >= 2 && TABLE_RULE.test(lines[1]) && lines.every((l) => /(?<!\\)\|/.test(l))) {
    const cells = (l) => { let c = l.trim(); if (c.startsWith('|')) c = c.slice(1); if (/(?<!\\)\|$/.test(c)) c = c.slice(0, -1); return c.split(/(?<!\\)\|/).map((x) => x.trim().replace(/\\\|/g, '|')); };
    const rule = cells(lines[1]); const head = cells(lines[0]);
    if (rule.length !== head.length || !rule.every((c) => /^:?-+:?$/.test(c))) return raw;
    const align = rule.map((c) => (/^:-*:$/.test(c) ? 'c' : /^:/.test(c) ? 'l' : /:$/.test(c) ? 'r' : ''));
    const content = [head, ...lines.slice(2).map(cells)];
    if (content.some((r) => r.length > head.length)) return raw; // a cell past the header's columns: a reader drops it
    return typed('table', { withHeadings: true, content, align }) ?? raw;
  }
  // A paragraph only when nothing in it means something else; otherwise raw, kept exactly. « #tag » (no space after
  // the « # ») is text, as in CommonMark. Inside a paragraph, a numbered line that does not start at 1 (« né en\n1984.
  // Puis ») or a « | » line with no table rule under it does not start a list or a table: it is text too. A marker
  // followed by a tab (« -\titem ») is a list to every reader: such a paragraph is raw, kept exactly.
  const risky = (l, i) => /^\s|^#{1,6}(\s|$)|^\s*</.test(l) || (i === 0 ? /^\s*\|/.test(l) : /^\s*\|/.test(l) && TABLE_RULE.test(lines[i + 1] ?? ''))
    || (i === 0 ? /^([-*+]|\d+[.)])[ \t]/ : /^([-*+]|0*1[.)])[ \t]/).test(l) || /^>/.test(l) || /^(```|~~~)/.test(l) || /^(=+|-+)\s*$/.test(l)
    // a table rule under a line holding a « | » (a table without outer pipes, after a line of text): not a paragraph
    || (i > 0 && TABLE_RULE.test(l) && /(?<!\\)\|/.test(lines[i - 1]));
  if (lines.some((l) => /^\$\$/.test(l)) || lines.some(risky)) return raw;
  // a hard break written as two spaces at the end of a line is the same as a backslash there: kept as a backslash
  // (the file keeps its own spaces), so that a page shows the line break and a soft line break stays a space
  return typed('paragraph', { text: lines.map((l, i) => (i < lines.length - 1 && trailing(l, ' ') >= 2 && !/\\$/.test(l.trimEnd()) ? `${l.trimEnd()}\\` : l)).join('\n') }) ?? raw;
}
