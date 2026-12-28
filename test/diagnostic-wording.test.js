'use strict';

// 0.10.2: three diagnostic outputs said more than the numbers behind them, and
// the MCP tools did not tell the protocol they are read-only. Each test here
// fails on 0.10.1. No score, weight, threshold or JSON field moves with them.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('child_process');

const { statusFor, formatBytes } = require('../lib');
const mcp = require('../lib/mcp');

const bin = path.join(__dirname, '..', 'bin', 'ai-context-doctor.js');
const demo = path.join(__dirname, '..', 'demo-ai-context-noise-repo');

function mcpServerScript(args) {
  const mcpPath = path.join(__dirname, '..', 'lib', 'mcp.js');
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

const group = (value) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

function makeDir(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'acd-wording-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  return root;
}

function run(root, args) {
  const result = spawnSync(process.execPath, [bin, ...args, root], { encoding: 'utf8' });
  assert.equal(result.status, 0, `${args.join(' ')} failed:\n${result.stderr}`);
  return result.stdout;
}

// A repository whose binary files are all held back by the strength's size
// limit, with text small enough to stay under the limit. The binary term is
// computed over every scanned file, so it is at its ceiling although no binary
// byte reaches the model: the case where "Binary files dominate what reaches
// the model" sat right above a list of those files under "Blocked from the
// model".
function heldBackBinaries(t) {
  return makeDir(t, {
    'src/index.js': 'const a = 1;\n'.repeat(3200),
    'src/util.js': 'export const b = 2;\n',
    'README.md': '# demo\n',
    'assets/font-a.ttf': Buffer.alloc(1_100_000),
    'assets/font-b.ttf': Buffer.alloc(1_100_000)
  });
}

test('status: the binary sentence is a share of the repository\'s bytes, held back or not, and never about what reaches the model', () => {
  const term = (noise, binary) => [{ id: 'noise', lost: noise }, { id: 'binary', lost: binary }, { id: 'actionable', lost: 0 }];
  const big = { files: 100, bytes: 1024 * 1024 };
  const strong = statusFor(term(0, 10), big);
  const plain = statusFor(term(0, 9.9), big);
  assert.equal(strong, 'Binary files are a large share of the repository\'s bytes, held back or not');
  assert.equal(plain, 'Binary files are a small share of the repository\'s bytes, held back or not');
  for (const sentence of [strong, plain]) {
    assert.doesNotMatch(sentence, /reach the model|dominate/i, sentence);
  }
  // The selection logic is the one of 0.10.1: noise wins a tie, the ceiling of
  // the strong wording is still half.
  assert.equal(statusFor(term(10, 10), big), 'A little fixable noise found');
  assert.equal(statusFor(term(0, 0.1), big), plain);
});

test('status: a report that holds every binary file back still names the binary share, without contradicting its own blocked list', (t) => {
  const root = heldBackBinaries(t);
  const report = JSON.parse(run(root, ['--json']));
  const text = run(root, []);

  const textFiles = ['src/index.js', 'src/util.js', 'README.md'];
  assert.equal(report.allowedBytes, textFiles.reduce((sum, name) => sum + fs.statSync(path.join(root, name)).size, 0), 'only the three text files reach the model');
  assert.equal(report.effectiveScore, 100);
  assert.equal(report.healthScore, 80, 'the binary term is at its ceiling on the repository\'s own bytes');
  assert.equal(report.status, 'Binary files are a large share of the repository\'s bytes, held back or not');
  assert.ok(text.includes(`Status: ${report.status}`));
  // The same files, right below, are listed as held back.
  assert.match(text, /Blocked from the model:\n- assets\/font-a\.ttf/);
  assert.doesNotMatch(text, /What reaches the model: (?!100\/100)/);
});

test('--explain: a blocked file whose allowance leaves the score alone shows the bytes that would reach the model', (t) => {
  // A 2.2 MB font behind the size limit; the bytes that already reach the model
  // are mostly a binary logo, so "what reaches the model" is at the binary
  // floor and cannot fall further. The score stays, the bytes do not.
  const fontBytes = 2_200_000;
  const root = makeDir(t, {
    'src/index.js': 'const a = 1;\n'.repeat(3200),
    'README.md': '# demo\n',
    'assets/logo.png': Buffer.alloc(900 * 1024),
    'assets/font.ttf': Buffer.alloc(fontBytes)
  });
  const report = JSON.parse(run(root, ['--json']));
  const explained = JSON.parse(run(root, ['--json', '--explain', 'assets/font.ttf']));
  const text = run(root, ['--explain', 'assets/font.ttf']);

  assert.equal(explained.blocked, true);
  assert.equal(explained.scoreImpact.points, 0);
  assert.equal(explained.scoreImpact.effectiveScore, explained.scoreImpact.effectiveScoreIfAllowed);
  assert.match(text, /Score impact: allowing it would not change what reaches the model \(\d+\/100\)\.\n/);
  const line = `Bytes reaching the model: ${group(report.allowedBytes)} -> ${group(report.allowedBytes + fontBytes)} if allowed (+${group(fontBytes)}, this file). The score does not move; the bytes do.`;
  assert.ok(text.includes(line), `the byte line is missing or wrong. Output:\n${text}`);
});

test('--explain: when allowing the file costs points, the bytes are on their own line next to the score', (t) => {
  const lockBytes = 36_038;
  const root = makeDir(t, {
    'src/index.js': 'const a = 1;\n'.repeat(3200),
    'package-lock.json': 'x'.repeat(lockBytes)
  });
  const report = JSON.parse(run(root, ['--json']));
  const text = run(root, ['--explain', 'package-lock.json']);

  assert.match(text, /Score impact: allowing it would cost \d+ points \(\d+\/100 -> \d+\/100\)\.\n/);
  const line = `Bytes reaching the model: ${group(report.allowedBytes)} -> ${group(report.allowedBytes + lockBytes)} if allowed (+${group(lockBytes)}, this file).`;
  assert.ok(text.includes(line), text);
  // No "the score does not move" where it does.
  assert.doesNotMatch(text, /The score does not move/);
});

test('--explain: a binary file that reaches the model says what holding it back does to the bytes', (t) => {
  const logoBytes = 900 * 1024;
  const root = makeDir(t, {
    'src/index.js': 'const a = 1;\n'.repeat(3200),
    'README.md': '# demo\n',
    'assets/logo.png': Buffer.alloc(logoBytes)
  });
  const report = JSON.parse(run(root, ['--json']));
  const text = run(root, ['--explain', 'assets/logo.png']);

  assert.match(text, /Verdict: not blocked/);
  assert.ok(text.includes(`Bytes reaching the model: ${group(report.allowedBytes)} -> ${group(report.allowedBytes - logoBytes)} if held back (-${group(logoBytes)}, this file).`), text);
});

test('--explain: the token range has thousands separators and says it is estimated from bytes, with the ratio the numbers use', () => {
  const explained = JSON.parse(run(demo, ['--json', '--explain', 'package-lock.json']));
  const text = run(demo, ['--explain', 'package-lock.json']);
  const { size, tokenEstimate } = explained;

  const match = /Size: (.+?) \(~([\d,]+)–([\d,]+) tokens, estimated from the bytes at ([\d.]+)–([\d.]+) bytes per token\)/.exec(text);
  assert.notEqual(match, null, `the Size line does not say where the range comes from:\n${text}`);
  assert.equal(match[1], formatBytes(size));
  assert.equal(match[2], group(tokenEstimate.min));
  assert.equal(match[3], group(tokenEstimate.max));
  // The ratio the sentence names is the one the estimate was converted with.
  const low = match[4];
  const high = match[5];
  assert.equal(Number(low) < Number(high), true);
  assert.equal(Math.round(size / Number(high)), tokenEstimate.min);
  assert.equal(Math.round(size / Number(low)), tokenEstimate.max);
});

test('MCP: both tools carry annotations.readOnlyHint and no hint that was not measured', () => {
  assert.deepEqual(mcp.TOOLS.map((tool) => tool.name), ['scan_repository', 'explain_path']);
  assert.deepEqual(mcp.TOOLS.map((tool) => tool.annotations), [{ readOnlyHint: true }, { readOnlyHint: true }]);
});

test('MCP: tools/list over stdio returns the read-only annotation, asked with raw JSON-RPC', { timeout: 30000 }, async (t) => {
  // No SDK on this side: the same lines any client sends.
  const child = spawn(process.execPath, ['-e', mcpServerScript([demo])], { stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => child.kill());
  let out = '';
  child.stdout.on('data', (chunk) => { out += chunk; });
  const until = async (check) => {
    for (let waited = 0; waited < 200 && !check(); waited += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(check(), `no answer arrived. stdout so far:\n${out}`);
  };
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

  send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '1' } } });
  await until(() => out.includes('"id":1'));
  send({ method: 'notifications/initialized' });
  send({ id: 2, method: 'tools/list' });
  await until(() => out.includes('"id":2'));
  child.kill();

  const listed = out.split('\n').filter((line) => line.includes('"id":2')).map((line) => JSON.parse(line))[0];
  assert.deepEqual(
    listed.result.tools.map((tool) => ({ name: tool.name, annotations: tool.annotations })),
    [
      { name: 'scan_repository', annotations: { readOnlyHint: true } },
      { name: 'explain_path', annotations: { readOnlyHint: true } }
    ]
  );
});
