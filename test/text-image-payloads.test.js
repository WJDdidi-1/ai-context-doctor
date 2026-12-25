'use strict';

// Large text-format image payloads (0.9.3, B-022 item 4). A one-line SVG of
// 900 KB is text, so it is neither a binary payload nor context noise, and
// until 0.9.2 the report said nothing about it while `--explain` called it an
// ordinary source file. It is reported now, by name and size only, and still
// not scored. Thirteen of the fourteen tests failed on 0.9.2 (`7e3db64`); the
// `--write` one pins what does not change, as do the 504-byte icon and the
// compressed `.svgz` inside their tests.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('child_process');

const bin = path.join(__dirname, '..', 'bin', 'ai-context-doctor.js');
const { explainPath, formatBytes } = require('../lib');

const lf = (text) => String(text).replace(/\r\n/g, '\n');
const KB = 1024;
const text = (bytes) => 'x'.repeat(bytes);
// Each is exactly `bytes` long, and a single line, the way a tool exports one.
const svgOf = (bytes) => `<svg>${text(bytes - 5)}`;
const epsOf = (bytes) => `%!PS\n${text(bytes - 5)}`;
// Many short lines: what a diagram written or edited by hand looks like.
// Exactly `bytes` long.
const handySvg = (bytes) => {
  const open = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300">\n';
  const close = '</svg>\n';
  const line = '  <path d="M12 20 L34 40" stroke="#333" fill="none"/>\n';
  const body = line.repeat(Math.ceil((bytes - open.length - close.length) / line.length));
  return `${open}${body.slice(0, bytes - open.length - close.length)}${close}`;
};

