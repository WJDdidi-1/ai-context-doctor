'use strict';

// The MCP server (lib/mcp.js, started by the separate `ai-context-doctor-mcp`
// package with an injected SDK) answers
// with the same numbers and the same explanations as the CLI, refuses every
// path outside its root, and writes nothing. One test drives it over a real
// stdio pipe with the SDK's own client; the rest go through the in-memory
// transport so the comparisons stay fast.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, spawn } = require('child_process');

const mcp = require('../lib/mcp');

const root = path.join(__dirname, '..');
const bin = path.join(root, 'bin', 'ai-context-doctor.js');
// The real path: the CLI reports the directory as it was given, and on macOS
// /tmp is a symlink to /private/tmp.
const demo = fs.realpathSync(path.join(root, 'demo-ai-context-noise-repo'));

const cliJson = (args) => {
  const result = spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
};

async function serverSdk() {
  const [{ Server }, { ListToolsRequestSchema, CallToolRequestSchema }, { StdioServerTransport }] = await Promise.all([
    import('@modelcontextprotocol/sdk/server/index.js'),
    import('@modelcontextprotocol/sdk/types.js'),
    import('@modelcontextprotocol/sdk/server/stdio.js')
  ]);
  return { Server, ListToolsRequestSchema, CallToolRequestSchema, StdioServerTransport };
}

function serverScript(args) {
  const mcpPath = path.join(root, 'lib', 'mcp.js');
  return `(async () => {
    const [{ Server }, types, { StdioServerTransport }] = await Promise.all([
      import('@modelcontextprotocol/sdk/server/index.js'),
      import('@modelcontextprotocol/sdk/types.js'),
      import('@modelcontextprotocol/sdk/server/stdio.js')
    ]);
    await require(${JSON.stringify(mcpPath)}).run(${JSON.stringify(args)}, {
      sdk: { Server, ListToolsRequestSchema: types.ListToolsRequestSchema, CallToolRequestSchema: types.CallToolRequestSchema, StdioServerTransport }
    });
  })().catch((error) => { console.error(error.message); process.exit(1); });`;
}

// A client joined to a server for one root over the in-memory transport.
async function connected(options = {}) {
  const [{ Client }, { InMemoryTransport }] = await Promise.all([
    import('@modelcontextprotocol/sdk/client/index.js'),
    import('@modelcontextprotocol/sdk/inMemory.js')
  ]);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = mcp.createMcpServer({ root: demo, version: 'test', sdk: await serverSdk(), ...options });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return { client, server };
}

// The tool result as parsed JSON. A refusal is a result too (`isError`), which
// is what a model sees; the client may also surface it as an error.
async function call(client, name, args) {
  let result;
  try {
    result = await client.callTool({ name, arguments: args }, undefined, { timeout: 30000 });
  } catch (error) {
    if (error === null || typeof error !== 'object' || error.code === undefined) {
      throw error;
    }
    result = { isError: true, error };
  }
  const text = result.content === undefined ? undefined : result.content.map((item) => item.text).join('');
  return { ...result, json: text === undefined ? undefined : JSON.parse(text) };
}

const snapshot = (dir) => fs.readdirSync(dir, { withFileTypes: true, recursive: true })
  .map((entry) => `${entry.parentPath}/${entry.name}`)
  .filter((name) => fs.statSync(name).isFile())
  .map((name) => `${name} ${fs.statSync(name).mtimeMs}`)
  .sort();

function firstFile(dir) {
  return fs.readdirSync(dir, { recursive: true }).find((name) => fs.statSync(path.join(dir, name)).isFile());
}

test('tools/list offers scan_repository and explain_path, read-only, with their schemas', async (t) => {
  const { client, server } = await connected();
  t.after(() => Promise.all([client.close(), server.close()]));

  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name), ['scan_repository', 'explain_path']);

  const scan = tools.find((tool) => tool.name === 'scan_repository');
  assert.deepEqual(Object.keys(scan.inputSchema.properties).sort(), ['path', 'strength']);
  assert.equal(scan.inputSchema.required, undefined, 'both arguments are optional');
  assert.deepEqual(scan.inputSchema.properties.strength.enum, [1, 2, 3, 4, 5]);
  assert.match(scan.description, /Read-only/);
  assert.match(scan.description, /does not measure what an agent actually reads/);

  const explain = tools.find((tool) => tool.name === 'explain_path');
  assert.deepEqual(explain.inputSchema.required, ['path']);
  assert.deepEqual(Object.keys(explain.inputSchema.properties), ['path']);
  assert.match(explain.description, /Read-only/);

  // The same list the server module holds, so a client config and the code
  // cannot drift apart.
  assert.deepEqual(tools, mcp.TOOLS);
});

