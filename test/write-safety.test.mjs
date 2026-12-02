// Writes: whole or not at all, inside the folder, read-only and linked files, encodings, sizes, owners.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, chownSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { getgid, getgroups } from 'node:process';
import { verbs } from '../server/folio.mjs';
import { parse } from '../server/markdown.mjs';
import { FOLIO, asRoot, block, call, folder, folderA, lone, outside, printAt, printOf, projectFolder, tempDir } from './helpers.mjs';

test('tmp-file-symlink-follow: a planted temporary name is never written through', () => {
  const { dir, v, path } = folder();
  const out = outside();
  symlinkSync(join(out, 'pwn.txt'), `${path}.folio-${process.pid}`);
  symlinkSync(join(out, 'pwn2.txt'), join(dir, `.doc.md.folio-${process.pid}`));
  v.note('doc.md', 'projet/1', printOf(v, 'projet/1'), 'source');
  assert.equal(readdirSync(out).length, 0);
  assert.match(readFileSync(path, 'utf8'), /<!-- note AI : source -->/);
  assert.deepEqual(readdirSync(dir).filter((n) => n.includes('.folio-') && !n.endsWith(String(process.pid))), []); // no temporary file left
});

test('tmp-file-symlink-follow: the file keeps its mode after a write', () => {
  const { v, path } = folder();
  chmodSync(path, 0o600);
  v.replace('doc.md', 'projet/1', printOf(v, 'projet/1'), { type: 'paragraph', data: { text: 'Autre.' } });
  assert.equal(statSync(path).mode & 0o777, 0o600);
});

test('add-image-before-print-and-md-symlink: a .md link to another kind of file, or a FIFO, is refused', () => {
  const { dir, v } = folder();
  writeFileSync(join(dir, 'secret.txt'), 'KEY=1\n');
  symlinkSync(join(dir, 'secret.txt'), join(dir, 'x.md'));
  assert.throws(() => v.outline('x.md'), /another kind of file/);
  execFileSync('mkfifo', [join(dir, 'a.md')]);
  assert.throws(() => v.outline('a.md'), /not a plain file/);
  assert.equal(readFileSync(join(dir, 'secret.txt'), 'utf8'), 'KEY=1\n');
});

test('size-caps-write-and-bytes: a write over 4 MB is refused before saving', () => {
  const { v, path } = folder(); const before = readFileSync(path, 'utf8');
  const blocks = Array.from({ length: 110 }, () => ({ type: 'paragraph', data: { text: 'é'.repeat(20000) } })); // 2.2 M characters, 4.4 MB
  assert.throws(() => v.insert('doc.md', 'projet/1', printOf(v, 'projet/1'), blocks), /too big.*nothing was written/);
  assert.equal(readFileSync(path, 'utf8'), before);
  assert.match(v.outline('doc.md'), /projet/); // the file stays usable
});

test('only Markdown files inside the folder', () => {
  const dir = projectFolder(); const v = verbs(dir);
  const out = tempDir('folio-out-'); writeFileSync(join(out, 'secret.md'), 'x\n');
  mkdirSync(join(dir, 'sub')); symlinkSync(join(out, 'secret.md'), join(dir, 'sub', 'link.md'));
  assert.throws(() => v.outline('../' + out.split('/').pop() + '/secret.md'), /outside/);
  assert.throws(() => v.outline('sub/link.md'), /outside/);
  assert.throws(() => v.outline('doc.txt'), /Markdown/);
});

test('cli-convert-ignores-dir: convert takes IN and OUT in --dir, and keeps them there', () => {
  const d = tempDir('folio-gaps-tools-dir-'); writeFileSync(join(d, 'a.md'), '## Titre\n\nTexte.\n');
  const elsewhere = tempDir('folio-gaps-tools-cwd-');
  const ok = spawnSync(process.execPath, [FOLIO, '--dir', d, 'convert', 'a.md', 'b.json'], { cwd: elsewhere, encoding: 'utf8', timeout: 10000 });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(JSON.parse(readFileSync(join(d, 'b.json'), 'utf8')).blocks[0].type, 'header');
  const out = spawnSync(process.execPath, [FOLIO, '--dir', d, 'convert', 'a.md', join(elsewhere, 'c.json')], { cwd: elsewhere, encoding: 'utf8', timeout: 10000 });
  assert.equal(out.status, 1); assert.match(out.stderr, /outside the folder/);
  const up = spawnSync(process.execPath, [FOLIO, '--dir', d, 'convert', '../x.md', 'c.json'], { cwd: elsewhere, encoding: 'utf8', timeout: 10000 });
  assert.equal(up.status, 1); assert.match(up.stderr, /outside the folder/);
});

