'use strict';

// The reason `--write` gives for a score that does not move has to count
// the files the rules it adds hold back, not every suggestion (acceptance
// FAIL-2).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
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
test('FAIL-2: the reason line counts the files the added rules hold back, not the suggestions left out', (t) => {
  // `other.pem` is the one rule added. `server.key` is also suggested and
  // would hold back a file, but it is left out because `!server.key` lets
  // that file through.
  const dir = fixture(t, { ...mixedFiles(), '.aiignore': '*.key\n!server.key\n' });
  const dry = run([dir, '--write', '--dry-run'], dir).stdout;
  assert.match(dry, /^Would add 1 rule\(s\) to \.aiignore \(dry run, nothing written\)\.$/m);
  assert.match(dry, /^They do not change the score at strength 3: the 1 file they would hold back costs no points\.$/m);

  const real = run([dir, '--write'], dir).stdout;
  assert.match(real, /^Added 1 rule\(s\) to \.aiignore\.$/m);
  assert.match(real, /^They do not change the score at strength 3: the 1 file they hold back costs no points\.$/m);
  assert.equal(fs.readFileSync(path.join(dir, '.aiignore'), 'utf8'), '*.key\n!server.key\nother.pem\n');
});

test('FAIL-2: with two added rules that hold back two files, the count is two', (t) => {
  const dir = fixture(t, { 'a.pem': PEM, 'b.pem': PEM, 'src/a.js': text(2000) });
  const plan = writePlan(dir);
  assert.deepEqual(plan.added, ['a.pem', 'b.pem']);
  const dry = run([dir, '--write', '--dry-run'], dir).stdout;
  assert.match(dry, /^They do not change the score at strength 3: the 2 files they would hold back cost no points\.$/m);
});