function fixture(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acd-text-image-'));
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
const explainText = (dir, file) => run([dir, '--explain', file], dir).stdout;
const line = (count, bytes) => new RegExp(
  `^Text-format image payloads over 64 KB: ${count} file${count === 1 ? '' : 's'} \\(${formatBytes(bytes).replace('.', '\\.')}\\) · not scored · the full list is \`textImagePayloads\\.list\` in the --json output\\.$`,
  'm'
);
const payloads = {
  'src/app.js': text(50 * KB),
  'ext/logo.svg': svgOf(420 * KB),
  'img/a.eps': epsOf(116 * KB)
};

test('a 504-byte icon is not a payload: no line, health 100, an ordinary file in --explain', (t) => {
  const dir = fixture(t, { 'src/app.js': text(50 * KB), 'icons/check.svg': text(504) });
  const report = reportOf(dir);
  assert.equal(report.healthScore, 100);
  assert.equal(report.binaryBytes, 0);
  assert.deepEqual(report.textImagePayloads, { overBytes: 64 * KB, files: 0, bytes: 0, list: [] });
  assert.doesNotMatch(run([dir], dir).stdout, /Text-format image payloads/);

  const icon = explainOf(dir, 'icons/check.svg');
  assert.equal(icon.kind, 'ordinary');
  assert.equal(icon.textImage, null);
  assert.match(explainText(dir, 'icons/check.svg'), /^Why: ordinary source file$/m);
});

test('a one-line 420 KB SVG and a 116 KB EPS get one line: listed, not scored, no rule suggested', (t) => {
  const dir = fixture(t, payloads);
  const report = reportOf(dir);
  const total = 420 * KB + 116 * KB;
  assert.equal(report.binaryBytes, 0);
  assert.equal(report.healthScore, 100);
  assert.equal(report.effectiveScore, 100);
  assert.equal(report.noisePercent, 0);
  assert.deepEqual(report.suggestedAiignore, []);
  // Largest first.
  assert.deepEqual(report.textImagePayloads, {
    overBytes: 64 * KB,
    files: 2,
    bytes: total,
    list: [{ path: 'ext/logo.svg', bytes: 420 * KB }, { path: 'img/a.eps', bytes: 116 * KB }]
  });

  const screen = run([dir], dir).stdout;
  assert.match(screen, line(2, total));
  // With the other "not scored" lines: after what reaches the model, before the noise estimate.
  assert.ok(screen.indexOf('What reaches the model:') < screen.indexOf('Text-format image payloads'));
  assert.ok(screen.indexOf('Text-format image payloads') < screen.indexOf('Context noise estimate:'));
  assert.match(screen, /^AI Context Health: 100\/100$/m);
});

test('the scores are what the same bytes score under any other text extension', (t) => {
  const shared = {
    'src/app.js': text(200 * KB),
    'package-lock.json': text(3000),
    'a.png': Buffer.alloc(20 * KB, 1),
    'ext/logo.svg': svgOf(300 * KB)
  };
  const asSvg = reportOf(fixture(t, shared));
  const { 'ext/logo.svg': logo, ...rest } = shared;
  const asTxt = reportOf(fixture(t, { ...rest, 'ext/logo.txt': text(logo.length) }));

  const scored = (report) => ({
    healthScore: report.healthScore,
    effectiveScore: report.effectiveScore,
    status: report.status,
    noisePercent: report.noisePercent,
    usefulPercent: report.usefulPercent,
    scoreLost: report.scoreLost,
    effectiveLost: report.effectiveLost,
    binaryBytes: report.binaryBytes,
    scoreBreakdown: report.scoreBreakdown,
    effectiveBreakdown: report.effectiveBreakdown,
    blockedDetails: report.blockedDetails,
    suggestedAiignore: report.suggestedAiignore
  });
  assert.ok(asSvg.healthScore < 100, 'the fixture loses points for something, so "unchanged" is not vacuous');
  assert.deepEqual(scored(asSvg), scored(asTxt));
  // The only difference is the new field.
  assert.equal(asTxt.textImagePayloads.files, 0);
  assert.equal(asSvg.textImagePayloads.files, 1);
});

test('the extension is matched whatever its case: Hero.SVG and Diagram.EPS are payloads', (t) => {
  // Different base names: on a case-insensitive file system `Hero.SVG` would
  // overwrite `hero.svg`.
  const dir = fixture(t, {
    'src/app.js': text(50 * KB),
    'ext/Hero.SVG': svgOf(150 * KB),
    'img/Diagram.EPS': epsOf(90 * KB)
  });
  assert.deepEqual(reportOf(dir).textImagePayloads.list, [
    { path: 'ext/Hero.SVG', bytes: 150 * KB },
    { path: 'img/Diagram.EPS', bytes: 90 * KB }
  ]);
  assert.equal(explainOf(dir, 'ext/Hero.SVG').textImage.extension, 'svg');
  assert.equal(explainOf(dir, 'img/Diagram.EPS').textImage.extension, 'eps');
  assert.match(run([dir], dir).stdout, line(2, 240 * KB));
});

test('a compressed .svgz is not a text payload; a .svg.gz is binary', (t) => {
  const dir = fixture(t, {
    'src/app.js': text(50 * KB),
    'ext/icon.svgz': text(117 * KB),
    'ext/diagram.svg.gz': text(70 * KB)
  });
  const report = reportOf(dir);
  assert.deepEqual(report.textImagePayloads.list, []);
  assert.doesNotMatch(run([dir], dir).stdout, /Text-format image payloads/);

  const gz = explainOf(dir, 'ext/diagram.svg.gz');
  assert.equal(gz.kind, 'binary');
  assert.equal(gz.binary, true);

  // Known gap, left as it is by this change: `.svgz` is not in the list of
  // binary extensions either (`gz` is, `svgz` is not), so until now it is an
  // ordinary file that costs nothing. Adding it there moves the binary term,
  // which this change does not do; see the 0.9.3 CHANGELOG.
  const svgz = explainOf(dir, 'ext/icon.svgz');
  assert.equal(svgz.kind, 'ordinary');
  assert.equal(svgz.binary, false);
  assert.equal(svgz.textImage, null);
});

test('"over 64 KB" is strict: 65,536 bytes is not a payload, 65,537 is', (t) => {
  const dir = fixture(t, { 'a/at-limit.svg': svgOf(64 * KB), 'b/one-over.svg': svgOf(64 * KB + 1) });
  assert.deepEqual(reportOf(dir).textImagePayloads.list, [{ path: 'b/one-over.svg', bytes: 64 * KB + 1 }]);
  assert.equal(explainOf(dir, 'a/at-limit.svg').kind, 'ordinary');
  assert.equal(explainOf(dir, 'b/one-over.svg').kind, 'text-image');
});

test('documentation is not exempt: a hand-written diagram over 64 KB under docs/ is listed, the icon next to it is not', (t) => {
  const dir = fixture(t, {
    'src/app.js': text(50 * KB),
    'docs/architecture.svg': handySvg(70 * KB),
    'docs/icon-check.svg': text(504)
  });
  assert.deepEqual(reportOf(dir).textImagePayloads.list, [{ path: 'docs/architecture.svg', bytes: 70 * KB }]);
  assert.match(run([dir], dir).stdout, line(1, 70 * KB));
  assert.equal(explainOf(dir, 'docs/architecture.svg').kind, 'text-image');
  assert.equal(explainOf(dir, 'docs/icon-check.svg').kind, 'ordinary');
});

test('an export under generated/ is generated output first: held back by the strength, so it is not reported as reaching the model', (t) => {
  const files = { 'src/app.js': text(50 * KB), 'generated/logo.svg': svgOf(300 * KB) };
  const dir = fixture(t, files);
  const report = reportOf(dir);
  assert.equal(report.textImagePayloads.files, 0);
  assert.doesNotMatch(run([dir], dir).stdout, /Text-format image payloads/);
  const explained = explainOf(dir, 'generated/logo.svg');
  assert.equal(explained.kind, 'noise');
  assert.equal(explained.verdict, 'blocked');
  assert.equal(explained.textImage, null);

  // At Off nothing is held back by the strength, so the same file does reach
  // the model, and is then a payload that reaches it.
  fs.writeFileSync(path.join(dir, '.aiignore.policy.json'), JSON.stringify({ level: 1 }));
  assert.deepEqual(reportOf(dir).textImagePayloads.list, [{ path: 'generated/logo.svg', bytes: 300 * KB }]);
  // `--explain` still says generated output first, not text-format image.
  const atOff = explainOf(dir, 'generated/logo.svg');
  assert.equal(atOff.verdict, 'not blocked');
  assert.equal(atOff.kind, 'noise');
  assert.equal(atOff.textImage, null);
  assert.equal(atOff.reason, 'generated file');
});

test('a file the strength already holds back is not reported a second time', (t) => {
  const dir = fixture(t, { 'src/app.js': text(50 * KB), 'ext/huge.svg': svgOf(1500 * KB) });
  const report = reportOf(dir);
  assert.equal(report.textImagePayloads.files, 0);
  assert.deepEqual(report.largeFiles, { files: 1, bytes: 1500 * KB });
  assert.equal(report.blockedDetails[0].levelReason, 'size');
  const screen = run([dir], dir).stdout;
  assert.match(screen, /^Large files over 1 MB: 1 \(1\.46 MB\) · not noise, not scored$/m);
  assert.doesNotMatch(screen, /Text-format image payloads/);

  // `--explain` still says what the file is.
  const explained = run([dir, '--explain', 'ext/huge.svg'], dir).stdout;
  assert.match(explained, /^Verdict: blocked$/m);
  assert.match(explained, /^Rule: strength 3 \(Balanced\) skips files over 1\.00 MB$/m);
  assert.match(explained, /^Why: large text-format image payload \(over 64 KB\): held back, so it does not reach the model · not scored$/m);
  assert.equal(explainOf(dir, 'ext/huge.svg').kind, 'text-image');

  // At Off there is no size limit, so the same file does reach the model, and
  // is then counted in the number of files and in the bytes.
  fs.writeFileSync(path.join(dir, '.aiignore.policy.json'), JSON.stringify({ level: 1 }));
  assert.deepEqual(reportOf(dir).textImagePayloads, {
    overBytes: 64 * KB,
    files: 1,
    bytes: 1500 * KB,
    list: [{ path: 'ext/huge.svg', bytes: 1500 * KB }]
  });
  assert.match(run([dir], dir).stdout, line(1, 1500 * KB));
});

test('held back by a stronger strength or by a rule of the folder: not in the line either', (t) => {
  // Strength 4 skips files over 256 KB.
  const stronger = fixture(t, { 'src/app.js': text(50 * KB), 'ext/logo.svg': svgOf(300 * KB), '.aiignore.policy.json': '{"level":4}' });
  assert.equal(reportOf(stronger).textImagePayloads.files, 0);
  assert.doesNotMatch(run([stronger], stronger).stdout, /Text-format image payloads/);

  const ruled = fixture(t, { 'src/app.js': text(50 * KB), 'ext/logo.svg': svgOf(300 * KB), '.aiignore': 'ext/\n' });
  assert.equal(reportOf(ruled).textImagePayloads.files, 0);
  const explained = explainOf(ruled, 'ext/logo.svg');
  assert.equal(explained.kind, 'text-image');
  assert.equal(explained.verdict, 'blocked');
  assert.equal(explained.rule.rule, 'ext/');

  // A `!` line lets it through again: it reaches the model, so it is back.
  const released = fixture(t, {
    'src/app.js': text(50 * KB),
    'ext/logo.svg': svgOf(300 * KB),
    '.aiignore': '*.svg\n!ext/logo.svg\n'
  });
  assert.equal(explainOf(released, 'ext/logo.svg').kind, 'text-image');
  assert.equal(reportOf(released).textImagePayloads.files, 1);
});

test('a tiny repository: the line does not wait for the 5-file minimum, which only the status words use', (t) => {
  const dir = fixture(t, { 'a.js': 'x\n', 'logo.svg': svgOf(70 * KB) });
  const report = reportOf(dir);
  assert.equal(report.scannedFiles, 2);
  assert.equal(report.healthScore, 100);
  assert.equal(report.status, 'Too little to judge');
  assert.deepEqual(report.textImagePayloads.list, [{ path: 'logo.svg', bytes: 70 * KB }]);
  const screen = run([dir], dir).stdout;
  assert.match(screen, line(1, 70 * KB));
  assert.match(screen, /^Status: Too little to judge$/m);
});

test('--write suggests and adds no rule for a payload', (t) => {
  const dir = fixture(t, payloads);
  const plan = JSON.parse(run(['--write', '--dry-run', '--json', dir], dir).stdout);
  assert.deepEqual(plan.suggestedAiignore, []);
  assert.deepEqual(plan.write.added, []);
  assert.deepEqual(plan.write.withheld, []);
  // Nothing to suggest, so nothing is created, as for any other folder without a suggestion.
  assert.equal(run(['--write', dir], dir).status, 0);
  assert.equal(fs.existsSync(path.join(dir, '.aiignore')), false);
  assert.match(run(['--write', dir], dir).stdout, /^Nothing to suggest for this directory\.$/m);
});

test('--explain calls a payload what it is, in text and as JSON', (t) => {
  const dir = fixture(t, payloads);
  const screen = explainText(dir, 'ext/logo.svg');
  assert.doesNotMatch(screen, /ordinary source file/);
  assert.match(screen, /^Verdict: not blocked$/m);
  assert.match(screen, /^Category: none \(text-format image payload; not scored\)$/m);
  assert.match(screen, /^Why: large text-format image payload \(over 64 KB\): it reaches the model · not scored$/m);
  assert.match(screen, /^Score impact: none — it is not scored/m);
  assert.match(screen, /no \.aiignore rule would change either score/);
  assert.match(screen, /^Held back from strength 4 \(Strong\) on, for its size \(over 256\.0 KB\)\.$/m);

  const json = explainOf(dir, 'ext/logo.svg');
  assert.equal(json.schemaVersion, 2);
  assert.equal(json.kind, 'text-image');
  assert.equal(json.binary, false);
  assert.equal(json.category, null);
  assert.equal(json.blocked, false);
  assert.equal(json.textImage.extension, 'svg');
  assert.equal(json.textImage.overBytes, 64 * KB);
  assert.equal(json.textImage.heldBackFromLevel, 4);
  assert.equal(json.textImage.heldBackFromLabel, 'Strong');
  assert.deepEqual(json.scoreImpact, {
    healthScore: 100,
    effectiveScore: 100,
    effectiveScoreIfAllowed: 100,
    points: 0,
    effectiveScoreIfHeldBack: 100,
    heldBackPoints: 0
  });
  assert.equal(explainOf(dir, 'img/a.eps').textImage.extension, 'eps');

  // The same answer from the library, and the field is there (null) for every other kind of file.
  const api = explainPath(dir, 'ext/logo.svg', { level: 3 });
  assert.equal(api.kind, 'text-image');
  assert.deepEqual(api.textImage, json.textImage);
  const source = explainOf(dir, 'src/app.js');
  assert.equal(source.kind, 'ordinary');
  assert.equal(source.textImage, null);
});

test('the decision needs the name and the size only: an exported one-line SVG with an embedded raster, unreadable, is classified the same', (t) => {
  const raster = `iVBORw0KGgoAAAANSUhEUg${text(150 * KB - 200)}AAAAASUVORK5CYII=`;
  const dir = fixture(t, { 'assets/hero.svg': `<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,${raster}"/></svg>` });
  const file = path.join(dir, 'assets', 'hero.svg');
  const bytes = fs.statSync(file).size;
  // The scan never opens a file; where the permission cannot be taken away
  // (Windows, or a test run as root) the assertions below hold just the same.
  try {
    fs.chmodSync(file, 0o000);
  } catch {
    // Not this platform's decision to make; the name and the size are enough.
  }
  assert.deepEqual(reportOf(dir).textImagePayloads.list, [{ path: 'assets/hero.svg', bytes }]);
  assert.equal(explainOf(dir, 'assets/hero.svg').kind, 'text-image');
});
