// An HTML file ⇄ blocks. Only the essentials are understood, as allow.mjs lists what it lets through: h1–h6, p,
// ul/ol/li, blockquote, img, table, hr, with bold, italic, links and line breaks inside (the shared inline reader,
// inline.mjs). Anything else (a div, a script, a style, a form, a comment, pre/code (Folio has no code block), an
// unknown tag, an attribute not listed below: a class, a style, an on… handler) is a raw block: kept byte for byte,
// never run, never changed. The file is only ever read as text.
//
// Each block knows its [start, end) in the file: an editor writes back the blocks it did not change as they were,
// and everything between them (the doctype, the <head>, comments, spacing) stays as it is (edit.mjs).
import { cleanBlock, overLimit } from './blocks.mjs';
import { htmlToInline, inlineToHtml } from './editorjs.mjs';
import { escapeHtml, unescapeHtml } from './inline.mjs';

const words = (s) => new Set(s.split(' '));
const VOID = words('area base br col embed hr img input link meta source track wbr');
// elements whose content is text up to their closing tag (a browser reads no tag inside them)
const RAW_TEXT = words('script style textarea title xmp');
// the attributes a block may have, by tag (and a link, its href); any other one makes the block raw
const ATTRS = { img: ['src', 'alt', 'title'], ol: ['start'] };
// EDITED FROM A PAGE (03-12): a block may also carry these, its opening tag then written back as it was (its look kept
// when its text changes); never an on… handler, never on an image (its tag is its data)
const KEPT_ATTRS = words('class id style lang dir title');
// and the boxes a page is built of (a slide, a column, a card): read inside, the box itself kept as it was
const CONTAINERS = words('section div article main header footer aside');
// EVERY ELEMENT OF TEXT (08-12, the owner: « a span, a table cell… I cannot change them »): on a page, an element Folio
// has no block for -- a span, a div, a label, a cell of a table it does not read whole -- whose content is text with
// the marks a page holds (bold, italic, a link, a coloured word) is edited as a paragraph, its own tags written back as
// they were. Never these: what is not text, or runs, or is a form's.
const NOT_TEXT = words('svg math canvas iframe video audio object embed template pre code button select option textarea form input noscript picture map head title');
// and the structures entered on a page when Folio cannot read them whole (a table with merged cells, a list with
// classes): their parts are then edited one by one, the structure's own tags kept in their place
const STRUCTURES = words('table thead tbody tfoot tr ul ol dl figure nav');