test('write-lone-surrogate-replaced-print-mismatch: half a surrogate pair is refused, nothing written', () => {
  const line = '{"type":"paragraph","data":{"text":"half \\ud83d here"}}';
  const block = JSON.parse(line);
  const { dir, v } = folderA('one\n');
  assert.throws(() => v.insert('a.md', 'start', undefined, [block]), /half a character.*nothing was written/);
  assert.throws(() => v.note('a.md', 'debut/1', printAt(dir, 'a.md', 'debut/1'), 'note \ud83d'), /half a character/);
  assert.equal(readFileSync(join(dir, 'a.md'), 'utf8'), 'one\n');
  // a whole pair is written, and its print is the one of the file
  const said = v.insert('a.md', 'start', undefined, [{ type: 'paragraph', data: { text: 'smile \ud83d\ude00 here' } }]);
  assert.ok(said.includes(printAt(dir, 'a.md', 'debut/1')), said);
});

test('cli-convert-overwrites-read-only-output: convert never replaces a read-only file', { skip: process.getuid?.() === 0 ? 'root writes any file' : false }, () => {
  const dir = tempDir('folio-gaps10-');
  writeFileSync(join(dir, 'in.md'), 'a\n\nb\n'); writeFileSync(join(dir, 'ro.tex'), 'old\n'); chmodSync(join(dir, 'ro.tex'), 0o444);
  const r = spawnSync(process.execPath, [FOLIO, 'convert', 'in.md', 'ro.tex'], { cwd: dir, encoding: 'utf8', timeout: 10000 });
  assert.equal(r.status, 1);
  assert.equal(r.stderr, 'Not done: ro.tex is read-only: nothing was written.\n');
  assert.equal(readFileSync(join(dir, 'ro.tex'), 'utf8'), 'old\n');
});

test('write-fs-error-raw-temp-name: a folder that cannot be written is named, never the temporary file', { skip: asRoot }, () => {
  const dir = tempDir('folio-gaps11-'); const d = join(dir, 'd'); mkdirSync(d);
  writeFileSync(join(d, 'a.md'), '# T\n\npara\n');
  const v = verbs(dir);
  chmodSync(d, 0o555);
  try {
    const raw = /folio-[0-9a-f]{16}|EACCES|ENOENT/;
    const para = { type: 'paragraph', data: { text: 'other' } };
    const cases = [[() => v.replace('d/a.md', 'debut/2', printAt(dir, 'd/a.md', 'debut/2'), para), 'a.md'], [() => v.insert('d/new.md', 'start', undefined, [para]), 'new.md']];
    for (const [call, name] of cases) {
      let message = '';
      try { call(); } catch (e) { message = e.message; }
      assert.equal(message, `the folder of ${name} cannot be written (no rights to create a file in it): nothing was written`);
      assert.doesNotMatch(message, raw);
    }
    assert.equal(readFileSync(join(d, 'a.md'), 'utf8'), '# T\n\npara\n');
    assert.deepEqual(readdirSync(d), ['a.md']);
  } finally { chmodSync(d, 0o755); }
  // the CLI: a folder that does not exist, and one that cannot be written
  writeFileSync(join(dir, 'in.md'), 'a\n\nb\n'); mkdirSync(join(dir, 'rod')); chmodSync(join(dir, 'rod'), 0o555);
  try {
    let r = spawnSync(process.execPath, [FOLIO, 'convert', 'in.md', 'nodir/out.tex'], { cwd: dir, encoding: 'utf8', timeout: 10000 });
    assert.equal(r.status, 1); assert.equal(r.stderr, 'Not done: no folder nodir for nodir/out.tex: nothing was written.\n');
    r = spawnSync(process.execPath, [FOLIO, 'convert', 'in.md', 'rod/o.tex'], { cwd: dir, encoding: 'utf8', timeout: 10000 });
    assert.equal(r.status, 1); assert.equal(r.stderr, 'Not done: the folder of rod/o.tex cannot be written (no rights to create a file in it): nothing was written.\n');
    assert.deepEqual(readdirSync(join(dir, 'rod')), []);
  } finally { chmodSync(join(dir, 'rod'), 0o755); }
});

