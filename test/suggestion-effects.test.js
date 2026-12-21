'use strict';

// What the closing lines under "Suggested .aiignore" may claim. Two facts
// about a suggested rule at the current strength used to share one sentence:
// a rule can match files that reach the model today, so writing it holds them
// back (whether or not that moves the score), or it can match only files the
// strength already blocks, so writing it changes nothing. The sentences are
// pinned by their condition here, not as one block of text.
//
// The fixtures are built with path.join in a fresh temporary directory, so
// nothing here depends on path separators, line ends or git metadata.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { scanRepository, parseRules } = require('../lib');

const bin = path.join(__dirname, '..', 'bin', 'ai-context-doctor.js');
const KEY = 'k'.repeat(64);
const SOURCE = 'x'.repeat(1000);

// Printed only when at least one suggested rule matches a file that is not blocked today.
const HOLDS_BACK = /\d+ rules? above would hold back \d+ files? that reach(?:es)? the model today/;
// Printed only when every listed rule matches files the strength alone already blocks.
const ALL_ALREADY_BLOCKED = /^At strength \d the strength already blocks these files: writing them changes nothing that reaches the model\.$/m;
// Printed when some, but not all, of the listed rules are in that case.
const SOME_ALREADY_BLOCKED = /^At strength \d the strength already blocks the files \d+ of the rules above match(?:es)?: writing (?:it|them) changes nothing that reaches the model\.$/m;

function makeDir(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aicd-effects-'));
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
  return result.stdout;
}

const text = (root, ...args) => run(root, ...args).replace(/\r\n/g, '\n');
const json = (root) => JSON.parse(run(root, '--json'));

const KEYS_AND_LOCKFILE = { 'src/app.js': SOURCE, 'server.key': KEY, 'certs/client.key': KEY, 'package-lock.json': '{}' };
const KEYS_ONLY = { 'src/app.js': SOURCE, 'server.key': KEY, 'certs/client.key': KEY };
const LOCKFILE_ONLY = { 'src/app.js': SOURCE, 'package-lock.json': '{}' };

test('each suggested rule records which of its files are blocked today and which the strength alone blocks', (t) => {
  const root = makeDir(t, KEYS_AND_LOCKFILE);
  const report = scanRepository(root, { level: 3 });

  const byRule = new Map(report.suggestionEffects.rules.map((effect) => [effect.rule, effect]));
  assert.deepEqual([...byRule.keys()].sort(), ['client.key', 'package-lock.json', 'server.key'], 'one entry per suggested rule, none missing');

  // A key file reaches the model at Balanced: writing its rule holds it back.
  assert.deepEqual(
    (({ matchedFiles, blockedFiles, blockedByStrength, newlyBlockedFiles }) => ({ matchedFiles, blockedFiles, blockedByStrength, newlyBlockedFiles }))(byRule.get('server.key')),
    { matchedFiles: 1, blockedFiles: 0, blockedByStrength: 0, newlyBlockedFiles: 1 }
  );
  // The lockfile is held back by the strength with or without its rule.
  assert.deepEqual(
    (({ matchedFiles, blockedFiles, blockedByStrength, newlyBlockedFiles }) => ({ matchedFiles, blockedFiles, blockedByStrength, newlyBlockedFiles }))(byRule.get('package-lock.json')),
    { matchedFiles: 1, blockedFiles: 1, blockedByStrength: 1, newlyBlockedFiles: 0 }
  );
  assert.equal(report.suggestionEffects.newlyBlockedFiles, 2, 'one count per file, however many rules match it');
});

test('rules that hold back new files say so even when the score does not move, and the others keep their own line', (t) => {
  const root = makeDir(t, KEYS_AND_LOCKFILE);
  const report = scanRepository(root, { level: 3 });
  assert.equal(report.suggestedRulesChangeTheScore, false, 'the keys are not scored, so the number stays');

  const output = text(root);
  assert.match(output, /^2 rules above would hold back 2 files that reach the model today; what reaches the model stays at 100\/100\.$/m);
  assert.match(output, /^At strength 3 the strength already blocks the files 1 of the rules above matches: writing it changes nothing that reaches the model\.$/m);
  assert.doesNotMatch(output, ALL_ALREADY_BLOCKED, 'not every listed rule is already blocked');
});

