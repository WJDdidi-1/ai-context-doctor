'use strict';

// The first run on a repository that lost points for binary payloads, the two
// lines of the report that read wrong, and `--write` next to rules that
// already cover a suggestion (0.9.1, B-020). Each test failed on 0.9.0.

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

// Binary files that reach the model (under the 1 MB limit) and one that does not.
const imageFiles = {
  'src/app.py': text(200 * KB),
  'a.png': Buffer.alloc(300 * KB, 1),
  'b.png': Buffer.alloc(300 * KB, 2),
  'c.png': Buffer.alloc(300 * KB, 3),
  'big.tif': Buffer.alloc(1500 * KB, 4)
};

test('binary payloads that reach the model get a rule, and the rule changes what reaches the model, not health', (t) => {
  const dir = fixture(t, imageFiles);
  const before = reportOf(dir);
  assert.equal(lostOf(before, 'binary'), 20);
  assert.deepEqual(before.suggestedAiignore, ['*.png']);

  const screen = run([dir], dir).stdout;
  assert.doesNotMatch(screen, /No suggestions yet\./);
  assert.match(screen, /1 rule would change what reaches the model by \+\d+ points at strength 3\./);

  const written = run([dir, '--write'], dir);
  assert.equal(written.status, 0, written.stderr);
  assert.equal(fs.readFileSync(path.join(dir, '.aiignore'), 'utf8').includes('*.png'), true);
  const after = reportOf(dir);
  // A rule keeps bytes from the model; the repository still holds them.
  assert.equal(after.healthScore, before.healthScore);
  assert.equal(after.binaryBytes, before.binaryBytes);
  assert.ok(after.effectiveScore > before.effectiveScore);
});

test('--explain calls a binary file what it is and says what holding it back would change', (t) => {
  // One 300 KB image next to 400 KB of source: holding it back takes the
  // binary share from 43 % to 0, which is the whole 20 points.
  const dir = fixture(t, { 'src/app.py': text(400 * KB), 'a.png': Buffer.alloc(300 * KB, 1) });
  const screen = run([dir, '--explain', 'a.png'], dir).stdout;
  assert.doesNotMatch(screen, /ordinary source file/);
  assert.match(screen, /^Verdict: not blocked$/m);
  assert.match(screen, /^Why: binary payload by extension/m);
  assert.match(screen, /counts in the binary payloads term/);
  assert.match(screen, /AI Context Health stays at 80\/100/);
  assert.match(screen, /^Category: binary payloads/m);

  const json = explainOf(dir, 'a.png');
  assert.equal(json.kind, 'binary');
  assert.equal(json.binary, true);
  assert.equal(json.blocked, false);
  assert.equal(json.scoreImpact.heldBackPoints, 20);
  assert.equal(json.scoreImpact.effectiveScoreIfHeldBack, 100);
});

test('--explain on a binary file the strength already holds back offers no rule and no gain', (t) => {
  const dir = fixture(t, imageFiles);
  const screen = run([dir, '--explain', 'big.tif'], dir).stdout;
  assert.match(screen, /^Verdict: blocked$/m);
  assert.match(screen, /skips files over 1\.00 MB/);
  assert.doesNotMatch(screen, /held it back would change/);
  assert.match(screen, /^Why: binary payload by extension/m);
});

test('a binary file that reaches the model alone is reported honestly when one file cannot move the score', (t) => {
  // Three files of 300 KB: the binary term is at its cap, so holding back one
  // of them leaves the share above the cap.
  const dir = fixture(t, { 'src/app.py': text(400 * KB), 'a.png': Buffer.alloc(300 * KB, 1), 'b.png': Buffer.alloc(300 * KB, 2) });
  const json = explainOf(dir, 'a.png');
  assert.equal(json.scoreImpact.heldBackPoints, 0);
  assert.match(run([dir, '--explain', 'a.png'], dir).stdout, /would not change what reaches the model \(80\/100\)/);
});

test('when every binary file is already held back, no rule is suggested and the screen says why', (t) => {
  const dir = fixture(t, { 'src/app.py': text(200 * KB), 'src/lib.py': text(10 * KB), 'src/util.py': text(10 * KB), 'big.png': Buffer.alloc(2 * 1024 * KB, 1) });
  const report = reportOf(dir);
  assert.equal(lostOf(report, 'binary'), 20);
  assert.equal(report.effectiveScore, 100);
  assert.deepEqual(report.suggestedAiignore, []);
  const screen = run([dir], dir).stdout;
  assert.doesNotMatch(screen, /No suggestions yet\./);
  assert.match(screen, /Binary payloads cost 20 of 20 points of AI Context Health\./);
  assert.match(screen, /every binary file is already held back/);
  assert.match(screen, /only removing them from the repository raises it/);
});

