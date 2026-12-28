'use strict';

// Root test entry point: the library's tests, the Harness plugin's, then the
// separate MCP package's.
//
// `node --test` with no arguments also discovers plugin/test/, which needs the
// plugin's own dependency install (a different package with its own lockfile).
// Passing `test/` as a directory argument is not portable either: Node 24
// treats it as a file. So the root test files are listed explicitly, and the
// plugin suite is started separately below — in the root test command, since
// 0.9.0: the plugin calls the classifier, and its suite is what proves the
// two still agree.

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { readdirSync } = require('fs');

const repoRoot = path.join(__dirname, '..');
const testDir = path.join(repoRoot, 'test');
const files = readdirSync(testDir)
  .filter((name) => name.endsWith('.test.js'))
  .sort()
  .map((name) => path.join('test', name));

if (files.length === 0) {
  console.error('No test files found in test/.');
  process.exit(1);
}

const exitOf = (result) => (result.status === null ? 1 : result.status);
const library = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });

// ---------------------------------------------------------------------------
// The plugin suite.
// ---------------------------------------------------------------------------

const pluginRoot = path.join(repoRoot, 'plugin');

// The plugin must import this checkout, not whatever `ai-context-doctor` its
// own lockfile pins (that is the last published library, which would make the
// suite test the wrong code). The lockfile's copy is replaced by a link to the
// repository root, the way `npm link` would.
function linkLibraryIntoPlugin() {
  const link = path.join(pluginRoot, 'node_modules', 'ai-context-doctor');
  fs.rmSync(link, { recursive: true, force: true });
  fs.symlinkSync(repoRoot, link, process.platform === 'win32' ? 'junction' : 'dir');
}

function runPluginSuite() {
  if (!fs.existsSync(path.join(pluginRoot, 'node_modules'))) {
    // The plugin is its own package: jsdom and React come from its lockfile.
    const install = spawnSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: pluginRoot, stdio: 'inherit', shell: process.platform === 'win32' });
    if (install.status !== 0) return install.status === null ? 1 : install.status;
  }
  linkLibraryIntoPlugin();
  return exitOf(spawnSync(process.execPath, ['--test'], { cwd: pluginRoot, stdio: 'inherit' }));
}

console.log(library.status === 0 ? '\nLibrary tests passed; running the plugin suite.\n' : '\nLibrary tests failed; running the plugin suite anyway.\n');
const plugin = runPluginSuite();

// ---------------------------------------------------------------------------
// The MCP package suite.
// ---------------------------------------------------------------------------

const mcpRoot = path.join(repoRoot, 'mcp');

// Same as the plugin: the package must import this checkout, not a registry
// copy of the library. The local install for developing mcp/ puts the core
// tarball there; replace it with the repository root while testing.
function linkLibraryIntoMcp() {
  const link = path.join(mcpRoot, 'node_modules', 'ai-context-doctor');
  fs.rmSync(link, { recursive: true, force: true });
  fs.symlinkSync(repoRoot, link, process.platform === 'win32' ? 'junction' : 'dir');
}

function runMcpSuite() {
  if (!fs.existsSync(path.join(mcpRoot, 'node_modules'))) {
    const install = spawnSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: mcpRoot, stdio: 'inherit', shell: process.platform === 'win32' });
    if (install.status !== 0) return install.status === null ? 1 : install.status;
  }
  linkLibraryIntoMcp();
  return exitOf(spawnSync(process.execPath, ['--test'], { cwd: mcpRoot, stdio: 'inherit' }));
}

console.log('\nRunning the MCP package suite.\n');
const mcp = runMcpSuite();
console.log(`\nExit codes — library: ${exitOf(library)}, plugin: ${plugin}, mcp: ${mcp}`);
process.exit(exitOf(library) !== 0 ? exitOf(library) : plugin !== 0 ? plugin : mcp);
