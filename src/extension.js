// Tagtrail: TODO / FIXME tree, highlights and counts for VS Code.
// Scans with VS Code's own file APIs (no ripgrep binary to break), respects search/files.exclude,
// and keeps open files live as you type.
// Free: tree by file, highlights, status-bar count, current-file filter, custom tags.
// Pro: group by tag or owner, "changed in git" filter, Markdown/CSV export.
'use strict';

const vscode = require('vscode');
const path = require('path');
const { execFile } = require('child_process');
const scan = require('./scan');
const { makeLicense, isConfigured } = require('./license');
const { BUY_URL, PRICE_LABEL } = require('./config');

const t = (msg, ...args) => vscode.l10n.t(msg, ...args);

const DEFAULT_COLORS = { TODO: '#f2c94c', FIXME: '#eb5757', BUG: '#eb5757', HACK: '#f2994a', XXX: '#bb6bd9', NOTE: '#56ccf2' };
const FALLBACK_COLOR = '#9aa0a6';

function cfg() {
  const c = vscode.workspace.getConfiguration('tagtrail');
  const tags = c.get('tags', scan.DEFAULT_TAGS).filter((x) => typeof x === 'string' && x.trim());
  return {
    tags,
    caseSensitive: c.get('caseSensitive', true),
    highlight: c.get('highlight', true),
    colors: { ...DEFAULT_COLORS, ...(c.get('colors', {}) || {}) },
    exclude: c.get('exclude', []),
    include: c.get('include', '**/*'),
    maxFiles: c.get('maxFiles', 20000),
    maxFileSizeKB: c.get('maxFileSizeKB', 1024),
  };
}

// ---------- index ----------
class Index {
  constructor() {
    this.files = new Map(); // uri string -> { uri, items }
    this.emitter = new vscode.EventEmitter();
    this.onDidChange = this.emitter.event;
    this.re = null;
    this.c = null;
    this.scanning = false;
    this.lastScan = { files: 0, ms: 0, capped: false };
  }

  configure() {
    this.c = cfg();
    this.re = scan.buildRegex(this.c.tags, { caseSensitive: this.c.caseSensitive });
  }

  itemsFor(uri, text) {
    const rel = vscode.workspace.asRelativePath(uri);
    return scan.findTags(text, this.re, { tags: this.c.tags }).map((x) => ({ ...x, uri, path: rel }));
  }

  setText(uri, text) {
    const items = this.itemsFor(uri, text);
    const key = uri.toString();
    const before = this.files.get(key);
    if (!items.length) { if (before) { this.files.delete(key); return true; } return false; }
    if (before && same(before.items, items)) return false;
    this.files.set(key, { uri, items });
    return true;
  }

  async scanUri(uri) {
    const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
    if (open) return this.setText(uri, open.getText());
    try {
      const stat = await vscode.workspace.fs.stat(uri);
      if (stat.type !== vscode.FileType.File || stat.size > this.c.maxFileSizeKB * 1024) return this.remove(uri);
      const buf = Buffer.from(await vscode.workspace.fs.readFile(uri));
      if (scan.looksBinary(buf)) return this.remove(uri);
      return this.setText(uri, buf.toString('utf8'));
    } catch {
      return this.remove(uri);
    }
  }

  remove(uri) {
    return this.files.delete(uri.toString());
  }

  excludeGlob() {
    const search = vscode.workspace.getConfiguration('search').get('exclude', {});
    const files = vscode.workspace.getConfiguration('files').get('exclude', {});
    return scan.excludeGlob(search, files, this.c.exclude);
  }

  isExcluded(uri) {
    // Cheap check for watcher events: skip folders that are excluded by default.
    return /[\\/](node_modules|\.git|dist|build|out|vendor|\.venv|venv|__pycache__)[\\/]/.test(uri.fsPath);
  }

