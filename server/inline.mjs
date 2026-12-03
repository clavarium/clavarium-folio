// Text inside a block (bold, italic, code, links, images, math, line breaks, escapes, entities, bare tags): read
// once into a small tree, written by one writer per format. A page's HTML and a .tex are read into the same tree, so
// that Markdown, a page and a PDF always show the same marks: one set of rules, never one per format.
//
// Nodes: { t: 'text', v } · { t: 'strong' | 'em', c: [nodes] } · { t: 'code', v, raw } · { t: 'math', v, raw }
//   { t: 'link' | 'image', href, title, raw, tail, c } (an image's c is its alt text) · { t: 'br' } · { t: 'tag', name, raw }
// (raw: the Markdown as written; tail: a link's « ](address) », for a writer that shows a refused link as text)
import { allowedLink, safeMath } from './allow.mjs';
import { safeHref, linkAddress } from './blocks.mjs';

/* ---- entities ---- */
// The entities a page may hold, read in one pass (so « &amp;eacute; » stays the text « &eacute; »): numeric ones,
// and the named ones a French text uses. An unknown name is kept as written.
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', eacute: 'é', egrave: 'è', ecirc: 'ê', euml: 'ë', agrave: 'à', acirc: 'â', auml: 'ä',
  ccedil: 'ç', icirc: 'î', iuml: 'ï', ocirc: 'ô', ouml: 'ö', ugrave: 'ù', ucirc: 'û', uuml: 'ü', oelig: 'œ', aelig: 'æ', Eacute: 'É', Egrave: 'È', Ecirc: 'Ê',
  Agrave: 'À', Acirc: 'Â', Ccedil: 'Ç', Ocirc: 'Ô', OElig: 'Œ', laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—',
  hellip: '…', euro: '€', copy: '©', reg: '®', trade: '™', deg: '°', middot: '·', times: '×', bull: '•', shy: '\u00ad', thinsp: '\u2009', nnbsp: '\u202f' };
const ENTITY = '&(#\\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,15});';
export const unescapeHtml = (s) => s.replace(new RegExp(ENTITY, 'gi'), (all, name) => {
  if (name[0] !== '#') return Object.hasOwn(NAMED, name) ? NAMED[name] : all;
  const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
  return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : all;
});
// a no-break space (1&nbsp;000) goes back as the entity it was on the page
export const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\u00a0/g, '&nbsp;');

