'use strict';

// Regression tests for the eight defects the 2026-12-21 public-repository
// study found in 0.8.0 (docs/research/2026-12-21-public-repo-study.md,
// section 7). Every test names its defect and failed on 0.8.0.
//
// The evidence table for defect 2 is the one frozen in the 0.9.0 scoring
// design: per file by evidence, `unknown` without any, never by directory
// name alone.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const {
  scanRepository,
  contextScore,
  classifyPath,
  isSecretLikeFile,
  isTemplateFile,
  matchesAiignore,
  parseRules,
  LOCKFILES
} = require('../lib');

const bin = path.join(__dirname, '..', 'bin', 'ai-context-doctor.js');
const gitAvailable = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const noGit = gitAvailable ? false : 'git is not installed';

function makeDir(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aicd-defects-'));
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  return root;
}

// A real repository: every file is committed, `ignore` goes into .gitignore,
// `forceAdd` is added although an ignore rule matches it.
function gitRepo(t, files, { ignore = [], forceAdd = [] } = {}) {
  const root = makeDir(files);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  if (ignore.length > 0) fs.writeFileSync(path.join(root, '.gitignore'), `${ignore.join('\n')}\n`);
  const git = (...args) => execFileSync(
    'git',
    ['-c', 'init.defaultBranch=main', '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid',
      '-c', 'commit.gpgsign=false', '-c', 'core.fsmonitor=false', ...args],
    { cwd: root, stdio: 'pipe' }
  );
  git('init', '--quiet');
  git('add', '-A');
  for (const file of forceAdd) git('add', '-f', file);
  git('commit', '--quiet', '-m', 'fixture');
  return root;
}

