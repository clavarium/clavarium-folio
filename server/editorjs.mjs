// A document ⇄ the Editor.js JSON of a page: { blocks: [{ type, data }] }.
//
// This is how a Boussole page is stored (boussole-asso, app/core/blocs.php): its content is this JSON, read and
// written by Boussole's MCP tools (lire_page / modifier_page). The two differences with Folio's own blocks:
//   - text inside a block is HTML there (<strong>, <em>, <a href>, <br>, nothing else), Markdown here;
//   - list items are objects { content, items } there (nested lists), plain text here.
// Blocks Boussole does not know (table, formula, raw) are left out of a page, and said so.
import { cleanBlock, cleanInline, overLimit, safeLink, FRONT_MATTER } from './blocks.mjs';
import { parseInline, toHtml, fromHtml, toMarkdown, spansBalanced } from './inline.mjs';

/** Markdown inline (bold, italic, link, line break) → the HTML a page accepts. A link a page refuses, or an image
    inside the text, keeps its text and is named in `lost` (a Set, if given). */
export function inlineToHtml(md, lost = null, opts = {}) {
  const nodes = parseInline(md);
  // spans kept (a page's block editor): each closed, in order, or the text is not written
  if (opts.spans && !spansBalanced(nodes)) lost?.add('a <span> not closed');
  return toHtml(nodes, lost, opts);
}

/** The HTML of a page's text → Markdown inline. Only the allowed tags count; any other keeps its text, and is named
    in `lost` (a Set, if given), as is a link a page should not hold. */
export function htmlToInline(html, lost = null, { breaks = false, spans = false } = {}) {
  // in a paragraph (breaks), a line break of the page is a hard break of Markdown (written « \\ » at the end of the
  // line), never a soft one a reader would join; elsewhere it is a line break, made a space. Spaces around it go.
  const text = toMarkdown(fromHtml(html, lost, { spans }), { br: breaks ? '\u0012' : '\n' }).replace(/(?<![^\S\n])[^\S\n]*\u0012[^\S\n]*/g, '\u0012');
  // what cleaning takes away is named: an empty line inside (<br><br>), a no-break space at the edge of a line
  const shown = text.replace(/\u0012/g, '\n');
  if (lost && /\S[^\S\n]*\n[^\S\n]*\n[\s\S]*\S/.test(shown)) lost.add('empty line');
  if (lost && /(^|\n)[^\S\n]*\u00a0|\u00a0[^\S\n]*(\n|$)/.test(shown)) lost.add('no-break space at the edge of a line');
  if (!breaks) return cleanInline(text);
  // a run of line breaks is one hard break; none at the start or the end of the text (it would break nothing)
  return cleanInline(cleanInline(text).replace(/(?<!\s)\s*\u0012[\s\u0012]*/g, '\u0012').replace(/^\u0012+|\u0012+$/g, '').replace(/\u0012/g, '\\\n'));
}

// A nested list is flattened (Folio's lists are flat for now), never deeper than MAX_DEPTH levels.
const MAX_DEPTH = 20;
const items = (list, h, depth = 0) => (Array.isArray(list) ? list : []).flatMap((it) => (typeof it === 'object' && it
  ? [h(it.content), ...(depth < MAX_DEPTH ? items(it.items, h, depth + 1) : [])] : [h(it)]));
const nested = (list) => (Array.isArray(list) ? list : []).some((it) => it && typeof it === 'object' && Array.isArray(it.items) && it.items.length);
const tooDeep = (list, depth = 0) => (Array.isArray(list) ? list : []).some((it) => it && typeof it === 'object' && Array.isArray(it.items) && it.items.length && (depth + 1 >= MAX_DEPTH || tooDeep(it.items, depth + 1)));
const array = (v) => (Array.isArray(v) ? v : []);
const html = (d, keys, lost) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, keys.includes(k) ? inlineToHtml(v, lost) : v]));
const md = (d, keys, h) => Object.fromEntries(Object.entries(d && typeof d === 'object' ? d : {}).map(([k, v]) => [k, keys.includes(k) ? h(v) : v]));

/** Editor.js JSON (a string or an object) → a Folio document. Blocks Folio does not know, or cannot hold whole
    (malformed, over its limits, an empty paragraph), are listed in `skipped`; what is taken in another form (a
    nested list made flat, a checklist made a plain list, a heading level moved) is listed in `changed`. */