test('scan_repository agrees with the CLI --json on the demo repository', async (t) => {
  const { client, server } = await connected();
  t.after(() => Promise.all([client.close(), server.close()]));
  const cli = cliJson([demo, '--json']);

  const before = snapshot(demo);
  const { isError, json } = await call(client, 'scan_repository', {});
  assert.notEqual(isError, true);

  assert.equal(json.healthScore, cli.healthScore);
  assert.equal(json.status, cli.status);
  assert.equal(json.blockedFiles, cli.blockedFiles);
  assert.equal(json.blockedBytes, cli.blockedBytes);
  assert.deepEqual(json.suggestedAiignore, cli.suggestedAiignore);
  assert.equal(json.scannedFiles, cli.scannedFiles);
  assert.equal(json.scannedBytes, cli.scannedBytes);
  assert.equal(json.repo, cli.repo);
  assert.equal(json.strength, cli.strength);
  assert.equal(json.strengthLabel, cli.strengthLabel);
  // What each term lost, term for term.
  assert.deepEqual(json.scoreBreakdown, cli.scoreBreakdown.map(({ id, label, weight, lost, points }) => ({ id, label, weight, lost, points })));
  // The held-back files: counted by category over all of them, the first 20 listed.
  assert.equal(Object.values(json.blockedByCategory).reduce((sum, count) => sum + count, 0), cli.blockedFiles);
  assert.deepEqual(json.blocked, cli.blockedDetails.slice(0, 20).map((item) => ({
    path: item.path, bytes: item.bytes, category: item.category, reason: item.reason, blockedBy: item.blockedBy, rule: item.matchedRule
  })));
  assert.equal(json.blockedTruncated, cli.blockedDetails.length > 20);
  assert.match(json.note, /static estimate/i);
  assert.match(json.note, /does not measure what an agent actually reads/);
  assert.match(json.note, /does not claim any tokens saved/);

  assert.deepEqual(snapshot(demo), before, 'the scan wrote nothing');
});

test('scan_repository lists at most 20 held-back files and says when it left some out', async (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'acd-mcp-list-'));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  for (let index = 1; index <= 25; index += 1) {
    fs.mkdirSync(path.join(parent, `logs-${index}`), { recursive: true });
    fs.writeFileSync(path.join(parent, `logs-${index}`, 'run.log'), 'line\n');
  }
  const server = mcp.createMcpServer({ root: parent, version: 'test', sdk: await serverSdk() });
  t.after(() => server.close());
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  t.after(() => client.close());

  const { json } = await call(client, 'scan_repository', {});
  assert.equal(json.blockedFiles, 25);
  assert.equal(json.blocked.length, 20);
  assert.equal(json.blockedTruncated, true);
  assert.deepEqual(json.blockedByCategory, { log: 25 });
});

test('scan_repository answers for a repository that keeps a file named `-`', async (t) => {
  // rollup's CLI test samples include files called `-` and `-.js`. Until 0.10.0 such a
  // name threw inside the deployment-script check, and the client was shown
  // an internal error instead of a report.
  // Expected: a normal report for the three files.
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acd-mcp-dash-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'samples'));
  fs.writeFileSync(path.join(root, 'samples', '-'), 'x\n');
  fs.writeFileSync(path.join(root, 'samples', '-.js'), 'export default 1;\n');
  fs.writeFileSync(path.join(root, 'index.js'), 'export default 0;\n');
  const server = mcp.createMcpServer({ root, version: 'test', sdk: await serverSdk() });
  t.after(() => server.close());
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  t.after(() => client.close());

  const result = await call(client, 'scan_repository', {});
  assert.equal(result.isError, undefined);
  assert.equal(result.json.scannedFiles, 3);
});

test('explain_path returns what the CLI prints for --explain --json', async (t) => {
  const { client, server } = await connected();
  t.after(() => Promise.all([client.close(), server.close()]));
  const cli = cliJson([demo, '--explain', 'package-lock.json', '--json']);
  assert.equal(cli.found, true);
  assert.equal(cli.blocked, true);

  const { isError, json } = await call(client, 'explain_path', { path: 'package-lock.json' });
  assert.notEqual(isError, true);
  assert.deepEqual(json, cli);

  // A file the strength lets through, and one held back for its size.
  const allowed = path.join('src', firstFile(path.join(demo, 'src')));
  const letThrough = await call(client, 'explain_path', { path: allowed });
  assert.notEqual(letThrough.isError, true);
  assert.deepEqual(letThrough.json, cliJson([demo, '--explain', allowed, '--json']));
  assert.equal(letThrough.json.blocked, false);

  const large = await call(client, 'explain_path', { path: 'data/export.json' });
  assert.deepEqual(large.json, cliJson([demo, '--explain', 'data/export.json', '--json']));

  // An absolute path inside the root is the same file.
  const absolute = await call(client, 'explain_path', { path: path.join(demo, 'package-lock.json') });
  assert.deepEqual(absolute.json, cli);
});

