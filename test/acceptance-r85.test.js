'use strict';

// Regression tests for the four blockers and the three shoulds of the
// independent acceptance of 4bdd56c (2026-12-21, DSH reply AMEND). Each test
// names its finding and states the expected answer.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const {
  scanRepository, classifyPath, isSecretLikeFile, isDeploymentScript,
  isHandWrittenCode, HAND_WRITTEN_EXTENSIONS, DOCUMENTATION_EXTENSIONS,
  matchesAiignore, parseRules, statusFor
} = require('../lib');

const bin = path.join(__dirname, '..', 'bin', 'ai-context-doctor.js');
const gitAvailable = spawnSync('git', ['--version']).status === 0;
const needsGit = gitAvailable ? false : 'git is not installed';
const reviewOf = (root) => scanRepository(root, { level: 3 }).review.map((item) => `${item.path} ${item.reason}`).sort();
const heldByRule = (root, rules) => scanRepository(root, { level: 3, rules }).blockedDetails
  .filter((item) => item.blockedBy === 'rule').map((item) => item.path).sort();

function makeDir(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aicd-acc-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  return root;
}

// ---------------------------------------------------------------------------
// B1 / C4: hand-written code was reviewed as "environment-like".
// ---------------------------------------------------------------------------

test('B1: src/secrets.js, secrets.mjs and secrets.cjs are modules, not "environment-like"', (t) => {
  const names = ['src/secrets.js', 'src/secrets.mjs', 'src/secrets.cjs', 'Lib/secrets.py', 'config/secrets.ts'];
  const root = makeDir(t, Object.fromEntries(names.map((name) => [name, 'export {}\n'])));
  // Expected: no review entry for any of them; the data files next to them keep theirs.
  fs.writeFileSync(path.join(root, 'secrets.env'), 'TOKEN=x\n');
  assert.deepEqual(reviewOf(root), ['secrets.env environment-like file']);
  for (const name of names) assert.equal(isSecretLikeFile(path.basename(name)), false, name);
});

test('S3: source and documentation files are never "environment-like" — every extension of both lists', () => {
  // The CHANGELOG sentence, checked extension by extension.
  for (const extension of [...HAND_WRITTEN_EXTENSIONS, ...DOCUMENTATION_EXTENSIONS]) {
    for (const stem of ['secrets', 'credentials', 'secret', 'id_rsa']) {
      assert.equal(isSecretLikeFile(`${stem}.${extension}`), false, `${stem}.${extension}`);
      assert.equal(classifyPath(`src/${stem}.${extension}`, 10).review, undefined, `src/${stem}.${extension}`);
    }
    // A template-suffixed name is code too: `settings.example.js` is not reviewed.
    for (const suffix of ['example', 'sample', 'template']) {
      assert.equal(classifyPath(`config/settings.${suffix}.${extension}`, 10).review, undefined, `settings.${suffix}.${extension}`);
    }
  }
  // What stays reviewed: the data files the heuristic was written for.
  for (const name of ['secrets.env', 'credentials.json', 'secrets.yaml', '.env', '.env.production', 'server.pem', 'deploy.pem']) {
    assert.equal(isSecretLikeFile(name), true, name);
  }
  assert.equal(isHandWrittenCode('secrets.js'), true);
  assert.equal(isHandWrittenCode('index.d.ts'), false, 'an emitted declaration is not hand-written code');
});

test('B1: adding .js to the hand-written list leaves the build-output ladder as it was', { skip: needsGit }, (t) => {
  const root = makeDir(t, {
    'src/app.js': 'export const a = 1;\n',
    // Committed output, and hand-written build scripts the study named.
    'build/gulpfile.cli.ts': 'export {}\n',
    'src/cmd/dist/build.go': 'package main\n'
  });
  const git = (...args) => execFileSync(
    'git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args],
    { cwd: root, stdio: 'pipe' }
  );
  fs.writeFileSync(path.join(root, '.gitignore'), 'dist/\nbuild/out.js\n');
  git('init', '--quiet');
  git('add', '-f', '.gitignore', 'src/app.js', 'build/gulpfile.cli.ts', 'src/cmd/dist/build.go');
  git('commit', '--quiet', '-m', 'fixture');
  fs.mkdirSync(path.join(root, 'dist'));
  fs.writeFileSync(path.join(root, 'dist', 'app.js'), 'x'.repeat(100));     // ignored: output
  fs.writeFileSync(path.join(root, 'build', 'out.js'), 'x'.repeat(100));    // ignored: output

  const report = scanRepository(root, { level: 3 });
  // Expected: git's "ignored" is evidence before the `.js` extension, so the
  // two ignored scripts are output; the tracked TypeScript and Go are not.
  assert.deepEqual(report.blockedDetails.map((item) => item.path).sort(), ['build/out.js', 'dist/app.js']);
  assert.equal(matchesAiignore(report.suggestedAiignore, 'build/gulpfile.cli.ts'), undefined);
});