export function fromEditorJs(json) {
  let data = json;
  if (typeof json === 'string') { try { data = JSON.parse(json); } catch { throw new Error('this is not the JSON of a page (Editor.js): it does not read as JSON'); } }
  const blocks = []; const skipped = []; const changed = []; let ids = 0;
  for (const b of Array.isArray(data?.blocks) ? data.blocks : []) {
    const type = typeof b?.type === 'string' ? b.type : '?';
    const d = b?.data && typeof b.data === 'object' ? b.data : {};
    const lost = new Set(); const h = (v) => htmlToInline(v, lost);
    // a quote's text and a list item hold hard breaks (Folio writes them <br>): a <br> there is one, as in a paragraph
    const hb = (v) => htmlToInline(v, lost, { breaks: true });
    const taken = {
      paragraph: () => ({ text: htmlToInline(d.text, lost, { breaks: true }) }),
      header: () => ({ text: h(d.text), level: d.level }),
      list: () => ({ style: d.style, items: items(d.items, hb), ...(Number(d.meta?.start ?? d.start) >= 0 && Number(d.meta?.start ?? d.start) !== 1 ? { start: Number(d.meta?.start ?? d.start) } : {}) }),
      quote: () => ({ text: hb(d.text), caption: h(d.caption) }),
      delimiter: () => ({}),
      image: () => ({ chemin: d.chemin ?? d.file?.url, alt: d.alt, legende: d.legende ?? h(d.caption) }),
      table: () => ({ withHeadings: d.withHeadings, content: array(d.content).map((r) => array(r).map((c) => h(c))) }),
      cartes: () => ({ items: array(d.items).map((c) => md(c, ['texte'], h)) }),
      frise: () => ({ items: array(d.items).map((f) => md(f, ['texte'], h)) }),
      chiffres: () => ({ items: d.items }),
      bouton: () => d,
    }[type];
    if (!KINDS_IN.has(type)) { skipped.push(type); continue; }
    if (b.id !== undefined) ids += 1;
    if (type === 'list' && tooDeep(d.items)) { skipped.push(`list (nested more than ${MAX_DEPTH} levels)`); continue; }
    let input;
    try { input = { type, data: taken() }; } catch { skipped.push(`${type} (malformed)`); continue; }
    if (type === 'paragraph' && !input.data.text) { skipped.push('paragraph (empty)'); continue; }
    // an image path with a « .. » step (or a drive) leaves the folder of the file: refused, as the tools refuse it
    if (type === 'image' && !/^https?:\/\//i.test(String(input.data.chemin ?? '').trim()) && /^[a-z]:|(^|[\\/])\.\.([\\/]|$)/i.test(String(input.data.chemin ?? '').trim())) { skipped.push(`image (outside the folder: ${String(input.data.chemin).trim().slice(0, 60)})`); continue; }
    const over = overLimit(input);
    if (over) { skipped.push(`${type} (over Folio's limits: ${over.replace(/^[a-z]+: /, '')})`); continue; }
    const clean = cleanBlock(input);
    // a page's headings are of level 2 to 4: a level 1 becomes 2 (named below)
    if (clean?.type === 'header' && clean.data.level < 2) clean.data.level = 2;
    if (!clean) { skipped.push(type); continue; }
    if (type === 'list' && nested(d.items)) changed.push('list (nested, made flat)');
    if (type === 'list' && d.style === 'checklist') changed.push('list (checklist, made a plain list)');
    // what the page held that Folio's blocks cannot: named, never lost in silence
    if (lost.size) changed.push(`${type} (${[...lost].join(', ')} left out)`);
    // items cleaning drops (a figure without valeur, a card without titre, an empty list item): named
    const dropped = (input.data.items?.length ?? 0) - (clean.data.items?.length ?? 0);
    if (type === 'list' && dropped > 0) {
      const empty = input.data.items.filter((it) => !cleanInline(it)).length;
      if (empty) changed.push(`list (${empty} empty item${empty > 1 ? 's' : ''}, left out)`);
      if (dropped > empty) changed.push(`list (${dropped - empty} item${dropped - empty > 1 ? 's' : ''} over 200, left out)`);
    } else if (dropped > 0) changed.push(`${type} (${dropped} item${dropped > 1 ? 's' : ''} ${DROPPED[type]}, left out)`);
    if (type === 'cartes' && array(d.items).some((c) => String(c?.lien ?? '').trim() && !safeLink(c.lien))) changed.push('cartes (unsafe link left out)');
    if (type === 'bouton' && d.style && d.style !== clean.data.style) changed.push(`bouton (style ${String(d.style).slice(0, 40)}, made ${clean.data.style})`);
    // what Folio's blocks have no place for (a field of another editor, a block tune such as an alignment): named
    const extra = Object.keys(d).filter((k) => !FIELDS[type].includes(k));
    if (extra.length) changed.push(`${type} (field${extra.length > 1 ? 's' : ''} ${extra.slice(0, 5).join(', ')} left out)`);
    const tunes = b.tunes && typeof b.tunes === 'object' ? Object.keys(b.tunes) : [];
    if (tunes.length) changed.push(`${type} (tune${tunes.length > 1 ? 's' : ''} ${tunes.slice(0, 5).join(', ')} left out)`);
    // (a hard break, « \ » then a line break, is kept: only another line break is made a space)
    if (type !== 'paragraph' && /\\[nr]/.test(JSON.stringify(input.data, (k, v) => (typeof v === 'string' ? v.replace(/\\\n/g, '') : v)))) changed.push(`${type} (line break, made a space)`);
    if (type === 'header' && clean.data.level !== Number(d.level)) changed.push(`header (level ${d.level}, made ${clean.data.level})`);
    // a field written as plain text in the file (a title, a figure, a date, an alt text…) loses its marks: named
    if (markedPlain(type, input.data)) changed.push(`${type} (marks * _ \` [ ] in a plain field, removed)`);
    blocks.push({ ...clean, notes: [] });
  }
  // a block's id is the editor's own: a page sent back gets new ones
  if (ids) changed.push(`block ids (${ids}), left out`);
  return { blocks, skipped, changed };
}
const DROPPED = { chiffres: 'without valeur', frise: 'without date or texte', cartes: 'without titre' };
// the fields of a page's block that Folio takes in (under its own name or another one)
const FIELDS = { paragraph: ['text'], header: ['text', 'level'], list: ['style', 'items', 'meta', 'start'], quote: ['text', 'caption'], delimiter: [],
  image: ['chemin', 'file', 'alt', 'legende', 'caption'], table: ['withHeadings', 'content'], cartes: ['items'], frise: ['items'], chiffres: ['items'], bouton: ['texte', 'lien', 'style'] };

/** A Folio document → Editor.js JSON for a page. Blocks a page does not know are left out, listed in `skipped`; what
    is taken in another form (a level-1 heading made 2) is listed in `changed`. */
export function toEditorJs(doc) {
  const blocks = []; const skipped = []; const changed = [];
  for (const b of doc.blocks) {
    // checked again on the way out (a document may be built by hand): an unsafe link or path never reaches a page
    const d = b.type === 'raw' ? null : cleanBlock(b)?.data;
    const lost = new Set(); const h = (v) => inlineToHtml(v, lost);
    const out = d && {
      paragraph: () => ({ text: h(d.text) }),
      header: () => { if (d.level < 2) changed.push(`header (level ${d.level}, made 2)`); return { text: h(d.text), level: Math.max(2, d.level) }; },
      list: () => ({ style: d.style, ...(d.style === 'ordered' && d.start !== undefined && d.start !== 1 ? { meta: { start: d.start } } : {}), items: d.items.map((it) => ({ content: h(it), items: [] })) }),
      quote: () => ({ text: h(d.text), caption: h(d.caption) }),
      delimiter: () => ({}),
      image: () => ({ chemin: d.chemin, alt: d.alt, legende: d.legende }),
      cartes: () => ({ items: d.items.map((c) => html(c, ['texte'], lost)) }),
      frise: () => ({ items: d.items.map((f) => html(f, ['texte'], lost)) }),
      chiffres: () => ({ items: d.items }),
      bouton: () => d,
    }[b.type];
    // a link a page refuses, an image inside a text: their text stays, and they are named
    if (out) { blocks.push({ type: b.type, data: out() }); if (lost.size) skipped.push(`${b.type} (${[...lost].slice(0, 5).join(', ')} left out)`); } else skipped.push(KINDS_IN.has(b.type) && b.type !== 'table' && !d ? `${b.type} (not valid)` : b.type === 'raw' && FRONT_MATTER.test(b.data?.md ?? '') ? 'front matter' : b.type);
  }
  // a page has no notes: they are named as left out, never dropped in silence
  const notes = [...doc.blocks.flatMap((b) => b.notes ?? []), ...(doc.layout?.orphans ?? [])];
  const replies = notes.reduce((n, x) => n + (x.replies?.length ?? 0), 0);
  if (notes.length) skipped.push(`notes (${notes.length})`);
  if (replies) skipped.push(`replies (${replies})`);
  return { blocks, skipped, changed };
}
const PLAIN = { chiffres: ['valeur', 'libelle'], frise: ['date'], cartes: ['icone', 'titre'], image: ['alt', 'legende'], bouton: ['texte'] };
const markedPlain = (type, data) => {
  const fields = PLAIN[type]; if (!fields) return false;
  const values = data.items ? array(data.items).flatMap((it) => fields.map((f) => it?.[f])) : fields.map((f) => data[f]);
  return values.some((v) => typeof v === 'string' && /[*_`[\]]/.test(v));
};
// the blocks a page holds (a table is taken in, as Editor.js has one, but Boussole shows none: never sent)
const KINDS_IN = new Set(Object.keys(FIELDS));