test('when only rules that hold back new files are suggested, nothing claims the strength already blocks them', (t) => {
  const root = makeDir(t, KEYS_ONLY);
  const output = text(root);
  assert.match(output, HOLDS_BACK);
  assert.match(output, /what reaches the model stays at 100\/100\./);
  assert.doesNotMatch(output, /already blocks/, 'the keys reach the model today, as --explain says');

  // The same claim under --write, in both modes.
  const dryRun = text(root, '--write', '--dry-run');
  assert.match(dryRun, /^They do not change the score at strength 3: the 2 files they would hold back cost no points\.$/m);
  assert.doesNotMatch(dryRun, /the strength already blocks those files/);
  assert.equal(fs.existsSync(path.join(root, '.aiignore')), false, 'dry run writes nothing');

  const written = text(root, '--write');
  assert.match(written, /^They do not change the score at strength 3: the 2 files they hold back cost no points\.$/m);
  assert.doesNotMatch(written, /the strength already blocks those files/);
});

test('when every suggested rule matches only files the strength blocks, the line about that is the only one', (t) => {
  const root = makeDir(t, LOCKFILE_ONLY);
  const output = text(root);
  assert.match(output, ALL_ALREADY_BLOCKED);
  assert.doesNotMatch(output, HOLDS_BACK);
});

test('a rule that would move the score keeps saying by how much', (t) => {
  const files = {};
  for (let index = 0; index < 6; index += 1) files[path.join('src', `mod${index}.js`)] = 'x'.repeat(20 * 1024);
  files['package-lock.json'] = 'y'.repeat(300 * 1024);
  files['.aiignore.policy.json'] = JSON.stringify({ level: 1 });
  const root = makeDir(t, files);

  const report = scanRepository(root, { level: 1 });
  assert.equal(report.suggestedRulesChangeTheScore, true);
  assert.equal(report.suggestionEffects.rules[0].newlyBlockedFiles, 1, 'at Off the lockfile is held back only once its rule is written');

  const output = text(root);
  assert.match(output, /^1 rule would change what reaches the model by \+60 points at strength 1\.$/m);
  assert.doesNotMatch(output, /already blocks/);
});

test('a rule whose files an existing .aiignore rule already blocks gets neither line', (t) => {
  const root = makeDir(t, { ...KEYS_ONLY, '.aiignore': '*.key\n' });

  const report = scanRepository(root, { level: 3, rules: parseRules('*.key\n') });
  const effect = report.suggestionEffects.rules.find((item) => item.rule === 'server.key');
  assert.deepEqual(
    (({ matchedFiles, blockedFiles, blockedByStrength, newlyBlockedFiles }) => ({ matchedFiles, blockedFiles, blockedByStrength, newlyBlockedFiles }))(effect),
    { matchedFiles: 1, blockedFiles: 1, blockedByStrength: 0, newlyBlockedFiles: 0 },
    'blocked today, but by the rule in the folder, not by the strength'
  );

  const output = text(root);
  assert.match(output, /^server\.key$/m, 'the rule is still suggested, it is not in the file verbatim');
  assert.doesNotMatch(output, HOLDS_BACK, 'writing it holds back nothing new');
  assert.doesNotMatch(output, /already blocks/, 'and the strength is not what blocks those files');
});

test('the lines follow the rules, so a mix of an existing rule and the strength names only the strength', (t) => {
  const root = makeDir(t, { ...KEYS_ONLY, ...LOCKFILE_ONLY, '.aiignore': '*.key\n' });
  const output = text(root);

  assert.match(output, SOME_ALREADY_BLOCKED, 'the lockfile rule is still held back by the strength');
  assert.doesNotMatch(output, ALL_ALREADY_BLOCKED, 'but the key rules are not, so the line cannot say "these files"');
  assert.doesNotMatch(output, HOLDS_BACK);
});