  // Full rescan. Calls during a scan queue one more pass; the promise resolves when the last pass ends.
  full() {
    if (!vscode.workspace.workspaceFolders?.length) return Promise.resolve();
    this.again = true;
    if (!this.job) {
      this.job = (async () => {
        try {
          while (this.again) {
            this.again = false;
            this.scanning = true;
            await this.fullOnce();
          }
        } finally {
          this.scanning = false;
          this.job = null;
          this.emitter.fire();
        }
      })();
    }
    return this.job;
  }

  async fullOnce() {
    const t0 = Date.now();
    this.configure();
    const uris = await vscode.workspace.findFiles(this.c.include, this.excludeGlob(), this.c.maxFiles);
    this.files = new Map();
    for (let i = 0; i < uris.length; i += 32) {
      await Promise.all(uris.slice(i, i + 32).map((u) => this.scanUri(u)));
    }
    this.lastScan = { files: uris.length, ms: Date.now() - t0, capped: uris.length >= this.c.maxFiles };
  }

  all() {
    const out = [];
    for (const f of this.files.values()) out.push(...f.items);
    return out.sort(scan.byLocation);
  }
}

function same(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].line !== b[i].line || a[i].text !== b[i].text || a[i].tag !== b[i].tag || a[i].owner !== b[i].owner) return false;
  }
  return true;
}

// ---------- tree ----------
class Tree {
  constructor(index, state) {
    this.index = index;
    this.state = state; // { group, currentFileOnly, changedOnly, changed:Set|null }
    this.emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.emitter.event;
  }

  refresh() { this.emitter.fire(); }

  visibleItems() {
    let items = this.index.all();
    if (this.state.currentFileOnly) {
      const cur = vscode.window.activeTextEditor?.document.uri.toString();
      items = items.filter((i) => i.uri.toString() === cur);
    }
    if (this.state.changedOnly && this.state.changed) items = items.filter((i) => this.state.changed.has(i.uri.fsPath.toLowerCase()));
    return items;
  }

  getChildren(node) {
    if (node) return node.children.map((i) => ({ kind: 'item', item: i, showFile: node.kind !== 'file' }));
    const items = this.visibleItems();
    if (!items.length) return [];
    const key = { file: (i) => i.path, tag: (i) => i.tag, owner: (i) => i.owner || t('(no owner)') }[this.state.group] || ((i) => i.path);
    const groups = [...scan.groupBy(items, key)];
    if (this.state.group !== 'file') groups.sort((a, b) => b[1].length - a[1].length);
    return groups.map(([label, children]) => ({ kind: this.state.group, label, children }));
  }

  getTreeItem(node) {
    if (node.kind === 'item') {
      const i = node.item;
      const ti = new vscode.TreeItem(`${i.tag}${i.owner ? `(${i.owner})` : ''}: ${i.text || '…'}`, vscode.TreeItemCollapsibleState.None);
      ti.description = node.showFile ? `${path.basename(i.path)}:${i.line + 1}` : `${i.line + 1}`;
      ti.tooltip = `${i.path}:${i.line + 1}\n${i.tag}${i.owner ? `(${i.owner})` : ''}: ${i.text}`;
      ti.iconPath = new vscode.ThemeIcon('circle-filled', new vscode.ThemeColor(themeColorId(i.tag)));
      ti.command = { command: 'tagtrail.open', title: t('Open'), arguments: [i] };
      ti.contextValue = 'tagtrail.item';
      return ti;
    }
    const ti = new vscode.TreeItem(node.kind === 'file' ? path.basename(node.label) : node.label, vscode.TreeItemCollapsibleState.Expanded);
    if (node.kind === 'file') {
      ti.resourceUri = node.children[0].uri;
      ti.iconPath = vscode.ThemeIcon.File;
      const dir = path.dirname(node.label);
      ti.description = `${dir === '.' ? '' : dir + ' · '}${node.children.length}`;
    } else {
      ti.iconPath = new vscode.ThemeIcon(node.kind === 'tag' ? 'tag' : 'person');
      ti.description = String(node.children.length);
    }
    return ti;
  }
}

