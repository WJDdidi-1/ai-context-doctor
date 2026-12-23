'use strict';

// Which binary payloads get a suggested rule (acceptance FAIL-1). The
// first 0.9.1 cut looked at each extension on its own and at its share of
// the scanned bytes: two small extensions that together cost points got
// nothing, a small image next to a large held-back lockfile got nothing
// either, and the line that explained it said the wrong thing.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('child_process');

const bin = path.join(__dirname, '..', 'bin', 'ai-context-doctor.js');
const KB = 1024;
const text = (bytes) => 'x'.repeat(bytes);
const image = (bytes, fill) => Buffer.alloc(bytes, fill);

function fixture(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acd-binary-scope-'));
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

const reportOf = (dir) => JSON.parse(run([dir, '--json'], dir).stdout);
const sorted = (list) => [...list].sort();
const lostOf = (report, id, list = report.scoreBreakdown) => list.find((item) => item.id === id).lost;

test('FAIL-1: two extensions that each fall short of the floor but together reach it both get a rule', (t) => {
  // The acceptance fixture: 100,000 B of source and one 800 B image per
  // extension spelling. The reaching binary bytes are 1.6 % of what reaches
  // the model, and one rule alone takes that under the floor.
  const dir = fixture(t, {
    'src/a.js': text(100000),
    'a.PNG': image(800, 1),
    'b.png': image(800, 2)
  });
  const before = reportOf(dir);
  assert.equal(before.binaryBytes, 1600);
  assert.equal(lostOf(before, 'binary'), 1.3);
  assert.deepEqual(sorted(before.suggestedAiignore), ['*.PNG', '*.png']);

  const screen = run([dir], dir).stdout;
  assert.doesNotMatch(screen, /under 1%/);
  assert.match(screen, /^2 rules would change what reaches the model by \+1 points at strength 3\.$/m);

  assert.equal(run([dir, '--write'], dir).status, 0);
  const after = reportOf(dir);
  // Rules keep bytes from the model; the repository is unchanged.
  assert.equal(after.healthScore, before.healthScore);
  assert.equal(after.binaryBytes, before.binaryBytes);
  assert.equal(before.effectiveScore, 99);
  assert.equal(after.effectiveScore, 100);
});

test('FAIL-1: the floor is taken on the bytes that reach the model, so a small image next to a held-back lockfile gets its rule', (t) => {
  // 4 KB is 0.17 % of the scanned bytes and 1.3 % of what reaches the model.
  const dir = fixture(t, {
    'package-lock.json': text(2 * 1024 * KB),
    'src/app.js': text(300 * KB),
    'logo.png': image(4 * KB, 3)
  });
  // The lockfile gets its own suggestion; it is held back by the strength already.
  const before = reportOf(dir);
  assert.deepEqual(before.suggestedAiignore.filter((rule) => rule.startsWith('*.')), ['*.png']);
  assert.ok(lostOf(before, 'binary', before.effectiveBreakdown) > 0);
  assert.equal(run([dir, '--write'], dir).status, 0);
  const after = reportOf(dir);
  assert.equal(lostOf(after, 'binary', after.effectiveBreakdown), 0);
  assert.ok(after.effectiveScore > before.effectiveScore);
});

test('FAIL-1: an extension whose rule alone leaves the share above the floor is not suggested next to one that does', (t) => {
  const dir = fixture(t, {
    'src/app.js': text(100 * KB),
    'photo.png': image(50 * KB, 1),
    'favicon.ico': image(100, 2)
  });
  assert.deepEqual(reportOf(dir).suggestedAiignore, ['*.png']);
});

test('FAIL-1: extensions that only reach the floor together are suggested together', (t) => {
  const files = { 'src/app.js': text(100000) };
  for (const [index, extension] of ['jpg', 'gif', 'webp'].entries()) {
    files[`image-${index}.${extension}`] = image(1200, index + 1);
  }
  const dir = fixture(t, files);
  const report = reportOf(dir);
  assert.equal(report.suggestedAiignore.length, 3);
  assert.deepEqual(sorted(report.suggestedAiignore), ['*.gif', '*.jpg', '*.webp']);
  assert.equal(report.suggestedRulesChangeTheScore, true);
  assert.match(run([dir], dir).stdout, /^3 rules would change what reaches the model by \+\d+(?:\.\d)? points at strength 3\.$/m);
  assert.equal(run([dir, '--write'], dir).status, 0);
  assert.equal(lostOf(reportOf(dir), 'binary', reportOf(dir).effectiveBreakdown), 0);
});

test('FAIL-1: still at most three rules, largest first, when a group has more extensions', (t) => {
  const files = { 'src/app.js': text(100 * KB) };
  for (const [index, extension] of ['jpg', 'gif', 'webp', 'bmp', 'tiff'].entries()) {
    files[`image-${index}.${extension}`] = image(10 * KB * (index + 1), index + 1);
  }
  const dir = fixture(t, files);
  assert.deepEqual(reportOf(dir).suggestedAiignore, ['*.tiff', '*.bmp', '*.webp']);
});

test('FAIL-1: when the reaching binary bytes are under the floor share of what reaches the model, the text says so and is right', (t) => {
  // The 2 MB image is held back by the strength; what is left of the binary
  // term is 0.9 % of the bytes that reach the model.
  const dir = fixture(t, { 'src/app.js': text(100 * KB), 'big.png': image(2 * 1024 * KB, 1), 'a.png': image(900, 2) });
  const report = reportOf(dir);
  assert.equal(lostOf(report, 'binary'), 20);
  assert.deepEqual(report.suggestedAiignore, []);
  assert.equal(lostOf(report, 'binary', report.effectiveBreakdown), 0);
  const screen = run([dir], dir).stdout;
  assert.match(screen, /^Binary payloads cost 20 of 20 points of AI Context Health\.$/m);
  assert.match(screen, /^No \.aiignore rule is worth writing for it: the binary files that still reach the model are under 1% of the bytes that reach the model, too little to move what reaches the model\.$/m);
});

test('FAIL-1: when the rule is already in .aiignore and a `!` line lets the file through, the text says that instead of "under 1%"', (t) => {
  const dir = fixture(t, {
    '.aiignore': '*.png\n!logo.png\n',
    'src/app.js': text(100 * KB),
    'logo.png': image(300 * KB, 1)
  });
  const report = reportOf(dir);
  assert.deepEqual(report.suggestedAiignore, []);
  assert.equal(lostOf(report, 'binary', report.effectiveBreakdown), 20);
  const screen = run([dir], dir).stdout;
  assert.doesNotMatch(screen, /under 1%/);
  assert.match(screen, /^No \.aiignore rule is suggested for the 1 binary file that still reaches the model: the rules that would hold them back are already in \.aiignore\.$/m);
});

