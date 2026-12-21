'use strict';

// The git shapes the 0.9.0 scoring design asked for, each as a named fixture:
// a scan root that is itself called `build`, a worktree whose `.git` is a
// file, a submodule, a symlinked scan root, `.git/info/exclude`, a global
// exclude file, a Git LFS pointer, git not on the PATH, and a git that hangs.
//
// Expected answers follow the frozen design: git is asked once per scan,
// relative to the real repository root; when git cannot answer, the answer is
// the no-git one — emitted file names are output, everything else in a build
// directory is unsure (`unknownOutput`), listed and not scored.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const { scanRepository, evidenceForPath } = require('../lib');

const bin = path.join(__dirname, '..', 'bin', 'ai-context-doctor.js');
const onWindows = process.platform === 'win32';
const gitAvailable = !onWindows && spawnSync('git', ['--version']).status === 0;
const needsGit = gitAvailable ? false : 'git is not installed';

const held = (report) => report.blockedDetails.map((item) => item.path).sort();
const scan = (root, options = {}) => scanRepository(root, { level: 3, ...options });
const write = (root, name, content = 'x\n') => {
  const target = path.join(root, name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
  return target;
};

// Every fixture runs git with its own empty global configuration, so the
// machine's ~/.gitconfig (excludes, hooks, signing) cannot change the answer.
function tempDir(t, prefix) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function gitFixture(t, prefix = 'aicd-shape-') {
  const root = tempDir(t, prefix);
  const globalConfig = path.join(root, '.global-gitconfig');
  fs.writeFileSync(globalConfig, '');
  const env = { ...process.env, GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: '1' };
  const git = (cwd, ...args) => execFileSync(
    'git',
    ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false',
      '-c', 'init.defaultBranch=main', '-c', 'protocol.file.allow=always', ...args],
    { cwd, env, stdio: 'pipe' }
  ).toString('utf8');
  return { root, env, git, globalConfig };
}

const noGitAnswers = { gitMetadata: false };

test('a scan root that is itself called build asks git in the repository above it', { skip: needsGit }, (t) => {
  const { root, git } = gitFixture(t);
  git(root, 'init', '--quiet');
  write(root, '.gitignore', 'build/out.js\n');
  // Tracked on purpose: a README next to build scripts is not output.
  write(root, 'build/README.md');
  git(root, 'add', '-f', 'build/README.md');
  write(root, 'build/out.js');                       // ignored: output
  write(root, 'build/app.min.js');                   // emitted: output
  write(root, 'build/tool.go', 'package build\n');   // ignored, but hand-written: never
  git(root, 'add', '.gitignore');
  git(root, 'commit', '--quiet', '-m', 'fixture');

  const report = scan(path.join(root, 'build'));
  // Expected: the two output files are held, under one label for the root
  // (`./`), with nothing to suggest — there is no path above the scan root.
  assert.deepEqual(held(report), ['app.min.js', 'out.js']);
  assert.equal(report.gitMetadata, true);
  assert.deepEqual(report.topNoise, [{ path: './', bytes: 4, reason: 'generated build output' }]);
  assert.deepEqual(report.suggestedAiignore, []);
  // README.md is tracked and tool.go is source: unsure and never held.
  assert.deepEqual(report.unknownOutput, { files: 1, bytes: 2 });
});

test('a worktree whose .git is a file is asked like any repository', { skip: needsGit }, (t) => {
  const { root, git } = gitFixture(t);
  git(root, 'init', '--quiet');
  write(root, '.gitignore', 'dist/\n');
  write(root, 'dist/app.min.js');
  write(root, 'src/app.js', 'export const a = 1;\n');
  git(root, 'add', '-f', 'dist/app.min.js');
  git(root, 'add', '.gitignore', 'src/app.js');
  git(root, 'commit', '--quiet', '-m', 'fixture');
  const worktree = `${root}-worktree`;
  git(root, 'worktree', 'add', '--quiet', '-b', 'fixture-worktree', worktree);
  t.after(() => { try { git(root, 'worktree', 'remove', '--force', worktree); } catch {} });
  // Precondition: here `.git` is a file that points into the main repository.
  assert.equal(fs.statSync(path.join(worktree, '.git')).isFile(), true);
  write(worktree, 'dist/out.js');                     // ignored by the rule: output
  write(worktree, 'dist/README.md');
  git(worktree, 'add', '-f', 'dist/README.md');
  git(worktree, 'commit', '--quiet', '-m', 'tracked readme');

  // Expected: the same answers as in the main checkout.
  const report = scan(worktree);
  assert.equal(report.gitMetadata, true);
  assert.deepEqual(held(report), ['dist/app.min.js', 'dist/out.js']);
  assert.deepEqual(report.unknownOutput, { files: 1, bytes: 2 });
});

