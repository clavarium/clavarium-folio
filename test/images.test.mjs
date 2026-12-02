// Images: add_image, the images listing, the SVG and data checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { verbs } from '../server/folio.mjs';
import { parse } from '../server/markdown.mjs';
import { DATA, NS, PNG, block, dataUri, folder, imageSetup, imagesOf, latin1Uri, outlineOf, outside, printAt, printIn, printOf, same, svg, tempDir } from './helpers.mjs';

test('images-dir-symlink-escape: images/ linked out of the folder is refused', () => {
  const { dir, v } = folder(); const out = outside();
  symlinkSync(out, join(dir, 'images'));
  assert.throws(() => v.addImage('doc.md', 'start', undefined, DATA), /outside the folder/);
  assert.equal(readdirSync(out).length, 0);
});

test('images-dir-symlink-escape: a dangling link in images/ is never written through', () => {
  const { dir, v } = folder(); const out = outside();
  mkdirSync(join(dir, 'images')); symlinkSync(join(out, 'new.png'), join(dir, 'images', 'image.png'));
  assert.match(v.addImage('doc.md', 'start', undefined, DATA), /images\/image-2\.png inserted/);
  assert.equal(readdirSync(out).length, 0);
  assert.ok(existsSync(join(dir, 'images', 'image-2.png')));
});

test('add-image-before-print-and-md-symlink: a stale print leaves no image behind', () => {
  const { dir, v } = folder();
  assert.throws(() => v.addImage('doc.md', 'projet/1', 'zzz', DATA), /changed since it was read/);
  assert.equal(existsSync(join(dir, 'images')) ? readdirSync(join(dir, 'images')).length : 0, 0);
});

test('size-caps-write-and-bytes: the cap is in bytes, checked before reading', () => {
  const { dir, v } = folder();
  writeFileSync(join(dir, 'big.md'), 'é'.repeat(2.2 * 1024 * 1024)); // fewer than 4 M characters, more than 4 MB
  assert.throws(() => v.outline('big.md'), /too big/);
  assert.throws(() => v.addImage('doc.md', 'start', undefined, `data:image/png;base64,${'A'.repeat(15 * 1024 * 1024)}`), /too big/);
});

test('insert-returns-wrong-address-when-text-splits: after each write, the address and print returned match the outline', () => {
  const { v } = folder('## Projet\n\nLe site.\n\n## Calendrier\nJanvier.\n');
  const check = (answer) => {
    const said = [...answer.matchAll(/(\S+) \(print (\w+)\)/g)].map((m) => `${m[1]} ${m[2]}`);
    assert.ok(said.length);
    for (const one of said) assert.ok(outlineOf(v).includes(one), `${one} not in\n${v.outline('doc.md')}`);
  };
  check(v.insert('doc.md', 'projet/1', printOf(v, 'projet/1'), [{ type: 'header', data: { text: 'Calendrier', level: 2 } }, { type: 'paragraph', data: { text: 'Oui.' } }]));
  check(v.replace('doc.md', 'calendrier-2', printOf(v, 'calendrier-2'), { type: 'paragraph', data: { text: 'Plus un titre.' } }));
  check(v.move('doc.md', 'calendrier/1', printOf(v, 'calendrier/1'), 'start'));
  check(v.addImage('doc.md', 'debut/1', printOf(v, 'debut/1'), DATA));
});

test('add-image-fifo-or-dir-source: a pipe or a folder is refused, never read', () => {
  const { dir, path } = folder(); const before = readFileSync(path, 'utf8');
  execFileSync('mkfifo', [join(dir, 'pipe.png')]);
  mkdirSync(join(dir, 'dir.png'));
  // in a child process with a time limit: a read of the pipe would block for good
  const script = `import { verbs } from ${JSON.stringify(new URL('../server/folio.mjs', import.meta.url).href)};
    const v = verbs(${JSON.stringify(dir)}); const out = [];
    for (const s of ['pipe.png', 'dir.png']) { try { v.addImage('doc.md', 'start', undefined, s); out.push('done'); } catch (e) { out.push(e.message); } }
    console.log(JSON.stringify(out));`;
  const out = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 5000 }));
  assert.deepEqual(out, ['pipe.png is not a plain file', 'dir.png is not a plain file']);
  assert.equal(readFileSync(path, 'utf8'), before);
  assert.ok(!existsSync(join(dir, 'images')) || readdirSync(join(dir, 'images')).length === 0);
});