test('a 504-byte PNG in a tiny repository still costs the full term, and the rule keeps the spelling of the file', (t) => {
  const dir = fixture(t, { 'a.js': text(1024), 'LOGO.PNG': Buffer.alloc(504, 1) });
  const report = reportOf(dir);
  assert.equal(lostOf(report, 'binary'), 20);
  // `.aiignore` matching is case-sensitive: `*.png` would not match `LOGO.PNG`.
  assert.deepEqual(report.suggestedAiignore, ['*.PNG']);
  assert.equal(explainOf(dir, 'LOGO.PNG').kind, 'binary');
});

test('a text vector is not a binary payload: since 0.9.3 it is reported as a text-format image payload, and still not scored', (t) => {
  const dir = fixture(t, { 'src/app.js': text(50 * KB), 'ext/logo.svg': `<svg>${text(420 * KB)}`, 'img/a.eps': `%!PS\n${text(116 * KB)}` });
  const report = reportOf(dir);
  assert.equal(report.binaryBytes, 0);
  assert.equal(report.healthScore, 100);
  assert.deepEqual(report.suggestedAiignore, []);
  // Both files are over 64 KB and reach the model, so the report lists them;
  // that line costs no points and suggests no rule (test/text-image-payloads.test.js).
  assert.equal(report.textImagePayloads.files, 2);
  assert.equal(explainOf(dir, 'ext/logo.svg').kind, 'text-image');
});

function logsFixture(t, count) {
  const files = { 'src/app.js': text(900 * KB) };
  for (let index = 1; index <= count; index += 1) files[`logs/run-${index}.log`] = text(500);
  return fixture(t, files);
}

test('the "more" line counts the files left out and names the JSON field that holds them', (t) => {
  const dir = logsFixture(t, 6);
  const screen = run([dir], dir).stdout;
  assert.match(screen, /^ {2}\.\.\. and 1 more blocked file: the full list is `blockedDetails` in the --json output\.$/m);
  assert.equal(reportOf(dir).blockedDetails.length, 6);
});

test('the "more" line is plural and absent with five or fewer blocked files', (t) => {
  assert.match(run([logsFixture(t, 8)]).stdout, /^ {2}\.\.\. and 3 more blocked files: the full list is `blockedDetails` in the --json output\.$/m);
  assert.doesNotMatch(run([logsFixture(t, 5)]).stdout, /more blocked file/);
});

// --write next to rules that already cover a suggestion.

const keyFiles = (extra = {}) => ({
  'server.key': 'KEY\n',
  'certs/client.key': 'KEY\n',
  'src/app.js': text(2000),
  'package-lock.json': text(5000),
  ...extra
});

function writePlan(dir, extra = []) {
  const result = run([...extra, '--write', '--dry-run', '--json', dir], dir);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout).write;
}

test('--write does not append a file name that a wildcard rule already covers', (t) => {
  const dir = fixture(t, keyFiles({ '.aiignore': '# keys are handled\n*.key\n' }));
  const plan = writePlan(dir);
  assert.deepEqual(plan.added, ['package-lock.json']);
  assert.deepEqual(plan.withheld, [['client.key', 'covered'], ['server.key', 'covered']]);

  assert.equal(run([dir, '--write'], dir).status, 0);
  assert.equal(fs.readFileSync(path.join(dir, '.aiignore'), 'utf8'), '# keys are handled\n*.key\npackage-lock.json\n');
  // The second run adds nothing.
  assert.deepEqual(writePlan(dir).added, []);
  // The two names stay suggested and stay covered; neither is written again.
  assert.deepEqual(writePlan(dir).withheld, [['client.key', 'covered'], ['server.key', 'covered']]);
});

