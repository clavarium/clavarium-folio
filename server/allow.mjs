// What Folio lets through, listed: what is not on a list is never interpreted (the operator, 02-12: « list what is
// allowed, not what is forbidden; the rest is excluded or treated differently »). Each list is short and closed; a
// new need adds a name here, never a pattern of what to refuse elsewhere.

// ── Math (a formula of a Markdown file, written to a .tex) ─────────────────────────────────────────────────────────
// The commands of a formula, by name: letters, symbols, operators, relations, arrows, accents, fonts, sizes, spacing,
// structure. Nothing here reads or writes a file, runs a program, defines a command, changes how TeX reads its input,
// or touches the PDF. A formula with any other command is not written as math (it is shown as its text).
const GREEK = 'alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa varkappa lambda mu nu xi pi varpi rho varrho sigma varsigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega digamma';
const SYMBOLS = 'infty partial nabla forall exists nexists emptyset varnothing neg lnot top bot angle measuredangle triangle square Box Diamond clubsuit diamondsuit heartsuit spadesuit flat natural sharp ell hbar hslash imath jmath aleph beth gimel wp Re Im prime backprime degree dagger ddagger S P checkmark ldots cdots vdots ddots dots dotsc dotsb dotsm dotsi dotso colon vert Vert lvert rvert lVert rVert backslash setminus smallsetminus mid nmid parallel nparallel';
const OPERATORS = 'sum prod coprod int iint iiint oint bigcup bigcap bigsqcup bigvee bigwedge bigoplus bigotimes bigodot biguplus lim limsup liminf sup inf max min arg det dim exp gcd hom ker lg ln log Pr sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh coth deg mod bmod pmod pod operatorname limits nolimits';
const BINARY = 'pm mp times div cdot ast star circ bullet oplus ominus otimes oslash odot cup cap sqcup sqcap vee wedge land lor uplus amalg diamond bigtriangleup bigtriangledown triangleleft triangleright wr';
const RELATIONS = 'leq le geq ge neq ne equiv approx approxeq sim simeq cong propto prec succ preceq succeq ll gg subset supset subseteq supseteq subsetneq supsetneq nsubseteq in ni notin owns perp models vdash dashv asymp bowtie doteq leqslant geqslant lesssim gtrsim lessgtr gtrless trianglelefteq trianglerighteq coloneqq eqqcolon not';
const ARROWS = 'leftarrow rightarrow to gets leftrightarrow Leftarrow Rightarrow Leftrightarrow longleftarrow longrightarrow longleftrightarrow Longleftarrow Longrightarrow Longleftrightarrow implies impliedby iff mapsto longmapsto uparrow downarrow updownarrow Uparrow Downarrow Updownarrow nearrow searrow swarrow nwarrow hookleftarrow hookrightarrow leftharpoonup rightharpoonup leftharpoondown rightharpoondown rightleftharpoons xrightarrow xleftarrow';
const ACCENTS = 'hat widehat tilde widetilde bar overline underline vec overrightarrow overleftarrow dot ddot dddot acute grave breve check mathring overbrace underbrace overset underset stackrel';
const FONTS = 'mathrm mathit mathbf mathsf mathtt mathcal mathbb mathfrak mathscr mathnormal boldsymbol bm text textrm textit textbf textsf texttt textup textnormal emph rm it bf sf tt cal';
const STRUCTURE = 'frac dfrac tfrac cfrac binom dbinom tbinom sqrt left right middle big Big bigg Bigg bigl bigr Bigl Bigr biggl biggr Biggl Biggr langle rangle lfloor rfloor lceil rceil lbrace rbrace lbrack rbrack substack displaystyle textstyle scriptstyle scriptscriptstyle quad qquad hspace hfill phantom hphantom vphantom smash boxed cancel cdotp tag notag nonumber hline cline intertext';
const MATH_COMMANDS = new Set(`${GREEK} ${SYMBOLS} ${OPERATORS} ${BINARY} ${RELATIONS} ${ARROWS} ${ACCENTS} ${FONTS} ${STRUCTURE}`.split(/\s+/));
// \begin{…}/\end{…} of these only (the name of an environment is a command too).
const MATH_ENVIRONMENTS = new Set('matrix pmatrix bmatrix Bmatrix vmatrix Vmatrix smallmatrix cases dcases rcases aligned alignedat gathered split array subarray multlined'.split(' '));
// A backslash before one of these is spacing or a character (\, \; \! \{ \% …), never a command.
const MATH_SINGLES = new Set([',', ';', ':', '!', ' ', '\\', '{', '}', '|', '%', '#', '&', '$', '_', '>']);