test('images-listing-escape-and-crash: images/ leading outside the folder is said so, never listed', () => {
  const { dir, v } = folder('![a](images/x.png)\n');
  const out = outside(); writeFileSync(join(out, 'secret-salaries.png'), PNG);
  symlinkSync(out, join(dir, 'images'));
  const r = JSON.parse(v.images('doc.md'));
  assert.deepEqual(r.unused_in_images_folder, []);
  assert.match(r.images_folder, /leads outside the folder/);
  assert.ok(!JSON.stringify(r).includes('secret-salaries'));
  assert.equal(r.images[0].state, 'outside the folder'); // reached through the link: outside, never ok
});

test('images-listing-escape-and-crash: a dangling link in images/ is listed, never a raw error', () => {
  const { dir, v } = folder('![a](images/x.png)\n');
  mkdirSync(join(dir, 'images')); symlinkSync(join(dir, 'nowhere.png'), join(dir, 'images', 'x.png'));
  symlinkSync(join(dir, 'nowhere2.png'), join(dir, 'images', 'y.png'));
  const r = JSON.parse(v.images('doc.md'));
  assert.deepEqual(r.images.map((i) => i.state.split(':')[0]), ['missing']);
  assert.deepEqual(r.unused_in_images_folder, ['images/y.png']);
});

test('images-listing-escape-and-crash: a path leaving the folder is « outside », whether the file exists or not', () => {
  const { v } = folder('![a](/etc/hostname)\n\n![b](/no/such/file.png)\n\n![c](../../etc/x.png)\n\n![d](../../no-such.png)\n');
  const r = JSON.parse(v.images('doc.md'));
  assert.deepEqual(r.images.map((i) => i.state), ['outside the folder', 'outside the folder', 'outside the folder', 'outside the folder']);
});

test('svg-script-and-type-mismatch: an SVG with a script, or bytes of another type, is refused', () => {
  const { dir, v, path } = folder(); const before = readFileSync(path, 'utf8');
  for (const bad of ['<svg><script>alert(1)</script></svg>', '<svg onload="alert(1)"></svg>', '<svg><foreignObject><p>x</p></foreignObject></svg>',
    '<svg><a href="javascript:alert(1)"><text>x</text></a></svg>', '<svg><image xlink:href="https://ex.com/t.png"/></svg>']) {
    assert.throws(() => v.addImage('doc.md', 'start', undefined, svg(bad)), /SVG holds/, bad);
  }
  assert.throws(() => v.addImage('doc.md', 'start', undefined, svg('<svg></svg>', 'png')), /not a PNG image/);
  assert.throws(() => v.addImage('doc.md', 'start', undefined, `data:image/jpeg;base64,${PNG.toString('base64')}`), /not a JPG image/);
  writeFileSync(join(dir, 'fake.gif'), '<svg><script>alert(1)</script></svg>');
  assert.throws(() => v.addImage('doc.md', 'start', undefined, 'fake.gif'), /not a GIF image/);
  assert.equal(readFileSync(path, 'utf8'), before);
  // an SVG of shapes, with links to itself only, and a real PNG, are taken
  assert.match(v.addImage('doc.md', 'start', undefined, svg('<svg xmlns="http://www.w3.org/2000/svg"><defs><g id="a"/></defs><use href="#a"/></svg>')), /images\/image\.svg inserted/);
  assert.match(v.addImage('doc.md', 'start', undefined, `data:image/png;base64,${PNG.toString('base64')}`), /images\/image\.png inserted/);
});

