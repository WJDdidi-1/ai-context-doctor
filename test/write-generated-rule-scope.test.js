'use strict';

// B-024 (0.9.2): `--write` must not hold back hand-written source.
//
// A file under a `generated/` directory is suggested by its bare name in 0.9.1
// (`doc.go`, `page.tsx`, `__init__.py`, `README.md`). A bare name is an ignore
// pattern that matches at any depth, so once written it also held back every
// hand-written file of that name elsewhere: 1,037 `doc.go` in kubernetes,
// 4,022 `page.tsx` in next.js, 498 `__init__.py` in pytorch. Each test here
// failed on 0.9.1.
const os = require('node:os');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('child_process');

const { scanRepository, classifyPath, evidenceForPath, parseRules } = require('../lib');
const { evaluateAiignore } = require('../lib/aiignore');

const bin = path.join(__dirname, '..', 'bin', 'ai-context-doctor.js');
const text = (bytes) => 'x'.repeat(bytes);

function fixture(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acd-write-scope-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(dir, ...name.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  return dir;
}

function run(args, cwd) {
  const result = spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr);
  return String(result.stdout).replace(/\r\n/g, '\n');
}

// The generated file, the hand-written file of the same name, and a rule that
// must reach the model after `--write`.
const cases = [
  ['doc.go', 'pkg/generated/doc.go', 'cmd/kubelet/doc.go'],
  ['page.tsx', 'src/generated/page.tsx', 'app/about/page.tsx'],
  ['__init__.py', 'torch/_inductor/generated/__init__.py', 'torch/nn/__init__.py']
];

for (const [name, generated, handWritten] of cases) {
  test(`${name}: --write does not append the bare name`, (t) => {
    const dir = fixture(t, { [generated]: text(400), [handWritten]: text(400), 'src/app.js': text(2000) });
    const plan = JSON.parse(run(['--json', '--write', '--dry-run', dir], dir)).write;
    assert.equal(plan.added.includes(name), false, `the bare name ${name} was appended: ${JSON.stringify(plan.added)}`);
  });

  test(`${name}: what --write writes holds back the generated file and not the hand-written one`, (t) => {
    const dir = fixture(t, { [generated]: text(400), [handWritten]: text(400), 'src/app.js': text(2000) });
    run(['--write', dir], dir);
    const rules = parseRules(fs.readFileSync(path.join(dir, '.aiignore'), 'utf8'));
    assert.equal(evaluateAiignore(rules, generated).blocked, true, 'the generated file is not held back');
    assert.equal(evaluateAiignore(rules, handWritten).blocked, false, `${handWritten} is held back by ${JSON.stringify([...rules])}`);
    assert.equal(evaluateAiignore(rules, 'src/app.js').blocked, false);
  });
}

test('a generated directory gets one rule, anchored to its path', (t) => {
  const dir = fixture(t, {
    'pkg/generated/doc.go': text(200),
    'pkg/generated/register.go': text(200),
    'pkg/generated/openapi/types.go': text(200),
    'generated/README.md': text(200),
    'src/__generated__/schema.ts': text(200),
    'cmd/kubelet/doc.go': text(200),
    'README.md': text(200),
    'src/app.js': text(2000)
  });
  const plan = JSON.parse(run(['--json', '--write', '--dry-run', dir], dir)).write;
  assert.deepEqual([...plan.added].sort(), ['/generated/', 'pkg/generated/', 'src/__generated__/']);
});

test('no suggested rule holds back a file the scan lets through', (t) => {
  const dir = fixture(t, {
    'pkg/generated/doc.go': text(200),
    'pkg/generated/openapi/register.go': text(200),
    'third_party/x/generated/__generated__/schema.ts': text(200),
    'cmd/kubelet/doc.go': text(200),
    'cmd/kubelet/register.go': text(200),
    'src/schema.ts': text(200),
    'src/app.js': text(2000)
  });
  const report = scanRepository(dir);
  assert.deepEqual([...report.suggestedAiignore].sort(), ['pkg/generated/', 'third_party/x/generated/']);
  const letThrough = ['cmd/kubelet/doc.go', 'cmd/kubelet/register.go', 'src/schema.ts', 'src/app.js'];
  for (const rule of report.suggestedAiignore) {
    for (const allowed of letThrough) {
      assert.equal(evaluateAiignore([rule], allowed).blocked, false, `${rule} holds back ${allowed}`);
    }
  }
});