test('strength picks the same strengths the CLI reads from its policy', async (t) => {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'acd-mcp-strength-'));
  t.after(() => fs.rmSync(copy, { recursive: true, force: true }));
  fs.cpSync(demo, copy, { recursive: true });
  fs.writeFileSync(path.join(copy, '.aiignore.policy.json'), JSON.stringify({ level: 2, key: 'light' }, null, 2));

  const { client, server } = await connected({ root: copy });
  t.after(() => Promise.all([client.close(), server.close()]));
  const cli = cliJson([copy, '--json']);
  assert.equal(cli.strength, 2);

  const fromPolicy = await call(client, 'scan_repository', {});
  assert.notEqual(fromPolicy.isError, true);
  assert.equal(fromPolicy.json.strength, 2);
  assert.equal(fromPolicy.json.strengthLabel, 'Light');
  assert.equal(fromPolicy.json.healthScore, cli.healthScore);
  assert.equal(fromPolicy.json.blockedFiles, cli.blockedFiles);
  assert.deepEqual(fromPolicy.json.suggestedAiignore, cli.suggestedAiignore);

  // An explicit strength overrides the policy; the CLI has no option for it.
  const explicit = await call(client, 'scan_repository', { strength: 4 });
  assert.equal(explicit.json.strength, 4);
  assert.equal(explicit.json.strengthLabel, 'Strong');
  assert.notEqual(explicit.json.blockedFiles, fromPolicy.json.blockedFiles);

  for (const strength of [0, 6, 2.5, '3', null]) {
    const bad = await call(client, 'scan_repository', { strength });
    if (strength === null) {
      // No strength is the policy's, as in the CLI.
      assert.equal(bad.json.strength, 2);
      continue;
    }
    assert.equal(bad.isError, true, `strength ${String(strength)} was accepted`);
    assert.equal(bad.json.error, 'invalid-argument');
  }
});

test('a path outside the root is refused, and so is a symlink that leads out of it', async (t) => {
  const { client, server } = await connected();
  t.after(() => Promise.all([client.close(), server.close()]));

  // `..` and the README next to the root: inside the repository, outside the root.
  for (const outside of ['..', '../README.md', path.join(root, 'README.md'), os.tmpdir()]) {
    for (const [name, args] of [['scan_repository', { path: outside }], ['explain_path', { path: outside }]]) {
      const refused = await call(client, name, args);
      assert.equal(refused.isError, true, `${name} took ${outside}`);
      assert.equal(refused.json.error, 'outside-root');
      assert.equal(refused.json.root, demo);
    }
  }

  // A missing file is an error too, and does not say "outside".
  const missing = await call(client, 'explain_path', { path: 'no-such-file.txt' });
  assert.equal(missing.isError, true);
  assert.equal(missing.json.error, 'unknown-path');
  const notScanned = await call(client, 'explain_path', { path: '.' });
  assert.equal(notScanned.isError, true);
  assert.equal(notScanned.json.error, 'unknown-path');

  // A file inside the root that is a link to a file outside it.
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'acd-mcp-link-'));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const home = path.join(parent, 'root');
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(parent, 'secret.txt'), 'token=1\n');
  fs.writeFileSync(path.join(home, 'README.md'), '#\n');
  try {
    fs.symlinkSync(path.join(parent, 'secret.txt'), path.join(home, 'link.txt'));
  } catch (error) {
    if (process.platform === 'win32') {
      t.skip(`symlinks need a privilege on this Windows: ${error.code}`);
      return;
    }
    throw error;
  }
  const linked = await connected({ root: home });
  t.after(() => Promise.all([linked.client.close(), linked.server.close()]));
  const throughLink = await call(linked.client, 'explain_path', { path: 'link.txt' });
  assert.equal(throughLink.isError, true);
  assert.equal(throughLink.json.error, 'outside-root');
  const inside = await call(linked.client, 'explain_path', { path: 'README.md' });
  assert.notEqual(inside.isError, true);
  assert.equal(inside.json.found, true);
});

