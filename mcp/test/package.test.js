'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const mcpRoot = path.join(__dirname, '..');
const packageJson = require('../package.json');
const bin = path.join(mcpRoot, 'bin', 'ai-context-doctor-mcp.js');

function makeRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acd-mcp-pkg-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"fixture","version":"1.0.0"}\n');
  fs.writeFileSync(path.join(dir, 'package-lock.json'), 'x'.repeat(4096));
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'index.js'), 'export const x = 1;\n');
  return dir;
}

test('the package bin serves MCP over stdio with the SDK client', { timeout: 60000 }, async (t) => {
  const repo = makeRepo(t);
  const [{ Client }, { StdioClientTransport }] = await Promise.all([
    import('@modelcontextprotocol/sdk/client/index.js'),
    import('@modelcontextprotocol/sdk/client/stdio.js')
  ]);
  const transport = new StdioClientTransport({ command: process.execPath, args: [bin, '--root', repo] });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(transport);

  assert.deepEqual(client.getServerVersion(), { name: 'ai-context-doctor', version: packageJson.version });

  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name), ['scan_repository', 'explain_path']);
  assert.deepEqual(tools.map((tool) => tool.annotations), [{ readOnlyHint: true }, { readOnlyHint: true }]);

  const result = await client.callTool({ name: 'scan_repository', arguments: {} }, undefined, { timeout: 30000 });
  assert.notEqual(result.isError, true);
  const json = JSON.parse(result.content.map((item) => item.text).join(''));
  assert.equal(typeof json.healthScore, 'number');
  assert.equal(json.scannedPath, '.');
  assert.equal(typeof json.note, 'string');
});

test('npm pack ships only the files listed in package.json', (t) => {
  const packDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acd-mcp-pack-'));
  t.after(() => fs.rmSync(packDir, { recursive: true, force: true }));
  const result = spawnSync('npm', ['pack', '--json', '--pack-destination', packDir], {
    cwd: mcpRoot,
    encoding: 'utf8',
    shell: process.platform === 'win32'
  });
  assert.equal(result.status, 0, result.stderr);
  const packed = JSON.parse(result.stdout)[0];
  const files = packed.files.map((item) => item.path);
  const allowed = (file) => file === 'package.json' || packageJson.files.some((entry) => (
    entry.endsWith('/') ? file.startsWith(entry) : file === entry
  ));
  for (const file of files) {
    assert.equal(allowed(file), true, `${file} is not allowed by package.json files`);
    assert.equal(file.startsWith('test/') || file.includes('/test/'), false, `${file} must not be packed`);
    assert.equal(file.endsWith('package-lock.json'), false, `${file} must not be packed`);
  }
  for (const needed of ['package.json', 'bin/ai-context-doctor-mcp.js', 'lib/index.js', 'README.md', 'CHANGELOG.md', 'LICENSE', 'NOTICE']) {
    assert.ok(files.includes(needed), `${needed} is not packed`);
  }
  assert.equal(fs.existsSync(path.join(packDir, packed.filename)), true);
});

test('the bin handles help, unknown options and a non-directory root like the old mcp subcommand', (t) => {
  const help = spawnSync(process.execPath, [bin, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0, help.stderr);
  assert.equal(help.stderr, '');
  assert.match(help.stdout, new RegExp(`AI Context Doctor MCP server ${packageJson.version.replace(/\./g, '\\.')}`));
  assert.match(help.stdout, /Usage:/);
  assert.match(help.stdout, /npx -y ai-context-doctor-mcp \[directory\]/);
  assert.match(help.stdout, /scan_repository/);
  assert.match(help.stdout, /explain_path/);

  const unknown = spawnSync(process.execPath, [bin, '--write'], { encoding: 'utf8' });
  assert.notEqual(unknown.status, 0);
  assert.equal(unknown.stdout, '');
  assert.match(unknown.stderr, /Unknown option: --write/);

  const fileRoot = path.join(os.tmpdir(), `acd-mcp-file-${process.pid}-${Date.now()}.txt`);
  fs.writeFileSync(fileRoot, 'not a directory\n');
  t.after(() => fs.rmSync(fileRoot, { force: true }));
  const notDir = spawnSync(process.execPath, [bin, '--root', fileRoot], { encoding: 'utf8' });
  assert.notEqual(notDir.status, 0);
  assert.equal(notDir.stdout, '');
  assert.match(notDir.stderr, /is not a directory/);

  const missing = spawnSync(process.execPath, [bin, '--root', path.join(os.tmpdir(), 'acd-mcp-no-such-dir')], { encoding: 'utf8' });
  assert.notEqual(missing.status, 0);
  assert.equal(missing.stdout, '');
  assert.match(missing.stderr, /is not a directory/);
});

test('the programmatic entry forwards run and createMcpServer', () => {
  const entry = require('../lib');
  assert.equal(typeof entry.run, 'function');
  assert.equal(typeof entry.createMcpServer, 'function');
});
