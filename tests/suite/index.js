// Integration tests inside a real VS Code, on tests/fixtures (opened as the workspace).
'use strict';
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const vscode = require('vscode');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await sleep(100); }
  return false;
};

// Git marks object files read-only on Windows; make everything writable, then remove.
function rmAll(dir) {
  if (!fs.existsSync(dir)) return;
  const walk = (p) => {
    fs.chmodSync(p, 0o777);
    if (fs.statSync(p).isDirectory()) for (const f of fs.readdirSync(p)) walk(path.join(p, f));
  };
  walk(dir);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

async function run() {
  const ext = vscode.extensions.all.find((e) => e.packageJSON.name === 'tagtrail');
  const api = (await ext.activate())._test;
  await api.ready();
  const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const results = [];
  const check = async (name, fn) => {
    try { await fn(); results.push(`ok   ${name}`); } catch (e) { results.push(`FAIL ${name}: ${e.message}`); }
  };
  const summary = () => api.index.all().map((i) => `${i.path}:${i.line + 1} ${i.tag}${i.owner ? `(${i.owner})` : ''} ${i.text}`);
  const labels = async () => {
    const top = await api.tree.getChildren();
    return top.map((n) => `${api.tree.getTreeItem(n).label}[${n.children.length}]`);
  };

  await check('workspace scan finds tags in comments only, across folders', async () => {
    assert.deepEqual(summary(), [
      'app.py:2 TODO cache the parsed file',
      'app.py:4 FIXME(ana) breaks on empty files',
      'app.py:8 NOTE this name must not be counted as a tag',
      'sub/web.js:1 HACK remove after the API migration',
      'sub/web.js:3 BUG(bo) flickers on resize',
    ]);
    assert.deepEqual(await labels(), ['app.py[3]', 'web.js[2]']);
  });

  await check('typing a new TODO updates the tree live (unsaved)', async () => {
    const doc = await vscode.workspace.openTextDocument(path.join(root, 'app.py'));
    const ed = await vscode.window.showTextDocument(doc);
    await ed.edit((e) => e.insert(new vscode.Position(0, 0), '# TODO: brand new\n'));
    assert.ok(await until(() => api.index.all().some((i) => i.text === 'brand new')), summary().join('\n'));
    await vscode.commands.executeCommand('undo');
    assert.ok(await until(() => !api.index.all().some((i) => i.text === 'brand new')), 'undo removes it');
  });

  await check('clicking an item opens the file at the tag', async () => {
    const item = api.index.all().find((i) => i.tag === 'BUG');
    await vscode.commands.executeCommand('tagtrail.open', item);
    const ed = vscode.window.activeTextEditor;
    assert.equal(path.basename(ed.document.fileName), 'web.js');
    assert.deepEqual([ed.selection.active.line, ed.selection.active.character], [2, 5]);
  });

  await check('current-file filter (free)', async () => {
    await vscode.commands.executeCommand('tagtrail.currentFileOn');
    assert.deepEqual(await labels(), ['web.js[2]']);
    await vscode.commands.executeCommand('tagtrail.currentFileOff');
  });

  await check('new file on disk is picked up; deleted file disappears', async () => {
    const f = path.join(root, 'sub', 'new.go');
    fs.writeFileSync(f, 'package x\n// XXX: watcher test\n');
    assert.ok(await until(() => api.index.all().some((i) => i.text === 'watcher test'), 8000), 'created');
    fs.unlinkSync(f);
    assert.ok(await until(() => !api.index.all().some((i) => i.text === 'watcher test'), 8000), 'deleted');
  });

  await check('custom tag via settings, and exclude', async () => {
    const c = vscode.workspace.getConfiguration('tagtrail');
    fs.writeFileSync(path.join(root, 'sub', 'review.txt'), '# REVIEW: custom tag\n');
    await c.update('tags', ['TODO', 'REVIEW'], vscode.ConfigurationTarget.Workspace);
    await c.update('exclude', ['**/sub/web.js'], vscode.ConfigurationTarget.Workspace);
    try {
      assert.ok(await until(async () => { await api.rescan(); return summary().join('|') === 'app.py:2 TODO cache the parsed file|sub/review.txt:1 REVIEW custom tag'; }, 8000), summary().join('\n'));
    } finally {
      await c.update('tags', undefined, vscode.ConfigurationTarget.Workspace);
      await c.update('exclude', undefined, vscode.ConfigurationTarget.Workspace);
      fs.unlinkSync(path.join(root, 'sub', 'review.txt'));
      await api.rescan();
    }
    assert.equal(api.index.all().length, 5);
  });

  await check('Pro features are gated without a key', async () => {
    const orig = vscode.window.showInformationMessage;
    let asked = '';
    vscode.window.showInformationMessage = async (m) => { asked = m; return undefined; };
    try { await vscode.commands.executeCommand('tagtrail.groupByTag'); } finally { vscode.window.showInformationMessage = orig; }
    assert.ok(/Pro/.test(asked), asked);
    assert.equal(api.state.group, 'file');
  });

  await check('Pro: group by tag and by owner', async () => {
    await api.globalState.update('tagtrail.license', { key: 'TEST', activationId: 'x', status: 'granted', checkedAt: Date.now() });
    await vscode.commands.executeCommand('tagtrail.groupByTag');
    const byTag = await labels();
    assert.equal(byTag.length, 5);
    await vscode.commands.executeCommand('tagtrail.groupByOwner');
    assert.deepEqual(await labels(), ['(no owner)[3]', 'ana[1]', 'bo[1]']);
    await vscode.commands.executeCommand('tagtrail.groupByFile');
  });

  await check('Pro: export Markdown and CSV', async () => {
    const out = path.join(os.tmpdir(), `tagtrail-${Date.now()}`);
    fs.mkdirSync(out);
    const origSave = vscode.window.showSaveDialog;
    const origPick = vscode.window.showQuickPick;
    try {
      vscode.window.showQuickPick = async (items) => items[0];
      vscode.window.showSaveDialog = async () => vscode.Uri.file(path.join(out, 'r.md'));
      await vscode.commands.executeCommand('tagtrail.export');
      const md = fs.readFileSync(path.join(out, 'r.md'), 'utf8');
      assert.ok(md.includes('- [ ] breaks on empty files — @ana (`app.py:4`)'), md);
      vscode.window.showQuickPick = async (items) => items[1];
      vscode.window.showSaveDialog = async () => vscode.Uri.file(path.join(out, 'r.csv'));
      await vscode.commands.executeCommand('tagtrail.export');
      const csv = fs.readFileSync(path.join(out, 'r.csv'), 'utf8');
      assert.ok(csv.includes('BUG,bo,flickers on resize,sub/web.js,3'), csv);
    } finally {
      vscode.window.showSaveDialog = origSave;
      vscode.window.showQuickPick = origPick;
    }
  });

  await check('Pro: changed-in-git filter', async () => {
    const { execFileSync } = require('child_process');
    const g = (...a) => execFileSync('git', a, { cwd: root });
    try {
      g('init', '-q'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x');
      fs.appendFileSync(path.join(root, 'sub', 'web.js'), '// TODO: changed line\n');
      assert.ok(await until(() => api.index.all().some((i) => i.text === 'changed line'), 8000));
      await vscode.commands.executeCommand('tagtrail.changedOn');
      assert.deepEqual(await labels(), ['web.js[3]']);
      await vscode.commands.executeCommand('tagtrail.changedOff');
    } finally {
      const f = path.join(root, 'sub', 'web.js');
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('// TODO: changed line\n', ''));
      rmAll(path.join(root, '.git'));
    }
  });

  rmAll(path.join(root, '.vscode'));

  console.log('\n' + results.join('\n') + '\n');
  if (results.some((r) => r.startsWith('FAIL'))) throw new Error('some tests failed');
}

module.exports = { run };
