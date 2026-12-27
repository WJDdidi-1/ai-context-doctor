import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

process.env.DSH_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'aiignore-home-'));

import { decideRead, formatDenial } from '../index.js';

// Binary files are a category from strength 4 on. The guard decides from the
// extension alone, the way the CLI report does, and never reads the content.
function fixture(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiignore-binary-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, ...name.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  return root;
}

const files = {
  'src/app.js': 'x'.repeat(2000),
  // ASCII text under a binary extension: still binary.
  'docs/logo.png': 'x'.repeat(5000),
  // NUL bytes under a text extension: still let through.
  'docs/blob.txt': '\0'.repeat(5000)
};

test('the guard refuses a binary file at strength 4 and 5, and says why', (t) => {
  const root = fixture(t, files);
  for (const level of [4, 5]) {
    const decision = decideRead({ root, filePath: 'docs/logo.png', level });
    assert.equal(decision.block, true, `strength ${level}`);
    assert.equal(decision.reason, 'binary file, held back by this strength');
    const message = formatDenial(decision);
    assert.match(message, /Skipped docs\/logo\.png \([^)]*, binary file, held back by this strength\)/);
    assert.equal(decideRead({ root, filePath: 'docs/blob.txt', level }).block, false);
    assert.equal(decideRead({ root, filePath: 'src/app.js', level }).block, false);
  }
});

test('strength 1 to 3, and the default, still let a binary file through', (t) => {
  const root = fixture(t, files);
  for (const level of [1, 2, 3]) {
    assert.equal(decideRead({ root, filePath: 'docs/logo.png', level }).block, false, `strength ${level}`);
  }
  assert.equal(decideRead({ root, filePath: 'docs/logo.png' }).block, false);
});

test('a binary file over the size limit is refused for its size, as the CLI report has it', (t) => {
  const root = fixture(t, { 'big.png': Buffer.alloc(300 * 1024, 1) });
  const decision = decideRead({ root, filePath: 'big.png', level: 4 });
  assert.equal(decision.block, true);
  assert.match(decision.reason, /larger than the strong limit/);
});
