'use strict';

// A wildcard such as `*.png` also matches hand-written source kept under
// a directory named like an image: an unanchored pattern matches any path
// segment. The rule is checked against every scanned path before it is
// suggested (review of PR #298, P2).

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

test('P2-2: a wildcard that would also match source under a directory named like an image is replaced by the file\'s own path', (t) => {
  const dir = fixture(t, {
    'src/app.js': text(100 * KB),
    'logo.png': image(300 * KB, 1),
    'source.png/app.js': text(10 * KB)
  });
  assert.deepEqual(reportOf(dir).suggestedAiignore, ['/logo.png']);

  assert.equal(run([dir, '--write'], dir).status, 0);
  assert.equal(fs.readFileSync(path.join(dir, '.aiignore'), 'utf8').includes('/logo.png'), true);
  // The rule holds the image back and leaves the hand-written source alone.
  const after = reportOf(dir);
  assert.ok(after.blockedDetails.some((item) => item.path === 'logo.png'));
  assert.equal(after.blockedDetails.some((item) => item.path === 'source.png/app.js'), false);
  assert.match(run([dir, '--explain', 'source.png/app.js'], dir).stdout, /^Verdict: not blocked$/m);
});

test('P2-2: the fallback names each file, largest first, within the limit of three rules', (t) => {
  const dir = fixture(t, {
    'src/app.js': text(100 * KB),
    'logo.png': image(400 * KB, 1),
    'b.png': image(300 * KB, 2),
    'c.png': image(200 * KB, 3),
    'd.png': image(100 * KB, 4),
    'assets.png/notes.md': text(1000)
  });
  assert.deepEqual(reportOf(dir).suggestedAiignore, ['/logo.png', '/b.png', '/c.png']);
  assert.equal(run([dir, '--write'], dir).status, 0);
  const after = reportOf(dir);
  assert.equal(after.blockedDetails.some((item) => item.path === 'assets.png/notes.md'), false);
});

test('P2-2: a wildcard whose only matches are binary files stays a wildcard', (t) => {
  // The 2 MB image is held back by the strength already; the rule is still `*.png`.
  const dir = fixture(t, { 'src/app.js': text(100 * KB), 'big.png': image(2 * 1024 * KB, 1), 'logo.png': image(30 * KB, 2) });
  assert.deepEqual(reportOf(dir).suggestedAiignore, ['*.png']);
});