test('a member of a build directory inside a submodule is asked in the submodule, and does not silence the rest', { skip: needsGit }, (t) => {
  const { root, git } = gitFixture(t);
  const child = path.join(root, 'child');
  fs.mkdirSync(child);
  git(child, 'init', '--quiet');
  write(child, '.gitignore', 'dist/out.js\n');
  write(child, 'dist/committed.js');
  git(child, 'add', '-A');
  git(child, 'commit', '--quiet', '-m', 'child');

  const parent = path.join(root, 'parent');
  fs.mkdirSync(parent);
  git(parent, 'init', '--quiet');
  git(parent, 'submodule', 'add', '--quiet', child, 'sub');
  write(parent, '.gitignore', 'dist/ignored.js\n');
  write(parent, 'dist/committed.js');
  write(parent, 'dist/ignored.js');
  write(parent, 'sub/dist/out.js');
  git(parent, 'add', '.gitignore', 'dist/committed.js');
  git(parent, 'commit', '--quiet', '-m', 'parent');
  assert.equal(fs.statSync(path.join(parent, 'sub', '.git')).isFile(), true);

  // Expected: `dist/ignored.js` in the parent and `sub/dist/out.js` in the
  // submodule are both output — the submodule's own ignore rule is evidence
  // for its files. Before this fixture, one submodule path made the parent's
  // `git check-ignore` fail for the whole batch and nothing was held.
  const report = scan(parent);
  assert.equal(report.gitMetadata, true);
  assert.deepEqual(held(report), ['dist/ignored.js', 'sub/dist/out.js']);
  // The tracked scripts are unsure, not output.
  assert.deepEqual(report.unknownOutput, { files: 2, bytes: 4 });

  // The submodule scanned on its own: its `.git` is a file, the answer is the same.
  const own = scan(path.join(parent, 'sub'));
  assert.equal(own.gitMetadata, true);
  assert.deepEqual(held(own), ['dist/out.js']);
});

test('a symlink to a repository is scanned as the repository itself', { skip: needsGit }, (t) => {
  const { root, git } = gitFixture(t);
  git(root, 'init', '--quiet');
  write(root, '.gitignore', 'dist/out.js\n');
  write(root, 'dist/app.min.js');
  write(root, 'dist/out.js');
  write(root, 'dist/README.md');
  git(root, 'add', '-f', 'dist/app.min.js', 'dist/README.md');
  git(root, 'add', '.gitignore');
  git(root, 'commit', '--quiet', '-m', 'fixture');
  const link = path.join(path.dirname(root), `${path.basename(root)}-link`);
  t.after(() => fs.rmSync(link, { recursive: true, force: true }));
  try {
    fs.symlinkSync(root, link, onWindows ? 'junction' : 'dir');
  } catch (error) {
    t.skip(`this system does not allow symlinks: ${error.code}`);
    return;
  }

  // Expected: git is asked in the real path, so the answers equal a direct
  // scan. Only `repo` differs: it is the name the scan was given.
  const throughLink = scan(link);
  assert.equal(throughLink.gitMetadata, true);
  assert.deepEqual({ ...throughLink, repo: '' }, { ...scan(root), repo: '' });
  assert.deepEqual(held(throughLink), ['dist/app.min.js', 'dist/out.js']);
});

test('.git/info/exclude is an ignore rule like any other', { skip: needsGit }, (t) => {
  const { root, git } = gitFixture(t);
  git(root, 'init', '--quiet');
  write(root, 'dist/app.min.js');
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'fixture');
  // Only the per-repository exclude file names it; there is no .gitignore.
  fs.appendFileSync(path.join(root, '.git', 'info', 'exclude'), '\ndist/out.js\n');
  write(root, 'dist/out.js');

  // Expected: `git check-ignore` reads info/exclude, so the file is output.
  const report = scan(root);
  assert.deepEqual(held(report), ['dist/app.min.js', 'dist/out.js']);
});

