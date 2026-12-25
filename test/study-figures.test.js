'use strict';

// The figures the READMEs quote from the public-repository study, held to a
// copy of the measured summary: test/fixtures/public-repo-study-summary.json.
// It now carries the rerun with the published 0.9.2 (data set
// 2026-12-26-acd-public-repo-study-r4, run 102); the 0.9.0 figures (data set
// 2026-12-21-acd-noise-score-r2, build e4c107f, the squash of PR #296) stay
// next to them where the CHANGELOG quotes that release. When the study is run
// again, regenerate that file first; these tests then fail on every number
// that a document still quotes from the previous run.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (name) => require('fs').readFileSync(path.join(root, name), 'utf8');
const study = require('./fixtures/public-repo-study-summary.json');

const row = (label, triple) => `| ${label} | ${triple.min} | ${triple.median} | ${triple.max} |`;
const fiveRepoRow = (repo) => {
  const item = study.beforeAfter[repo];
  return `| \`${repo}\` | ${item.defaultBefore} → ${item.defaultAfter} | ${item.offBefore} → ${item.offAfter} | ${item.kbBefore} → ${item.kbAfter} |`;
};

for (const name of ['README.md', 'docs/README.zh-CN.md']) {
  const english = name === 'README.md';

  test(`${name}: the timing line is the re-measured one`, () => {
    const text = read(name);
    const { min, median, max } = study.timingSeconds;
    const expected = english
      ? `A run took ${min} s to ${max} s, median ${median} s`
      : `单次耗时 ${min} 秒到 ${max} 秒，中位数 ${median} 秒`;
    assert.ok(text.includes(expected), `${name} does not say: ${expected}`);
    // The previous runs' figures (4bdd56c, e4c107f) must be gone.
    assert.doesNotMatch(text, /3\.77|median 0\.14 s|中位数 0\.14 秒/);
    assert.doesNotMatch(text, /median 0\.165 s|4\.02 s|中位数 0\.165 秒/);
    assert.ok(text.includes(String(study.scans)), `${study.scans} scans`);
  });

  test(`${name}: what --write changes at the default strength is the measured count`, () => {
    const text = read(name);
    const expected = english
      ? `moves \`What reaches the model\` on ${study.writeChangesEffective} of the 40, by up to ${study.largestWritePoints} points`
      : `在 40 个仓库中的 ${study.writeChangesEffective} 个上改变了 \`What reaches the model\`，最多 ${study.largestWritePoints} 分`;
    assert.ok(text.includes(expected), `${name} does not say: ${expected}`);
  });

  test(`${name}: the score table carries min / median / max of both scores`, () => {
    const text = read(name);
    assert.ok(text.includes(row('`AI Context Health`', study.health)), `health row ${row('`AI Context Health`', study.health)}`);
    assert.ok(text.includes(`| ${study.effective.min} | ${study.effective.median} | ${study.effective.max} |`), 'the row of what reaches the model');
  });

  test(`${name}: lost points, repositories at 100 and the largest gain from --write`, () => {
    const text = read(name);
    const { noise, binary, actionable } = study.lostPoints;
    if (english) {
      assert.ok(text.includes(`${noise} for noise and ${binary} for binaries, ${actionable} for actionable rules`));
      assert.ok(text.includes(`${study.fullScoreHealth} repositories score exactly 100`));
      assert.ok(text.includes(`moved the score by up to ${study.largestOffGain} points`));
    } else {
      assert.ok(text.includes(`噪音 ${noise}、二进制 ${binary}、可行动规则 ${actionable}`));
      assert.ok(text.includes(`正好 100 分的有 ${study.fullScoreHealth} 个`));
      assert.ok(text.includes(`分数最多变了 ${study.largestOffGain} 分`));
    }
  });

  test(`${name}: the five-repository before → after table is the measured one, row by row`, () => {
    const text = read(name);
    const repos = Object.keys(study.beforeAfter);
    assert.equal(repos.length, 5);
    for (const repo of repos) {
      const expected = fiveRepoRow(repo);
      assert.ok(text.includes(expected), `${name} lacks the row: ${expected}`);
    }
  });
}