test('classifyPath suggests a rule for a generated file that reaches no other directory', (t) => {
  const dir = fixture(t, { 'pkg/generated/doc.go': text(200), 'cmd/kubelet/doc.go': text(200) });
  const evidence = evidenceForPath(dir, 'pkg/generated/doc.go', 200);
  const { suggestion } = classifyPath('pkg/generated/doc.go', 200, evidence);
  assert.notEqual(suggestion, 'doc.go');
  assert.equal(suggestion, '/pkg/generated/doc.go');
  assert.equal(evaluateAiignore([suggestion], 'pkg/generated/doc.go').blocked, true);
  assert.equal(evaluateAiignore([suggestion], 'cmd/kubelet/doc.go').blocked, false);
});

test('the rules that were right in 0.9.1 keep their shape', (t) => {
  const dir = fixture(t, {
    'package-lock.json': text(5000),
    'docs/package-lock.json': text(5000),
    '.env.local': text(200),
    'server.key': 'k'.repeat(64),
    'logs/dev.log': text(2000),
    'docs/img/arch.png': '\x89PNG\r\n\x1a\n' + text(4000),
    'src/app.js': text(2000)
  });
  const plan = JSON.parse(run(['--json', '--write', '--dry-run', dir], dir)).write;
  assert.deepEqual([...plan.added].sort(), ['*.log', '*.png', '.env*', 'package-lock.json', 'server.key']);
  // A lockfile of that name is a lockfile wherever it sits.
  assert.equal(evaluateAiignore(parseRules('package-lock.json'), 'docs/package-lock.json').blocked, true);
});

// Known limitation, pinned (B-024, 0.9.2). The ignore matcher takes a leading
// `!` for a negation and does not escape the other pattern characters, so the
// rule written for a generated directory under such a name does not hold its
// file back: the strength does it alone. Changing that is a change to the
// rule syntax (lib/aiignore.js), not to what is suggested; whoever makes it
// gets failed tests here and updates them with the matcher.
for (const [name, generated, options] of [
  ['a directory named `!neg`', '!neg/generated/doc.go', {}],
  // `?` cannot be part of a file name on Windows, so the fixture cannot be
  // built there; the matcher is the same code on every platform.
  ['a directory named `q?`', 'q?/generated/doc.go', {
    skip: process.platform === 'win32' && '`?` is not allowed in a file name on Windows'
  }]
]) {
  test(`known limitation: the rule written for ${name} does not hold its own file back`, options, (t) => {
    const dir = fixture(t, { [generated]: text(400), 'cmd/kubelet/doc.go': text(400), 'src/app.js': text(2000) });
    const plan = JSON.parse(run(['--json', '--write', '--dry-run', dir], dir)).write;
    assert.deepEqual(plan.added, [`${generated.slice(0, generated.lastIndexOf('/'))}/`]);
    run(['--write', dir], dir);
    const rules = parseRules(fs.readFileSync(path.join(dir, '.aiignore'), 'utf8'));
    assert.equal(rules.size, 1);
    assert.equal(evaluateAiignore(rules, generated).blocked, false);
    // The file is still held back, by the strength rather than by the rule.
    const explained = JSON.parse(run(['--json', '--explain', generated, dir], dir));
    assert.equal(explained.blocked, true);
    assert.equal(explained.rule.source, 'strength');
    // The rule holds back nothing else either.
    assert.equal(evaluateAiignore(rules, 'cmd/kubelet/doc.go').blocked, false);
    assert.equal(evaluateAiignore(rules, 'src/app.js').blocked, false);
  });
}
