'use strict';

// The "Where the points go" lines (0.9.1, B-020): until 0.9.0 a dash was
// printed as the column separator in front of an already negative number,
// `context noise  - -3.9 / 60`, and a lost number read as a gained one.
// Both tests failed on 0.9.0.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('child_process');

const bin = path.join(__dirname, '..', 'bin', 'ai-context-doctor.js');
const lf = (text) => String(text).replace(/\r\n/g, '\n');
const KB = 1024;

function fixture(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acd-run-friction-'));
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
  return { status: result.status, stdout: lf(result.stdout), stderr: lf(result.stderr) };
}

const reportOf = (dir, extra = []) => JSON.parse(run([...extra, '--json', dir], dir).stdout);
const explainOf = (dir, file) => JSON.parse(run([dir, '--json', '--explain', file], dir).stdout);
const sorted = (list) => [...list].sort();
const lostOf = (report, id) => report.scoreBreakdown.find((item) => item.id === id).lost;
const text = (bytes) => 'x'.repeat(bytes);

function fixture(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acd-breakdown-'));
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
  return { status: result.status, stdout: lf(result.stdout), stderr: lf(result.stderr) };
}


test('the breakdown prints one minus sign per lost number and a plain 0', (t) => {
  const dir = fixture(t, {
    'src/app.js': text(1000 * KB),
    'package-lock.json': text(30 * KB),
    'a.png': Buffer.alloc(300 * KB, 1)
  });
  const screen = run([dir], dir).stdout;
  assert.doesNotMatch(screen, /- -/);
  assert.doesNotMatch(screen, /--\d/);
  assert.match(screen, /^ {2}context noise {2,}-\d+(\.\d)? \/ 60$/m);
  assert.match(screen, /^ {2}binary payloads {2,}-20 \/ 20$/m);
  assert.match(screen, /^ {2}actionable rules {2,}0 \/ 15$/m);
  // The JSON number is the same as before: a positive `lost`.
  const report = reportOf(dir);
  assert.ok(lostOf(report, 'noise') > 0 && lostOf(report, 'binary') === 20 && lostOf(report, 'actionable') === 0);
});

test('the breakdown prints the full loss of a term as one number', (t) => {
  const files = {};
  for (let index = 1; index <= 6; index += 1) files[`logs/run-${index}.log`] = text(20 * KB);
  const screen = run([fixture(t, files)]).stdout;
  assert.match(screen, /^ {2}context noise {2,}-60 \/ 60$/m);
  assert.doesNotMatch(screen, /- -|-60 \/ 60.*-/);
});