/** Whether a formula holds only listed commands. Its characters are all ASCII-printable, letters of any script, or
    spaces; « % » only escaped (a bare one would hide the rest of the line). */
export function safeMath(tex) {
  if (/[\u0000-\u0008\u000b-\u001f\u007f]|\^\^/.test(tex)) return false; // ^^ builds characters TeX reads as code
  let i = 0;
  while (i < tex.length) {
    const c = tex[i];
    if (c === '%') return false;
    if (c !== '\\') { i += 1; continue; }
    const name = /^[a-zA-Z]+/.exec(tex.slice(i + 1, i + 41))?.[0];
    if (!name) { if (!MATH_SINGLES.has(tex[i + 1])) return false; i += 2; continue; }
    if (name === 'begin' || name === 'end') {
      const env = /^\s*\{\s*([a-zA-Z]+)\*?\s*\}/.exec(tex.slice(i + 1 + name.length, i + 80));
      if (!env || !MATH_ENVIRONMENTS.has(env[1])) return false;
      i += 1 + name.length + env[0].length; continue;
    }
    if (!MATH_COMMANDS.has(name)) return false;
    i += 1 + name.length;
  }
  return true;
}

// ── SVG (an image file: a browser opens it as a page of its own) ────────────────────────────────────────────────────
// An SVG passes when everything in it is drawing: listed elements, listed attributes, listed style properties, and
// links only to its own parts (#id). Anything else (a script, an event, HTML, an outside link, an entity, an
// animation, an unknown namespace) is not on a list, whatever its spelling; the image is refused, a PNG is asked.
const SVG_NS = 'http://www.w3.org/2000/svg';
// Namespaces of drawing programs: their elements and attributes are never drawn nor run by a browser.
const EDITOR_NS = new Set(['http://www.w3.org/1999/xlink', 'http://www.inkscape.org/namespaces/inkscape', 'http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd',
  'http://www.w3.org/1999/02/22-rdf-syntax-ns#', 'http://creativecommons.org/ns#', 'http://web.resource.org/cc/', 'http://purl.org/dc/elements/1.1/', 'http://purl.org/dc/terms/',
  'http://www.bohemiancoding.com/sketch/ns', 'http://www.serif.com/', 'http://ns.adobe.com/AdobeIllustrator/10.0/', 'http://ns.adobe.com/Graphs/1.0/', 'http://ns.adobe.com/AdobeSVGViewerExtensions/3.0/',
  'http://ns.adobe.com/Extensibility/1.0/', 'http://ns.adobe.com/Flows/1.0/', 'http://ns.adobe.com/ImageReplacement/1.0/', 'http://ns.adobe.com/SaveForWeb/1.0/', 'http://ns.adobe.com/Variables/1.0/', 'http://ns.adobe.com/xap/1.0/', 'http://xml.openoffice.org/svg/export', 'http://sun.com/xmlns/staroffice/presentation']);