test('add-image-data-url-forms-contradictory-refusal: data: forms other than « ;base64 » right after the type', () => {
  const dir = tempDir('folio-gaps11-'); writeFileSync(join(dir, 'a.md'), '# T\n\npara\n');
  const v = verbs(dir);
  // the common SVG form: not base64, percent-encoded or plain
  assert.match(v.addImage('a.md', 'start', undefined, 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg"/>'), /images\/image\.svg inserted/);
  assert.equal(readFileSync(join(dir, 'images', 'image.svg'), 'utf8'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  assert.match(v.addImage('a.md', 'start', undefined, 'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%221%22%2F%3E'), /inserted/);
  assert.match(readFileSync(join(dir, 'images', 'image-2.svg'), 'utf8'), /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="1"\/>$/);
  // a parameter before ;base64
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  assert.match(v.addImage('a.md', 'start', undefined, `data:image/png;charset=binary;base64,${png}`), /images\/image\.png inserted/);
  assert.deepEqual(readFileSync(join(dir, 'images', 'image.png')), Buffer.from(png, 'base64'));
  // a refusal names what is wrong, never asks for « a data: address » again
  for (const [source, why] of [['data:image/png;base64,iVBOR!!', /says base64 but holds other characters/], ['data:text/plain;base64,aGk=', /this one is text\/plain, not an image/], ['data:image/png;base64', /no comma/], ['data:image/png;base64,', /holds no bytes/]]) {
    assert.throws(() => v.addImage('a.md', 'start', undefined, source), why);
  }
  assert.throws(() => v.addImage('a.md', 'start', undefined, 'data:image/png;base64,iVBOR!!'), /a data: address is data:image\/<png\|jpeg\|gif\|webp\|svg\+xml>;base64,<bytes>/);
  // a web address is still refused
  assert.throws(() => v.addImage('a.md', 'start', undefined, 'https://example.org/x.png'), /a web address is not read; save a web image in the folder first/);
});

test('svg-animate-set-entity-javascript: an animation that sets a link, or javascript: split by a character reference, is refused', () => {
  const { dir, v, path } = folder('Texte.\n'); const before = readFileSync(path);
  for (const svg of [
    '<svg xmlns="http://www.w3.org/2000/svg"><a><animate attributeName="href" values="jav&#x61;script:alert(1)"/><text y="20">click</text></a></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><a><set attributeName="href" to="&#106;avascript:alert(1)"/><text y="20">click</text></a></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><a><animate attributeName="xlink:href" values="#a;#b"/><text>x</text></a></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><a xlink:title="java&#9;script&#58;alert(1)"><text>x</text></a></svg>',
  ]) {
    assert.throws(() => v.addImage('doc.md', 'start', undefined, dataUri('svg+xml', svg)), /script, an event, foreign content or an outside link/, svg);
  }
  assert.deepEqual(imagesOf(dir), []); assert.deepEqual(readFileSync(path), before);
  // a plain SVG, an inner link and a fill by a gradient of its own, is still taken
  assert.match(v.addImage('doc.md', 'start', undefined, dataUri('svg+xml', '<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g"/></defs><a href="#g"><rect width="1" height="1" fill="url(#g)"/></a></svg>')), /^Image images\/image\.svg inserted/);
});

test('svg-css-external-url: CSS that loads an outside resource (@import, url()) is refused', () => {
  const { dir, v } = folder('Texte.\n');
  for (const svg of [
    '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(https://evil.example/x.css);</style><rect width="1" height="1"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1" style="fill:url(https://evil.example/p.svg#a)"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><style>rect { fill: url( "//evil.example/p.svg#a") }</style><rect width="1" height="1"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><style>rect { fill: \\75 rl(https://evil.example/p.svg) }</style><rect width="1" height="1"/></svg>',
  ]) {
    assert.throws(() => v.addImage('doc.md', 'start', undefined, dataUri('svg+xml', svg)), /outside link/, svg);
  }
  assert.deepEqual(imagesOf(dir), []);
});

test('hardlink-reads-outside-file: a document or an image source with another name (a hard link) is refused', () => {
  const { dir, v } = folder('Texte.\n');
  const out = tempDir('folio-gaps2-out-'); writeFileSync(join(out, 'secret.md'), 'Secret of the owner.\n'); writeFileSync(join(out, 'secret.png'), PNG);
  linkSync(join(out, 'secret.md'), join(dir, 'h.md')); linkSync(join(out, 'secret.png'), join(dir, 'h.png'));
  for (const read of [() => v.outline('h.md'), () => v.read('h.md', 'debut/1'), () => v.search('h.md', 'Secret')]) assert.throws(read, /hard link/);
  assert.throws(() => v.insert('h.md', 'start', undefined, [{ type: 'paragraph', data: { text: 'x' } }]), /hard link/);
  assert.equal(readFileSync(join(out, 'secret.md'), 'utf8'), 'Secret of the owner.\n');
  assert.throws(() => v.addImage('doc.md', 'start', undefined, 'h.png'), /hard link/);
  assert.deepEqual(imagesOf(dir), []);
});

test('add-image-silent-shift-and-reprint: add_image says which addresses moved and which prints changed', () => {
  const { v } = folder('## T\n\nOui.\n\nB\n\nOui.\n\nC\n');
  const answer = v.addImage('doc.md', 't/1', printOf(v, 't/1'), dataUri('png', PNG));
  assert.match(answer, /^Image images\/image\.png inserted: t\/2 \(print \w+\)\./);
  assert.match(answer, /t\/2 → t\/3, t\/3 → t\/4, t\/4 → t\/5/);
  // the twin « Oui. » at t/1 got a new print: it is given, and a write with it is taken
  const now = printOf(v, 't/1');
  assert.ok(answer.includes(`t/1 print ${now}`), answer);
  assert.match(v.replace('doc.md', 't/1', now, { type: 'paragraph', data: { text: 'Oui !' } }), /^Replaced/);
});

test('non-utf8-file-corrupted-on-write: Latin-1 and UTF-16 files are refused by every tool; a UTF-8 mark is kept', () => {
  const { v, path } = folder('');
  const latin1 = Buffer.from('## Caf\xe9\n\nUn \xe9t\xe9 chaud.\n\nFin.\n', 'latin1'); writeFileSync(path, latin1);
  for (const use of [() => v.outline('doc.md'), () => v.search('doc.md', 'chaud'), () => v.notes('doc.md'), () => v.images('doc.md'),
    () => v.insert('doc.md', 'caf/2', 'x', [{ type: 'paragraph', data: { text: 'Plus.' } }])]) assert.throws(use, /not UTF-8/);
  assert.deepEqual(readFileSync(path), latin1);
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('## T\n\nx\n', 'utf16le')]); writeFileSync(path, utf16);
  assert.throws(() => v.insert('doc.md', 'start', undefined, [{ type: 'paragraph', data: { text: 'y' } }]), /not UTF-8/);
  assert.deepEqual(readFileSync(path), utf16);
  // UTF-8 with its byte order mark: read, and the mark stays where it was
  writeFileSync(path, '﻿## T\n\nÉté.\n');
  v.insert('doc.md', 't/1', printOf(v, 't/1'), [{ type: 'paragraph', data: { text: 'Plus.' } }]);
  assert.deepEqual(readFileSync(path).subarray(0, 3), Buffer.from([0xef, 0xbb, 0xbf]));
  assert.match(readFileSync(path, 'utf8'), /Été\.\n\nPlus\.\n$/);
});

test('add-image-orphan-file-on-refused-block: a refused block or save leaves images/ as it was', () => {
  const { dir, v, path } = folder('Texte.\n'); const before = readFileSync(path, 'utf8');
  assert.throws(() => v.addImage('doc.md', 'start', undefined, dataUri('png', PNG), 'a'.repeat(20000)), /an alt text of 20000 characters, 300 at most/);
  assert.equal(existsSync(join(dir, 'images')), false); assert.equal(readFileSync(path, 'utf8'), before);
  mkdirSync(join(dir, 'images')); writeFileSync(join(dir, 'images', 'other.png'), Buffer.concat([PNG, Buffer.from([0])]));
  assert.throws(() => v.addImage('doc.md', 'start', undefined, dataUri('png', PNG), 'a'.repeat(20000)), /alt text/);
  assert.deepEqual(imagesOf(dir), ['other.png']);
  // a document that the image block would push over 4 MB: the save is refused, the new file goes
  const big = folder(`${'x'.repeat(4 * 1024 * 1024 - 20)}\n`);
  assert.throws(() => big.v.addImage('doc.md', 'start', undefined, dataUri('png', PNG)), /too big for Folio/);
  assert.deepEqual(imagesOf(big.dir), []);
});

test('svg-namespace-prefixed-script-accepted: a script under a namespace prefix, or <svg only in a comment, is refused', () => {
  const { dir, v, path } = folder('Texte.\n'); const before = readFileSync(path, 'utf8');
  const svgs = [
    '<svg xmlns="http://www.w3.org/2000/svg"><h:script xmlns:h="http://www.w3.org/1999/xhtml">alert(1)</h:script></svg>',
    '<!-- <svg > --><x:svg xmlns:x="http://www.w3.org/2000/svg"><x:script>alert(1)</x:script></x:svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><h:iframe xmlns:h="http://www.w3.org/1999/xhtml"/></svg>',
  ];
  for (const svg of svgs) assert.throws(() => v.addImage('doc.md', 'debut/1', printOf(v, 'debut/1'), dataUri('svg+xml', svg)), /SVG/, svg);
  assert.equal(readFileSync(path, 'utf8'), before);
  assert.ok(!existsSync(join(dir, 'images')) || readdirSync(join(dir, 'images')).length === 0);
  // a plain SVG with an XML declaration, a comment and Inkscape metadata is still taken
  const plain = '<?xml version="1.0"?>\n<!-- made by hand -->\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"><inkscape:grid/><rect width="1" height="1"/></svg>';
  assert.match(v.addImage('doc.md', 'debut/1', printOf(v, 'debut/1'), dataUri('svg+xml', plain)), /^Image images\/image\.svg inserted/);
});

test('write-after-unclosed-raw-swallowed: a write a fence or comment left open would take in is refused, nothing written', () => {
  for (const text of ['Intro\n\n```\ncode\n', 'Intro\n\n<!-- draft\nstuff\n']) {
    const { dir, v, path } = folder(text);
    const p = printOf(v, 'debut/2');
    assert.throws(() => v.insert('doc.md', 'debut/2', p, [{ type: 'paragraph', data: { text: 'after' } }]), /would not read back as written: .*nothing was written/);
    assert.throws(() => v.insert('doc.md', 'debut/2', p, [{ type: 'header', data: { text: 'New', level: 2 } }]), /would not read back/);
    assert.throws(() => v.addImage('doc.md', 'debut/2', p, dataUri('png', PNG), 'dot'), /would not read back/);
    assert.equal(readFileSync(path, 'utf8'), text);
    assert.ok(!existsSync(join(dir, 'images')), 'no image file left behind');
  }
  const text = '## T\n\nKeep me\n\n<pre>\nunclosed\n';
  const { v, path } = folder(text);
  assert.throws(() => v.move('doc.md', 't/1', printOf(v, 't/1'), 't/2', printOf(v, 't/2')), /would not read back/);
  assert.equal(readFileSync(path, 'utf8'), text);
  // an answer never names an address « undefined »; a write before the open block still works
  const ok = v.insert('doc.md', 't', printOf(v, 't'), [{ type: 'paragraph', data: { text: 'avant' } }]);
  assert.ok(!/undefined/.test(ok), ok);
  assert.match(ok, /^Inserted: t\/1/);
});

test('svg-style-unclosed-quadratic-dos: a big SVG of unclosed <style> is checked in linear time and refused', () => {
  const { v, dir } = folder('Texte.\n');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg">${'<style'.repeat(500000)}</svg>`; // 3 MB
  const t = Date.now();
  assert.throws(() => v.addImage('doc.md', 'start', null, dataUri('svg+xml', svg)), /never closed|script, an event/);
  assert.ok(Date.now() - t < 2000, `${Date.now() - t} ms`);
  assert.ok(!existsSync(join(dir, 'images')));
  // a closed style, a self-closed one, are fine
  v.addImage('doc.md', 'start', null, dataUri('svg+xml', '<svg xmlns="http://www.w3.org/2000/svg"><style/><style type="text/css">rect{fill:red}</style><rect width="1" height="1"/></svg>'));
  assert.deepEqual(readdirSync(join(dir, 'images')), ['image.svg']);
});

test('svg-css-image-set-and-prefixed-style: image-set() and a CSS escape in a prefixed <style> are refused', () => {
  const { v, dir } = folder('Texte.\n');
  const bad = [
    '<svg xmlns="http://www.w3.org/2000/svg"><style>rect{background-image:image-set("https://evil.example/t.png" 1x)}</style><rect width="1" height="1"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><style>rect{background-image:-webkit-image-set(\'https://evil.example/t.png\' 1x)}</style></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect style="mask:image-set(\'https://evil.example/m.png\' 1x)" width="1" height="1"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:s="http://www.w3.org/2000/svg"><s:style>rect{fill:\\75 rl(https://evil.example/p.svg)}</s:style><rect width="1" height="1"/></svg>',
  ];
  for (const svg of bad) assert.throws(() => v.addImage('doc.md', 'start', null, dataUri('svg+xml', svg)), /outside link/, svg);
  assert.ok(!existsSync(join(dir, 'images')));
});

test('svg-animate-prefixed-href: an animation of a link under any prefix is refused', () => {
  const { v, dir } = folder('Texte.\n');
  for (const svg of [
    '<svg xmlns="http://www.w3.org/2000/svg"><a href="#x"><animate attributeName="x:href" xmlns:x="http://www.w3.org/1999/xlink" values="https://evil.example/"/></a></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><a href="#x"><set attributeName="lnk:href" xmlns:lnk="http://www.w3.org/1999/xlink" to="https://evil.example/"/></a></svg>',
  ]) assert.throws(() => v.addImage('doc.md', 'start', null, dataUri('svg+xml', svg)), /outside link/, svg);
  assert.ok(!existsSync(join(dir, 'images')));
});

test('svg-xhtml-namespace-and-xslt-accepted: HTML, XSLT, style sheet instructions and outside DTDs are refused', () => {
  const { v } = folder('Texte.\n');
  const NS = 'xmlns="http://www.w3.org/2000/svg"';
  const bad = [
    `<svg ${NS}><a xmlns="http://www.w3.org/1999/xhtml"><img src="http://evil.example/t.png"/></a></svg>`,
    `<svg ${NS}><h:form xmlns:h="http://www.w3.org/1999/xhtml" action="http://evil.example"/></svg>`,
    `<svg ${NS}><video poster="http://evil.example/p.png"/></svg>`,
    `<svg ${NS}><img\nsrcset="http://evil.example/a.png 1x"/></svg>`,
    `<?xml-stylesheet type="text/xsl" href="#s"?><svg ${NS}><xsl:stylesheet id="s" version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="/"><xsl:element name="{concat('scr','ipt')}">alert(1)</xsl:element></xsl:template></xsl:stylesheet></svg>`,
    `<?xml-stylesheet type="text/css" href="#c"?><svg ${NS}/>`,
    `<!DOCTYPE svg SYSTEM "http://evil.example/x.dtd"><svg ${NS}/>`,
    `<!DOCTYPE svg PUBLIC "-//EVIL//DTD//EN" "http://evil.example/x.dtd"><svg ${NS}/>`,
  ];
  for (const svg of bad) assert.throws(() => v.addImage('doc.md', 'start', null, dataUri('svg+xml', svg)), /script, an event/, svg);
  // the doctype the W3C published for SVG 1.1 (many editors write it) and a link to the SVG itself stay fine
  v.addImage('doc.md', 'start', null, dataUri('svg+xml', `<?xml version="1.0"?>\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n<svg ${NS}><use href="#r"/><rect id="r" width="1" height="1"/></svg>`));
});

test('svg-style-split-by-xml-comment-cdata-pi: a style sheet split by a comment, CDATA or an instruction is read joined', () => {
  const { v } = folder('Texte.\n');
  const bad = [
    `<svg ${NS}><style>@im<!---->port "https://evil.example/x.css";</style></svg>`,
    `<svg ${NS}><style>rect{fill:u<!---->rl(https://evil.example/a.svg#p)}</style></svg>`,
    `<svg ${NS}><style><![CDATA[rect{fill:ur]]><![CDATA[l(https://evil.example/a.svg#p)}]]></style></svg>`,
    `<svg ${NS}><style>rect{fill:u<?x?>rl(https://evil.example/a.svg#p)}</style></svg>`,
    `<svg ${NS}><style>rect{fill:red}<!-- never closed</style></svg>`,
  ];
  for (const svg of bad) assert.throws(() => v.addImage('doc.md', 'start', null, latin1Uri('svg+xml', svg)), /script, an event|outside link|never closed/, svg);
  // a style sheet in one CDATA section (as drawing programs write it) stays fine
  v.addImage('doc.md', 'start', null, latin1Uri('svg+xml', `<svg ${NS}><style><![CDATA[ rect { fill: red } ]]></style><rect width="1" height="1"/></svg>`));
});

test('svg-declared-encoding-hides-script: an SVG in another encoding, or holding control bytes, is refused', () => {
  const { v } = folder('Texte.\n');
  const bad = [
    `<?xml version="1.0" encoding="ISO-2022-JP"?><svg ${NS}><scr\x1b(Bipt>alert(1)</scr\x1b(Bipt></svg>`,
    `<?xml version="1.0" encoding="UTF-16"?><svg ${NS}/>`,
    `<?xml version='1.0' encoding='utf-7'?><svg ${NS}/>`,
    `<svg ${NS}><rect o\x1b(Bnload="alert(1)"/></svg>`,
  ];
  for (const svg of bad) assert.throws(() => v.addImage('doc.md', 'start', null, latin1Uri('svg+xml', svg)), /encoding|control/, JSON.stringify(svg));
  // UTF-8 declared, and the common single-byte Latin ones, stay fine
  v.addImage('doc.md', 'start', null, latin1Uri('svg+xml', `<?xml version="1.0" encoding="UTF-8"?>\n<svg ${NS}><rect width="1" height="1"/></svg>`));
  v.addImage('doc.md', 'start', null, latin1Uri('svg+xml', `<?xml version="1.0" encoding="iso-8859-1"?>\n<svg ${NS}><rect width="2" height="1"/></svg>`));
});

test('insert-image-block-bypasses-add-image-checks: an image block of the tools stays in the folder and passes add_image\'s checks', () => {
  const { dir, v } = folder('Texte.\n', 'doc.md');
  mkdirSync(join(dir, 'images'));
  writeFileSync(join(dir, 'images', 'evil.svg'), `<svg ${NS}><script>alert(1)</script></svg>`);
  writeFileSync(join(dir, 'images', 'fake.png'), 'not a png');
  writeFileSync(join(dir, 'images', 'ok.svg'), `<svg ${NS}><rect width="1" height="1"/></svg>`);
  for (const chemin of ['../../../etc/passwd.png', '%2e%2e/x.png', 'images/evil.svg', 'images/fake.png', 'images/missing.png', 'images/&#46;&#46;/x.png']) {
    assert.throws(() => v.insert('doc.md', 'start', null, [{ type: 'image', data: { chemin } }]), /outside the folder|add_image|not valid|script, an event|bytes are not/, chemin);
    const p = printAt(dir, 'doc.md', 'debut/1');
    assert.throws(() => v.replace('doc.md', 'debut/1', p, { type: 'image', data: { chemin } }), /outside the folder|add_image|not valid|script, an event|bytes are not/, chemin);
  }
  assert.doesNotMatch(readFileSync(join(dir, 'doc.md'), 'utf8'), /!\[/);
  assert.match(v.insert('doc.md', 'start', null, [{ type: 'image', data: { chemin: 'images/ok.svg', alt: 'carré' } }]), /^Inserted/);
  // a web image is a link, not a file of the folder: the images tool says so
  assert.match(v.insert('doc.md', 'start', null, [{ type: 'image', data: { chemin: 'https://a.fr/x.png' } }]), /^Inserted/);
});

test('add an image from a file of the folder: copied into images/ beside the document, block inserted', () => {
  const { root, v } = imageSetup();
  const out = v.addImage('docs/a.md', 'le-local/1', printIn(v, 'docs/a.md', 'le-local/1'), 'Photo du Local.PNG', 'La salle', 'Notre local');
  assert.match(out, /images\/photo-du-local\.png inserted/);
  assert.ok(existsSync(join(root, 'docs', 'images', 'photo-du-local.png')));
  assert.equal(readFileSync(join(root, 'docs', 'a.md'), 'utf8'), '## Le local\n\nNotre local.\n\n![La salle](images/photo-du-local.png "Notre local")\n');
  // the same image again, even under another name: linked to the file already there, never copied twice
  writeFileSync(join(root, 'copie.png'), PNG);
  assert.match(v.addImage('docs/a.md', 'start', undefined, 'copie.png'), /images\/photo-du-local\.png inserted/);
  assert.deepEqual(readdirSync(join(root, 'docs', 'images')), ['photo-du-local.png']);
  // another image with the same name: a second file, never overwritten
  mkdirSync(join(root, 'x')); writeFileSync(join(root, 'x', 'Photo du Local.png'), Buffer.concat([PNG, Buffer.from([1])]));
  v.addImage('docs/a.md', 'start', undefined, 'x/Photo du Local.png');
  assert.ok(existsSync(join(root, 'docs', 'images', 'photo-du-local-2.png')));
});

test('add an image from a data: address; refusals', () => {
  const { v } = imageSetup();
  assert.match(v.addImage('docs/a.md', 'start', undefined, `data:image/png;base64,${PNG.toString('base64')}`), /images\/image\.png inserted/);
  assert.throws(() => v.addImage('docs/a.md', 'start', undefined, 'https://exemple.org/x.png'), /save a web image/);
  assert.throws(() => v.addImage('docs/a.md', 'start', undefined, '../../etc/passwd'), /no file|outside/);
  assert.throws(() => v.addImage('docs/a.md', 'start', undefined, 'docs/a.md'), /png, jpg/);
});

test('images: state of each file, and unused files', () => {
  const { root, v } = imageSetup();
  v.addImage('docs/a.md', 'start', undefined, 'Photo du Local.PNG');
  writeFileSync(join(root, 'docs', 'images', 'vieux.png'), PNG);
  writeFileSync(join(root, 'docs', 'a.md'), readFileSync(join(root, 'docs', 'a.md'), 'utf8') + '\n![x](images/perdu.png)\n\n![y](https://exemple.org/y.png)\n');
  const r = JSON.parse(v.images('docs/a.md'));
  assert.deepEqual(r.images.map((i) => i.state.split(':')[0]), ['ok', 'missing', 'outside']);
  assert.deepEqual(r.unused_in_images_folder, ['images/vieux.png']);
  assert.match(r.mind, /never delete/);
});