test('an unknown tool or a bad argument is an error result, not a crash', async (t) => {
  const { client, server } = await connected();
  t.after(() => Promise.all([client.close(), server.close()]));

  const unknown = await call(client, 'write_aiignore', { path: '.' });
  assert.equal(unknown.isError, true);
  assert.equal(unknown.json.error, 'unknown-tool');

  const missing = await call(client, 'explain_path', {});
  assert.equal(missing.isError, true);
  assert.equal(missing.json.error, 'invalid-argument');

  const notText = await call(client, 'explain_path', { path: 42 });
  assert.equal(notText.isError, true);
  assert.equal(notText.json.error, 'invalid-argument');

  // The root itself as a file: the CLI refuses it, and so does the tool.
  const file = await call(client, 'scan_repository', { path: path.join(demo, 'package-lock.json') });
  assert.equal(file.isError, true);
  assert.equal(file.json.error, 'not-a-directory');

  // The server is still answering.
  const again = await call(client, 'scan_repository', {});
  assert.notEqual(again.isError, true);
});

test('over stdio: the SDK client starts the server and runs initialize, tools/list and tools/call', { timeout: 60000 }, async (t) => {
  const [{ Client }, { StdioClientTransport }] = await Promise.all([
    import('@modelcontextprotocol/sdk/client/index.js'),
    import('@modelcontextprotocol/sdk/client/stdio.js')
  ]);
  const before = snapshot(demo);
  const transport = new StdioClientTransport({ command: process.execPath, args: ['-e', serverScript(['--root', demo])] });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(transport);

  assert.deepEqual(client.getServerVersion(), { name: 'ai-context-doctor', version: require('../package.json').version });

  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name), ['scan_repository', 'explain_path']);

  const cli = cliJson([demo, '--json']);
  const scan = await call(client, 'scan_repository', {});
  assert.notEqual(scan.isError, true);
  assert.equal(scan.json.healthScore, cli.healthScore);
  assert.equal(scan.json.blockedFiles, cli.blockedFiles);
  assert.deepEqual(scan.json.suggestedAiignore, cli.suggestedAiignore);

  const explain = await call(client, 'explain_path', { path: 'package-lock.json' });
  assert.notEqual(explain.isError, true);
  assert.deepEqual(explain.json, cliJson([demo, '--explain', 'package-lock.json', '--json']));

  const refused = await call(client, 'explain_path', { path: '../README.md' });
  assert.equal(refused.isError, true);
  assert.equal(refused.json.error, 'outside-root');

  await client.close();
  assert.deepEqual(snapshot(demo), before, 'the server wrote nothing');
});

test('over stdio: stdout carries protocol messages only, and a directory argument sets the root', { timeout: 60000 }, async (t) => {
  // No SDK on this side: raw lines, so anything else the server prints to
  // stdout shows up as a line that is not JSON-RPC.
  const child = spawn(process.execPath, ['-e', serverScript([demo])], { stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => child.kill());
  let out = '';
  let err = '';
  child.stdout.on('data', (chunk) => { out += chunk; });
  child.stderr.on('data', (chunk) => { err += chunk; });
  const until = async (check) => {
    for (let waited = 0; waited < 200 && !check(); waited += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(check(), `no answer arrived. stdout so far:\n${out}\nstderr:\n${err}`);
  };
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

  send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '1' } } });
  await until(() => out.includes('"id":1'));
  send({ method: 'notifications/initialized' });
  send({ id: 2, method: 'tools/list' });
  await until(() => out.includes('"id":2'));
  send({ id: 3, method: 'tools/call', params: { name: 'scan_repository', arguments: {} } });
  await until(() => out.includes('"id":3'));
  child.kill();

  const lines = out.split('\n').filter((line) => line.trim() !== '');
  assert.equal(lines.length, 3, `stdout carried something that is not a protocol message:\n${out}`);
  const messages = lines.map((line) => JSON.parse(line));
  for (const message of messages) {
    assert.equal(message.jsonrpc, '2.0');
  }
  assert.equal(messages[0].result.serverInfo.name, 'ai-context-doctor');
  const scan = JSON.parse(messages[2].result.content[0].text);
  assert.equal(scan.healthScore, 78);
  assert.equal(scan.scannedPath, '.');
  assert.equal(err, '', `the server wrote to stderr:\n${err}`);
});

test('run with an injected SDK refuses a bad root or option and leaves the exit code to the caller', async () => {
  const sdk = await serverSdk();
  await assert.rejects(
    mcp.run(['--root', path.join(os.tmpdir(), 'acd-mcp-no-such-dir')], { sdk }),
    /is not a directory/
  );
  await assert.rejects(mcp.run(['--write'], { sdk }), /Unknown option: --write/);
});
