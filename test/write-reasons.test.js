'use strict';

// Why `--write` says the score does not change. The reason has to come from
// the same classes as the lines under the suggestions: files the rules would
// hold back, files the strength already blocks, and files a rule already in
// .aiignore blocks. A mix of the last two used to be reported as one cause,
// "the strength already blocks those files", which --explain contradicts.
// The expected counts are taken from the report's own facts, not quoted.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('child_process');

const bin = path.join(__dirname, '..', 'bin', 'ai-context-doctor.js');
const SOURCE = 'x'.repeat(1000);
const KEY = 'k'.repeat(64);

function makeDir(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aicd-write-reasons-'));
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function run(root, ...args) {
  const result = spawnSync(process.execPath, [bin, ...args, root], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.replace(/\r\n/g, '\n');
}

const json = (root) => JSON.parse(run(root, '--json'));
const explainRule = (root, file) => run(root, '--explain', file).split('\n').find((line) => line.startsWith('Rule: '));
const reasonLine = (output) => output.split('\n').find((line) => line.startsWith('They do not change the score at strength 3'));
const matches = (count) => (count === 1 ? 'matches' : 'match');

// The same reading of the report the CLI does: which suggested rules are held back by the strength alone.
const byStrength = (report) => report.suggestionEffects.rules
  .filter((effect) => effect.newlyBlockedFiles === 0 && effect.matchedFiles > 0 && effect.blockedByStrength === effect.matchedFiles);
// And which are blocked today only because a rule already in the folder matches.
const byFolderRule = (report) => report.suggestionEffects.rules
  .filter((effect) => effect.newlyBlockedFiles === 0 && effect.matchedFiles > 0 && effect.blockedByStrength < effect.matchedFiles);

test('a mix of the strength and a rule already in .aiignore is reported as two causes, each with its own count', (t) => {
  const root = makeDir(t, {
    'src/app.js': SOURCE,
    'server.key': KEY,
    'certs/client.key': KEY,
    'package-lock.json': '{}',
    '.aiignore': '*.key\n'
  });

  // What the report says about each rule, and what --explain says about the files.
  const report = json(root);
  const strength = byStrength(report).map((effect) => effect.rule);
  const folderRule = byFolderRule(report).map((effect) => effect.rule);
  assert.deepEqual(strength, ['package-lock.json']);
  assert.deepEqual(folderRule, ['client.key', 'server.key']);
  assert.equal(explainRule(root, 'server.key'), 'Rule: .aiignore rule "*.key"');
  assert.equal(explainRule(root, 'package-lock.json'), 'Rule: strength 3 (Balanced) skips lockfiles');

  // Dry run first: the real write changes .aiignore for everything after it.
  for (const args of [['--write', '--dry-run'], ['--write']]) {
    const output = run(root, ...args);
    const reason = reasonLine(output);
    assert.ok(reason, `no reason line in:\n${output}`);

    assert.ok(
      reason.includes(`the strength already blocks the files ${strength.length} of the rules above ${matches(strength.length)}`),
      `the strength is named for ${strength.length} rule only: ${reason}`
    );
    assert.ok(
      reason.includes(`${folderRule.length} of the rules above ${matches(folderRule.length)} only files a rule already in .aiignore blocks`),
      `the folder's own rule is named for ${folderRule.length} rules: ${reason}`
    );
    // The blanket sentence is true for one of the three rules, so it must not be printed.
    assert.doesNotMatch(reason, /the strength already blocks those files/);
    assert.equal((reason.match(/, and /g) || []).length, 1, `two causes, joined once: ${reason}`);
  }
});

test('when only a rule already in .aiignore holds the files back, the strength is not mentioned as the cause', (t) => {
  const root = makeDir(t, { 'src/app.js': SOURCE, 'server.key': KEY, 'certs/client.key': KEY, '.aiignore': '*.key\n' });

  const report = json(root);
  assert.equal(byStrength(report).length, 0, 'no suggested rule is held back by the strength');
  assert.equal(byFolderRule(report).length, 2);
  assert.equal(explainRule(root, 'certs/client.key'), 'Rule: .aiignore rule "*.key"');

  const reason = reasonLine(run(root, '--write', '--dry-run'));
  assert.ok(reason, 'a reason is given');
  assert.match(reason, /a rule already in \.aiignore blocks those files/);
  assert.doesNotMatch(reason, /strength already blocks/);
  assert.equal(fs.existsSync(path.join(root, '.aiignore.policy.json')), false, 'nothing else is written');
});

test('when the strength alone holds the files back, the reason stays the single sentence', (t) => {
  const root = makeDir(t, { 'src/app.js': SOURCE, 'package-lock.json': '{}' });

  const report = json(root);
  assert.deepEqual(byStrength(report).map((effect) => effect.rule), ['package-lock.json']);
  assert.equal(byFolderRule(report).length, 0);
  assert.equal(explainRule(root, 'package-lock.json'), 'Rule: strength 3 (Balanced) skips lockfiles');

  const reason = reasonLine(run(root, '--write', '--dry-run'));
  assert.equal(reason, 'They do not change the score at strength 3: the strength already blocks those files.');
});
