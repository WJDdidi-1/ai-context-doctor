'use strict';

// The 0.9.0 score: driven by noise and actionable problems, not by size.
// Formula v1 of the frozen design of 2026-12-21; the thresholds were fixed
// before the 40-repository rerun.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { contextScore, scanRepository, DIMENSIONS } = require('../lib');

const bin = path.join(__dirname, '..', 'bin', 'ai-context-doctor.js');
const lostOf = (score, id) => score.breakdown.find((item) => item.id === id).lost;
const folder = (bytes, extra = {}) => ({ files: 10, bytes, largestBytes: 1000, binaryBytes: 0, noise: [], ...extra });

function makeDir(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aicd-score-'));
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function text(root) {
  const result = spawnSync(process.execPath, [bin, root], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

function json(root) {
  const result = spawnSync(process.execPath, [bin, '--json', root], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('C1: bytes and file count cost no points, however large the folder is', () => {
  const small = contextScore(folder(100 * 1024));
  const huge = contextScore({ files: 120000, bytes: 4 * 1024 ** 3, largestBytes: 50 * 1024 * 1024, binaryBytes: 0, noise: [] });

  assert.equal(small.score, 100);
  assert.equal(huge.score, 100);
  assert.equal(huge.lost, 0);
  assert.deepEqual(DIMENSIONS.map((item) => item.id), ['noise', 'binary', 'actionable']);
  assert.deepEqual(huge.breakdown.map((item) => item.id), ['noise', 'binary', 'actionable']);
});

test('C1: around the old 4 MiB and 3,000-file thresholds the score does not move', () => {
  const at = (bytes, files) => contextScore({ files, bytes, largestBytes: 1000, binaryBytes: 4 * 1024, noise: [{ reason: 'lockfile', bytes: 8 * 1024 }] }).score;
  // 0.8.0 lost 0 points here and the full 40 there.
  assert.equal(at(256 * 1024, 300), at(4 * 1024 * 1024, 3000));
  assert.equal(at(4 * 1024 * 1024 - 1, 2999), at(4 * 1024 * 1024 + 1, 3001));
});

test('size is reported next to the score, not in it', () => {
  const score = contextScore({ files: 3000, bytes: 3 * 1024 * 1024, largestBytes: 1024 * 1024, binaryBytes: 0, noise: [] });

  assert.deepEqual(score.size, {
    files: 3000,
    bytes: 3 * 1024 * 1024,
    largestBytes: 1024 * 1024,
    largestPercent: 33.3
  });
});

test('noise term: nothing below 1 %, linear to 60 at 30 %, capped at 60', () => {
  const at = (share) => lostOf(contextScore(folder(1000, { noise: [{ reason: 'lockfile', bytes: 1000 * share }] })), 'noise');

  assert.equal(at(0.005), 0);
  assert.equal(at(0.155), 30);
  assert.equal(at(0.3), 60);
  assert.equal(at(0.9), 60);
});

test('binary term: nothing below 1 %, linear to 20 at 10 %, capped at 20', () => {
  const at = (share) => lostOf(contextScore(folder(1000, { binaryBytes: 1000 * share })), 'binary');

  assert.equal(at(0.005), 0);
  assert.equal(at(0.055), 10);
  assert.equal(at(0.1), 20);
  assert.equal(at(0.6), 20);
});

test('actionable term: 5 per counted rule, capped at 15; the same bytes are not charged twice', () => {
  const one = contextScore(folder(1000, { actionableRules: ['a'] }));
  const four = contextScore(folder(1000, { actionableRules: ['a', 'b', 'c', 'd'] }));

  assert.equal(lostOf(one, 'actionable'), 5);
  assert.equal(one.score, 95);
  assert.equal(lostOf(four, 'actionable'), 15);
  assert.equal(four.score, 85);
});

test('healthScore describes the repository, effectiveScore what reaches the model', (t) => {
  const root = makeDir(t, { 'src/app.js': 'x'.repeat(1000), 'package-lock.json': 'y'.repeat(3000) });

  const off = scanRepository(root, { level: 1 });
  const balanced = scanRepository(root, { level: 3 });

  assert.equal(off.healthScore, 40, '75 % noise reaches the 60-point cap');
  assert.equal(off.effectiveScore, 40, 'Off handles nothing');
  assert.equal(balanced.healthScore, 40, 'the folder is still as noisy as it was');
  assert.equal(balanced.effectiveScore, 100, 'but the strength keeps the lockfile from the model');
  assert.equal(lostOf({ breakdown: balanced.effectiveBreakdown }, 'noise'), 0);
});

test('the recover line is the change in what reaches the model at the current strength', (t) => {
  const files = {};
  for (let index = 0; index < 6; index += 1) files[`src/mod${index}.js`] = 'x'.repeat(20 * 1024);
  files['package-lock.json'] = 'y'.repeat(300 * 1024);
  const root = makeDir(t, files);

  // Default strength: the strength already blocks the lockfile, so the rules change nothing.
  const atThree = json(root);
  assert.equal(atThree.suggestedRulesChangeTheScore, false);
  assert.equal(atThree.suggestedRulesPoints, 0);
  assert.match(text(root), /At strength 3 the strength already blocks these files: writing them changes nothing that reaches the model\./);

  // Strength Off: the same rule is worth 60 points of what reaches the model.
  fs.writeFileSync(path.join(root, '.aiignore.policy.json'), JSON.stringify({ level: 1 }));
  const off = json(root);
  assert.equal(off.suggestedRulesChangeTheScore, true);
  assert.equal(off.suggestedRulesPoints, 60);
  assert.match(text(root), /1 rule would change what reaches the model by \+60 points at strength 1\./);
  // And it promises nothing on healthScore: that describes the repository's content.
  assert.equal(off.healthScore, atThree.healthScore);
});

test('the text report prints size as unscored and no longer names the size dimensions', (t) => {
  const files = { 'src/app.js': 'x'.repeat(1000) };
  for (let index = 0; index < 320; index += 1) files[`src/m${index}.js`] = 'y'.repeat(2000);
  const root = makeDir(t, files);

  const output = text(root);
  assert.match(output, /^Size: .+ in 321 files · not scored: an agent reads a subset\.$/m);
  assert.doesNotMatch(output, /context volume|file sprawl|one file dominating/);
});