// ---------------------------------------------------------------------------
// B2 / C6: deploy-named configuration files under docs/ were "deployment scripts".
// ---------------------------------------------------------------------------

test('B2: docs/deploy.yaml, docs/deployment.yml and docs/deploy.json are never deployment scripts; config/deploy.yaml is', (t) => {
  const names = ['docs/deploy.yaml', 'docs/deployment.yml', 'docs/deploy.json', 'docs/deploying/x.rst', 'docs/Make.dist', 'config/deploy.yaml'];
  const root = makeDir(t, Object.fromEntries(names.map((name) => [name, 'x: y\n'])));
  // Expected: only the configuration file outside docs/ carries the label.
  assert.deepEqual(reviewOf(root), ['config/deploy.yaml deployment script']);
});

// ---------------------------------------------------------------------------
// B3 / defect 3: --write suggested a directory rule over hand-written source.
// ---------------------------------------------------------------------------

test('B3: --write never writes a rule that holds back a file the scan lets through', (t) => {
  const root = makeDir(t, {
    'build/tool.go': 'package build\n',
    'build/classes/Foo.class': 'x'.repeat(200),
    'dist/app.min.js': 'x'.repeat(200),
    'coverage/lcov.info': 'SF:src/app.go\n',
    'buildSrc/src/main/java/org/springframework/boot/build/Antora.java': 'package build;\n'
  });
  const before = scanRepository(root, { level: 3 });
  execFileSync(process.execPath, [bin, '--write', root], { encoding: 'utf8' });
  const written = fs.readFileSync(path.join(root, '.aiignore'), 'utf8');
  const rules = [...parseRules(written)];

  // Expected: 0.8.0's `/build/` covered build/tool.go. Now every rule matches
  // only files the scan itself holds back, so a rescan blocks the same paths
  // as before and no hand-written source.
  assert.deepEqual(heldByRule(root, rules), before.blockedDetails.map((item) => item.path).sort());
  for (const rule of rules) {
    assert.equal(matchesAiignore([rule], 'build/tool.go'), undefined, rule);
    assert.equal(matchesAiignore([rule], 'buildSrc/src/main/java/org/springframework/boot/build/Antora.java'), undefined, rule);
  }
});

test('S3: suggested .aiignore lines never cover a file the scan lets through', () => {
  // The CHANGELOG sentence, on the trees where 0.9.0 first got it wrong.
  const trees = [
    // A hand-written file next to output in the same directory.
    { 'build/tool.go': 'x', 'build/classes/Foo.class': 'x', 'dist/app.min.js': 'x' },
    // The same directory name holding source elsewhere.
    { 'src/cmd/dist/build.go': 'x', 'dist/bundle.js': 'x'.repeat(100), 'dist/app.min.js': 'x' },
    // A root-level dist next to a nested one.
    { 'dist/app.min.js': 'x', 'packages/a/dist/index.js': 'x'.repeat(100), 'packages/b/dist/app.js': 'x' }
  ];
  for (const files of trees) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aicd-cover-'));
    try {
      for (const [name, content] of Object.entries(files)) {
        const target = path.join(root, name);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content);
      }
      const report = scanRepository(root, { level: 3 });
      for (const rule of report.suggestedAiignore) {
        for (const name of Object.keys(files)) {
          if (report.blockedDetails.some((item) => item.path === name)) continue;
          assert.equal(matchesAiignore([rule], name), undefined, `${rule} covers ${name}`);
        }
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('S1: the status of the 40-repository study is re-derived from the terms — django, golang/go, spring-boot no longer "dominate"', () => {
  // Lost points from the stored reports of 4bdd56c (aggregate.csv).
  const table = [
    ['django/django', 0, 4.1, 0, 'Binary files are a small share of the repository\'s bytes, held back or not'],
    ['golang/go', 0, 3.6, 0, 'Binary files are a small share of the repository\'s bytes, held back or not'],
    ['spring-projects/spring-boot', 0, 0.7, 0, 'Binary files are a small share of the repository\'s bytes, held back or not'],
    ['facebook/react', 31.7, 14.3, 0, 'Fixable noise found'],
    ['angular/angular', 9.5, 20, 0, 'Binary files are a large share of the repository\'s bytes, held back or not']
  ];
  for (const [name, noise, binary, actionable, expected] of table) {
    const status = statusFor([
      { id: 'noise', lost: noise }, { id: 'binary', lost: binary }, { id: 'actionable', lost: actionable }
    ], { files: 100, bytes: 1024 * 1024 });
    assert.equal(status, expected, name);
  }
});