// Tree icons use fixed theme colors by tag family (custom hex colors only apply to editor highlights).
function themeColorId(tag) {
  if (/^(FIXME|BUG)$/.test(tag)) return 'charts.red';
  if (/^(HACK)$/.test(tag)) return 'charts.orange';
  if (/^(XXX)$/.test(tag)) return 'charts.purple';
  if (/^(NOTE)$/.test(tag)) return 'charts.blue';
  if (/^(TODO)$/.test(tag)) return 'charts.yellow';
  return 'charts.foreground';
}

// ---------- highlights ----------
class Highlighter {
  constructor(index) {
    this.index = index;
    this.types = new Map();
  }
  typeFor(tag) {
    if (this.types.has(tag)) return this.types.get(tag);
    const color = this.index.c.colors[tag] || FALLBACK_COLOR;
    const type = vscode.window.createTextEditorDecorationType({
      backgroundColor: hexAlpha(color, 0.28),
      borderRadius: '2px',
      overviewRulerColor: color,
      overviewRulerLane: vscode.OverviewRulerLane.Right,
      fontWeight: 'bold',
    });
    this.types.set(tag, type);
    return type;
  }
  reset() {
    for (const ty of this.types.values()) ty.dispose();
    this.types.clear();
  }
  apply(editor) {
    if (!editor || !this.index.c) return;
    const entry = this.index.files.get(editor.document.uri.toString());
    const byTag = new Map();
    if (this.index.c.highlight && entry) {
      for (const i of entry.items) {
        if (i.col < 0) continue;
        if (!byTag.has(i.tag)) byTag.set(i.tag, []);
        byTag.get(i.tag).push(new vscode.Range(i.line, i.col, i.line, i.col + i.tag.length));
      }
    }
    for (const [tag, ty] of this.types) if (!byTag.has(tag)) editor.setDecorations(ty, []);
    for (const [tag, ranges] of byTag) editor.setDecorations(this.typeFor(tag), ranges);
  }
  applyAll() {
    for (const ed of vscode.window.visibleTextEditors) this.apply(ed);
  }
}

function hexAlpha(hex, a) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

// ---------- git (Pro filter) ----------
function git(cwd, args) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => resolve(err ? null : stdout));
  });
}

// Files changed against HEAD plus untracked files, as lower-cased absolute paths. null = not a git repo.
async function changedFiles() {
  const set = new Set();
  let any = false;
  for (const f of vscode.workspace.workspaceFolders || []) {
    const top = await git(f.uri.fsPath, ['rev-parse', '--show-toplevel']);
    if (!top) continue;
    any = true;
    const root = top.trim();
    const out = [await git(root, ['diff', '--name-only', 'HEAD']), await git(root, ['ls-files', '--others', '--exclude-standard'])].join('\n');
    for (const line of out.split('\n')) if (line.trim()) set.add(path.resolve(root, line.trim()).toLowerCase());
  }
  return any ? set : null;
}

// ---------- Pro gate ----------
async function requirePro(license) {
  if (await license.isPro()) return true;
  const buy = t('Get Pro ({0}, one-time)', PRICE_LABEL);
  const enter = t('Enter license key');
  const pick = await vscode.window.showInformationMessage(
    t('This is a Tagtrail Pro feature: group by tag or owner, show only files changed in git, and export to Markdown or CSV.'),
    ...(isConfigured() && !BUY_URL.startsWith('REPLACE') ? [buy] : []),
    enter,
  );
  if (pick === buy) vscode.env.openExternal(vscode.Uri.parse(BUY_URL));
  if (pick === enter) await vscode.commands.executeCommand('tagtrail.enterLicense');
  return license.isPro();
}

