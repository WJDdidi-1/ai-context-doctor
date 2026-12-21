import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import doctor, { scanRepository } from 'ai-context-doctor';
import { decideRead, inspectRead } from '../index.js';
import { listDirectory } from '../tree.js';
import { evidenceFor, resetEvidenceCache } from '../evidence.js';

/*
 * The guard, the file tree and the CLI must give one repository one answer.
 * Since ai-context-doctor 0.9.0 that answer depends on git: a plain script
 * under `dist/` is output when git reports it ignored, "unsure" without any
 * evidence. The plugin therefore passes the scan's own evidence to the
 * classifier instead of calling it with a bare path.
 */

const gitAvailable = spawnSync('git', ['--version']).status === 0;
const needsGit = gitAvailable ? false : 'git is not installed';
const DEFAULT_LEVEL = doctor.DEFAULT_LEVEL;

function workspace(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiignore-evidence-'));
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  resetEvidenceCache();
  return root;
}

test('a plain script under dist/ is not noise without evidence, in the guard, the tree and the CLI', () => {
  // 0.8.0 called `dist/app.js` noise from its directory name. Expected now:
  // unsure — not blocked, no badge, listed by the CLI as `unknownOutput`.
  const root = workspace({
    'dist/app.js': 'x'.repeat(4096),
    'dist/app.min.js': 'x'.repeat(2048),
    'src/index.js': 'export const a = 1;\n'
  });

  assert.deepEqual(inspectRead({ root, filePath: 'dist/app.js' }).classified, { suggestion: null });
  assert.equal(decideRead({ root, filePath: 'dist/app.js' }).block, false);
  // An emitted file name is evidence by itself.
  assert.equal(decideRead({ root, filePath: 'dist/app.min.js' }).block, true);

  const rootListing = listDirectory({ root });
  assert.equal(rootListing.entries.find((entry) => entry.name === 'dist').badge, 'dir');
  const dist = listDirectory({ root, dir: 'dist' }).entries;
  assert.equal(dist.find((entry) => entry.name === 'app.js').badge, 'source');
  assert.equal(dist.find((entry) => entry.name === 'app.min.js').badge, 'noise');

  const report = scanRepository(root, { level: DEFAULT_LEVEL });
  assert.deepEqual(report.unknownOutput, { files: 1, bytes: 4096 });
  assert.deepEqual(report.blockedDetails.map((item) => item.path), ['dist/app.min.js']);
});

test('an ignored script under dist/ is noise in the guard and in the CLI; a tracked one is unsure in both', { skip: needsGit }, (t) => {
  const root = workspace({
    'src/index.js': 'export const a = 1;\n',
    'dist/README.md': '# output of the build\n'
  });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync(
    'git',
    ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false',
      '-c', 'init.defaultBranch=main', ...args],
    { cwd: root, stdio: 'pipe' }
  );
  git('init', '--quiet');
  fs.writeFileSync(path.join(root, '.gitignore'), 'dist/\n');
  git('add', '-f', 'dist/README.md');
  git('add', '.gitignore', 'src/index.js');
  git('commit', '--quiet', '-m', 'fixture');
  fs.writeFileSync(path.join(root, 'dist', 'app.js'), 'x'.repeat(4096));
  resetEvidenceCache();

  // Expected: git says `dist/app.js` is ignored, which is evidence: the guard
  // refuses it at the strength that stops build output, exactly as the CLI
  // holds it back.
  const inspected = inspectRead({ root, filePath: 'dist/app.js' });
  assert.equal(inspected.classified.noise?.reason, 'generated build output');
  assert.equal(decideRead({ root, filePath: 'dist/app.js', level: 3 }).block, true);
  // Tracked, and not something a tool emits: unsure. The guard lets it through.
  const tracked = inspectRead({ root, filePath: 'dist/README.md' });
  assert.deepEqual(tracked.classified, { suggestion: null });
  assert.equal(decideRead({ root, filePath: 'dist/README.md', level: 3 }).block, false);

  const report = scanRepository(root, { level: 3 });
  assert.deepEqual(report.blockedDetails.map((item) => item.path), ['dist/app.js']);
  assert.deepEqual(report.unknownOutput, { files: 1, bytes: 22 });

  // The folder row: one file below is unsure, so the folder is not called noise
  // and no rule is offered for it.
  const folder = listDirectory({ root }).entries.find((entry) => entry.name === 'dist');
  assert.equal(folder.badge, 'dir');
  assert.equal(folder.suggestion, null);
});

test('a folder whose every file is output is noise as a row, and offers its own rule', () => {
  const root = workspace({
    'dist/app.min.js': 'x'.repeat(2048),
    'dist/vendor/lib.min.css': 'x'.repeat(2048),
    'src/index.js': 'export const a = 1;\n'
  });
  const folder = listDirectory({ root }).entries.find((entry) => entry.name === 'dist');
  assert.equal(folder.badge, 'noise');
  assert.equal(folder.suggestion, 'dist/');
});

test('evidenceFor answers what the scan would, and nothing for an ordinary file', { skip: needsGit }, (t) => {
  const root = workspace({ 'src/index.js': 'export const a = 1;\n', 'dist/app.min.js': 'x' });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync(
    'git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args],
    { cwd: root, stdio: 'pipe' }
  );
  git('init', '--quiet');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'fixture');
  resetEvidenceCache();

  assert.equal(evidenceFor(root, 'src/index.js', 21), null);
  const evidence = evidenceFor(root, 'dist/app.min.js', 1);
  assert.equal(evidence.git, 'tracked');
  assert.deepEqual({ ...evidence, dir: evidence.dir.path }, {
    dir: 'dist', git: 'tracked', generated: false, binary: false
  });
});
