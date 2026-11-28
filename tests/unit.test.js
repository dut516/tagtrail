'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildRegex, findTags, excludeGlob, toMarkdown, toCsv, looksBinary } = require('../src/scan');
const { licenseActive } = require('../src/license');

const re = buildRegex();
const find = (s, opts) => findTags(s, opts?.re || re, opts);

test('tags in common comment styles', () => {
  const src = [
    '// TODO: wire the cache',
    'x = 1  # FIXME(ana): off by one',
    '/* HACK temporary */',
    ' * NOTE - keep in sync',
    '<!-- TODO: alt text -->',
    '-- BUG: null rows',
    '; XXX check',
    "' TODO vb comment",
    '% TODO matlab',
    'REM TODO batch file',
  ].join('\n');
  const r = find(src);
  assert.deepEqual(r.map((x) => [x.line, x.tag, x.owner, x.text]), [
    [0, 'TODO', null, 'wire the cache'],
    [1, 'FIXME', 'ana', 'off by one'],
    [2, 'HACK', null, 'temporary'],
    [3, 'NOTE', null, 'keep in sync'],
    [4, 'TODO', null, 'alt text'],
    [5, 'BUG', null, 'null rows'],
    [6, 'XXX', null, 'check'],
    [7, 'TODO', null, 'vb comment'],
    [8, 'TODO', null, 'matlab'],
    [9, 'TODO', null, 'batch file'],
  ]);
  assert.equal(r[1].col, 9);
});

test('not matched: code, strings without comments, partial words, lowercase by default', () => {
  const src = ['const TODO = 1;', 'print("TODO list")', '// TODOS are fine', '// todo lower', '// MYTODO no', 'url = "http://x/#TODO"'].join('\n');
  const r = find(src);
  // "#TODO" inside a URL string still looks like a comment marker; documented limitation, but plain code is skipped.
  assert.deepEqual(r.map((x) => x.line), [5]);
});

test('case-insensitive option and custom tags', () => {
  const custom = buildRegex(['TODO', 'REVIEW', 'C++'], { caseSensitive: false });
  const r = findTags('// todo: a\n# review b\n// C++ c', custom, { tags: ['TODO', 'REVIEW', 'C++'] });
  assert.deepEqual(r.map((x) => [x.tag, x.text]), [['TODO', 'a'], ['REVIEW', 'b'], ['C++', 'c']]);
  assert.equal(buildRegex([]), null);
});

test('unicode text and @TODO', () => {
  const r = find('// @TODO: 한국어 설명 😀\n# TODO(김철수): 확인');
  assert.deepEqual(r.map((x) => [x.tag, x.owner, x.text]), [['TODO', null, '한국어 설명 😀'], ['TODO', '김철수', '확인']]);
});

test('very long minified lines are skipped; binary detection', () => {
  assert.equal(find('// TODO ' + 'x'.repeat(3000)).length, 0);
  assert.equal(looksBinary(Buffer.from([1, 2, 0, 3])), true);
  assert.equal(looksBinary(Buffer.from('// TODO')), false);
});

test('excludeGlob merges enabled patterns', () => {
  assert.equal(excludeGlob({ '**/node_modules': true, '**/x': false }, ['**/dist/**']), '{**/node_modules,**/dist/**}');
  assert.equal(excludeGlob({}, []), undefined);
  assert.equal(excludeGlob(['**/a']), '**/a');
});

test('markdown and csv export', () => {
  const items = [
    { path: 'b.py', line: 4, tag: 'TODO', owner: null, text: 'second *thing*' },
    { path: 'a.js', line: 0, tag: 'TODO', owner: 'ana', text: 'first' },
    { path: 'a.js', line: 9, tag: 'FIXME', owner: null, text: '=SUM(A1) "quoted", yes' },
  ];
  const md = toMarkdown(items, { date: new Date('2026-11-28T00:00:00Z') });
  assert.ok(md.includes('3 items · 2026-11-28'));
  assert.ok(md.indexOf('## TODO (2)') < md.indexOf('## FIXME (1)'));
  assert.ok(md.includes('- [ ] first — @ana (`a.js:1`)'));
  assert.ok(md.includes('second \\*thing\\*'));
  const csv = toCsv(items);
  assert.ok(csv.startsWith('﻿tag,owner,text,file,line\r\n'));
  assert.ok(csv.includes('FIXME,,"\'=SUM(A1) ""quoted"", yes",a.js,10'), csv);
});

test('license grace period', () => {
  const now = Date.now();
  assert.equal(licenseActive({ status: 'granted', checkedAt: now }), true);
  assert.equal(licenseActive({ status: 'granted', checkedAt: now - 31 * 86400000 }), false);
  assert.equal(licenseActive({ status: 'revoked', checkedAt: now }), false);
});
