#!/usr/bin/env node
'use strict';

// The report example under "JSON output" in README.md and
// docs/README.zh-CN.md is the real `--json` output of the CLI on one small
// fixture repository, with nested arrays and objects kept on one line each so
// the block stays readable. `npm test` runs the CLI on the same fixture and
// fails when a README disagrees, so the example cannot fall behind the output.
//
//   node scripts/readme-json-example.js            prints the block
//   node scripts/readme-json-example.js --write    rewrites both READMEs

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const repoRoot = path.join(__dirname, '..');
const cli = path.join(repoRoot, 'bin', 'ai-context-doctor.js');

const source = (name) => `// ${name}\nexport const ${name.replace(/[^a-z]/g, '') || 'value'} = ${name.length};\n`.repeat(900);

/** The fixture repository, as the README describes it: path → content. */
const FIXTURE = {
  'README.md': '# some-repo\n',
  'package-lock.json': '{"name":"some-repo","lockfileVersion":3,"requires":true,"packages":{}}\n'.repeat(40),
  'deploy.sh': '#!/bin/sh\nset -e\nnpm run build && rsync -a dist/ server:/srv/app/\n',
  'src/app.js': source('app'),
  'src/cli.js': source('cli'),
  'src/http.js': source('http'),
  'src/store.js': source('store'),
  'src/util.js': source('util'),
  'src/views.js': source('views'),
  // Output by its name.
  'dist/app.min.js': 'x'.repeat(2048),
  // No evidence without git: listed under unknownOutput, not scored.
  'dist/app.js': 'y'.repeat(1024),
  'docs/logo.png': Buffer.alloc(2048, 1)
};

function buildFixture(parent) {
  const root = path.join(parent, 'some-repo');
  fs.rmSync(root, { recursive: true, force: true });
  for (const [name, content] of Object.entries(FIXTURE)) {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  return root;
}

/** `node bin/ai-context-doctor.js --json <fixture>`, parsed. */
function runCli(parent) {
  const result = spawnSync(process.execPath, [cli, '--json', buildFixture(parent)], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`the CLI exited ${result.status}: ${result.stderr}`);
  return JSON.parse(result.stdout);
}

function exampleReport() {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'acd-readme-'));
  try {
    return runCli(parent);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
}

/** Top-level keys one per line; every nested value on its own line, with single spaces. */
function formatReport(report) {
  const compact = (value) => {
    if (Array.isArray(value)) return `[${value.map(compact).join(", ")}]`;
    if (value !== null && typeof value === "object") {
      const body = Object.keys(value).map((key) => `${JSON.stringify(key)}: ${compact(value[key])}`).join(", ");
      return `{${body}}`;
    }
    return JSON.stringify(value);
  };
  const keys = Object.keys(report);
  return ["{", ...keys.map((key, index) =>
    `  ${JSON.stringify(key)}: ${compact(report[key])}${index < keys.length - 1 ? "," : ""}`), "}"].join("\n");
}

const exampleBlock = () => `${formatReport(exampleReport())}\n`;

/**
 * The fenced ```json blocks under "JSON output": from that heading to the next
 * `##` heading. Config examples elsewhere in a README (the MCP client section)
 * are not the CLI's output, and are left out.
 */
function jsonBlocks(markdown) {
  const start = markdown.search(/^### JSON (output|输出)\s*$/m);
  let scoped = markdown;
  if (start !== -1) {
    const end = markdown.indexOf('\n## ', start + 1);
    scoped = end === -1 ? markdown.slice(start) : markdown.slice(start, end);
  }
  const blocks = [];
  const pattern = /```json\n([\s\S]*?)\n```/g;
  let match = pattern.exec(scoped);
  while (match !== null) {
    blocks.push(match[1]);
    match = pattern.exec(scoped);
  }
  return blocks;
}

function replaceFirstJsonBlock(name, block) {
  const file = path.join(repoRoot, name);
  const text = fs.readFileSync(file, 'utf8');
  const blocks = jsonBlocks(text);
  if (blocks.length !== 2) throw new Error(`${name}: expected 2 JSON blocks, found ${blocks.length}`);
  const updated = text.replace(blocks[0], () => block.trimEnd());
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, updated);
  fs.renameSync(tmp, file);
}

if (require.main === module) {
  if (process.argv.includes('--write')) {
    const block = exampleBlock();
    for (const name of ['README.md', 'docs/README.zh-CN.md']) replaceFirstJsonBlock(name, block);
    console.log('README JSON example updated in both READMEs.');
  } else {
    process.stdout.write(exampleBlock());
  }
}

module.exports = { FIXTURE, buildFixture, runCli, exampleReport, formatReport, exampleBlock, jsonBlocks };
