// Finding TODO-style tags in text. Pure functions (no VS Code API) so they run in plain Node tests.
'use strict';

const DEFAULT_TAGS = ['TODO', 'FIXME', 'BUG', 'HACK', 'XXX', 'NOTE'];

// Comment starters we accept in front of a tag: // # /* * <!-- -- ; % ' REM {- (*
const COMMENT = String.raw`(?:\/\/+|#+|\/\*+|^\s*\*+|<!--|--|;+|%+|'|\bREM\b|\{-|\(\*)`;

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// One regex for all tags. Tags only count inside a comment, as a whole word:
//   // TODO: text      # FIXME(ana): text      /* HACK text */      <!-- NOTE - text -->
function buildRegex(tags = DEFAULT_TAGS, { caseSensitive = true } = {}) {
  const list = [...new Set(tags.map((t) => String(t).trim()).filter(Boolean))];
  if (!list.length) return null;
  const alt = list.sort((a, b) => b.length - a.length).map(escapeRe).join('|');
  return new RegExp(`${COMMENT}[ \\t]*(?:@)?(${alt})(?![\\p{L}\\p{N}_])(?:\\(([^)\\n]{1,40})\\))?[ \\t]*[:\\-–]?[ \\t]*(.*)$`, caseSensitive ? 'gmu' : 'gimu');
}

// Trim comment closers and trailing whitespace from the captured text.
function cleanText(s) {
  return String(s || '')
    .replace(/\s*(\*\/|-->|-\}|\*\))\s*$/, '')
    .trim();
}

// All tags in a text. Returns [{ line, col, tag, owner, text }], 0-based line/col of the tag word.
function findTags(text, re, { tags = DEFAULT_TAGS } = {}) {
  if (!re || !text) return [];
  const upper = new Map(tags.map((t) => [String(t).toUpperCase(), String(t)]));
  const out = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.length > 2000) continue; // minified code
    re.lastIndex = 0;
    const m = re.exec(l);
    if (!m) continue;
    out.push({
      line: i,
      col: l.indexOf(m[1], m.index),
      tag: upper.get(m[1].toUpperCase()) || m[1],
      owner: m[2] ? m[2].trim() : null,
      text: cleanText(m[3]),
    });
  }
  return out;
}

// Quick binary check on the first bytes of a file.
function looksBinary(buf) {
  const n = Math.min(buf.length, 4096);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

// Exclude glob for workspace.findFiles from the user's search.exclude / files.exclude / own list.
function excludeGlob(...maps) {
  const pats = new Set();
  for (const m of maps) {
    if (Array.isArray(m)) m.forEach((p) => p && pats.add(p));
    else if (m && typeof m === 'object') for (const [p, on] of Object.entries(m)) if (on === true) pats.add(p);
  }
  if (!pats.size) return undefined;
  return pats.size === 1 ? [...pats][0] : `{${[...pats].join(',')}}`;
}

// Sort helper: by path, then line.
function byLocation(a, b) {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line;
}

function groupBy(items, key) {
  const map = new Map();
  for (const it of items) {
    const k = key(it);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(it);
  }
  return map;
}

// Exports (Pro). items: [{ path, line, tag, owner, text }]
function toMarkdown(items, { title = 'TODO report', date = new Date() } = {}) {
  const out = [`# ${title}`, '', `${items.length} items · ${date.toISOString().slice(0, 10)}`, ''];
  const byTag = groupBy([...items].sort(byLocation), (i) => i.tag);
  for (const [tag, list] of [...byTag].sort((a, b) => b[1].length - a[1].length)) {
    out.push(`## ${tag} (${list.length})`, '');
    for (const i of list) out.push(`- [ ] ${mdEscape(i.text) || '_(no text)_'}${i.owner ? ` — @${mdEscape(i.owner)}` : ''} (\`${i.path}:${i.line + 1}\`)`);
    out.push('');
  }
  return out.join('\n');
}

const mdEscape = (s) => String(s || '').replace(/([\\`*_[\]<>|])/g, '\\$1');

function toCsv(items) {
  const q = (v) => {
    const s = String(v ?? '');
    const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s; // spreadsheet formula injection guard
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const rows = [['tag', 'owner', 'text', 'file', 'line']];
  for (const i of [...items].sort(byLocation)) rows.push([i.tag, i.owner || '', i.text, i.path, i.line + 1]);
  return '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';
}

module.exports = { DEFAULT_TAGS, buildRegex, findTags, cleanText, looksBinary, excludeGlob, groupBy, byLocation, toMarkdown, toCsv };