test('--write does not append a file name that a directory rule already covers', (t) => {
  const dir = fixture(t, keyFiles({ '.aiignore': 'tests/certs/\n' }));
  // The keys sit at the root and under `certs/`, so give them the directory.
  fs.rmSync(path.join(dir, 'server.key'));
  fs.rmSync(path.join(dir, 'certs', 'client.key'));
  fs.mkdirSync(path.join(dir, 'tests', 'certs', 'valid'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'tests', 'certs', 'valid', 'server.key'), 'KEY\n');
  fs.writeFileSync(path.join(dir, 'tests', 'certs', 'client.key'), 'KEY\n');
  const plan = writePlan(dir);
  assert.deepEqual(plan.added, ['package-lock.json']);
  assert.deepEqual(plan.withheld, [['client.key', 'covered'], ['server.key', 'covered']]);
  const screen = run([dir, '--write'], dir).stdout;
  assert.match(screen, /^2 suggestions are already covered by a rule in \.aiignore; not added: client\.key, server\.key\.$/m);
  assert.equal(fs.readFileSync(path.join(dir, '.aiignore'), 'utf8'), 'tests/certs/\npackage-lock.json\n');
});

test('a file a `!` rule lets through is not covered, and --write does not add a rule after it', (t) => {
  const dir = fixture(t, keyFiles({ '.aiignore': '*.key\n!server.key\n' }));
  const plan = writePlan(dir);
  assert.deepEqual(plan.added, ['package-lock.json']);
  assert.deepEqual(plan.withheld, [['client.key', 'covered'], ['server.key', 'released']]);
  const screen = run([dir, '--write', '--dry-run'], dir).stdout;
  assert.match(screen, /^1 suggestion matches a file that a `!` rule in \.aiignore lets through; would not be added: server\.key\.$/m);
});

test('an anchored rule covers the root only; a suggestion for a deeper file is still added', (t) => {
  const covered = fixture(t, keyFiles({ '.aiignore': '/server.key\n', 'server.key': 'KEY\n' }));
  const files = keyFiles({ '.aiignore': '/server.key\n', 'certs/server.key': 'KEY\n' });
  fs.rmSync(path.join(covered, 'certs'), { recursive: true, force: true });
  assert.deepEqual(writePlan(covered).withheld, [['server.key', 'covered']]);
  const deeper = fixture(t, files);
  const plan = writePlan(deeper);
  assert.ok(plan.added.includes('server.key'), JSON.stringify(plan));
});

test('a rule is case-sensitive: `*.key` does not cover `server.KEY`', (t) => {
  const dir = fixture(t, keyFiles({ '.aiignore': '*.key\n', 'UP/server.KEY': 'KEY\n' }));
  const plan = writePlan(dir);
  assert.deepEqual(sorted(plan.added), ['package-lock.json', 'server.KEY']);
  assert.deepEqual(plan.withheld, [['client.key', 'covered'], ['server.key', 'covered']]);
});

test('`dist/` plus a hand-written file under it: nothing added covers the hand-written file', (t) => {
  const dir = fixture(t, {
    '.aiignore': 'dist/\n',
    'dist/app.min.js': text(3000),
    'dist/a.js': text(2000),
    'src/app.js': text(400 * KB)
  });
  const plan = writePlan(dir);
  assert.deepEqual(plan.added, []);
  assert.deepEqual(plan.withheld, [['dist/app.min.js', 'covered']]);
});

test('a comment-only .aiignore covers nothing, and no .aiignore is created with the header', (t) => {
  const comments = fixture(t, keyFiles({ '.aiignore': '# nothing here\n\n' }));
  const plan = writePlan(comments);
  assert.deepEqual(sorted(plan.added), ['client.key', 'package-lock.json', 'server.key']);
  assert.deepEqual(plan.withheld, []);
  assert.equal(plan.created, false);

  const none = fixture(t, keyFiles());
  const dry = writePlan(none);
  assert.equal(dry.created, true);
  assert.equal(dry.written, false);
  assert.equal(fs.existsSync(path.join(none, '.aiignore')), false);
  assert.equal(run([none, '--write'], none).status, 0);
  const content = fs.readFileSync(path.join(none, '.aiignore'), 'utf8');
  assert.match(content, /^# Files that waste an AI coding agent's context\.\n# Generated by ai-context-doctor\. Review before committing\.\n\n/);
  const lines = content.split('\n').filter((line) => line !== '');
  assert.deepEqual(lines.slice(2).sort(), ['client.key', 'package-lock.json', 'server.key']);
  assert.match(run([none, '--write', '--dry-run'], none).stdout, /^\.aiignore already covers every suggestion\.$/m);
});