const words = (s) => new Set(s.split(/\s+/));
const SVG_ELEMENTS = words(`svg g a defs symbol use path rect circle ellipse line polyline polygon text tspan textPath title desc metadata switch
  linearGradient radialGradient stop pattern clipPath mask marker style filter feGaussianBlur feOffset feBlend feColorMatrix feFlood feComposite
  feMerge feMergeNode feMorphology feComponentTransfer feFuncR feFuncG feFuncB feFuncA feDropShadow feTurbulence feDisplacementMap feTile
  image font font-face missing-glyph glyph hkern vkern feDiffuseLighting feSpecularLighting feDistantLight fePointLight feSpotLight feConvolveMatrix`);
const PAINT = `fill fill-opacity fill-rule stroke stroke-width stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset
  stroke-opacity opacity color font-family font-size font-weight font-style font-variant font-stretch font text-anchor dominant-baseline alignment-baseline
  baseline-shift letter-spacing word-spacing text-decoration writing-mode direction unicode-bidi visibility display overflow clip-path clip-rule
  mask filter marker marker-start marker-mid marker-end stop-color stop-opacity flood-color flood-opacity lighting-color color-interpolation
  color-interpolation-filters color-rendering shape-rendering text-rendering image-rendering paint-order vector-effect mix-blend-mode isolation
  line-height white-space background-color enable-background solid-color solid-opacity transform transform-origin transform-box text-align text-indent
  text-transform font-feature-settings font-variant-caps font-variant-ligatures font-variant-numeric font-variant-east-asian font-variant-position
  font-kerning font-size-adjust inline-size shape-inside shape-padding shape-margin`;
const SVG_ATTRIBUTES = words(`${PAINT} id class style d x y x1 y1 x2 y2 cx cy r rx ry fx fy fr width height viewBox preserveAspectRatio points
  pathLength dx dy rotate textLength lengthAdjust startOffset method spacing side gradientUnits gradientTransform spreadMethod offset
  clipPathUnits maskUnits maskContentUnits patternUnits patternContentUnits patternTransform markerWidth markerHeight markerUnits refX refY orient
  filterUnits primitiveUnits in in2 result stdDeviation mode values type operator k1 k2 k3 k4 radius tableValues slope intercept amplitude exponent
  baseFrequency numOctaves seed stitchTiles scale xChannelSelector yChannelSelector surfaceScale diffuseConstant specularConstant specularExponent
  kernelMatrix order divisor bias targetX targetY edgeMode preserveAlpha azimuth elevation z pointsAtX pointsAtY pointsAtZ limitingConeAngle
  version baseProfile xml:space xml:lang lang href xlink:href xlink:title xlink:type xlink:show xlink:actuate requiredFeatures systemLanguage
  zoomAndPan enable-background focusable pointer-events cursor horiz-adv-x horiz-origin-x vert-adv-y vert-origin-x vert-origin-y
  unicode glyph-name arabic-form units-per-em ascent descent cap-height x-height underline-position underline-thickness alphabetic ideographic
  hanging mathematical panose-1 slope stemv stemh bbox widths u1 u2 g1 g2 k font-face-name`);
