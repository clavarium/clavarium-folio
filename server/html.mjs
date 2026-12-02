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
const inlineOnly = (html) => !html.includes('<!--') && [...html.matchAll(/<[^>]*>?/g)].every((m) => INLINE.test(m[0]));
// the parts of a container (<li>, <tr>, <td>…), bare, with only spaces between them; null otherwise
const parts = (html, names) => {
  const re = new RegExp(`\\s*<(${names})\\s*>([\\s\\S]*?)</\\1\\s*>`, 'iy'); const out = []; let m; let at = 0;
  while ((m = re.exec(html))) { out.push([m[1].toLowerCase(), m[2]]); at = re.lastIndex; }
  return html.slice(at).trim() ? null : out;
};

/** One element of the file → a block, or null when it is not one of the listed ones, whole (it is then raw). */
function typed(src) {
  const open = src.slice(0, tagEnd(src, 0)); const tag = readTag(open); if (!tag) return null;
  const { name, attrs } = tag;
  if ([...attrs.keys()].some((k) => !(ATTRS[name] ?? []).includes(k))) return null;
  const inner = VOID.has(name) ? '' : src.slice(open.length).replace(new RegExp(`</${name}\\s*>$`, 'i'), '');
  const lost = new Set(); let bad = false;
  const il = (html, breaks = false) => { if (!inlineOnly(html)) bad = true; return htmlToInline(html, lost, { breaks }); };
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
    <body>, or the whole file for a fragment). Spaces between blocks belong to no block. */
export function htmlPieces(text) {
  const s = String(text ?? '');
  const body = /<body\b[^>]*>/i.exec(s); const head = body ? null : /<\/head\s*>/i.exec(s);
  const start = body ? body.index + body[0].length : head ? head.index + head[0].length : 0;
  const close = /<\/(?:body|html)\s*>/gi; close.lastIndex = start; const end = close.exec(s)?.index ?? s.length;
  const pieces = []; const matched = new Map();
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
  const blankOrEnd = (i) => { const m = /\n[^\S\n]*\n/g; m.lastIndex = i; const r = m.exec(s); return r && r.index < end ? r.index : end; };
  let i = start;
  while (i < end) {
    if (/\s/.test(s[i])) { i += 1; continue; }
    let z;
    if (s.startsWith('<!--', i)) { const c = s.indexOf('-->', i + 4); z = c < 0 || c + 3 > end ? end : c + 3; }
    else if (s[i] === '<' && /[a-zA-Z]/.test(s[i + 1] ?? '')) {
      const e = tagEnd(s, i); const name = /^<([a-zA-Z][a-zA-Z0-9-]*)/.exec(s.slice(i, i + 40))?.[1].toLowerCase();
      if (e < 0 || e > end) z = blankOrEnd(i);
      else if (VOID.has(name) || s[e - 2] === '/') z = e;
      else if (RAW_TEXT.has(name)) { const re = new RegExp(`</${name}`, 'gi'); re.lastIndex = e; const c = re.exec(s)?.index ?? -1; const ce = c < 0 ? -1 : tagEnd(s, c); z = ce < 0 || ce > end ? end : ce; }
      else z = pairs(name).get(i) ?? blankOrEnd(i); // never closed: raw, up to the next blank line
    } else if (s[i] === '<' && /[!?/]/.test(s[i + 1] ?? '')) { const e = tagEnd(s, i); z = e < 0 || e > end ? blankOrEnd(i) : e; }
    else { const m = /\n[^\S\n]*(?:\n|<)/g; m.lastIndex = i; const r = m.exec(s); z = r && r.index < end ? r.index : end; } // text outside any tag
    while (z > i + 1 && /\s/.test(s[z - 1])) z -= 1;
    const src = s.slice(i, z);
    pieces.push({ start: i, end: z, block: (s[i] === '<' && typed(src)) || { type: 'raw', data: { md: src } } });
    i = z;
  }
  return { start, end, pieces };
}

/** One block → HTML. A block HTML has no form for here (key figures, a timeline, cards, a button, a formula, raw) or a
    link a page refuses is an error: the caller says so, nothing is dropped in silence. */
export function blockToHtml(b) {
  const lost = new Set(); const d = b.data; const il = (t) => inlineToHtml(t, lost); const a = (v) => escapeHtml(String(v));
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