/* ---- reading Markdown ---- */
const PUNCT = /^[!-/:-@[-`{-~]$/; // what a backslash escapes
const ENTITY_AT = new RegExp(ENTITY, 'iy');
// Inline HTML as CommonMark reads it: an opening tag (with its attributes) or a closing one.
const TAG_AT = /<(\/?)([A-Za-z][A-Za-z0-9-]*)(?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*\s*\/?>/y;
const at = (re, s, i) => { re.lastIndex = i; return re.exec(s); };
// an address or a title as a reader shows it: escapes and entities are their characters
const plain = (raw) => raw.replace(new RegExp(`\\\\([!-/:-@[-\`{-~])|${ENTITY}`, 'gi'), (all, c) => c ?? unescapeHtml(all));

/* Code spans and math are found first, left to right: nothing inside them is a mark, a link or an escape (« `*` » is
   code, « $a*b*c$ » is math). A code span: a run of backticks to the next run of the same length, on one line. Math:
   a $ that opens on a non-space and closes on a non-space not followed by a digit (« 5$ et 10$ » is two amounts); a
   span holding a bare % # or & is not math (in LaTeX they would comment out or break the line). Each is found in
   linear time: each run knows the next one of its length, never a search from every opening to the end of the text. */
function spans(s, { math = true } = {}) {
  // the runs of backticks: [start, length, the next run of the same length]
  const runs = []; const runAt = new Map(); const next = new Map();
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] !== '`' || s[i - 1] === '`') continue;
    let j = i; while (s[j] === '`') j += 1;
    runAt.set(i, runs.length); runs.push([i, j - i]);
  }
  for (let r = runs.length - 1; r >= 0; r -= 1) { runs[r][2] = next.get(runs[r][1]); next.set(runs[r][1], r); }
  const code = (r) => {
    const [from, len, c] = runs[r]; const end = c === undefined ? -1 : runs[c][0];
    const v = end < 0 || s[from - 1] === '\\' ? '\n' : s.slice(from + len, end);
    return v.includes('\n') ? null : { end: end + len, node: { t: 'code', v, raw: s.slice(from, end + len) } };
  };
  const dollar = (i) => {
    if (s[i - 1] === '\\' || !s[i + 1] || /[\s$]/.test(s[i + 1])) return null;
    for (let j = i + 1; j < s.length;) {
      const r = runAt.get(j);
      if (r !== undefined) { j = code(r)?.end ?? j + runs[r][1]; continue; }
      const c = s[j];
      if (c === '\\') { if (j + 1 >= s.length || s[j + 1] === '\n') return null; j += 2; continue; }
      if (c === '$') return j > i + 1 && !/[\s\\]/.test(s[j - 1]) && !/\d/.test(s[j + 1] ?? '') ? { end: j + 1, node: { t: 'math', v: s.slice(i + 1, j), raw: s.slice(i, j + 1) } } : null;
      if ('\n%#&'.includes(c)) return null;
      j += 1;
    }
    return null;
  };
  const found = new Map();
  for (let i = 0; i < s.length;) {
    const r = runAt.get(i);
    const m = r !== undefined ? code(r) : math && s[i] === '$' ? dollar(i) : null;
    if (m) { found.set(i, m); i = m.end; } else i += r !== undefined ? runs[r][1] : 1;
  }
  return found;
}
/** The text without its code spans (what is inside one is never HTML). */
export const withoutCode = (s) => { let out = ''; let from = 0; for (const [i, m] of spans(s, { math: false })) { out += s.slice(from, i); from = m.end; } return out + s.slice(from); };