// ---------- activation ----------
function activate(context) {
  const license = makeLicense(context.globalState, { label: `VS Code (${process.platform})` });
  const index = new Index();
  index.configure();
  const state = { group: 'file', currentFileOnly: false, changedOnly: false, changed: null };
  const tree = new Tree(index, state);
  const hl = new Highlighter(index);
  const view = vscode.window.createTreeView('tagtrail.tree', { treeDataProvider: tree, showCollapseAll: true });
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  status.command = 'tagtrail.focus';
  context.subscriptions.push(view, status, index.emitter, tree.emitter, { dispose: () => hl.reset() });

  const setContext = () => {
    vscode.commands.executeCommand('setContext', 'tagtrail.group', state.group);
    vscode.commands.executeCommand('setContext', 'tagtrail.currentFileOnly', state.currentFileOnly);
    vscode.commands.executeCommand('setContext', 'tagtrail.changedOnly', state.changedOnly);
  };

  const render = () => {
    tree.refresh();
    hl.applyAll();
    const all = index.all();
    const visible = tree.visibleItems().length;
    view.badge = visible ? { value: visible, tooltip: t('{0} tags', visible) } : undefined;
    const counts = [...scan.groupBy(all, (i) => i.tag)].map(([k, v]) => `${k} ${v.length}`).join(' · ');
    status.text = `$(checklist) ${all.length}`;
    status.tooltip = all.length ? `Tagtrail: ${counts}` : t('Tagtrail: no tags found');
    status.show();
    const filters = [state.currentFileOnly && t('current file'), state.changedOnly && t('changed in git')].filter(Boolean);
    view.description = filters.join(' · ');
    view.message = index.scanning ? t('Scanning…') : (!all.length ? t('No TODO, FIXME or other tags found.') : (!visible ? t('Nothing matches the current filter.') : undefined));
  };
  index.onDidChange(render);

  // Live updates for open documents (debounced per document).
  const timers = new Map();
  const queue = (doc) => {
    if (doc.uri.scheme !== 'file' && doc.uri.scheme !== 'untitled' && doc.uri.scheme !== 'vscode-remote') return;
    if (doc.uri.scheme === 'file' && !vscode.workspace.getWorkspaceFolder(doc.uri)) return;
    clearTimeout(timers.get(doc.uri.toString()));
    timers.set(doc.uri.toString(), setTimeout(() => {
      timers.delete(doc.uri.toString());
      if (index.setText(doc.uri, doc.getText())) index.emitter.fire();
    }, 250));
  };
  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument((e) => { if (e.contentChanges.length) queue(e.document); }),
    vscode.workspace.onDidOpenTextDocument((d) => queue(d)),
    vscode.window.onDidChangeVisibleTextEditors(() => hl.applyAll()),
    vscode.window.onDidChangeActiveTextEditor(() => { if (state.currentFileOnly) render(); }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('tagtrail') || e.affectsConfiguration('search.exclude') || e.affectsConfiguration('files.exclude')) {
        hl.reset();
        index.full();
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => index.full()),
  );
  const watcher = vscode.workspace.createFileSystemWatcher('**/*');
  const onDisk = async (uri) => {
    if (index.isExcluded(uri) || vscode.workspace.textDocuments.some((d) => d.uri.toString() === uri.toString())) return;
    if (await index.scanUri(uri)) index.emitter.fire();
  };
  watcher.onDidCreate(onDisk);
  watcher.onDidChange(onDisk);
  watcher.onDidDelete((uri) => {
    const prefix = uri.toString() + '/';
    let changed = index.remove(uri);
    for (const k of [...index.files.keys()]) if (k.startsWith(prefix)) { index.files.delete(k); changed = true; }
    if (changed) index.emitter.fire();
  });
  context.subscriptions.push(watcher);

  const reg = (id, fn) => context.subscriptions.push(vscode.commands.registerCommand(id, fn));
  reg('tagtrail.refresh', () => index.full());
  reg('tagtrail.focus', () => vscode.commands.executeCommand('tagtrail.tree.focus'));
  reg('tagtrail.open', async (i) => {
    const doc = await vscode.workspace.openTextDocument(i.uri);
    const pos = new vscode.Position(i.line, Math.max(0, i.col));
    await vscode.window.showTextDocument(doc, { selection: new vscode.Range(pos, pos), preview: true });
  });
  reg('tagtrail.toggleCurrentFile', () => { state.currentFileOnly = !state.currentFileOnly; setContext(); render(); });
  reg('tagtrail.currentFileOn', () => { state.currentFileOnly = true; setContext(); render(); });
  reg('tagtrail.currentFileOff', () => { state.currentFileOnly = false; setContext(); render(); });
  const groupBy = async (g) => {
    if (g !== 'file' && !(await requirePro(license))) return;
    state.group = g; setContext(); render();
  };
  reg('tagtrail.groupByFile', () => groupBy('file'));
  reg('tagtrail.groupByTag', () => groupBy('tag'));
  reg('tagtrail.groupByOwner', () => groupBy('owner'));
  const changedOn = async () => {
    if (!(await requirePro(license))) return;
    const set = await changedFiles();
    if (!set) { vscode.window.showInformationMessage(t('This folder is not a git repository (or git is not installed).')); return; }
    state.changed = set; state.changedOnly = true; setContext(); render();
  };
  reg('tagtrail.changedOn', changedOn);
  reg('tagtrail.changedOff', () => { state.changedOnly = false; setContext(); render(); });
  reg('tagtrail.export', async () => {
    if (!(await requirePro(license))) return;
    const md = t('Markdown checklist (.md)');
    const csv = t('Spreadsheet (.csv)');
    const pick = await vscode.window.showQuickPick([md, csv], { placeHolder: t('Export the tags shown in the tree') });
    if (!pick) return;
    const items = tree.visibleItems();
    const isMd = pick === md;
    const body = isMd ? scan.toMarkdown(items, { title: t('TODO report') }) : scan.toCsv(items);
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
    const target = await vscode.window.showSaveDialog({
      defaultUri: folder ? vscode.Uri.joinPath(folder, isMd ? 'TODO-report.md' : 'todo-report.csv') : undefined,
      filters: isMd ? { Markdown: ['md'] } : { CSV: ['csv'] },
    });
    if (!target) return;
    await vscode.workspace.fs.writeFile(target, Buffer.from(body, 'utf8'));
    vscode.window.showInformationMessage(t('Exported {0} tags to {1}.', items.length, path.basename(target.fsPath)));
    return target;
  });
  reg('tagtrail.enterLicense', async () => {
    const key = await vscode.window.showInputBox({ prompt: t('Tagtrail Pro license key'), ignoreFocusOut: true });
    if (!key) return;
    try {
      await license.activate(key);
      vscode.window.showInformationMessage(t('Tagtrail Pro is active. Thank you!'));
    } catch (err) {
      const msg = { invalid: t('That key was not found. Check for typos.'), network: t('Could not reach the license server. Try again.'), limit: t('This key is already active on too many machines. Remove it from one first.'), revoked: t('This key is no longer valid.'), wrong_product: t('This key is for a different product.') }[err.code] || t('Something went wrong. Try again later.');
      vscode.window.showErrorMessage(msg);
    }
  });
  reg('tagtrail.removeLicense', async () => { await license.deactivate(); vscode.window.showInformationMessage(t('License key removed from this machine.')); });
  reg('tagtrail.buyPro', () => {
    if (BUY_URL.startsWith('REPLACE')) { vscode.window.showInformationMessage(t('Tagtrail Pro is not on sale yet.')); return; }
    vscode.env.openExternal(vscode.Uri.parse(BUY_URL));
  });

  setContext();
  render();
  const ready = index.full();
  return { _test: { index, tree, state, license, ready: () => ready, rescan: () => index.full(), globalState: context.globalState } };
}

function deactivate() {}

module.exports = { activate, deactivate };
