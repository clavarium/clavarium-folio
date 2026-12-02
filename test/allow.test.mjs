// The lists of what is allowed (allow.mjs): what is listed passes, anything else does not, however it is written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeMath } from '../server/allow.mjs';

test('math: the usual formulas pass', () => {
  for (const f of ['x^2', '\\int_0^1 x^2\\,dx = \\frac{1}{3}', '\\sum_{i=1}^{n} \\alpha_i \\leq \\sqrt{n}', '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}',
    '\\left( \\mathbb{R}^n \\right) \\to \\mathcal{C}', 'f(x) = \\begin{cases} 1 & x > 0 \\\\ 0 & \\text{sinon} \\end{cases}', '\\{ x \\mid x \\in \\mathbb{N} \\}', '50\\% \; \\text{été}'])
    assert.ok(safeMath(f), f);
});

test('math: anything not listed is refused, whatever its spelling', () => {
  for (const f of ['\\input{/etc/passwd}', '\\begin{input}{x}', '\\end{document}', '\\csname input\\endcsname', '\\catcode`\\^=7', '^^5cinput',
    '\\pdfobj{}', '\\href{run:x}{y}', '\\makeatletter', '\\def\\x{y}', '\\newcommand{\\x}{y}', 'a % hidden', '\\write18{ls}', '\\immediate', '\\unknownmacro', '\\]', '\\begin{verbatim}'])
    assert.equal(safeMath(f), false, f);
});

import { svgProblem } from '../server/allow.mjs';
const svg = (body, head = '') => Buffer.from(`${head}<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" viewBox="0 0 10 10">${body}</svg>`);

test('svg: drawing as drawing programs write it passes', () => {
  for (const body of ['<rect width="1" height="1" style="fill:#f00;stroke:none;-inkscape-font-specification:Sans"/>',
    '<sodipodi:namedview inkscape:zoom="1.2" inkscape:version="1.0 (4035a4f, 2020)"/><g inkscape:label="Calque 1" inkscape:groupmode="layer"><path d="M0 0L1 1z" transform="rotate(45)"/></g>',
    '<defs><linearGradient id="g"><stop offset="0" stop-color="rgb(1,2,3)"/></linearGradient></defs><use xlink:href="#g"/><circle r="1" fill="url(#g)"/>',
    '<style>.a{fill:#000} #b, .c > rect{stroke-width:2}</style><text class="a" font-family="Arial">été &amp; hiver</text>',
    '<image width="1" height="1" href="data:image/png;base64,iVBORw0KGgo="/>', '<metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></metadata>'])
    assert.equal(svgProblem(svg(body)), '', body);
  assert.equal(svgProblem(svg('<rect width="1" height="1"/>', '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n')), '');
});

test('svg: anything not listed is refused, named', () => {
  const cases = [['<script>alert(1)</script>', '<script>'], ['<x:script xmlns:x="http://www.w3.org/2000/svg"/>', '<x:script>'], ['<rect onload="x()"/>', 'onload'],
    ['<animate attributeName="href" values="javascript:x"/>', '<animate>'], ['<foreignObject><div/></foreignObject>', '<foreignObject>'], ['<a href="https://x.example"><text>x</text></a>', 'href'],
    ['<image href="photo.png"/>', 'href'], ['<rect style="fill:url(https://x.example/a)"/>', 'style'], ['<rect style="mask:image-set(\'https://x.example/m.png\' 1x)"/>', 'style'],
    ['<style>@import url(https://x.example/a.css);</style>', 'style sheet'], ['<style>rect{fill:\\75 rl(https://x.example)}</style>', 'style sheet'],
    ['<h:img xmlns:h="http://www.w3.org/1999/xhtml" src="x"/>', '<h:img>'], ['<rect inkscape:onclick="x()"/>', 'onclick'], ['<rect width="&ent;"/>', 'entity'],
    ['<rect evil:width="1" xmlns:evil="http://evil.example/"/>', 'evil:width'], ['<?xml-stylesheet href="x.xsl"?>', 'instruction']];
  for (const [body, named] of cases) assert.ok(svgProblem(svg(body)).includes(named), `${body} → ${svgProblem(svg(body))}`);
  assert.match(svgProblem(svg('', '<!DOCTYPE svg [<!ENTITY a "b">]>')), /doctype/);
  assert.match(svgProblem(Buffer.from('<html><script/></html>')), /not an SVG|<html>/);
});

import { inlineTag } from '../server/allow.mjs';
test('html: only bare emphasis tags are HTML Folio writes', () => {
  for (const [n, r] of [['b', ''], ['EM', ''], ['br', ' /'], ['sup', '']]) assert.ok(inlineTag(n, r), n);
  for (const [n, r] of [['a', ' href="/p"'], ['img', ' src=x'], ['span', ' style="x"'], ['script', ''], ['b', ' onclick="x"'], ['details', ''], ['nom', '']]) assert.equal(inlineTag(n, r), false, n);
});