/** Markdown inline → nodes. */
export function parseInline(md) {
  const s = String(md ?? '');
  return scope(s, spans(s), 0, s.length);
}
// One run of text (the whole text, or a link's text): its tokens, then its bold and italic.
function scope(s, sp, from, to) {
  const toks = []; let start = from;
  const push = (i, x, end) => { if (i > start) toks.push({ t: 'text', v: s.slice(start, i) }); if (x) toks.push(x); start = end; return end; };
  for (let i = from; i < to;) {
    const span = sp.get(i); const c = s[i]; let m;
    if (span) i = push(i, span.node, span.end);
    else if (c === '\\' && PUNCT.test(s[i + 1] ?? '')) i = push(i, { t: 'text', v: s[i + 1], lit: true }, i + 2);
    // a backslash at the end of a line is a hard break
    else if (c === '\\' && s[i + 1] === '\n') i = push(i, { t: 'br' }, i + 2);
    // an entity is its character, plain (never a mark)
    else if (c === '&' && (m = at(ENTITY_AT, s, i)) && unescapeHtml(m[0]) !== m[0]) i = push(i, { t: 'text', v: unescapeHtml(m[0]), lit: true }, i + m[0].length);
    else if (c === '<' && (m = at(TAG_AT, s, i))) i = push(i, m[2].toLowerCase() === 'br' && !m[1] ? { t: 'br' } : { t: 'tag', name: m[2].toLowerCase(), raw: m[0] }, i + m[0].length);
    else if ((c === '[' || (c === '!' && s[i + 1] === '[')) && (m = link(s, sp, i, to))) i = push(i, m.node, m.end);
    else if (c === '*' || c === '_') {
      let j = i; while (j < to && s[j] === c) j += 1;
      // a run of three « _ » or more never opens nor closes
      i = c === '_' && j - i > 2 ? j : push(i, { t: 'delim', ch: c, n: j - i }, j);
    } else i += 1;
  }
  push(to, null, to);
  return emphasize(toks);
}
// A link or an image: its text holds no bracket (a run of « [ » is read in linear time); its address may hold
// balanced parentheses (https://…/a_(b)); a title may follow (« "t" », « 't' », « (t) »).
function link(s, sp, i, to) {
  const open = s[i] === '!' ? i + 1 : i; let k = open + 1;
  while (k < to && s[k] !== ']') {
    if (sp.has(k)) { k = sp.get(k).end; continue; }
    if (s[k] === '[') return null;
    k += s[k] === '\\' && PUNCT.test(s[k + 1] ?? '') ? 2 : 1;
  }
  if (k >= to || k === open + 1 || s[k + 1] !== '(') return null;
  const textEnd = k; const addr = k + 2; let depth = 0;
  for (k = addr; k < to;) {
    if (sp.has(k)) { k = sp.get(k).end; continue; }
    const c = s[k];
    if (c === '\\' && PUNCT.test(s[k + 1] ?? '')) { k += 2; continue; }
    if (/\s/.test(c) || (c === ')' && !depth)) break;
    if (c === '(') { if (depth) return null; depth = 1; } else if (c === ')') depth = 0;
    k += 1;
  }
  if (k === addr || depth || k >= to) return null;
  const href = plain(s.slice(addr, k)); let title = null;
  if (s[k] !== ')') {
    let q = k; while (s[q] === ' ' || s[q] === '\t') q += 1;
    const close = { '"': '"', "'": "'", '(': ')' }[s[q]];
    if (q === k || !close) return null;
    let e = q + 1; while (e < to && s[e] !== close && s[e] !== '\n' && !(close === ')' && s[e] === '(')) e += s[e] === '\\' ? 2 : 1;
    if (s[e] !== close || s[e + 1] !== ')') return null;
    title = plain(s.slice(q + 1, e)); k = e + 1;
  }
  return { end: k + 1, node: { t: open > i ? 'image' : 'link', href, title, raw: s.slice(i, k + 1), tail: s.slice(textEnd, k + 1), c: scope(s, sp, open + 1, textEnd) } };
}

/* Bold and italic from runs of « * » and « _ », always well nested: a run closes the nearest one opened with the same
   character (those opened after it stay plain), never across a link; a mark left open is plain. A « * » opens before
   a non-space and closes after one; a « _ » the same, but never inside a word (snake_case stays as it is). */
const firstChar = (v) => String.fromCodePoint(v.codePointAt(0));
const lastChar = (v) => (/[\udc00-\udfff]/.test(v.at(-1)) && v.length > 1 ? v.slice(-2) : v.at(-1));
const MAX_NESTED = 64; // deeper marks stay plain: the tree is never deep enough to exhaust the stack
function emphasize(toks) {
  // the character beside a run: an escape, an entity, code, math, a link or a break is something visible
  const edge = (x, last) => (!x ? '' : x.t === 'delim' ? x.ch : x.t !== 'text' || x.lit ? '\u0001' : last ? lastChar(x.v) : firstChar(x.v));
  const out = []; const open = []; const nearest = { '*': [], _: [] };
  toks.forEach((x, k) => {
    if (x.t !== 'delim') { out.push(x); return; }
    const before = edge(toks[k - 1], true); const after = edge(toks[k + 1], false);
    const canOpen = x.ch === '*' ? /\S/.test(after) : !/[\p{L}\p{N}_\\]/u.test(before) && /^[^\s_]/u.test(after);
    const canClose = x.ch === '*' ? /\S/.test(before) : /^[^\s_]/u.test(before) && !/[\p{L}\p{N}_]/u.test(after);
    for (let n = x.n; n > 0;) {
      const o = canClose ? open[nearest[x.ch].at(-1)] : undefined;
      if (o && o.size <= n) {
        while (open.length && open.at(-1) !== o) nearest[open.pop().ch].pop();
        open.pop(); nearest[x.ch].pop();
        const c = out.splice(o.at + 1); out[o.at] = { t: o.size === 2 ? 'strong' : 'em', c: merge(c) }; n -= o.size;
      } else if (canOpen && open.length < MAX_NESTED) {
        const size = Math.min(n, 2); nearest[x.ch].push(open.length); open.push({ ch: x.ch, size, at: out.length });
        out.push({ t: 'text', v: x.ch.repeat(size) }); n -= size;
      } else { out.push({ t: 'text', v: x.ch.repeat(n) }); n = 0; }
    }
  });
  return merge(out);
}
// texts side by side are one
const merge = (list) => list.reduce((out, x) => {
  if (x.t === 'text' && out.at(-1)?.t === 'text') out[out.length - 1] = { t: 'text', v: out.at(-1).v + x.v };
  else out.push(x.t === 'text' ? { t: 'text', v: x.v } : x);
  return out;
}, []);