test('invalid-utf8-rewritten-as-replacement-chars: a file with bytes that are not UTF-8 is refused, its bytes kept', () => {
  const { v, path } = folder('');
  const bytes = Buffer.concat([Buffer.from('## T\n\nCaf'), Buffer.from([0xe9]), Buffer.from('\n\nsecond\n')]); writeFileSync(path, bytes);
  assert.throws(() => v.outline('doc.md'), /this file is not UTF-8 text: save it as UTF-8 first; nothing was written/);
  assert.throws(() => v.replace('doc.md', 't/2', 'x', { type: 'paragraph', data: { text: 'new' } }), /not UTF-8/);
  assert.throws(() => v.insert('doc.md', 'start', undefined, [{ type: 'paragraph', data: { text: 'new' } }]), /not UTF-8/);
  assert.deepEqual(readFileSync(path), bytes);
  // a binary file named .md as well
  const binary = Buffer.from([0x00, 0xff, 0xfe, 0x80, 0x0a]); writeFileSync(path, binary);
  assert.throws(() => v.insert('doc.md', 'start', undefined, [{ type: 'paragraph', data: { text: 'new' } }]), /not UTF-8/);
  assert.deepEqual(readFileSync(path), binary);
});

test('new-file-created-mode-0600: a document Folio creates gets the mode the umask gives', () => {
  const { dir, v } = folder('x\n');
  const mask = process.umask(0o002);
  try {
    v.insert('new.md', 'start', undefined, [{ type: 'paragraph', data: { text: 'Nouveau.' } }]);
    assert.equal(statSync(join(dir, 'new.md')).mode & 0o777, 0o664);
    process.umask(0o077);
    v.insert('other.md', 'start', undefined, [{ type: 'paragraph', data: { text: 'Autre.' } }]);
    assert.equal(statSync(join(dir, 'other.md')).mode & 0o777, 0o600);
  } finally { process.umask(mask); }
});

test('write-ignores-read-only-document: a file made read-only is never rewritten', { skip: process.getuid?.() === 0 ? 'root writes any file' : false }, () => {
  const { v, path } = folder('## Titre\n\nTexte.\n', 'chapter.md');
  chmodSync(path, 0o444);
  const print = printOf(v, 'titre/1', 'chapter.md');
  assert.throws(() => v.replace('chapter.md', 'titre/1', print, { type: 'paragraph', data: { text: 'Autre.' } }), /read-only: nothing was written/);
  assert.throws(() => v.note('chapter.md', 'titre/1', print, 'source'), /read-only/);
  assert.equal(readFileSync(path, 'utf8'), '## Titre\n\nTexte.\n');
  chmodSync(path, 0o644);
  assert.match(v.replace('chapter.md', 'titre/1', print, { type: 'paragraph', data: { text: 'Autre.' } }), /^Replaced/);
});