function text(root) {
  const result = spawnSync(process.execPath, [bin, root], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

function json(root, extra = []) {
  const result = spawnSync(process.execPath, [bin, '--json', ...extra, root], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

const statusLine = (output) => output.split('\n').find((line) => line.startsWith('Status:'));
const held = (report) => report.blockedDetails.map((item) => item.path).sort();
const scan = (root, options = {}) => scanRepository(root, { level: 3, ...options });

// Enough files and bytes for a status: 5 files and 64 KB are the floor.
function bigEnough() {
  const files = {};
  for (let index = 0; index < 6; index += 1) files[`src/mod${index}.js`] = 'x'.repeat(20 * 1024);
  return files;
}

// ---------------------------------------------------------------------------
// Defect 1: the status said "noise" when the points went to size.
// ---------------------------------------------------------------------------

test('defect 1: the status never says "noise" when the noise term is 0', (t) => {
  // 3,100 files and 6.2 MB: 0.8.0 lost the full 40 points to volume and file
  // count and called it context noise.
  const files = {};
  for (let index = 0; index < 3100; index += 1) {
    files[`src/mod${index % 31}/file${index}.js`] = 'x'.repeat(2000);
  }
  const root = makeDir(files);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const report = json(root);
  assert.equal(report.scoreLost, 0, `size must cost nothing (lost ${report.scoreLost})`);
  assert.equal(statusLine(text(root)), 'Status: Looks clean for an AI coding agent');
});

test('defect 1: a folder that is mostly binaries is called that, not noisy', (t) => {
  const files = bigEnough();
  files['docs/logo.png'] = Buffer.alloc(40 * 1024);
  const root = makeDir(files);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const report = json(root);
  assert.ok(report.scoreLost > 0);
  assert.equal(statusLine(text(root)), 'Status: Binary files are a large share of the repository\'s bytes, held back or not');
});

test('defect 1: with noise present the status says so and names it fixable', (t) => {
  const files = bigEnough();
  files['package-lock.json'] = 'y'.repeat(300 * 1024);
  const root = makeDir(files);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  assert.equal(statusLine(text(root)), 'Status: Fixable noise found');
});

// ---------------------------------------------------------------------------
// Defect 2: directory names alone made generated output.
// ---------------------------------------------------------------------------

// [path, is generated output] — the frozen non-git table. The same answers are
// expected with a `.gitignore` but no `.git`: an ignore file alone is no evidence.
const NON_GIT_TABLE = [
  ['build/main.go', false],
  ['dist/app.min.js', true],
  ['coverage/lcov.info', true],
  ['buildSrc/src/main/java/org/springframework/boot/build/X.java', false],
  ['build/classes/Foo.class', true],
  ['build/README.md', false],
  ['dist/app.js', false],
  ['builder/x.js', false],
  ['build-tools/x.js', false]
];
const nonGitHeld = NON_GIT_TABLE.filter(([, output]) => output).map(([file]) => file).sort();
const nonGitFiles = Object.fromEntries(NON_GIT_TABLE.map(([file]) => [file, 'x'.repeat(200)]));

test('defect 2, no git metadata: only artifact evidence makes a build directory member output', (t) => {
  for (const withIgnoreFile of [false, true]) {
    const root = makeDir(withIgnoreFile ? { ...nonGitFiles, '.gitignore': 'build/\ndist/\n' } : nonGitFiles);
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));

    const report = scan(root);
    assert.deepEqual(held(report), nonGitHeld, withIgnoreFile ? 'with .gitignore, no .git' : 'plain directory');
    assert.equal(report.gitMetadata, false);
    // build/README.md and dist/app.js: in the right directory, no evidence either way.
    assert.deepEqual(report.unknownOutput, { files: 2, bytes: 400 });
  }
});

test('defect 2, with git: tracked is not hand-written and ignored is not generated — each file by evidence', { skip: noGit }, (t) => {
  const root = gitRepo(t, {
    'src/app.go': 'package main\n',
    // Committed output: still output.
    'dist/app.min.js': 'x'.repeat(300),
    'coverage/lcov.info': 'SF:src/app.go\n',
    // Committed, inside a directory called generated: output.
    'build/generated/parser.go': '// Code generated by pigeon. DO NOT EDIT.\n\npackage build\n',
    // A mixed directory: emitted next to hand-written.
    'build/lib/a.min.js': 'x'.repeat(300),
    'build/lib/a.ts': 'export const a = 1;\n',
    // Not build directories at all.
    'builder/x.js': 'x\n',
    'build-tools/x.js': 'x\n',
    'dist/app.js': 'x\n'
  }, {
    ignore: ['build/', 'dist/'],
    // Force-added although `dist/` is ignored: tracked, so git does not call it ignored.
    forceAdd: ['dist/app.js']
  });
  // Written after the commit and covered by .gitignore.
  fs.writeFileSync(path.join(root, 'build', 'tool.go'), 'package main\n');
  fs.writeFileSync(path.join(root, 'build', 'out.js'), 'x'.repeat(300));
  // A file that is merely called dist is not a build directory.
  fs.writeFileSync(path.join(root, 'dist2'), 'x\n');

  const report = scan(root);
  assert.deepEqual(held(report), [
    'build/generated/parser.go',
    'build/lib/a.min.js',
    'build/out.js',
    'coverage/lcov.info',
    'dist/app.min.js'
  ]);
  assert.equal(report.gitMetadata, true);
  // The force-added dist/app.js is tracked, so it is unknown, not ignored.
  assert.deepEqual(report.unknownOutput, { files: 1, bytes: 2 });
});

test('defect 2: src/cmd/dist/build.go, Go coverage/ and a Java package called build are never output', { skip: noGit }, (t) => {
  const root = gitRepo(t, {
    'src/app.go': 'package app\n',
    'src/cmd/dist/build.go': 'package main\n',
    'src/cmd/compile/internal/coverage/cover.go': 'package coverage\n',
    'buildSrc/src/main/java/org/springframework/boot/build/AntoraConventions.java': 'package build;\n'
  }, { ignore: ['dist/'] });
  fs.mkdirSync(path.join(root, 'dist'));
  fs.writeFileSync(path.join(root, 'dist', 'bundle.js'), 'x'.repeat(1000));

  const report = scan(root);
  assert.deepEqual(held(report), ['dist/bundle.js']);
  assert.deepEqual(report.topNoise, [{ path: 'dist/', bytes: 1000, reason: 'generated build output' }]);
  // `dist/` would also cover src/cmd/dist/, so the rule is anchored to the root.
  assert.deepEqual(report.suggestedAiignore, ['/dist/']);
});

test('defect 2: classifyPath on its own uses the path only', () => {
  for (const source of [
    'src/cmd/dist/build.go',
    'src/cmd/compile/internal/coverage/cover.go',
    'build/gulpfile.cli.ts',
    'buildSrc/src/main/java/org/springframework/boot/build/AntoraConventions.java'
  ]) {
    assert.equal(classifyPath(source, 10).noise, undefined, source);
  }
  // An emitted file is output from its name; a plain script there is unknown.
  assert.equal(classifyPath('dist/app.min.js', 10).noise.reason, 'generated build output');
  assert.equal(classifyPath('dist/index.d.ts', 10).noise.reason, 'generated build output');
  assert.deepEqual(classifyPath('dist/app.js', 10), { suggestion: null });
  assert.deepEqual(classifyPath('builder/app.min.js', 10), { suggestion: null });
  // A file that is merely called dist is not a build directory.
  assert.deepEqual(classifyPath('dist', 10), { suggestion: null });
});

// ---------------------------------------------------------------------------
// Defect 3: --write persisted the directory-name rule.
// ---------------------------------------------------------------------------

test('defect 3: --write never writes a rule that blocks a file the scan itself lets through', { skip: noGit }, (t) => {
  const root = gitRepo(t, { 'src/cmd/dist/build.go': 'package main\n' }, { ignore: ['dist/'] });
  fs.mkdirSync(path.join(root, 'dist'));
  fs.writeFileSync(path.join(root, 'dist', 'bundle.js'), 'x'.repeat(1000));

  const before = scan(root);
  execFileSync(process.execPath, [bin, '--write', root], { encoding: 'utf8' });
  const written = fs.readFileSync(path.join(root, '.aiignore'), 'utf8');
  const after = scan(root, { rules: parseRules(written) });

  assert.deepEqual(
    after.blockedDetails.filter((item) => item.blockedBy === 'rule').map((item) => item.path).sort(),
    held(before)
  );
  // 0.8.0 wrote `dist/`, which also covers the Go source in src/cmd/dist/.
  assert.equal(matchesAiignore(parseRules(written), 'src/cmd/dist/build.go'), undefined, written);
});

test('defect 3: when a directory of the same name holds source, the suggestion names the output directory', { skip: noGit }, (t) => {
  const root = gitRepo(t, {
    'src/cmd/dist/build.go': 'package main\n'
  }, { ignore: ['packages/a/dist/'] });
  fs.mkdirSync(path.join(root, 'packages/a/dist'), { recursive: true });
  fs.writeFileSync(path.join(root, 'packages/a/dist/index.js'), 'x'.repeat(1000));

  const report = scan(root);
  assert.deepEqual(report.suggestedAiignore, ['packages/a/dist/']);
  assert.equal(matchesAiignore(report.suggestedAiignore, 'src/cmd/dist/build.go'), undefined);
});

// ---------------------------------------------------------------------------
// Defects 4, 6, 7: name heuristics that had no evidence.
// ---------------------------------------------------------------------------

test('defect 4: source and documentation files are never "environment-like" because of their name', (t) => {
  const root = makeDir({
    'Lib/secrets.py': 'import base64\n',
    'Doc/library/secrets.rst': 'Secrets\n',
    'internal/command/cliconfig/credentials.go': 'package cliconfig\n',
    'src/vs/platform/secrets/common/secrets.ts': 'export {};\n',
    'config/secrets.yaml': 'token: ${TOKEN}\n',
    'credentials.json': '{"token":"x"}\n',
    '.env': 'TOKEN=x\n'
  });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const report = scan(root);
  assert.deepEqual(report.review.map((item) => item.path).sort(), ['.env', 'config/secrets.yaml', 'credentials.json']);
  // A data file keeps the 0.8.0 suggestion (its name, any depth); the source files get none.
  assert.deepEqual([...report.suggestedAiignore].sort(), ['.env*', 'credentials.json', 'secrets.yaml']);
  for (const name of ['secrets.py', 'secrets.rst', 'credentials.go', 'secrets.ts']) {
    assert.equal(isSecretLikeFile(name), false, name);
  }
});

test('defect 6: documentation and compiled-source files are never a "deployment script"', (t) => {
  const root = makeDir({
    'docs/deploying/gunicorn.rst': 'Gunicorn\n',
    'docs/howto/deployment/asgi/index.txt': 'ASGI\n',
    'scripts/deploy.py': '# a deployment script, and source\n',
    'deploy.sh': '#!/bin/sh\n',
    'src/deployment-notes.md': '# notes\n',
    'deploy/deployment.yaml': 'image: x\n',
    'deploy.json': '{}\n',
    'bin/deploy': '#!/bin/sh\n'
  });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const report = scan(root);
  // A deploy* name carries the label with a configuration extension, a script
  // extension (`deploy.sh`, `scripts/deploy.py`) or none. The two files under
  // docs/ and the note under src/ never do.
  assert.deepEqual(report.review.map((item) => item.path).sort(), [
    'bin/deploy', 'deploy.json', 'deploy.sh', 'deploy/deployment.yaml', 'scripts/deploy.py'
  ]);
  assert.equal(classifyPath('deploy/README.md', 10).review, undefined);
});

test('defect 7: Make.dist is a build script, not an environment template', () => {
  assert.equal(isTemplateFile('Make.dist'), false);
  assert.equal(isTemplateFile('app.ini.dist'), true);
  assert.equal(isTemplateFile('.env.example'), true);
  assert.deepEqual(classifyPath('src/Make.dist', 10), { suggestion: null });
});

// ---------------------------------------------------------------------------
// Defect 5: lockfiles of other ecosystems.
// ---------------------------------------------------------------------------

test('defect 5: lockfiles of other ecosystems count as lockfiles', (t) => {
  const names = [
    'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock',
    'Cargo.lock', 'go.sum', 'Gemfile.lock', 'Pipfile.lock', 'poetry.lock', 'uv.lock',
    'composer.lock', 'mix.lock', 'Package.resolved', 'Podfile.lock', 'pubspec.lock',
    'packages.lock.json', 'npm-shrinkwrap.json', 'bun.lock', 'flake.lock'
  ];
  for (const name of names) {
    assert.deepEqual(classifyPath(name, 10).noise, { label: name, reason: 'lockfile' }, name);
    assert.ok(LOCKFILES.has(name), `${name} is missing from the one lockfile list`);
  }

  const root = makeDir({
    'src/main.rs': 'fn main() {}\n',
    'Cargo.lock': 'x'.repeat(1000),
    'go.sum': 'y'.repeat(1000)
  });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  assert.deepEqual(
    scan(root).blockedDetails.map((item) => [item.path, item.category]).sort(),
    [['Cargo.lock', 'lockfile'], ['go.sum', 'lockfile']]
  );
  // The classification stays in the report even where the strength already blocks it.
  assert.deepEqual(scan(root).suggestedAiignore.sort(), ['Cargo.lock', 'go.sum']);
});

// ---------------------------------------------------------------------------
// Defect 8: large is not useless, and a generated file is generated.
// ---------------------------------------------------------------------------

test('defect 8: a large file is not noise; it is only held back by the size limit', (t) => {
  const root = makeDir({
    'src/app.js': 'ok\n',
    'lib/javascript/syntax-printer.js': `// hand-written\n${'x'.repeat(2 * 1024 * 1024)}`
  });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const report = scan(root);
  assert.deepEqual(report.topNoise, []);
  assert.equal(report.noisePercent, 0);
  assert.deepEqual(report.largeFiles, { files: 1, bytes: 2 * 1024 * 1024 + 16 });
  assert.deepEqual(
    report.blockedDetails.map((item) => [item.path, item.levelReason, item.category]),
    [['lib/javascript/syntax-printer.js', 'size', 'large']]
  );
});

test('defect 8: a file whose header says it was generated is reported as generated, not as large', (t) => {
  const root = makeDir({
    'src/app.go': 'package app\n',
    'pkg/generated/openapi/zz_generated.openapi.go': `// Code generated by k8s-openapi-gen. DO NOT EDIT.\n\npackage openapi\n${'x'.repeat(2 * 1024 * 1024)}`,
    'third_party/generated/perfetto.h': `// Amalgamated file: generated by the Perfetto build.\n${'x'.repeat(300 * 1024)}`,
    'api/hand_written.go': '// package api is written by hand\npackage api\n',
    // The README promises that no file contents are read, so a generated header
    // outside a generated/ directory is not evidence.
    'third_party/perfetto/sdk/perfetto.h': `// This file is automatically generated by gen_amalgamated. Do not edit.\n${'x'.repeat(300 * 1024)}`
  });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const report = scan(root);
  const byPath = new Map(report.topNoise.map((item) => [item.path, item.reason]));
  assert.equal(byPath.get('pkg/generated/openapi/zz_generated.openapi.go'), 'generated file');
  assert.equal(byPath.get('third_party/generated/perfetto.h'), 'generated file');
  assert.equal(byPath.has('third_party/perfetto/sdk/perfetto.h'), false, 'not read, so not labelled');
  assert.equal(byPath.has('api/hand_written.go'), false);
  assert.deepEqual(
    report.blockedDetails.map((item) => [item.path, item.category, item.levelReason]).sort(),
    [
      // Over 1 MB the size cutoff is what the strength names first; under it the
      // category does — and that category is `build`, not `large`.
      ['pkg/generated/openapi/zz_generated.openapi.go', 'build', 'size'],
      ['third_party/generated/perfetto.h', 'build', 'category']
    ]
  );
});

// ---------------------------------------------------------------------------
// Study section 6, item 7: an empty folder is not a clean 100.
// ---------------------------------------------------------------------------

test('an empty folder says Nothing to scan instead of a clean 100', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aicd-empty-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const output = text(root);
  assert.match(output, /Nothing to scan/);
  assert.doesNotMatch(output, /100\/100/);
  const report = json(root);
  assert.equal(report.healthScore, null);
  assert.equal(report.status, 'Nothing to scan');
});