test('CHANGELOG: the score range and the count at 100 are the ones measured for the 0.9.0 release', () => {
  const text = read('CHANGELOG.md');
  const { oldHealth, health090 } = study;
  assert.ok(text.includes(`${oldHealth.min} / ${oldHealth.median} / ${oldHealth.max} (min / median / max) to ${health090.min} / ${health090.median} / ${health090.max}`));
  assert.ok(text.includes(`${study.fullScoreHealth090} of ${study.repositories} now score 100`));
});

test('the study document carries the rerun: the --write counts and the five-repository rows of the measured run', () => {
  const text = read('docs/research/2026-12-21-public-repo-study.md');
  const start = text.indexOf('## 12. Rerun with the published 0.9.2');
  assert.notEqual(start, -1, 'the rerun section is missing');
  const rerun = text.slice(start);
  // Section 12 puts the 0.9.1 rerun in the first column and 0.9.2 in the second.
  assert.ok(rerun.includes(`| ${study.writeChangesEffective091} of 40 | ${study.writeChangesEffective} of 40 |`));
  assert.ok(rerun.includes(`${study.timingSeconds.min} s to ${study.timingSeconds.max} s, median ${study.timingSeconds.median} s`));
  // The study document's table has the rule count as its second column.
  for (const repo of Object.keys(study.beforeAfter)) {
    const item = study.beforeAfter[repo];
    const expected = `| \`${repo}\` | ${item.rules} | ${item.defaultBefore} → ${item.defaultAfter} | ${item.offBefore} → ${item.offAfter} | ${item.kbBefore} → ${item.kbAfter} |`;
    assert.ok(rerun.includes(expected), `the rerun section lacks the row: ${expected}`);
  }
});

test('the study document carries the measured status counts and tracked-output counts', () => {
  const text = read('docs/research/2026-12-21-public-repo-study.md');
  const counts = study.statusCounts;
  const sentence = `${counts['Fixable noise found']} × \`Fixable noise found\`, ${counts['A little fixable noise found']} × \`A little fixable noise found\`, `
    + `${counts['Binary files dominate what reaches the model']} × \`Binary files dominate what reaches the model\`, `
    + `${counts['A few binary files reach the model']} × \`A few binary files reach the model\`, `
    + `${counts['Looks clean for an AI coding agent']} × \`Looks clean for an AI coding agent\``;
  assert.ok(text.includes(sentence), sentence);
  assert.equal(Object.values(counts).reduce((sum, value) => sum + value, 0), study.repositories);
  assert.ok(text.includes(`${study.unknownOutput.files} files, ${study.unknownOutput.megabytes} MB over ${study.unknownOutput.repositories} repositories`));
});

test('the commit that carries the study is in this history, and the measured build is on record', (t) => {
  const { spawnSync } = require('child_process');
  const git = (args) => spawnSync('git', args, { cwd: root });
  // A packed install has no git repository to ask.
  if (git(['rev-parse', '--is-inside-work-tree']).status !== 0) {
    t.skip('not a git checkout');
    return;
  }
  // CI (actions/checkout) is a shallow clone of one commit: the commit that
  // landed the study is in the branch's history but not in what the checkout
  // can see.
  if (git(['rev-parse', '--is-shallow-repository']).stdout.toString().trim() === 'true') {
    t.skip('shallow clone: the commit that landed the study is not in view');
    return;
  }
  // The published package was released from the commit the v0.9.2 tag points
  // at. It stays in the fixture as the note of where the numbers come from,
  // and it has to remain a well-formed commit id.
  assert.match(study.measuredBuild, /^[0-9a-f]{40}$/, 'measuredBuild records a full commit id');
  // What main has is the squash commit, with the PR head's tree. A full
  // checkout that cannot find it has lost the provenance of every figure here.
  const landed = git(['cat-file', '-e', `${study.studyLandedIn}^{commit}`]);
  assert.equal(landed.status, 0, `${study.studyLandedIn} is not a commit here`);
  // And it belongs to this history, not only to some other fetched ref.
  const inHistory = git(['merge-base', '--is-ancestor', study.studyLandedIn, 'HEAD']);
  assert.equal(inHistory.status, 0, `${study.studyLandedIn} is not in the history of HEAD`);
});