test('write-lost-update-between-read-and-rename: a person\'s save made while Folio writes is kept, and the write refused', () => {
  const { v, path } = folder('## A\n\nHello.\n\nSecond.\n');
  const theirs = '## A\n\nHello.\n\nSecond, typed by a person.\n';
  const original = fs.writeFileSync;
  // the person saves right when Folio writes its temporary file
  fs.writeFileSync = (file, ...rest) => { if (String(file).includes('.folio-')) original(path, theirs); return original(file, ...rest); };
  syncBuiltinESMExports();
  try {
    assert.throws(() => v.replace('doc.md', 'a/1', printOf(v, 'a/1'), { type: 'paragraph', data: { text: 'Hi.' } }), /the file changed while writing: read it again; nothing was written/);
  } finally { fs.writeFileSync = original; syncBuiltinESMExports(); }
  assert.equal(readFileSync(path, 'utf8'), theirs);
  assert.deepEqual(readdirSync(join(path, '..')).filter((n) => n.includes('.folio-')), []);
  // with nobody typing, the write goes through
  assert.match(v.replace('doc.md', 'a/1', printOf(v, 'a/1'), { type: 'paragraph', data: { text: 'Hi.' } }), /^Replaced: a\/1/);
  assert.equal(readFileSync(path, 'utf8'), '## A\n\nHi.\n\nSecond, typed by a person.\n');
  // a new file: one a person created meanwhile is not replaced either
  const fresh = folder(null);
  fs.writeFileSync = (file, ...rest) => { if (String(file).includes('.folio-')) original(join(fresh.dir, 'new.md'), 'Mine.\n'); return original(file, ...rest); };
  syncBuiltinESMExports();
  try {
    assert.throws(() => fresh.v.insert('new.md', 'start', null, [{ type: 'paragraph', data: { text: 'Folio.' } }]), /changed while writing/);
  } finally { fs.writeFileSync = original; syncBuiltinESMExports(); }
  assert.equal(readFileSync(join(fresh.dir, 'new.md'), 'utf8'), 'Mine.\n');
});

test('preview-and-context-split-surrogate-pairs: outline, search, delete and a reply never cut an emoji in half', () => {
  const p1 = `${'a'.repeat(59)}😀 fin`; const p2 = `😀${'b'.repeat(39)}cible${'c'.repeat(39)}😀 x`; const p3 = `${'a'.repeat(39)}😀 z`;
  const { v } = folder(`## T\n\n${p1}\n\n${p2}\n\n${p3}\n`);
  const outline = v.outline('doc.md', { all: true });
  assert.doesNotMatch(outline, lone);
  assert.match(outline, new RegExp(`« ${'a'.repeat(59)}😀 »`)); // 60 letters: the emoji whole
  const [hit] = JSON.parse(v.search('doc.md', 'cible'));
  for (const k of ['before', 'found', 'after']) assert.doesNotMatch(hit[k], lone, k);
  assert.ok(hit.before.endsWith('b'.repeat(39)) && hit.after.startsWith('c'.repeat(39)));
  // a note with an emoji at the cut, then a reply that echoes it
  const addr = 't/3';
  v.note('doc.md', addr, printOf(v, addr), `${'n'.repeat(39)}😀 note`, 'Tester');
  const [note] = JSON.parse(v.read('doc.md', addr)).notes;
  const reply = v.note('doc.md', addr, printOf(v, addr), 'ok', 'Tester', note.number, note.print);
  assert.doesNotMatch(reply, lone);
  const deleted = v.delete('doc.md', addr, printOf(v, addr));
  assert.doesNotMatch(deleted, lone);
  assert.match(deleted, new RegExp(`« ${'a'.repeat(39)}😀 »`));
  assert.doesNotMatch(JSON.stringify(deleted), /\\ud8/i); // what a JSON-RPC reply would carry
});

test('write-drops-file-group-and-owner: a write keeps the group (and owner) of the file it replaces', (t) => {
  const other = getgroups().find((g) => g !== getgid());
  if (other === undefined) { t.skip('this user belongs to no supplementary group'); return; }
  const { dir, v } = folder('Un.\n\nDeux.\n', 'g.md');
  const path = join(dir, 'g.md');
  chownSync(path, -1, other); execFileSync('chmod', ['664', path]);
  v.replace('g.md', 'debut/1', printAt(dir, 'g.md', 'debut/1'), { type: 'paragraph', data: { text: 'Un bis.' } });
  const st = statSync(path);
  assert.equal(readFileSync(path, 'utf8'), 'Un bis.\n\nDeux.\n');
  assert.equal(st.gid, other); assert.equal(st.mode & 0o777, 0o664);
});
