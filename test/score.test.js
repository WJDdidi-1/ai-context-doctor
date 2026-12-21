'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { contextScore, DIMENSIONS, isBinaryPath } = require('../lib/score');

const lostOf = (report, id) => report.breakdown.find((item) => item.id === id).lost;

test('the three terms add up to the loss and never exceed their caps', () => {
  const report = contextScore({
    files: 4000,
    bytes: 100 * 1024 * 1024,
    largestBytes: 90 * 1024 * 1024,
    binaryBytes: 90 * 1024 * 1024,
    noise: [{ bytes: 50 * 1024 * 1024, reason: 'lockfile' }],
    actionableRules: ['a', 'b', 'c', 'd']
  });

  assert.deepEqual(report.breakdown.map((item) => item.id), DIMENSIONS.map((item) => item.id));
  for (const item of report.breakdown) {
    assert.ok(item.lost <= item.weight, `${item.id} never costs more than its cap`);
  }
  const sum = report.breakdown.reduce((total, item) => total + item.lost, 0);
  assert.equal(report.lost, Math.round(sum * 10) / 10);
  assert.equal(report.score, Math.max(0, Math.round(100 - report.lost)));
  // 5 per rule, capped at 15: the fourth rule costs nothing more.
  assert.equal(lostOf(report, 'actionable'), 15);
});

test('size costs nothing: bytes and file count are reported, not scored', () => {
  assert.equal(contextScore({}).score, 100);
  const small = contextScore({ files: 1, bytes: 500, largestBytes: 500, binaryBytes: 0, noise: [] });
  const huge = contextScore({ files: 120000, bytes: 4 * 1024 ** 3, largestBytes: 3 * 1024 ** 3, binaryBytes: 0, noise: [] });
  assert.equal(small.score, 100);
  assert.equal(huge.score, 100, 'one file owning three quarters of the bytes is not a deduction');
  assert.deepEqual(DIMENSIONS.map((item) => item.id).join(), 'noise,binary,actionable');
  assert.deepEqual(huge.size, { files: 120000, bytes: 4 * 1024 ** 3, largestBytes: 3 * 1024 ** 3, largestPercent: 75 });
});

test('a folder that is mostly binaries loses the binary term', () => {
  const clean = contextScore({ files: 40, bytes: 8 * 1024 * 1024, largestBytes: 64 * 1024, binaryBytes: 0, noise: [] });
  const dominated = contextScore({ files: 40, bytes: 8 * 1024 * 1024, largestBytes: 64 * 1024, binaryBytes: 7 * 1024 * 1024, noise: [] });
  assert.equal(clean.score, 100);
  assert.equal(dominated.score, 80);
  assert.equal(lostOf(dominated, 'binary'), 20);
});

test('isBinaryPath knows the difference between a photo and a script', () => {
  assert.equal(isBinaryPath('assets/logo.PNG'), true);
  assert.equal(isBinaryPath('bin/gh'), false, 'no extension is not evidence of a binary');
  assert.equal(isBinaryPath('src/index.js'), false);
  assert.equal(isBinaryPath('docs/spec.pdf'), true);
});
