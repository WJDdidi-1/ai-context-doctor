'use strict';

// The default `--write` text names each suggestion it leaves out and why,
// as the README and CHANGELOG say it does (acceptance FAIL-3).
const os = require('node:os');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('child_process');

const bin = path.join(__dirname, '..', 'bin', 'ai-context-doctor.js');
const text = (bytes) => 'x'.repeat(bytes);
const KEY = 'k'.repeat(64);
const PEM = '-----BEGIN CERTIFICATE-----\n' + 'p'.repeat(1200);

function fixture(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acd-write-withheld-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(dir, ...name.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  return dir;
}

function run(args, cwd) {
  const result = spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return { status: result.status, stdout: String(result.stdout).replace(/\r\n/g, '\n'), stderr: String(result.stderr) };
}

function writePlan(dir) {
  const result = run(['--write', '--dry-run', '--json', dir], dir);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout).write;
}

const mixedFiles = () => ({
  'server.key': KEY,
  'certs/client.key': KEY,
  'other.pem': PEM,
  'src/a.js': text(2000)
});
test('FAIL-3: the default text names each suggestion left out as covered', (t) => {
  const dir = fixture(t, {
    'server.key': KEY,
    'certs/client.key': KEY,
    'src/a.js': text(2000),
    'package-lock.json': text(5000),
    '.aiignore': '# existing\n*.key\n'
  });
  const dry = run([dir, '--write', '--dry-run'], dir).stdout;
  assert.match(dry, /^2 suggestions are already covered by a rule in \.aiignore; would not be added: client\.key, server\.key\.$/m);
  const real = run([dir, '--write'], dir).stdout;
  assert.match(real, /^2 suggestions are already covered by a rule in \.aiignore; not added: client\.key, server\.key\.$/m);
});

test('FAIL-3: the default text names the suggestion left out because a `!` rule lets its file through', (t) => {
  const dir = fixture(t, {
    'server.key': KEY,
    'certs/client.key': KEY,
    'src/a.js': text(2000),
    'package-lock.json': text(5000),
    '.aiignore': '*.key\n!server.key\n'
  });
  const screen = run([dir, '--write', '--dry-run'], dir).stdout;
  assert.match(screen, /^1 suggestion matches a file that a `!` rule in \.aiignore lets through; would not be added: server\.key\.$/m);
});

test('FAIL-3: beyond five names the line says how many are left and where the list is', (t) => {
  const files = { 'src/a.js': text(2000), 'package-lock.json': text(5000), '.aiignore': '*.key\n' };
  for (let index = 1; index <= 9; index += 1) files[`k${index}.key`] = KEY;
  const dir = fixture(t, files);
  const plan = writePlan(dir);
  assert.equal(plan.withheld.length, 9);
  const screen = run([dir, '--write', '--dry-run'], dir).stdout;
  assert.match(screen, /^9 suggestions are already covered by a rule in \.aiignore; would not be added: k1\.key, k2\.key, k3\.key, k4\.key, k5\.key, and 4 more in `write\.withheld` in the --json output\.$/m);
});

