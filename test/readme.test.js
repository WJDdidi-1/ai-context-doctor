'use strict';

// The READMEs describe the output of this version. These tests read the
// README files and hold them to the real output, so no example, field list or
// sentence can fall behind the CLI (C9 of the 0.9.0 scoring design).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('child_process');

const example = require('../scripts/readme-json-example');
const blocks = require('../scripts/readme-output-blocks');

const root = path.join(__dirname, '..');
const bin = path.join(root, 'bin', 'ai-context-doctor.js');
// A Windows checkout carries CRLF line ends (git's autocrlf converts the
// text files on checkout). Every document and every captured output is read
// with LF before a block is looked up or compared, so the tests do not
// depend on the platform's line ends.
const lf = (text) => String(text).replace(/\r\n/g, '\n');
const read = (name) => lf(fs.readFileSync(path.join(root, name), 'utf8'));
const SECTIONS = [
  ['README.md', '### JSON output', '## Use it from code'],
  ['docs/README.zh-CN.md', '### JSON 输出', '## 在代码里调用']
];

for (const [name, from, to] of SECTIONS) {
  test(`${name}: the JSON example is the real --json output of this version`, () => {
    const markdown = read(name);
    const json = example.jsonBlocks(markdown);
    assert.equal(json.length, 2, 'one report example and one error example');

    // The report example: same keys and same values as the CLI on the fixture.
    const shown = JSON.parse(json[0]);
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'acd-readme-test-'));
    try {
      const real = example.runCli(parent);
      assert.deepEqual(Object.keys(shown), Object.keys(real));
      assert.deepEqual(shown, real);
      assert.equal(shown.schemaVersion, 2);
      // The fields 0.9.0 added are in the example, not only in the contract text.
      for (const key of ['size', 'largeFiles', 'unknownOutput', 'gitMetadata', 'actionableRules', 'suggestedRulesPoints']) {
        assert.ok(key in shown, key);
      }
    } finally {
      fs.rmSync(parent, { recursive: true, force: true });
    }

    // The error example: what `--json` prints for a path that is not a directory.
    const failed = spawnSync(process.execPath, [bin, '--json', '/path/you/passed'], { encoding: 'utf8' });
    assert.notEqual(failed.status, 0);
    assert.deepEqual(JSON.parse(json[1]), JSON.parse(failed.stdout));
  });

  test(`${name}: the documented field list names every key of the report`, () => {
    const markdown = read(name);
    const section = markdown.slice(markdown.indexOf(from), markdown.indexOf(to));
    const shown = JSON.parse(example.jsonBlocks(markdown)[0]);
    for (const key of Object.keys(shown)) {
      assert.ok(section.includes(`\`${key}\``), `${name}: the field list does not name ${key}`);
    }
    assert.ok(section.includes('`truncated: true`'), 'the conditional field is documented');
  });
}

test('both READMEs show the same report example', () => {
  const [en, zh] = SECTIONS.map(([name]) => JSON.parse(example.jsonBlocks(read(name))[0]));
  assert.deepEqual(en, zh);
});

// On a CRLF checkout every line of the demo repository is one byte longer,
// and the output quotes sizes (`16.7 KB`, `1.50 MB`). The expected output is
// then taken from a copy of the demo repository with LF line ends — the bytes
// the README block was generated from.
function expectedDemoBlock() {
  const demo = path.join(root, 'demo-ai-context-noise-repo');
  const crlf = fs.readFileSync(path.join(demo, 'coverage', 'lcov.info')).includes(Buffer.from('\r\n'));
  if (!crlf) return blocks.demoBlock();
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'acd-readme-demo-'));
  try {
    const copy = path.join(parent, 'demo-ai-context-noise-repo');
    fs.cpSync(demo, copy, { recursive: true });
    for (const entry of fs.readdirSync(copy, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const file = path.join(entry.parentPath, entry.name);
      // latin1 in and out: the bytes stay as they are, only CRLF becomes LF.
      fs.writeFileSync(file, Buffer.from(fs.readFileSync(file).toString('latin1').replace(/\r\n/g, '\n'), 'latin1'));
    }
    return blocks.cut(blocks.outputFor('./demo-ai-context-noise-repo', parent));
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
}

for (const [name, demoHeading] of blocks.READMES) {
  test(`${name}: the demo output block is the CLI's output on the demo repository`, () => {
    const markdown = read(name);
    assert.equal(blocks.blockAfter(markdown, demoHeading), lf(expectedDemoBlock()));
  });
}

test('the README no longer calls the score arithmetic five-dimensional or a size heuristic', () => {
  // 0.8.0 wording that no longer describes schemaVersion 2.
  for (const name of ['README.md', 'docs/README.zh-CN.md']) {
    const markdown = read(name);
    assert.doesNotMatch(markdown, /five-dimension/i, name);
    assert.doesNotMatch(markdown, /五维/, name);
    assert.doesNotMatch(markdown, /size heuristic over file names and sizes/, name);
  }
});

test('the two absolute sentences of the CHANGELOG are kept', () => {
  const changelog = read('CHANGELOG.md');
  assert.match(changelog, /Source and documentation files are never "environment-like"/);
  assert.match(changelog, /Suggested `\.aiignore` lines never cover a file the scan lets through\./);
});
