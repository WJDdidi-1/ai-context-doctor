'use strict';

// A `!` line is the user letting a file through on purpose, whether or
// not a rule above it had blocked the file. `--write` must not add a rule
// after it that blocks the file again (review of PR #298, P2).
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
test('P2-1: a lone `!logo.png` with no rule above it keeps --write from adding `*.png`', (t) => {
  const dir = fixture(t, { '.aiignore': '!logo.png\n', 'src/app.js': text(100 * 1024), 'logo.png': Buffer.alloc(20 * 1024, 1) });
  const plan = writePlan(dir);
  assert.deepEqual(plan.added, []);
  assert.deepEqual(plan.withheld, [['*.png', 'released']]);
  assert.match(run([dir, '--write', '--dry-run'], dir).stdout, /^1 suggestion matches a file that a `!` rule in \.aiignore lets through; would not be added: \*\.png\.$/m);

  assert.equal(run([dir, '--write'], dir).status, 0);
  assert.equal(fs.readFileSync(path.join(dir, '.aiignore'), 'utf8'), '!logo.png\n');
  // The file the user allowed still reaches the model.
  const after = JSON.parse(run([dir, '--json'], dir).stdout);
  assert.equal(after.blockedDetails.some((item) => item.path === 'logo.png'), false);
});

test('P2-1: two `!` lines that both match are read as an exception too', (t) => {
  const dir = fixture(t, { '.aiignore': '!*.png\n!logo.png\n', 'src/app.js': text(100 * 1024), 'logo.png': Buffer.alloc(20 * 1024, 1) });
  assert.deepEqual(writePlan(dir).withheld, [['*.png', 'released']]);
});
