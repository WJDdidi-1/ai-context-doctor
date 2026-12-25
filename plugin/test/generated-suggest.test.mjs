import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// The suggested rule for a generated file was its bare name until 0.9.1
// (`doc.go`), which as an ignore pattern matches at any depth. The CLI anchors
// it now, and the tree has to offer the same rules: one per generated directory,
// rooted with a leading `/` when the directory is at the root of the workspace.
// These pin what the tree offers next to what the CLI reports for the same tree.
process.env.DSH_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'aiignore-generated-home-'));

import { listDirectory } from '../tree.js';
import { matchesAiignore } from 'ai-context-doctor';

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiignore-generated-'));
  const files = {
    'generated/doc.go': 400,
    'pkg/generated/register.go': 400,
    'src/generated/page.tsx': 400,
    'cmd/kubelet/doc.go': 400,
    'src/app.js': 2000
  };
  for (const [name, bytes] of Object.entries(files)) {
    const file = path.join(root, ...name.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'x'.repeat(bytes));
  }
  return root;
}

// The CLI of the library this plugin imports: the checkout when the suites run
// from the repository root, the packed package in the bundle job.
function cliRules(root) {
  const entry = fileURLToPath(import.meta.resolve('ai-context-doctor'));
  const bin = path.join(path.dirname(path.dirname(entry)), 'bin', 'ai-context-doctor.js');
  const run = spawnSync(process.execPath, [bin, '--json', '--write', '--dry-run', root], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout).write.added;
}

test('a generated folder at the root is suggested rooted, like the CLI does', (t) => {
  const root = workspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const top = listDirectory({ root, rules: [] }).entries;
  const byName = new Map(top.map((entry) => [entry.name, entry]));
  const cli = cliRules(root).sort();

  // Root level: the bare `generated/` would also reach `src/generated/`.
  assert.equal(byName.get('generated').suggestion, '/generated/');
  assert.equal(cli[0], '/generated/');
  assert.equal(matchesAiignore(['/generated/'], 'src/generated/page.tsx'), undefined);
  assert.equal(matchesAiignore(['/generated/'], 'generated/doc.go'), '/generated/');

  // Nested: the path anchors it, the CLI writes the same text.
  const pkg = listDirectory({ root, dir: 'pkg', rules: [] }).entries.find((entry) => entry.name === 'generated');
  assert.equal(pkg.suggestion, 'pkg/generated/');
  assert.equal(cli[1], 'pkg/generated/');
  const src = listDirectory({ root, dir: 'src', rules: [] }).entries.find((entry) => entry.name === 'generated');
  assert.equal(src.suggestion, 'src/generated/');
  assert.equal(cli[2], 'src/generated/');

  // The file row offers the anchored path of its one file, never the bare name.
  const file = listDirectory({ root, dir: 'generated', rules: [] }).entries.find((entry) => entry.name === 'doc.go');
  assert.equal(file.suggestion, '/generated/doc.go');
  assert.equal(matchesAiignore([file.suggestion], 'cmd/kubelet/doc.go'), undefined);

  // The tree offers the anchored rules and nothing else for these rows; the
  // CLI writes the three directory rules (the root, `pkg`, `src`) and no
  // per-file rule.
  assert.deepEqual(cli, ['/generated/', 'pkg/generated/', 'src/generated/']);

  // A written rule retires the row's suggestion, as for every other rule.
  const covered = listDirectory({ root, rules: cli, dir: 'pkg' }).entries.find((entry) => entry.name === 'generated');
  assert.equal(covered.suggestion, null);
});