test('a global exclude file is honoured, through GIT_CONFIG_GLOBAL and no other config', { skip: needsGit }, (t) => {
  const { root, git, env, globalConfig } = gitFixture(t);
  git(root, 'init', '--quiet');
  write(root, 'dist/app.min.js');
  write(root, 'dist/other.js');   // never committed: a tracked file is not "ignored"
  git(root, 'add', 'dist/app.min.js');
  git(root, 'commit', '--quiet', '-m', 'fixture');
  const excludes = path.join(root, 'global-excludes');
  write(root, 'global-excludes', 'dist/other.js\n');
  const previous = { GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM };
  t.after(() => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  Object.assign(process.env, env);

  // Expected: with an empty global config the tracked script is not output.
  assert.deepEqual(held(scan(root)), ['dist/app.min.js']);
  // Expected: `core.excludesFile` points at one path, so that path — and only
  // it — becomes ignored, hence output.
  fs.writeFileSync(globalConfig, `[core]\n\texcludesFile = ${excludes}\n`);
  const report = scan(root);
  assert.deepEqual(held(report), ['dist/app.min.js', 'dist/other.js']);
  assert.deepEqual(report.unknownOutput, { files: 0, bytes: 0 });
});

test('a Git LFS pointer is an ordinary tracked file: not noise, not held back', { skip: needsGit }, (t) => {
  const { root, git } = gitFixture(t);
  git(root, 'init', '--quiet');
  write(root, 'src/app.js', 'export const a = 1;\n');
  // Committed as the pointer text itself, with the LFS filters switched off,
  // so the fixture needs no git-lfs.
  const pointer = 'version https://git-lfs.github.com/spec/v1\n'
    + 'oid sha256:4d7a214614ab2935c943f9e0ff69d22eadbb8f32b1258daaa5e2ca24d9e6a2b9\n'
    + 'size 1048576\n';
  write(root, '.gitattributes', '*.bin filter=lfs diff=lfs merge=lfs -text\n');
  write(root, 'model.bin', pointer);
  git(root, '-c', 'filter.lfs.required=false', '-c', 'filter.lfs.clean=', '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.process=',
    'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'fixture');

  // Expected: no file contents are read, and git reports a tracked file, so
  // the pointer is neither noise nor held back. Its bytes count as binary by
  // the extension. An agent that reads it gets three lines of text.
  const report = scan(root);
  assert.deepEqual(held(report), []);
  assert.deepEqual(report.topNoise, []);
  assert.deepEqual(report.largeFiles, { files: 0, bytes: 0 });
  assert.equal(report.binaryBytes, Buffer.byteLength(pointer));
  // Git is only asked when a build-directory member is there to ask about.
  assert.equal(report.gitMetadata, false);
});

test('without git on the PATH the answer is the no-git answer, and the scan still exits 0', { skip: onWindows ? 'PATH stubs are POSIX-only here' : false }, (t) => {
  const root = tempDir(t, 'aicd-nogit-');
  write(root, 'dist/app.min.js');
  write(root, 'dist/app.js');
  write(root, 'src/app.js', 'export const a = 1;\n');
  const empty = path.join(root, 'empty-path');
  fs.mkdirSync(empty);
  const env = { ...process.env, PATH: empty, Path: empty };

  // Expected: `dist/app.min.js` is output by its name; `dist/app.js` has no
  // evidence without git and is unsure; exit code 0.
  const result = spawnSync(process.execPath, [bin, '--json', root], { encoding: 'utf8', env });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual({ held: held(report), unknown: report.unknownOutput, git: report.gitMetadata },
    { held: ['dist/app.min.js'], unknown: { files: 1, bytes: 2 }, git: false });
  // With git available the answers are the same: there is no repository here.
  if (gitAvailable) {
    const withGit = spawnSync(process.execPath, [bin, '--json', root], { encoding: 'utf8' });
    assert.deepEqual(JSON.parse(withGit.stdout), report);
  }
});

test('a git that does not answer in time gives the no-git answer instead of hanging', { skip: onWindows ? 'PATH stubs are POSIX-only here' : false }, (t) => {
  const root = tempDir(t, 'aicd-slowgit-');
  write(root, 'dist/app.min.js');
  write(root, 'dist/app.js');
  write(root, 'src/app.js', 'export const a = 1;\n');
  const stubDir = path.join(root, 'stub-bin');
  fs.mkdirSync(stubDir);
  // `/bin/sleep` by absolute path: the stub directory is the whole PATH.
  fs.writeFileSync(path.join(stubDir, 'git'), '#!/bin/sh\n/bin/sleep 30\n', { mode: 0o755 });
  // A `.git` file makes the scan try git at all.
  write(root, '.git', 'gitdir: nowhere\n');
  const previous = process.env.PATH;
  process.env.PATH = stubDir;
  t.after(() => { process.env.PATH = previous; });

  // Expected: the call is cut off at the limit and treated as no answer, so
  // the scan ends in about the limit, not in 30 seconds.
  const started = Date.now();
  const report = scan(root, { gitTimeoutMs: 300 });
  const elapsed = Date.now() - started;
  assert.ok(elapsed >= 300 && elapsed < 10000, `the scan took ${elapsed} ms`);
  assert.deepEqual({ held: held(report), unknown: report.unknownOutput, git: report.gitMetadata },
    { held: ['dist/app.min.js'], unknown: { files: 1, bytes: 2 }, git: false });
});

test('evidenceForPath gives one path the evidence the scan would use', { skip: needsGit }, (t) => {
  const { root, git } = gitFixture(t);
  git(root, 'init', '--quiet');
  write(root, '.gitignore', 'dist/out.js\n');
  write(root, 'dist/app.min.js');
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'fixture');
  write(root, 'dist/out.js');

  // Expected: the evidence the plugin needs for a single read, from the same
  // git facts as a full scan; null for a path outside any build directory.
  assert.deepEqual(evidenceForPath(root, 'dist/out.js', 2),
    { dir: { path: 'dist', name: 'dist', aboveRoot: false }, git: 'ignored', generated: false, binary: false });
  assert.equal(evidenceForPath(root, 'src/app.js', 2), null);
  // Without git metadata: the same call answers `untracked` is not claimed —
  // git is simply not known (null), which the classifier reads as no evidence.
  const plain = tempDir(t, 'aicd-evidence-');
  write(plain, 'dist/out.js');
  assert.equal(evidenceForPath(plain, 'dist/out.js', 2).git, null);
});