// Words for readers and programs (role, aria-…, data-…, a drawing program's content): text, never read as a link or a style.
const FREE_TEXT = (name) => /^(?:role|content|(?:aria|data)-[\w.-]+)$/.test(name);
const namedAttribute = (name) => SVG_ATTRIBUTES.has(name) || FREE_TEXT(name);
// A value calls only listed functions (colours, transforms, url(#a) to a part of the image), never anything else;
// no CSS escape (« \\75 rl( » is url(), no @, no control character.
const VALUE_FUNCTIONS = words('url rgb rgba hsl hsla translate translateX translateY rotate scale scaleX scaleY matrix skewX skewY calc');
const inertValue = (v) => !/\\|@|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v)
  && [...v.matchAll(/([\w-]*)\s*\(/g)].every((m) => VALUE_FUNCTIONS.has(m[1]))
  && [...v.matchAll(/url\s*\(/g)].length === [...v.matchAll(/url\s*\(\s*(["']?)#[\w.:-]+\1\s*\)/g)].length;
const inertDeclarations = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '').split(';').every((d) => {
  if (!d.trim()) return true;
  const m = /^\s*(-?[a-z][a-z-]*)\s*:([\s\S]*)$/i.exec(d);
  return !!m && (SVG_ATTRIBUTES.has(m[1].toLowerCase()) || m[1].startsWith('-inkscape-')) && inertValue(m[2]);
});
// A style sheet: rules « selectors { declarations } » only (no @import, no @font-face, nothing nested).
const inertSheet = (css) => {
  const body = css.replace(/\/\*[\s\S]*?\*\//g, '').trim(); let k = 0;
  while (k < body.length) {
    const open = body.indexOf('{', k); const close = body.indexOf('}', open);
    if (open < 0 || close < 0 || !/^[\w\s.#,:>*+~()="'[\]-]+$/.test(body.slice(k, open)) || body.slice(open + 1, close).includes('{')) return false;
    if (!inertDeclarations(body.slice(open + 1, close))) return false;
    k = close + 1; while (/\s/.test(body[k] ?? '')) k += 1;
  }
  return true;
};
const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
// An attribute value as XML reads it: the five XML entities and character references; any other « & » is refused (null).
const xmlValue = (v) => {
  if (/&(?!(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-f]{1,6});)/i.test(v)) return null;
  return v.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, n) => (n[0] !== '#' ? XML_ENTITIES[n] : String.fromCodePoint(Math.min(0x10ffff, parseInt(n[1].toLowerCase() === 'x' ? n.slice(2) : n.slice(1), n[1].toLowerCase() === 'x' ? 16 : 10)) || 0xfffd)));
};
const W3C_SVG_DOCTYPE = /^<!DOCTYPE\s+svg(?:\s+PUBLIC\s+(["'])-\/\/W3C\/\/DTD SVG [\d.]+(?: (?:Basic|Tiny))?\/\/EN\1\s+(["'])http:\/\/www\.w3\.org\/Graphics\/SVG\/[\d.]+\/DTD\/svg[\w.-]*\.dtd\2)?\s*>$/i;
const ENCODINGS = /^(?:utf-?8|us-ascii|ascii|iso-8859-(?:[1-9]|1[0-5])|latin-?[1-9]|windows-125[0-8]|cp125[0-8])$/i;

/** '' when an SVG is only drawing, or why it is not (in one short sentence). Linear in its size. */
export function svgProblem(bytes) {
  const no = (what) => `this SVG holds ${String(what).slice(0, 60)}, which is not drawing (a script, an event, foreign content or an outside link are never taken): give a plain SVG, or a PNG`;
  const text = bytes.toString('utf8').replace(/^﻿/, '');
  if (text.includes('�') || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) return 'this SVG holds control characters or another encoding than UTF-8: save it as plain UTF-8 text';
  const prefixes = new Map([['xml', 'xml']]); const stack = []; let seenRoot = false; let k = 0; let sheet = null;
  while (k < text.length) {
    if (text[k] !== '<') {
      const next = text.indexOf('<', k); const chunk = text.slice(k, next < 0 ? text.length : next);
      if (!stack.length && chunk.trim()) return 'this is not an SVG image';
      if (sheet !== null) sheet += chunk; else if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/i.test(chunk)) return no('a « & » that is not an XML character');
      k = next < 0 ? text.length : next; continue;
    }
    const take = (end) => { const e = text.indexOf(end, k); if (e < 0) return null; const s = text.slice(k, e + end.length); k = e + end.length; return s; };
    if (text.startsWith('<!--', k)) { if (take('-->') === null) return no('a comment never closed'); continue; }
    if (text.startsWith('<![CDATA[', k)) { const s = take(']]>'); if (s === null || sheet === null) return no('a CDATA section outside a style'); sheet += s.slice(9, -3); continue; }
    if (text.startsWith('<?', k)) {
      const s = take('?>'); if (s === null || k !== s.length || !/^<\?xml\s/.test(s)) return no('an instruction other than the XML declaration'); // the XML declaration, first, and nothing else
      const enc = /\bencoding\s*=\s*["']([^"']*)["']/.exec(s); if (enc && !ENCODINGS.test(enc[1].trim())) return `this SVG is written in the encoding ${enc[1].slice(0, 30)}: save it as UTF-8`;
      continue;
    }
    if (text.startsWith('<!', k)) { const s = take('>'); if (s === null || seenRoot || !W3C_SVG_DOCTYPE.test(s)) return no('a doctype other than the SVG one'); continue; }
    // a tag: its name, then attributes name="value" (or 'value'), then > or />
    const tag = /^<(\/?)([A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?)/.exec(text.slice(k, k + 200)); if (!tag) return no('a « < » that opens no tag');
    let j = k + tag[0].length; const attrs = [];
    for (;;) {
      const ws = /^\s*/.exec(text.slice(j, j + 1000))[0]; j += ws.length;
      if (text[j] === '>' || text.startsWith('/>', j)) break;
      const a = /^([A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?)\s*=\s*(["'])/.exec(text.slice(j, j + 300));
      if (!a || !ws) return no(`a malformed attribute in <${tag[2]}>`);
      const end = text.indexOf(a[2], j + a[0].length); if (end < 0) return no(`an attribute never closed in <${tag[2]}>`);
      attrs.push([a[1], text.slice(j + a[0].length, end)]); j = end + 1;
    }
    const selfClosing = text.startsWith('/>', j); k = j + (selfClosing ? 2 : 1);
    const [, closing, name] = tag;
    if (closing) { if (attrs.length || selfClosing || stack.pop() !== name) return no(`</${name}> closing nothing open`); if (name.replace(/^.*:/, '') === 'style') { if (!inertSheet(sheet)) return no('a style sheet with more than drawing styles'); sheet = null; } continue; }
    if (!stack.length && seenRoot) return no('a second root element');
    for (const [n, v] of attrs) {
      if (n === 'xmlns' || n.startsWith('xmlns:')) {
        const uri = xmlValue(v); if (uri === null) return no('a namespace with an entity');
        if (n === 'xmlns' && uri !== SVG_NS) return no(`the namespace ${uri}`);
        if (n !== 'xmlns') { const p = n.slice(6); if (prefixes.has(p) && prefixes.get(p) !== uri) return no(`the prefix ${p} given two namespaces`); prefixes.set(p, uri); }
      }
    }
    const ns = (qname) => { const p = qname.includes(':') ? qname.split(':')[0] : null; return p === null ? SVG_NS : prefixes.get(p) ?? null; };
    const elNs = ns(name); const local = name.replace(/^.*:/, '');
    if (elNs === null) return no(`<${name}> of no namespace`);
    if (elNs === SVG_NS) { if (!SVG_ELEMENTS.has(local)) return no(`<${name}>`); } else if (!EDITOR_NS.has(elNs)) return no(`<${name}>`);
    if (!stack.length && (elNs !== SVG_NS || local !== 'svg')) return 'this is not an SVG image';
    for (const [n, raw] of attrs) {
      if (n === 'xmlns' || n.startsWith('xmlns:')) continue;
      const v = xmlValue(raw); if (v === null) return no(`an entity in ${n}`);
      const aNs = n.includes(':') ? ns(n) : null; const aLocal = n.replace(/^.*:/, '');
      if (aNs === undefined || (n.includes(':') && aNs === null)) return no(`${n} of no namespace`);
      if (aNs && aNs !== SVG_NS && aNs !== 'xml' && !EDITOR_NS.has(aNs)) return no(`the attribute ${n}`);
      if (elNs !== SVG_NS || (aNs && aNs !== SVG_NS && aNs !== 'xml' && aNs !== 'http://www.w3.org/1999/xlink')) { if (/^on/i.test(aLocal) || /href$/i.test(aLocal) && !/^\s*#/.test(v)) return no(`${n}=\"${v.slice(0, 30)}\"`); continue; }
      if (!namedAttribute(aNs === 'http://www.w3.org/1999/xlink' ? `xlink:${aLocal}` : aNs === 'xml' ? `xml:${aLocal}` : aLocal)) return no(`${n}="${v.slice(0, 30)}"`);
      if (/href$/i.test(aLocal) ? !(/^#[\w.:-]*$/.test(v.trim()) || local === 'image' && /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]*$/.test(v)) : aLocal === 'style' ? !inertDeclarations(v) : !FREE_TEXT(aLocal) && !inertValue(v)) return no(`${n}="${v.slice(0, 30)}"`);
    }
    seenRoot = true;
    if (local === 'style' && elNs === SVG_NS) { if (selfClosing) continue; sheet = ''; }
    if (!selfClosing) stack.push(name);
  }
  return !seenRoot ? 'this is not an SVG image' : stack.length ? no(`<${stack.at(-1)}> never closed`) : '';
}

// ── HTML in a text (a paragraph, a list item, a cell…) written by the AI ───────────────────────────────────────────
// Emphasis only, without attributes. Anything else is not HTML Folio writes: « <nom> » is written \<nom> as text.
const INLINE_TAGS = words('b strong i em u s del ins sub sup br mark small kbd code q');
/** Whether a tag (its name, and what follows the name up to « > ») is one of the listed ones, bare. */
export const inlineTag = (name, rest) => INLINE_TAGS.has(name.toLowerCase()) && /^\s*\/?\s*$/.test(rest);

/** Character references as a reader decodes them in a link (« /&#47;host » is « //host », « jav&#x61;script: » is
    javascript:): numeric ones (with or without « ; », as a browser reads them), and the named ones that make a link's
    punctuation or a space. A link is checked both as written and decoded. */
export const decodeRefs = (text) => String(text).replace(/&#(x[0-9a-f]+|\d+);?/gi, (_, n) => { const c = n[0].toLowerCase() === 'x' ? parseInt(n.slice(1), 16) : parseInt(n, 10); return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : ''; })
  .replace(/&(colon|tab|newline|lpar|rpar|sol|bsol|period|num|quest|excl|percnt|commat|lowbar|hyphen|dash);/gi, (_, n) => ({ colon: ':', tab: '\t', newline: '\n', lpar: '(', rpar: ')', sol: '/', bsol: '\\', period: '.', num: '#', quest: '?', excl: '!', percnt: '%', commat: '@', lowbar: '_', hyphen: '-', dash: '-' })[n.toLowerCase()]);

// ── Links ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// The forms a link may take, listed; a link is read as a reader reads it (its character references decoded) and must
// take one of the forms it is allowed, written and decoded alike. Never a space, a backslash (« /\host » is another
// site to a browser), a brace (code to LaTeX), a quote or a control character.
const LINK_FORMS = {
  web: /^https?:\/\/[^/]/i, mail: /^mailto:./i, tel: /^tel:./i, anchor: /^#/, site: /^\/(?!\/)/,
  relative: /^(?![a-z][a-z0-9+.-]*:)(?![/#])./i, // a file beside the document (an image): no scheme, not « //host »
};
const NEVER_IN_LINK = /[\s\\<>"`{}\u0000-\u001f\u007f]/;
/** The link, trimmed, when it takes one of the given forms (web, mail, tel, anchor, site, relative); '' otherwise. */
export function allowedLink(value, forms, { parens = true, max = 2000 } = {}) {
  const link = String(value ?? '').trim();
  if (!link || link.length > max) return '';
  const ok = (l) => !NEVER_IN_LINK.test(l) && (parens || !/[()]/.test(l)) && forms.some((f) => LINK_FORMS[f].test(l));
  return ok(link) && ok(decodeRefs(link)) ? link : '';
}
