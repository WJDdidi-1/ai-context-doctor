'use strict';

const test = require('node:test');
const assert = require('node:assert');
const {
  isSecretLikeFile,
  isTemplateFile,
  formatBytes,
  statusFor
} = require('../lib/rules');

test('flags environment-like file names', () => {
  for (const name of ['.env', '.env.production', 'secrets.env', 'credentials.json', 'server.pem', 'id.key']) {
    assert.equal(isSecretLikeFile(name), true, `${name} should be flagged`);
  }
});

test('does not flag ordinary source files', () => {
  for (const name of ['index.js', 'README.md', 'package.json', 'env.md']) {
    assert.equal(isSecretLikeFile(name), false, `${name} should not be flagged`);
  }
});

test('recognises templates', () => {
  assert.equal(isTemplateFile('.env.example'), true);
  assert.equal(isTemplateFile('config.sample'), true);
  assert.equal(isTemplateFile('index.js'), false);
});

test('formats byte counts at each unit boundary', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1023), '1023 B');
  assert.equal(formatBytes(1024), '1.00 KB');
  assert.equal(formatBytes(1024 * 1024), '1.00 MB');
  assert.equal(formatBytes(15.5 * 1024 * 1024), '15.5 MB');
});

test('the status names the largest non-zero term and never says noise without noise', () => {
  const term = (noise, binary, actionable) => [
    { id: 'noise', lost: noise }, { id: 'binary', lost: binary }, { id: 'actionable', lost: actionable }
  ];
  const big = { files: 100, bytes: 1024 * 1024 };

  assert.equal(statusFor(term(0, 0, 0), big), 'Looks clean for an AI coding agent');
  // 0.8.0 said "Too much noise" for the three below, when every point went elsewhere.
  assert.equal(statusFor(term(0, 9, 0), big), 'Binary files are a small share of the repository\'s bytes, held back or not');
  assert.equal(statusFor(term(4, 9, 0), big), 'Binary files are a small share of the repository\'s bytes, held back or not');
  assert.equal(statusFor(term(0, 0, 5), big), 'A suggested rule would remove a few avoidable files');
  // Never "Looks clean" while a rule counts toward the actionable term.
  assert.notEqual(statusFor(term(0, 0, 5), big), 'Looks clean for an AI coding agent');
});

test('the wording is strong only once the largest term has lost half its ceiling', () => {
  // 0.9.0 said "Binary files dominate what reaches the model" for 0.7 of 20
  // points. Expected: the strong sentence from half the ceiling (noise 30 of
  // 60, binary 10 of 20, actionable 7.5 of 15), a plain one below it.
  const term = (noise, binary, actionable) => [
    { id: 'noise', lost: noise }, { id: 'binary', lost: binary }, { id: 'actionable', lost: actionable }
  ];
  const big = { files: 100, bytes: 1024 * 1024 };
  const table = [
    [term(30, 0, 0), 'Fixable noise found'],
    [term(29.9, 0, 0), 'A little fixable noise found'],
    [term(0, 10, 0), 'Binary files are a large share of the repository\'s bytes, held back or not'],
    [term(0, 9.9, 0), 'Binary files are a small share of the repository\'s bytes, held back or not'],
    [term(0, 0, 7.5), 'Suggested rules would remove avoidable files'],
    [term(0, 0, 7.4), 'A suggested rule would remove a few avoidable files']
  ];
  for (const [breakdown, expected] of table) {
    assert.equal(statusFor(breakdown, big), expected, JSON.stringify(breakdown));
    // C2: no "noise" in a status whose noise term is 0, and never "dominate"
    // in the plain wording.
    const noiseLost = breakdown[0].lost;
    if (noiseLost <= 0) assert.doesNotMatch(statusFor(breakdown, big), /noise/i);
    if (noiseLost < 30 && breakdown[1].lost < 10) assert.doesNotMatch(statusFor(breakdown, big), /dominate/i);
  }
});

test('a repository under 64 KB or under 5 files is too little to judge', () => {
  const clean = [{ id: 'noise', lost: 0 }, { id: 'binary', lost: 0 }, { id: 'actionable', lost: 0 }];
  assert.equal(statusFor(clean, { files: 4, bytes: 10 * 1024 * 1024 }), 'Too little to judge');
  assert.equal(statusFor(clean, { files: 5000, bytes: 63 * 1024 }), 'Too little to judge');
  assert.equal(statusFor(clean, { files: 5, bytes: 64 * 1024 }), 'Looks clean for an AI coding agent');
});
