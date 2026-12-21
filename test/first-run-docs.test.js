'use strict';

// The first run, as a new reader meets it: the command the README shows, what
// `--help` says about itself, and whether the first screen explains the
// "strength" the report keeps naming. The statements about the strength are
// checked against the CLI, not only against the text.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const bin = path.join(root, 'bin', 'ai-context-doctor.js');
// A Windows checkout carries CRLF line ends; compare with LF everywhere.
const lf = (text) => String(text).replace(/\r\n/g, '\n');
const read = (name) => lf(fs.readFileSync(path.join(root, name), 'utf8'));
const FIRST_SCREENS = [
  ['README.md', '## On real repositories'],
  ['docs/README.zh-CN.md', '## 在真实仓库上']
];

function help(...args) {
  const result = spawnSync(process.execPath, [bin, '--help', ...args], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return lf(result.stdout);
}

test('--help shows the command the README shows, not a path inside the package', () => {
  const output = help();
  assert.match(output, /^Usage:$/m, 'smoke test looks for this heading');
  assert.match(output, /^ {2}npx -y ai-context-doctor \[directory\]$/m);
  assert.doesNotMatch(output, /node bin\/ai-context-doctor\.js/, 'a reader who ran npx has no such file');
});

test('--help says where the strength comes from and that no option sets it', () => {
  const output = help();
  assert.match(output, /\.aiignore\.policy\.json/);
  assert.match(output, /no command-line option/);
});

for (const [name, firstScreenEndsAt] of FIRST_SCREENS) {
  test(`${name}: every npx command carries -y`, () => {
    // Without -y, npm stops the first run to ask "Ok to proceed?".
    assert.doesNotMatch(read(name), /npx ai-context-doctor/);
    assert.match(read(name), /npx -y ai-context-doctor/);
  });

  test(`${name}: the first screen says what the strength is, its default and where to change it`, () => {
    const firstScreen = read(name).slice(0, read(name).indexOf(firstScreenEndsAt));
    assert.match(firstScreen, /\.aiignore\.policy\.json/);
    assert.match(firstScreen, /Balanced/);
  });
}

test('what the first screen says about the strength is what the CLI does', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aicd-strength-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'x'.repeat(1000));
  fs.writeFileSync(path.join(dir, 'package-lock.json'), 'y'.repeat(4096));

  const report = (extra = []) => {
    const result = spawnSync(process.execPath, [bin, ...extra, dir], { encoding: 'utf8' });
    return { status: result.status, stdout: lf(result.stdout), stderr: lf(result.stderr) };
  };

  // The default is 3, Balanced, with no policy file.
  assert.match(report().stdout, /strength 3 \(Balanced\)/);
  assert.match(report().stdout, /^At strength 3 /m);

  // The policy file in the scanned directory is what changes it.
  fs.writeFileSync(path.join(dir, '.aiignore.policy.json'), JSON.stringify({ level: 1 }));
  assert.match(report().stdout, /strength 1 \(Off\)/);

  // And no option does.
  const rejected = report(['--level', '3']);
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /Unknown option: --level/);
});
