'use strict';

// What `npm pack` ships. The 0.8.0 tarball on npm holds 16 files; 0.9.0 ships
// the same 16 (checked against the published tarball on 2026-12-21), and
// nothing from the repository that is not meant for users. The MCP server
// adds one: lib/mcp.js, started through the CLI's `mcp` subcommand.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');

test('npm pack ships the library, the CLI and the docs a user needs, and nothing else', () => {
  const result = spawnSync('npm', ['pack', '--dry-run', '--json'], { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' });
  assert.equal(result.status, 0, result.stderr);
  const files = JSON.parse(result.stdout)[0].files.map((item) => item.path);

  for (const needed of ['package.json', 'README.md', 'LICENSE', 'NOTICE', 'CHANGELOG.md', 'bin/ai-context-doctor.js',
    'lib/index.js', 'lib/index.d.ts', 'lib/scan.js', 'lib/rules.js', 'lib/score.js', 'lib/aiignore.js', 'lib/levels.js', 'lib/policy.js',
    'lib/mcp.js', 'examples/explain-blocked-path.js', 'examples/README.md']) {
    assert.ok(files.includes(needed), `${needed} is not packed`);
  }
  for (const file of files) {
    for (const never of ['test/', 'data/', '.github/', 'plugin/', 'scripts/', 'docs/', 'demo-ai-context-noise-repo/', 'market/']) {
      assert.equal(file.startsWith(never), false, `${file} must not be packed`);
    }
  }
  // The published 0.8.0 tarball's 16, plus the MCP server. No file was dropped.
  assert.equal(files.length, 17);
});
