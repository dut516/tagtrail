// Runs tests/suite in a real VS Code (downloaded into .vscode-test on first run).
'use strict';
const path = require('path');
const { runTests } = require('@vscode/test-electron');

(async () => {
  try {
    await runTests({
      extensionDevelopmentPath: path.resolve(__dirname, '..'),
      extensionTestsPath: path.resolve(__dirname, 'suite', 'index.js'),
      launchArgs: ['--disable-extensions', '--disable-workspace-trust', path.resolve(__dirname, 'fixtures')],
    });
  } catch (err) {
    console.error('VS Code tests failed', err);
    process.exit(1);
  }
})();
