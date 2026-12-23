'use strict';

// The plugin asks for the Node.js its dependency asks for. Since it depends on
// `ai-context-doctor` ^0.9.0, which needs Node 22, a README row and an
// `engines` field that still said 18 described an install that cannot work.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const json = (name) => JSON.parse(read(name));

test('the plugin declares and documents the Node.js version its core dependency requires', () => {
  const core = json('package.json');
  const plugin = json('plugin/package.json');
  assert.match(plugin.dependencies['ai-context-doctor'], /^\^0\.(9|\d{2,})\.\d+$/, 'the core range moved; check its Node requirement again');
  assert.equal(core.engines.node, '>=22');
  assert.equal(plugin.engines.node, core.engines.node);
  assert.match(read('plugin/README.md'), /\| Node\.js \| `>= 22`/);
});

test('no README still tells plugin users that Node.js 18 is enough', () => {
  for (const name of ['README.md', 'docs/README.zh-CN.md', 'plugin/README.md']) {
    assert.doesNotMatch(read(name), /Node\.js 18|node >= ?18/i, name);
  }
});
