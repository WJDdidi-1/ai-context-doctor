'use strict';

// Binary files are a category from strength 4 on (B-030, the C of D-133).
// Strength 3 is untouched: there a binary file is still held back by size
// alone. Each test names the constraint it covers; all of them failed on main
// except the ones that pin strength 3, which are here to keep it that way.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const lib = require('../lib');
const mcp = require('../lib/mcp');
const { SCORING_VERSIONS, getScoring } = require('../lib/score');

const root = path.join(__dirname, '..');
const bin = path.join(root, 'bin', 'ai-context-doctor.js');
const KB = 1024;
const text = (bytes) => 'x'.repeat(bytes);
const lf = (value) => String(value).replace(/\r\n/g, '\n');

function fixture(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acd-binary-category-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(dir, ...name.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  return dir;
}

function setLevel(dir, level) {
  fs.writeFileSync(path.join(dir, '.aiignore.policy.json'), JSON.stringify({ level }));
}

function run(args, cwd) {
  const result = spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return { status: result.status, stdout: lf(result.stdout), stderr: lf(result.stderr) };
}

const reportOf = (dir, level) => lib.buildReport(dir, { level });
const term = (report, id) => report.effectiveBreakdown.find((item) => item.id === id);
const detailOf = (report, file) => report.blockedDetails.find((item) => item.path === file);

// Two binaries under the 64 KB limit of strength 5, one over the 256 KB of
// strength 4 but under the 1 MB of strength 3, one over every limit, a lockfile
// (noise), a large text-format image (in no term) and hand-written source.
const files = {
  'src/app.js': text(200 * KB),
  'src/notes.txt': text(30 * KB),
  'package-lock.json': text(100 * KB),
  'docs/diagram.svg': text(100 * KB),
  'docs/logo.png': Buffer.alloc(10 * KB, 1),
  'docs/photo.jpg': Buffer.alloc(20 * KB, 2),
  'big.png': Buffer.alloc(300 * KB, 3),
  'huge.tif': Buffer.alloc(1500 * KB, 4)
};

const BINARIES = ['docs/logo.png', 'docs/photo.jpg', 'big.png', 'huge.tif'];

test('constraint 1: a binary file is never noise; its bytes are in the binary term only', (t) => {
  const dir = fixture(t, files);

  // The classifier is where a noise reason would come from, and it gives none.
  assert.deepEqual(lib.classifyPath('docs/logo.png', 10 * KB), { suggestion: null });
  assert.deepEqual(lib.classifyPath('big.png', 300 * KB), { suggestion: null });

  for (const level of [3, 4, 5]) {
    const report = reportOf(dir, level);
    // Not in the noise term of either scope, under any name.
    // The scanned scope weighs the lockfile; the effective scope has nothing
    // left, since the strength holds the lockfile back. The binary bytes are
    // in neither: 330 KB of them, all under other names if they ever were.
    for (const [id, noiseBytes] of [['scoreBreakdown', 100 * KB], ['effectiveBreakdown', 0]]) {
      const noise = report[id].find((item) => item.id === 'noise');
      assert.equal(noise.detail.some((item) => item.id === 'binary'), false, `strength ${level}: binary in the ${id} noise detail`);
      assert.equal(noise.detail.reduce((sum, item) => sum + item.bytes, 0), noiseBytes, `strength ${level}: noise bytes in ${id}`);
    }
    assert.equal(term(report, 'noise').lost, 0, `strength ${level}: effective noise lost`);
    assert.equal(term(report, 'noise').bytes, 0, `strength ${level}: effective noise bytes`);
    // The blocked entry of a binary file carries no noise reason either.
    for (const file of BINARIES) {
      const detail = detailOf(report, file);
      if (detail !== undefined) assert.equal(detail.reason, null, `strength ${level}: ${file}`);
    }
  }

  // The same bytes under a binary extension and under a text one: only the
  // binary one is held back as a category at strength 4.
  const pair = fixture(t, {
    'src/app.js': text(100 * KB),
    'docs/image.png': Buffer.alloc(20 * KB, 1),
    'docs/dump.txt': Buffer.alloc(20 * KB, 2)
  });
  const at4 = reportOf(pair, 4);
  assert.equal(detailOf(at4, 'docs/image.png').category, 'binary');
  assert.equal(detailOf(at4, 'docs/dump.txt'), undefined);
  assert.equal(term(at4, 'noise').bytes, 0);
  assert.equal(term(at4, 'binary').bytes, 0);
  assert.deepEqual(at4.topNoise, []);
  assert.deepEqual(at4.tokenEstimate, reportOf(pair, 3).tokenEstimate);
});

test('constraint 1: --explain keeps calling a held-back binary file binary, not noise', (t) => {
  const dir = fixture(t, files);
  for (const level of [4, 5]) {
    const explained = lib.explainPath(dir, 'docs/logo.png', { level });
    assert.equal(explained.kind, 'binary', `strength ${level}`);
    assert.equal(explained.binary, true, `strength ${level}`);
    assert.equal(explained.verdict, 'blocked', `strength ${level}`);
  }
});

test('constraint 2: the blocked entry of a binary file carries path, source, levelReason and category', (t) => {
  const dir = fixture(t, files);
  const report = reportOf(dir, 4);

  assert.deepEqual(detailOf(report, 'docs/logo.png'), {
    path: 'docs/logo.png',
    bytes: 10 * KB,
    reason: null,
    category: 'binary',
    rule: null,
    matchedRule: null,
    blockedBy: 'level',
    source: 'level',
    level: 4,
    levelLabel: 'Strong',
    levelReason: 'category'
  });
  assert.equal(report.blockedReasons, report.blockedDetails);

  const group = report.blocked.find((item) => item.path === 'docs/logo.png');
  assert.equal(group.category, 'binary');
  assert.deepEqual(group.categories, ['binary']);
  assert.equal(group.blockedBy, 'level');
  assert.equal(group.source, 'level');
  assert.equal(group.level, 4);
  assert.equal(group.files.length, 1);

  // Strength 5 holds the same two files back the same way.
  const at5 = reportOf(dir, 5);
  assert.equal(detailOf(at5, 'docs/logo.png').levelReason, 'category');
  assert.equal(detailOf(at5, 'docs/photo.jpg').category, 'binary');
  assert.equal(detailOf(at5, 'docs/logo.png').level, 5);
});

test('constraint 3: a binary file over the size limit is held back for its size first', (t) => {
  const dir = fixture(t, files);
  const at4 = reportOf(dir, 4);
  const big = detailOf(at4, 'big.png');
  assert.equal(big.levelReason, 'size');
  assert.equal(big.limitBytes, 256 * KB);
  assert.equal(big.category, 'binary');
  assert.equal(big.blockedBy, 'level');
  assert.equal(big.source, 'level');
  // No size limit on an entry held back by its category.
  assert.equal('limitBytes' in detailOf(at4, 'docs/logo.png'), false);

  // The order is the guard's: an .aiignore rule still comes first.
  const withRule = lib.buildReport(dir, { rules: ['big.png'], level: 4 });
  const ruled = detailOf(withRule, 'big.png');
  assert.equal(ruled.source, 'rule');
  assert.equal(ruled.blockedBy, 'rule');
  assert.equal(ruled.rule, 'big.png');
  assert.equal(ruled.levelReason, undefined);

  // --explain says the same for that file.
  const explained = lib.explainPath(dir, 'big.png', { level: 4 });
  assert.equal(explained.verdict, 'blocked');
  assert.equal(explained.category, 'binary');
  assert.deepEqual(explained.rule, {
    source: 'strength',
    rule: 'max file size 256.0 KB',
    description: 'strength 4 (Strong) skips files over 256.0 KB'
  });
});

test('constraint 4: strength 4 and 5 recalculate every field the simulation did not cover', (t) => {
  const dir = fixture(t, files);
  const at3 = reportOf(dir, 3);
  const at4 = reportOf(dir, 4);
  const at5 = reportOf(dir, 5);

  const isBinaryRule = (rule) => BINARIES.some((file) => lib.matchesAiignore([rule], file));
  // binaryPayloadRules: a binary file the strength holds back gets no rule.
  assert.equal(at3.suggestedAiignore.some(isBinaryRule), true);
  for (const report of [at4, at5]) {
    assert.equal(report.suggestedAiignore.some(isBinaryRule), false);
    assert.equal(report.suggestionEffects.rules.some((item) => isBinaryRule(item.rule)), false);
  }
  assert.equal(at3.suggestionEffects.rules.some((item) => isBinaryRule(item.rule)), true);

  // actionableRules: a binary rule never counted, and still does not.
  assert.deepEqual(at3.actionableRules, []);
  assert.deepEqual(at4.actionableRules, []);
  assert.deepEqual(at5.actionableRules, []);
  assert.equal(term(at4, 'actionable').lost, 0);

  // A `*.png` rule changes what reaches the model at strength 3 and nothing at 4.
  const ruled3 = lib.buildReport(dir, { rules: ['*.png'], level: 3 });
  const ruled4 = lib.buildReport(dir, { rules: ['*.png'], level: 4 });
  assert.equal(ruled3.rulesChangeTheScore, true);
  assert.equal(ruled4.rulesChangeTheScore, false);
  assert.equal(ruled4.effectiveScoreWithoutRules, ruled4.effectiveScore);
  assert.equal(at4.rulesChangeTheScore, false);
  assert.equal(at4.effectiveScoreWithoutRules, at4.effectiveScore);

  // largeFiles is reported whatever the strength does with the file.
  assert.deepEqual(at4.largeFiles, at3.largeFiles);
  assert.deepEqual(at4.largeFiles, { files: 1, bytes: 1500 * KB });

  // textImagePayloads: an .svg is text, not a binary file. It reaches the
  // model at 3 and 4 and is held back for its size at 5.
  assert.deepEqual(at3.textImagePayloads.list, [{ path: 'docs/diagram.svg', bytes: 100 * KB }]);
  assert.deepEqual(at4.textImagePayloads.list, at3.textImagePayloads.list);
  assert.equal(at5.textImagePayloads.files, 0);
  assert.equal(detailOf(at5, 'docs/diagram.svg').category, 'other');
});

test('constraint 5: the text and the JSON of --explain agree on a binary file at strength 4', (t) => {
  const dir = fixture(t, files);
  setLevel(dir, 4);
  const screen = run([dir, '--explain', 'docs/logo.png'], dir);
  assert.equal(screen.status, 0, screen.stderr);
  assert.match(screen.stdout, /^Verdict: blocked$/m);
  assert.match(screen.stdout, /^Rule: strength 4 \(Strong\) skips binary files$/m);
  assert.match(screen.stdout, /^Category: binary$/m);
  assert.match(screen.stdout, /^Why: binary file by extension: held back by the strength, so it does not reach the model$/m);

  const json = JSON.parse(run([dir, '--json', '--explain', 'docs/logo.png'], dir).stdout);
  assert.equal(json.verdict, 'blocked');
  assert.equal(json.category, 'binary');
  assert.deepEqual(json.rule, { source: 'strength', rule: 'category binary', description: 'strength 4 (Strong) skips binary files' });
  assert.equal(json.reason, 'binary file by extension: held back by the strength, so it does not reach the model');

  // The report's own list reads the same way.
  const report = run([dir], dir).stdout;
  assert.match(report, /- docs\/logo\.png\s+10\.0 KB\s+binary · category rule at strength 4 \(Strong\)/);
});

test('constraint 5: MCP scan_repository counts binary files under `binary` at strength 4', async (t) => {
  const dir = fixture(t, files);
  const [{ Client }, { InMemoryTransport }, { Server }, { ListToolsRequestSchema, CallToolRequestSchema }] = await Promise.all([
    import('@modelcontextprotocol/sdk/client/index.js'),
    import('@modelcontextprotocol/sdk/inMemory.js'),
    import('@modelcontextprotocol/sdk/server/index.js'),
    import('@modelcontextprotocol/sdk/types.js')
  ]);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = mcp.createMcpServer({ root: dir, version: 'test', sdk: { Server, ListToolsRequestSchema, CallToolRequestSchema } });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await server.connect(serverSide);
  t.after(() => Promise.all([client.close(), server.close()]));
  await client.connect(clientSide);

  const call = async (args) => {
    const result = await client.callTool({ name: 'scan_repository', arguments: args }, undefined, { timeout: 30000 });
    return JSON.parse(result.content.map((item) => item.text).join(''));
  };

  const at4 = await call({ strength: 4 });
  const at3 = await call({ strength: 3 });
  const expected = reportOf(dir, 4).blockedDetails.filter((item) => item.category === 'binary').length;
  assert.equal(expected, 4);
  assert.equal(at4.blockedByCategory.binary, expected);
  assert.equal(at3.blockedByCategory.binary, undefined);
  assert.equal(at4.blockedByCategory.lockfile, 1);
  assert.equal(at4.blocked.find((item) => item.path === 'docs/logo.png').category, 'binary');
  // The same number as the CLI.
  const cli = JSON.parse(run([dir, '--json'], dir).stdout);
  assert.notEqual(cli.blockedFiles, at4.blockedFiles);
});

// Binary files whose names also carry the review hint (an environment-like
// name). From strength 4 on they are held back as binary files, and every
// surface has to say so: until the fix the report said `binary`, `--explain`
// said "skips review" and the grouped view counted them under `review`.
const namedBinaries = {
  'src/app.js': text(50 * KB),
  '.env': text(1024),
  '.env.png': Buffer.alloc(10 * KB, 1),
  '.env.example.png': Buffer.alloc(8 * KB, 2)
};
const heldBackAsBinary = 'binary file by extension: held back by the strength, so it does not reach the model';

test('review-named binaries: at strength 4 and 5 the report, the grouped view and both forms of --explain say binary', (t) => {
  const dir = fixture(t, namedBinaries);
  for (const level of [4, 5]) {
    const label = level === 4 ? 'Strong' : 'Strict';
    setLevel(dir, level);
    const report = reportOf(dir, level);
    for (const [file, bytes] of [['.env.png', 10 * KB], ['.env.example.png', 8 * KB]]) {
      assert.deepEqual(detailOf(report, file), {
        path: file, bytes, reason: null, category: 'binary', rule: null, matchedRule: null,
        blockedBy: 'level', source: 'level', level, levelLabel: label, levelReason: 'category'
      }, `${file} at strength ${level}`);
      const group = report.blocked.find((item) => item.files.some((entry) => entry.path === file));
      assert.equal(group.category, 'binary', `${file} at strength ${level}`);
      assert.deepEqual(group.categories, ['binary'], `${file} at strength ${level}`);
    }
    // The plain review hint next to them is what it was: a hint, never held back.
    assert.equal(detailOf(report, '.env'), undefined);

    const screen = run([dir, '--explain', '.env.png'], dir);
    assert.equal(screen.status, 0, screen.stderr);
    assert.match(screen.stdout, /^Verdict: blocked$/m);
    assert.match(screen.stdout, new RegExp(`^Rule: strength ${level} \\(${label}\\) skips binary files$`, 'm'));
    assert.match(screen.stdout, /^Category: binary$/m);
    assert.match(screen.stdout, new RegExp(`^Why: ${heldBackAsBinary}$`, 'm'));
    assert.doesNotMatch(screen.stdout, /skips review|environment-like file/);

    const json = JSON.parse(run([dir, '--json', '--explain', '.env.png'], dir).stdout);
    assert.equal(json.verdict, 'blocked');
    assert.equal(json.category, 'binary');
    assert.equal(json.kind, 'binary');
    assert.equal(json.binary, true);
    assert.equal(json.reason, heldBackAsBinary);
    assert.deepEqual(json.rule, { source: 'strength', rule: 'category binary', description: `strength ${level} (${label}) skips binary files` });

    const hint = JSON.parse(run([dir, '--json', '--explain', '.env'], dir).stdout);
    assert.equal(hint.kind, 'review');
    assert.equal(hint.binary, false);
    assert.equal(hint.verdict, 'not blocked');
  }
});

test('review-named binaries: MCP scan_repository counts them under `binary` at strength 4 and 5', async (t) => {
  const dir = fixture(t, namedBinaries);
  const [{ Client }, { InMemoryTransport }, { Server }, { ListToolsRequestSchema, CallToolRequestSchema }] = await Promise.all([
    import('@modelcontextprotocol/sdk/client/index.js'),
    import('@modelcontextprotocol/sdk/inMemory.js'),
    import('@modelcontextprotocol/sdk/server/index.js'),
    import('@modelcontextprotocol/sdk/types.js')
  ]);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = mcp.createMcpServer({ root: dir, version: 'test', sdk: { Server, ListToolsRequestSchema, CallToolRequestSchema } });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await server.connect(serverSide);
  t.after(() => Promise.all([client.close(), server.close()]));
  await client.connect(clientSide);

  const call = async (args) => {
    const result = await client.callTool({ name: 'scan_repository', arguments: args }, undefined, { timeout: 30000 });
    return JSON.parse(result.content.map((item) => item.text).join(''));
  };

  for (const strength of [4, 5]) {
    const scanned = await call({ strength });
    assert.equal(scanned.blockedByCategory.binary, 2, `strength ${strength}`);
    assert.equal(scanned.blockedByCategory.review, undefined, `strength ${strength}`);
    for (const file of ['.env.png', '.env.example.png']) {
      assert.equal(scanned.blocked.find((item) => item.path === file).category, 'binary', `${file} at strength ${strength}`);
    }
  }
  const at3 = await call({ strength: 3 });
  assert.equal(at3.blockedByCategory.binary, undefined);
  assert.equal(at3.blocked.find((item) => item.path === '.env.png'), undefined);
});

test('review-named binaries: strength 3 is as before, a review hint that reaches the model', (t) => {
  const dir = fixture(t, { ...namedBinaries, 'docs/env-big.png': Buffer.alloc(1500 * KB, 3) });
  setLevel(dir, 3);
  const report = reportOf(dir, 3);
  // Under the limit: not held back, so no entry at all.
  assert.equal(detailOf(report, '.env.png'), undefined);
  assert.equal(detailOf(report, '.env.example.png'), undefined);
  assert.equal(report.blocked.find((item) => item.files.some((entry) => entry.path === '.env.png')), undefined);
  // Over the limit: held back for its size, and `large` as on main.
  assert.deepEqual(detailOf(report, 'docs/env-big.png'), {
    path: 'docs/env-big.png', bytes: 1500 * KB, reason: null, category: 'large', rule: null, matchedRule: null,
    blockedBy: 'level', source: 'level', level: 3, levelLabel: 'Balanced', levelReason: 'size', limitBytes: 1024 * KB
  });

  const screen = run([dir, '--explain', '.env.png'], dir);
  assert.equal(screen.status, 0, screen.stderr);
  assert.match(screen.stdout, /^Verdict: not blocked$/m);
  assert.match(screen.stdout, /^Rule: none — no \.aiignore rule or strength cutoff matches this path$/m);
  assert.match(screen.stdout, /^Category: none \(review hint, not scored as noise\)$/m);
  assert.match(screen.stdout, /^Why: environment-like file$/m);

  const json = JSON.parse(run([dir, '--json', '--explain', '.env.png'], dir).stdout);
  assert.deepEqual(
    { verdict: json.verdict, category: json.category, kind: json.kind, binary: json.binary, reason: json.reason, rule: json.rule },
    { verdict: 'not blocked', category: null, kind: 'review', binary: false, reason: 'environment-like file', rule: null }
  );
  // The same file over the limit keeps the wording main has.
  const big = run([dir, '--explain', 'docs/env-big.png'], dir).stdout;
  assert.match(big, /^Rule: strength 3 \(Balanced\) skips files over 1\.00 MB$/m);
  assert.match(big, /^Category: binary payloads \(scored as a share of bytes; not context noise\)$/m);
  assert.match(big, /^Why: binary payload by extension: counted in the binary payloads term, not as context noise$/m);
});

test('constraint 6: the extension alone decides, the content is never read', (t) => {
  const dir = fixture(t, {
    'src/app.js': text(100 * KB),
    'docs/ascii.png': text(5 * KB),
    'docs/blob.txt': Buffer.alloc(5 * KB, 0),
    'docs/LOGO.PNG': text(5 * KB)
  });
  const at4 = reportOf(dir, 4);
  assert.equal(detailOf(at4, 'docs/ascii.png').levelReason, 'category');
  assert.equal(detailOf(at4, 'docs/LOGO.PNG').category, 'binary');
  assert.equal(detailOf(at4, 'docs/blob.txt'), undefined);
  assert.equal(at4.allowedFiles, 2);
});

test('constraint 7: strength 1 to 3, the weights and the thresholds are the same as before', (t) => {
  assert.deepEqual(lib.LEVELS.slice(0, 3), [
    {
      level: 1,
      key: 'off',
      label: 'Off',
      maxBytes: Infinity,
      categories: [],
      note: 'Only .aiignore rules apply. The agent reads everything else.'
    },
    {
      level: 2,
      key: 'light',
      label: 'Light',
      maxBytes: 4 * 1024 * 1024,
      categories: ['build'],
      note: 'Skips generated output. Anything you wrote by hand still gets through.'
    },
    {
      level: 3,
      key: 'balanced',
      label: 'Balanced',
      maxBytes: 1024 * 1024,
      categories: ['build', 'lockfile', 'log'],
      note: 'Skips generated output, lockfiles, logs and files over 1 MB. The recommended default.'
    }
  ]);
  assert.deepEqual(lib.LEVELS[3].categories, ['build', 'lockfile', 'log', 'binary']);
  assert.deepEqual(lib.LEVELS[4].categories, ['build', 'lockfile', 'log', 'binary']);
  assert.equal(lib.LEVELS[3].maxBytes, 256 * 1024);
  assert.equal(lib.LEVELS[4].maxBytes, 64 * 1024);
  assert.equal(lib.levelBlocksCategory(lib.levelFor(3), 'binary'), false);
  assert.equal(lib.levelBlocksCategory(lib.levelFor(4), 'binary'), true);
  assert.equal(lib.levelBlocksCategory(lib.levelFor(5), 'binary'), true);
  assert.equal(getScoring(), SCORING_VERSIONS.v1);
  assert.deepEqual(lib.CATEGORY_WEIGHTS.map((item) => item.id), ['build', 'large', 'lockfile', 'log']);

  // What strength 3 does with the fixture, field by field.
  const dir = fixture(t, files);
  const at3 = reportOf(dir, 3);
  assert.deepEqual(at3.blockedDetails.map((item) => [item.path, item.category, item.levelReason]).sort(), [
    ['huge.tif', 'large', 'size'],
    ['package-lock.json', 'lockfile', 'category']
  ]);
  assert.equal(detailOf(at3, 'huge.tif').limitBytes, 1024 * 1024);
  assert.equal(term(at3, 'binary').lost, 20);
  assert.equal(term(at3, 'binary').bytes, 330 * KB);
  assert.equal(at3.allowedFiles, 6);

  const explained = lib.explainPath(dir, 'docs/logo.png', { level: 3 });
  assert.equal(explained.verdict, 'not blocked');
  assert.equal(explained.category, null);
  assert.equal(explained.kind, 'binary');
  assert.equal(explained.binary, true);
  assert.equal(explained.reason, 'binary payload by extension: counted in the binary payloads term, not as context noise');
  const big = lib.explainPath(dir, 'big.png', { level: 3 });
  assert.equal(big.verdict, 'not blocked');

  const huge = lib.explainPath(dir, 'huge.tif', { level: 3 });
  assert.equal(huge.category, null);
  assert.equal(huge.reason, 'binary payload by extension: counted in the binary payloads term, not as context noise');

  // Strength 1 and 2 hold nothing back for being binary: 2 lists `build`
  // only, so the lockfile and every binary file reach the model there.
  assert.deepEqual(reportOf(dir, 1).blockedDetails, []);
  assert.deepEqual(reportOf(dir, 2).blockedDetails, []);
  assert.equal(term(reportOf(dir, 2), 'binary').bytes, 1830 * KB);
});

test('constraint 8: the notes, the help and both READMEs say that strength 4 and 5 hold binary files back', () => {
  assert.match(lib.LEVELS[3].note, /binary files/);
  assert.match(lib.LEVELS[4].note, /binary files/);
  assert.doesNotMatch(lib.LEVELS[2].note, /binary/);

  // English and Chinese say the same thing, sentence for sentence. The
  // "size alone" sentence is scoped to strength 3: from 4 on it is not true.
  const english = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const chinese = fs.readFileSync(path.join(root, 'docs/README.zh-CN.md'), 'utf8');
  assert.match(english, /Through strength 3, binary files are held back by size alone: an image, archive or font that is under the limit, and not covered by one of those categories or a `\.aiignore` rule, counts as reaching the model\. At strength 4 and 5 \(`Strong`, `Strict`\), binary files are a category of their own, held back like build output, lockfiles and logs whatever their size\./);
  assert.doesNotMatch(english, /From strength 4 and 5/);
  assert.match(chinese, /力度 3 及以下时，二进制文件只按体积拦：没被这几类规则或 `\.aiignore` 规则拦下、又没超过体积上限的图片、压缩包、字体，会算作到达模型。力度 4、5（Strong、Strict）时，二进制文件单独算一类，和生成产物、锁文件、日志一样不论大小都会被拦掉。/);
  assert.doesNotMatch(chinese, /力度 3 仍然只按体积拦/);
  // The CLI help and the MCP tool description say it too.
  const help = lf(spawnSync(process.execPath, [bin, '--help'], { encoding: 'utf8' }).stdout);
  assert.match(help, /Strength 4 and 5 also hold back binary files\./);
  assert.match(mcp.TOOLS.find((item) => item.name === 'scan_repository').inputSchema.properties.strength.description, /From 4 on, binary files are held back as well\./);
  const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  assert.match(changelog, /binary/);
});