/* ---- writing ---- */
const visible = (list) => list.some((x) => (x.t === 'text' ? /\S/.test(x.v) : x.t !== 'br' && x.t !== 'tag'));
const blank = (x) => x.t === 'br' || (x.t === 'text' && !/\S/.test(x.v));
/* Nodes made sure to read back as the same: a mark's spaces and breaks at its edges go outside it (« **gratuite **pour »
   would show its stars), a mark with nothing visible inside is its content, two same marks side by side are one,
   texts side by side are one. */
function tidy(list) {
  const out = [];
  const add = (x) => {
    const last = out.at(-1);
    if (x.t === 'text' && !x.v) return;
    if (x.t === 'text' && last?.t === 'text') out[out.length - 1] = { t: 'text', v: last.v + x.v };
    else if ((x.t === 'strong' || x.t === 'em') && last?.t === x.t) { last.c = tidy([...last.c, ...x.c]); } else out.push(x);
  };
  for (const x of list) {
    if (x.t !== 'strong' && x.t !== 'em' && x.t !== 'link' && x.t !== 'image') { add(x); continue; }
    // italic opening with italic (« **a* b* » would open bold) is one italic
    let c = tidy(x.t === 'em' && x.c[0]?.t === 'em' ? [...x.c[0].c, ...x.c.slice(1)] : x.c);
    if (x.t === 'link' || x.t === 'image') { if (c.length) add({ ...x, c }); continue; }
    if (!visible(c)) { c.forEach(add); continue; }
    const lead = []; const trail = [];
    while (blank(c[0])) lead.push(c.shift());
    while (blank(c.at(-1))) trail.unshift(c.pop());
    // a text's own spaces at the edges
    const l = c[0].t === 'text' ? c[0].v.match(/^\s*/)[0] : ''; const r = c.at(-1).t === 'text' ? c.at(-1).v.match(/\s*$/)[0] : '';
    if (l) c[0] = { t: 'text', v: c[0].v.slice(l.length) };
    if (r) c[c.length - 1] = { t: 'text', v: c.at(-1).v.slice(0, -r.length) };
    c = c.filter((y) => y.t !== 'text' || y.v);
    [...lead, { t: 'text', v: l }].forEach(add); add({ t: x.t, c }); [{ t: 'text', v: r }, ...trail].forEach(add);
  }
  return out;
}
const countSpans = (list) => list.reduce((n, x) => n + (x.t === 'math' || x.t === 'code' ? 1 : x.c ? countSpans(x.c) : 0), 0);
// What Markdown would read as a mark, a link, code, a tag, an entity, an escape or a break is escaped in a text; a « _ »
// inside a word (snake_case) and a task list's box (« [ ] », « [x] ») are not.
const MD_SPECIAL = /\\(?=[!-/:-@[-`{-~]|\n|$)|\[([ xX])\](?![([:]|$)|[*`$_[\]]|<(?=[A-Za-z/!?])|&(?=#?[A-Za-z0-9]+;)|!$/g;
/** Nodes → Markdown. `br`: how a line break is written. A plain « $ » or « ` » is escaped only where plain ones would
    make math or code. */
export function toMarkdown(nodes, { br = '\\\n' } = {}) {
  const write = (list, inLink, esc) => list.map((x, k) => {
    if (x.t === 'text') {
      return x.v.replace(MD_SPECIAL, (c, box, i) => {
        if (box !== undefined) return inLink ? `\\[${box}\\]` : c;
        if (c === '_') return /[\p{L}\p{N}]/u.test(x.v[i - 1] ?? '') && /[\p{L}\p{N}]/u.test(x.v[i + 1] ?? '') ? c : '\\_';
        if (c === '$' || c === '`') return esc ? `\\${c}` : c;
        if (c === '!') return list[k + 1]?.t === 'link' ? '\\!' : c; // « ! » before a link would make it an image
        return `\\${c}`;
      });
    }
    if (x.t === 'strong' || x.t === 'em') { const m = x.t === 'strong' ? '**' : '*'; return `${m}${write(x.c, inLink, esc)}${m}`; }
    if (x.t === 'link' || x.t === 'image') return `${x.t === 'image' ? '!' : ''}[${write(x.c, true, esc)}](${linkAddress(x.href)})`;
    if (x.t === 'br') return br;
    return x.raw ?? '';
  }).join('');
  const t = tidy(nodes); const md = write(t, false, false);
  return spans(md).size === countSpans(t) ? md : write(t, false, true);
}

/* A SPAN OF A PAGE (03-12): the coloured word of a heading (« Vision <span class="k">produit</span> »). Read and written
   only by a page's block editor (opts.spans), in one form: double quotes, only the attributes of a look (class, style,
   lang, dir, title), its values escaped. Anywhere else a <span> is what it was: a tag a page's text does not take. */
const SPAN_ATTRS = new Set(['class', 'style', 'lang', 'dir', 'title']);
const SPAN_OPEN = /^<span(?:\s(?:class|style|lang|dir|title)="[^"<>]*")*>$/;
export const isSpanTag = (raw) => raw === '</span>' || SPAN_OPEN.test(raw);
/** Its tags in the order they open and close: each closes one opened before it, none left open. */
export function spansBalanced(nodes) {
  let open = 0; let ok = true;
  const walk = (list) => { for (const x of list) { if (x.t === 'tag' && x.name === 'span') { open += x.raw === '</span>' ? -1 : 1; if (open < 0) ok = false; } if (x.c) walk(x.c); } };
  walk(nodes); return ok && open === 0;
}
const spanOf = (attrs) => {
  const out = []; const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g; let m;
  const rest = attrs.trim().replace(/\/$/, '');
  let at = 0;
  while ((m = re.exec(rest))) {
    if (rest.slice(at, m.index).trim()) return null;
    const k = m[1].toLowerCase(); if (!SPAN_ATTRS.has(k)) return null;
    out.push(` ${k}="${escapeHtml(unescapeHtml(m[2] ?? m[3] ?? m[4] ?? ''))}"`); at = re.lastIndex;
  }
  return rest.slice(at).trim() ? null : `<span${out.join('')}>`;
};

// The links a page accepts (the same rule as Boussole's): http(s), mailto, tel, or a path of the site (no anchors).
const pageHref = (href) => allowedLink(href, ['web', 'mail', 'tel', 'site']) || null;
/** Nodes → the HTML a page accepts (<strong>, <em>, <a href>, <br>). Code and math are shown as written; a link a
    page refuses, an image inside the text, a tag keep their text and are named in `lost` (a Set, if given). */
export function toHtml(nodes, lost = null, opts = {}) {
  return nodes.map((x) => {
    switch (x.t) {
      case 'text': return escapeHtml(x.v.replace(/\n/g, ' ')); // a wrapped line is a space, as any reader shows it
      case 'strong': case 'em': return `<${x.t}>${toHtml(x.c, lost, opts)}</${x.t}>`;
      case 'code': case 'math': return escapeHtml(x.raw);
      case 'br': return '<br>';
      case 'image': lost?.add(`image ${x.href} inside the text`); return toHtml(x.c, lost, opts);
      case 'link': {
        const ok = pageHref(x.href); if (!ok) lost?.add(`link ${x.href}`);
        // a page's link has no title: the link is kept, its title named
        if (ok && x.title) lost?.add(`title of the link ${ok}`);
        const t = toHtml(x.c, lost, opts); return ok ? `<a href="${escapeHtml(ok)}">${t}</a>` : t;
      }
      // a page's own coloured word (a <span> with its class or style), kept by a page's block editor (opts.spans)
      case 'tag': if (opts.spans && isSpanTag(x.raw)) return x.raw; lost?.add(`<${x.name}>`); return '';
      default: lost?.add(`<${x.name}>`); return '';
    }
  }).join('');
}

const SPECIAL = { '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '#': '\\#', '%': '\\%', '&': '\\&', _: '\\_', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}', $: '\\$' };
// « -- » of a Markdown text is two hyphens (LaTeX would make it a dash); so are `` '' << >> ,, two characters, never
// the quotes “ ” « » „ the T1 font makes of them, nor !` ?` the marks ¡ ¿: each pair is broken by {}. A narrow
// no-break space is \,
export const escapeTex = (s) => String(s).replace(/[\\{}#%&_~^$]/g, (c) => SPECIAL[c]).replace(/-(?=-)/g, '-{}')
  .replace(/([`'<>,])(?=\1)|[!?](?=`)/g, '$&{}').replace(/\u202f/g, '\\,');
// A link or a path inside a LaTeX command: the characters that could end the argument or start a command
// (braces, backslash) are written as %-codes, which mean the same in an address; % # & are escaped. ^ and ~ too: in an
// argument already read (\textbf{…}, a table cell), ^^5c would be a backslash and ~ a space.
export const texUrl = (u) => String(u).replace(/[\\{}\s^~]/g, (c) => `%${c.codePointAt(0).toString(16).toUpperCase().padStart(2, '0')}`).replace(/[%#&]/g, (c) => `\\${c}`);
/** Nodes → LaTeX. Math of a Markdown file is written as math only when it holds listed commands (allow.mjs), unless
    `trusted`. A link of another kind (javascript:, file:…) is plain text, never a link of the PDF. `oneLine`: a field
    LaTeX takes as one argument or one cell: a line break there is a space, named in `lost`. */
export function toLatex(nodes, opts = {}) {
  const { trusted = false, lost = null, oneLine = false } = opts;
  return nodes.map((x) => {
    switch (x.t) {
      case 'text': return escapeTex(x.v);
      case 'strong': return `\\textbf{${toLatex(x.c, opts)}}`;
      case 'em': return `\\emph{${toLatex(x.c, opts)}}`;
      case 'code': return `\\texttt{${escapeTex(x.v)}}`;
      case 'math': return trusted || safeMath(x.raw) ? x.raw : escapeTex(x.raw);
      case 'br': if (!oneLine) return '\\\\\n'; lost?.add('line break'); return ' ';
      case 'image': lost?.add(`image ${x.href} inside the text`); return toLatex(x.c, opts);
      case 'link': {
        const href = safeHref(x.href);
        if (!href) return `[${toLatex(x.c, opts)}${escapeTex(x.tail ?? ']')}`;
        // a link's title has no place in a PDF: the link is kept, its title named
        if (x.title) lost?.add(`title of the link ${href}`);
        return `\\href{${texUrl(href)}}{${toLatex(x.c, opts)}}`;
      }
      default: lost?.add(`<${x.name}>`); return '';
    }
  }).join('');
}

/* ---- reading a page's HTML ---- */
const PAGE_MARKS = { b: 'strong', strong: 'strong', i: 'em', em: 'em' };
/** The HTML of a page's text → nodes. Only <strong> <b> <em> <i> <a href> <br> count; any other tag keeps its text
    and is named in `lost` (a Set, if given), as is a link a page should not hold. Misnested tags (<b>a <i>b</b> c</i>)
    are read as a browser shows them. */
export function fromHtml(html, lost = null, opts = {}) {
  const root = []; const stack = []; const opened = { strong: 0, em: 0, a: 0 };
  const list = () => (stack.length ? stack.at(-1).c : root);
  // a link inside a link, or a mark nested too deep, adds nothing: its content goes on where it is
  const open = (tag, node) => {
    const real = node && !(tag === 'a' && opened.a) && stack.length < MAX_NESTED;
    if (real) list().push(node);
    stack.push(real ? { tag, c: node.c, node } : { tag, c: list() });
    opened[tag] += 1;
  };
  const close = (tag) => {
    if (!opened[tag]) return;
    const above = [];
    for (let x = stack.pop(); ; x = stack.pop()) { opened[x.tag] -= 1; if (x.tag === tag) break; above.unshift(x); }
    // what was open inside it goes on after it
    for (const x of above) open(x.tag, x.node && { ...x.node, c: [] });
  };
  // a tag holds no « < »: a run of « < » is read in linear time
  for (const part of String(html ?? '').split(/(<[^<>]*>)/)) {
    const tag = part.match(/^<\s*(\/?)\s*([a-z0-9]+)([^>]*)>$/i);
    if (!tag) { if (part) list().push({ t: 'text', v: unescapeHtml(part) }); continue; }
    const [, closing, name, attrs] = tag; const n = name.toLowerCase(); const mark = PAGE_MARKS[n];
    if (n === 'br') list().push({ t: 'br' });
    else if (n === 'span' && opts.spans) {
      const raw = closing ? '</span>' : spanOf(attrs);
      if (raw) list().push({ t: 'tag', name: 'span', raw }); else lost?.add('<span>');
    }
    else if (closing && (mark || n === 'a')) close(mark ?? 'a');
    else if (mark) open(mark, { t: mark, c: [] });
    else if (n === 'a') {
      const m = attrs.match(/href\s*=\s*"([^"]*)"|href\s*=\s*'([^']*)'/i); const href = pageHref(unescapeHtml(m?.[1] ?? m?.[2] ?? '').trim());
      if (!href) lost?.add('unsafe link');
      open('a', href && { t: 'link', href, c: [] });
    } else lost?.add(`<${n}>`);
  }
  return root;
}

/* ---- reading LaTeX ---- */
const UNKNOWN = Symbol('unknown');
const CHARS = { textbackslash: '\\', textasciitilde: '~', textasciicircum: '^' };
const codeSpan = (c) => {
  const run = '`'.repeat(Math.max(0, ...(c.match(/`+/g) ?? []).map((r) => r.length)) + 1);
  const pad = /^`|`$/.test(c) ? ' ' : '';
  return `${run}${pad}${c}${pad}${run}`;
};
/** LaTeX text → nodes, or null if it holds anything else than what Folio reads (the block is then kept raw, never
    interpreted): \textbf \emph \texttt \href \url, math, the escapes and characters Folio writes (\{ \textbackslash{}
    -{}- \, …), ~, dashes and `` '' quotes. A forced line break (\\) is a line break node with `breaks`, a line break
    of the text otherwise. */
export function fromLatex(tex, lost = null, { breaks = false } = {}) {
  const s = String(tex ?? ''); let i = 0;
  const fail = () => { throw UNKNOWN; };
  const brace = () => { if (s[i] !== '{') fail(); i += 1; };
  // an address: as written, its escapes read (\% \# \& \_ …); a brace inside is unknown
  const url = () => {
    brace(); let u = '';
    for (; s[i] !== '}'; i += 1) { if (i >= s.length || s[i] === '{') fail(); u += s[i] === '\\' && /[^a-zA-Z]/.test(s[i + 1] ?? 'a') ? s[(i += 1)] : s[i]; }
    i += 1; return u;
  };
  const group = (inner, depth) => {
    if (depth > 20) fail();
    const out = []; let buf = '';
    const flush = () => { if (buf) out.push({ t: 'text', v: buf.replace(/[ \t]+/g, ' ') }); buf = ''; };
    const node = (...x) => { flush(); out.push(...x); };
    const arg = () => { brace(); return group(true, depth + 1); };
    while (i < s.length) {
      const c = s[i];
      if (c === '}') { if (!inner) fail(); i += 1; flush(); return out; }
      if (c === '%') fail(); // a comment: the piece is kept as written
      if (c === '$') {
        let j = i + 1; while (j < s.length && s[j] !== '$' && s[j] !== '\n') j += s[j] === '\\' && s[j + 1] !== '\n' ? 2 : 1;
        if (s[j] === '$' && j > i + 1) { const v = s.slice(i + 1, j).trim(); node({ t: 'math', v, raw: `$${v}$` }); i = j + 1; } else { buf += c; i += 1; }
        continue;
      }
      if (c === '{') {
        // a pair broken by {} so that it is no ligature (-{}- `{}` '{}' <{}< >{}> ,{}, !{}` ?{}`): the characters
        if (s[i + 1] === '}' && '-`\'<>,!?'.includes(s[i - 1])) { i += 2; continue; }
        // a braced character at the start of an item ({[}, {*}) is the character
        if (s[i + 2] === '}' && /^[\p{L}[\]*]$/u.test(s[i + 1]) && !/[a-zA-Z\\}]/.test(s[i - 1] ?? '')) { buf += s[i + 1]; i += 3; continue; }
        fail();
      }
      if (c === '~') { buf += ' '; i += 1; continue; }
      if (c === '-') { const n = s.startsWith('---', i) ? 3 : s.startsWith('--', i) ? 2 : 1; buf += ['-', '–', '—'][n - 1]; i += n; continue; }
      if ((c === '`' || c === "'") && s[i + 1] === c) { buf += c === '`' ? '“' : '”'; i += 2; continue; }
      if (c !== '\\') { buf += c; i += 1; continue; }
      const nx = s[i + 1] ?? '';
      if (nx === '\\') { i += 2; while (/\s/.test(s[i] ?? '')) i += 1; if (breaks) node({ t: 'br' }); else buf += '\n'; continue; }
      if (/[{}#%&_$,]/.test(nx)) { buf += nx === ',' ? ' ' : nx; i += 2; continue; }
      const cmd = /[a-zA-Z]+/y; cmd.lastIndex = i + 1; const name = cmd.exec(s)?.[0]; if (!name) fail();
      i += 1 + name.length;
      if (Object.hasOwn(CHARS, name)) { if (!s.startsWith('{}', i)) fail(); buf += CHARS[name]; i += 2; } else if (name === 'textbf') node({ t: 'strong', c: arg() });
      else if (name === 'emph') node({ t: 'em', c: arg() });
      else if (name === 'texttt') {
        // a code span as Folio writes it: plain text only
        const c = arg(); if (c.some((x) => x.t !== 'text')) fail();
        const v = c.map((x) => x.v).join('').replace(/\n/g, ' '); node({ t: 'code', v, raw: codeSpan(v) });
      } else if (name === 'href' || name === 'url') {
        const u = url(); const c = name === 'href' ? arg() : [{ t: 'text', v: u }];
        // a link Folio's blocks refuse (javascript:, « //host »…): its text kept, the link named, never written
        if (safeHref(u)) node({ t: 'link', href: safeHref(u), c }); else { lost?.add('unsafe link'); node(...c); }
      } else fail();
    }
    if (inner) fail();
    flush(); return out;
  };
  try { return group(false, 0); } catch (e) { if (e === UNKNOWN) return null; throw e; }
}