// The end of a tag that starts at i (after its « > », a « > » inside quotes skipped): linear, never a backtracking
// pattern on a hostile tag. -1 when it never closes, or a blank line comes first (outside quotes): a file full of
// « <p » never closed is read in linear time, each search stopping at the next blank line.
const tagEnd = (s, i) => {
  let q = ''; let nl = false;
  for (let k = i + 1; k < s.length; k += 1) {
    const c = s[k];
    if (q) { if (c === q) q = ''; continue; }
    if (c === '"' || c === "'") q = c; else if (c === '>') return k + 1;
    if (c === '\n') { if (nl) return -1; nl = true; } else if (!/\s/.test(c)) nl = false;
  }
  return -1;
};
// A tag's name and attributes (a Map, values decoded); null when its attributes do not read cleanly.
const ATTR = /\s+([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/y;
function readTag(tag) {
  const m = /^<([a-zA-Z][a-zA-Z0-9-]*)/.exec(tag); if (!m) return null;
  const rest = tag.slice(m[0].length, -1).replace(/\s*\/$/, ''); const attrs = new Map();
  ATTR.lastIndex = 0;
  while (ATTR.lastIndex < rest.length) {
    if (!rest.slice(ATTR.lastIndex).trim()) break;
    const a = ATTR.exec(rest); if (!a) return null;
    attrs.set(a[1].toLowerCase(), unescapeHtml(a[2] ?? a[3] ?? a[4] ?? ''));
  }
  return { name: m[1].toLowerCase(), attrs };
}

// Inside a block: text and the marks a page holds, bare (<b> <strong> <i> <em> <br>, <a href="…">), nothing else.
const INLINE = /^<\/?(?:b|strong|i|em)\s*>$|^<br\s*\/?>$|^<\/a\s*>$|^<a\s+href\s*=\s*(?:"[^"]*"|'[^']*')\s*>$/i;
const inlineOnly = (html, spans = false) => !html.includes('<!--') && [...html.matchAll(/<[^>]*>?/g)].every((m) => INLINE.test(m[0]) || (spans && /^<\/?span(?:\s[^<>]*)?>$/i.test(m[0])));
// the parts of a container (<li>, <tr>, <td>…), bare, with only spaces between them; null otherwise
const parts = (html, names) => {
  const re = new RegExp(`\\s*<(${names})\\s*>([\\s\\S]*?)</\\1\\s*>`, 'iy'); const out = []; let m; let at = 0;
  while ((m = re.exec(html))) { out.push([m[1].toLowerCase(), m[2]]); at = re.lastIndex; }
  return html.slice(at).trim() ? null : out;
};

/** One element of the file → a block, or null when it is not one of the listed ones, whole (it is then raw).
    `keep`: attributes of KEPT_ATTRS allowed too (an editor writes the opening tag back as it was: `open`). */
function typed(src, keep = false) {
  const open = src.slice(0, tagEnd(src, 0)); const tag = readTag(open); if (!tag) return null;
  const { name, attrs } = tag;
  const extra = [...attrs.keys()].filter((k) => !(ATTRS[name] ?? []).includes(k));
  const b = extra.length && (!keep || name === 'img' || extra.some((k) => !KEPT_ATTRS.has(k))) ? null : typedBlock(src, open, name, attrs, keep);
  if (b) return extra.length ? Object.assign(b, { open }) : b;
  return keep ? leaf(src, open, name, attrs) : null;
}
// An element of text on a page (EVERY ELEMENT OF TEXT, above): a paragraph whose own tags are kept (`open`, `leaf`).
function leaf(src, open, name, attrs) {
  if (VOID.has(name) || RAW_TEXT.has(name) || NOT_TEXT.has(name) || STRUCTURES.has(name) || /^h[1-6]$/.test(name)) return null;
  if ([...attrs.keys()].some((k) => k.startsWith('on') || k === 'contenteditable')) return null;
  const close = new RegExp(`</${name}\\s*>$`, 'i'); if (!close.test(src)) return null;
  const inner = src.slice(open.length).replace(close, '');
  if (!inner.trim() || !inlineOnly(inner, true)) return null;
  const lost = new Set(); const b = cleanBlock({ type: 'paragraph', data: { text: htmlToInline(inner, lost, { breaks: true, spans: true }) } });
  if (!b || lost.size || overLimit(b)) return null;
  return Object.assign(b, { open, leaf: name });
}
function typedBlock(src, open, name, attrs, keep = false) {
  const inner = VOID.has(name) ? '' : src.slice(open.length).replace(new RegExp(`</${name}\\s*>$`, 'i'), '');
  const lost = new Set(); let bad = false;
  // a page's block editor (keep) reads a coloured word too (<span class="…">): it is written back as it was
  const il = (html, breaks = false) => { if (!inlineOnly(html, keep)) bad = true; return htmlToInline(html, lost, { breaks, spans: keep }); };
  let b = null; let m;
  if ((m = /^h([1-6])$/.exec(name))) { b = cleanBlock({ type: 'header', data: { text: il(inner), level: 2 } }); if (b) b.data.level = Number(m[1]); }
  else if (name === 'p') b = cleanBlock({ type: 'paragraph', data: { text: il(inner, true) } });
  else if (name === 'hr') b = { type: 'delimiter', data: {} };
  else if (name === 'ul' || name === 'ol') {
    const li = parts(inner, 'li'); const start = attrs.has('start') ? attrs.get('start') : '1';
    if (li?.length && /^\d+$/.test(start)) b = cleanBlock({ type: 'list', data: { style: name === 'ol' ? 'ordered' : 'unordered', items: li.map(([, x]) => il(x, true)), start: Number(start) } });
  } else if (name === 'blockquote') {
    const at = inner.lastIndexOf('<footer>'); const foot = at >= 0 && /<\/footer>\s*$/.test(inner) ? inner.slice(at + 8).replace(/<\/footer>\s*$/, '') : null;
    const body = (foot == null ? inner : inner.slice(0, at)).trim(); const p = /^<p>([\s\S]*)<\/p>$/.exec(body);
    b = cleanBlock({ type: 'quote', data: { text: il(p ? p[1] : body, true), caption: foot == null ? '' : il(foot).replace(/^—\s*/, '') } });
  } else if (name === 'img') {
    const data = { chemin: attrs.get('src') ?? '', alt: attrs.get('alt') ?? '', legende: attrs.get('title') ?? '' };
    b = cleanBlock({ type: 'image', data });
    if (b && (b.data.alt !== data.alt.trim() || b.data.legende !== data.legende.trim())) b = null; // marks a plain field would lose
  } else if (name === 'table') {
    const rows = parts(inner.replace(/<\/?(?:thead|tbody)\s*>/gi, ''), 'tr')?.map(([, r]) => parts(r, 'th|td'));
    const head = rows?.[0]?.every(([t]) => t === 'th');
    if (rows?.length && rows.every((r, k) => r?.length && r.every(([t]) => t === (head && !k ? 'th' : 'td')))) b = cleanBlock({ type: 'table', data: { withHeadings: !!head, content: rows.map((r) => r.map(([, c]) => il(c))) } });
  }
  return b && !bad && !lost.size && !overLimit(b) ? b : null;
}

/** HTML → its blocks, each with its [start, end) in the file; `start`/`end`: the part of the file holding them (the
    <body>, or the whole file for a fragment). Spaces between blocks belong to no block.
    `opts.edit` (a page's block editor): blocks inside the boxes of a page (CONTAINERS: a slide, a column, a card) are
    read too, the boxes' own tags left between blocks, as the spacing is; a block's own class or style kept (typed,
    `keep`). `nested` says when a box was entered (edit.mjs then keeps every box in its place). */
export function htmlPieces(text, opts = {}) {
  const s = String(text ?? '');
  const body = /<body\b[^>]*>/i.exec(s); const head = body ? null : /<\/head\s*>/i.exec(s);
  const start = body ? body.index + body[0].length : head ? head.index + head[0].length : 0;
  const close = /<\/(?:body|html)\s*>/gi; close.lastIndex = start; const end = close.exec(s)?.index ?? s.length;
  const matched = new Map(); let nested = false; const boxes = [];
  // the closing tag of each opening one, for one element name, found once for the whole file (nested ones paired)
  const pairs = (name) => {
    if (matched.has(name)) return matched.get(name);
    const map = new Map(); const stack = []; const re = new RegExp(`<(/?)${name}(?=[\\s/>])`, 'gi'); re.lastIndex = start; let m;
    while ((m = re.exec(s)) && m.index < end) {
      const e = tagEnd(s, m.index); if (e < 0 || e > end) break;
      if (!m[1]) stack.push(m.index); else if (stack.length) map.set(stack.pop(), e);
    }
    matched.set(name, map); return map;
  };
  const scan = (from, to, depth) => {
    const pieces = [];
    const blankOrEnd = (i) => { const m = /\n[^\S\n]*\n/g; m.lastIndex = i; const r = m.exec(s); return r && r.index < to ? r.index : to; };
    let i = from;
    while (i < to) {
      if (/\s/.test(s[i])) { i += 1; continue; }
      let z; let box = null;
      if (s.startsWith('<!--', i)) { const c = s.indexOf('-->', i + 4); z = c < 0 || c + 3 > to ? to : c + 3; }
      else if (s[i] === '<' && /[a-zA-Z]/.test(s[i + 1] ?? '')) {
        const e = tagEnd(s, i); const name = /^<([a-zA-Z][a-zA-Z0-9-]*)/.exec(s.slice(i, i + 40))?.[1].toLowerCase();
        if (e < 0 || e > to) z = blankOrEnd(i);
        else if (VOID.has(name) || s[e - 2] === '/') z = e;
        else if (RAW_TEXT.has(name)) { const re = new RegExp(`</${name}`, 'gi'); re.lastIndex = e; const c = re.exec(s)?.index ?? -1; const ce = c < 0 ? -1 : tagEnd(s, c); z = ce < 0 || ce > to ? to : ce; }
        else {
          const paired = pairs(name).get(i);
          z = paired !== undefined && paired <= to ? paired : blankOrEnd(i); // never closed: raw, up to the next blank line
          if (opts.edit && paired !== undefined && paired <= to && CONTAINERS.has(name) && depth < 12 && readTag(s.slice(i, e))) box = { inner: e, close: s.lastIndexOf('<', paired - 1) };
          /* a structure Folio cannot read whole: its parts, the structure kept (not a box: never copied or moved) */
          else if (opts.edit && paired !== undefined && paired <= to && STRUCTURES.has(name) && depth < 12 && readTag(s.slice(i, e)) && !typed(s.slice(i, paired), true)) box = { inner: e, close: s.lastIndexOf('<', paired - 1), part: true };
        }
      } else if (s[i] === '<' && /[!?/]/.test(s[i + 1] ?? '')) { const e = tagEnd(s, i); z = e < 0 || e > to ? blankOrEnd(i) : e; }
      else { const m = /\n[^\S\n]*(?:\n|<)/g; m.lastIndex = i; const r = m.exec(s); z = r && r.index < to ? r.index : to; } // text outside any tag
      while (z > i + 1 && /\s/.test(s[z - 1])) z -= 1;
      // a box holding at least one block: its blocks, the box's tags between them
      if (box && box.close > box.inner) {
        const inside = scan(box.inner, box.close, depth + 1);
        if (inside.some((p) => p.block.type !== 'raw')) { pieces.push(...inside); if (!box.part) boxes.push({ start: i, end: z }); nested = true; i = z; continue; }
      }
      const src = s.slice(i, z);
      pieces.push({ start: i, end: z, block: (s[i] === '<' && typed(src, Boolean(opts.edit))) || { type: 'raw', data: { md: src } } });
      i = z;
    }
    return pieces;
  };
  const pieces = scan(start, end, 0);
  return { start, end, pieces, nested, boxes };
}

/** One block → HTML. A block HTML has no form for here (key figures, a timeline, cards, a button, a formula, raw) or a
    link a page refuses is an error: the caller says so, nothing is dropped in silence. */
/** A block → its HTML. `opts.spans`: a page's block editor, whose text may hold a page's coloured words (<span>). */
export function blockToHtml(b, opts = {}) {
  const lost = new Set(); const d = b.data; const il = (t) => inlineToHtml(t, lost, { spans: Boolean(opts.spans) }); const a = (v) => escapeHtml(String(v));
  const lines = (open, rows, close) => [open, ...rows.map((r) => `  ${r}`), close].join('\n');
  const out = {
    header: () => `<h${d.level}>${il(d.text)}</h${d.level}>`,
    paragraph: () => `<p>${il(d.text)}</p>`,
    list: () => lines(d.style === 'ordered' ? `<ol${d.start != null && d.start !== 1 ? ` start="${d.start}"` : ''}>` : '<ul>', d.items.map((it) => `<li>${il(it)}</li>`), d.style === 'ordered' ? '</ol>' : '</ul>'),
    quote: () => lines('<blockquote>', [`<p>${il(d.text)}</p>`, ...(d.caption ? [`<footer>— ${il(d.caption)}</footer>`] : [])], '</blockquote>'),
    delimiter: () => '<hr>',
    image: () => `<img src="${a(d.chemin)}" alt="${a(d.alt)}"${d.legende ? ` title="${a(d.legende)}"` : ''}>`,
    // (a column's alignment has no bare HTML form: left out)
    table: () => lines('<table>', d.content.map((r, k) => `<tr>${r.map((c) => { const t = d.withHeadings && !k ? 'th' : 'td'; return `<${t}>${il(c)}</${t}>`; }).join('')}</tr>`), '</table>'),
  }[b.type];
  if (!out) throw new Error(`a ${b.type} block has no HTML form in Folio`);
  const html = out();
  if (lost.size) throw new Error(`this ${b.type} holds what an HTML page does not take (${[...lost].join(', ')})`);
  return html;
}
