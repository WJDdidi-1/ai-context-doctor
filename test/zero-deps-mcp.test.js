'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const packageJson = require('../package.json');
const bin = path.join(root, 'bin', 'ai-context-doctor.js');
const mcpSource = fs.readFileSync(path.join(root, 'lib', 'mcp.js'), 'utf8');

test('the core package has no runtime dependencies and lib/mcp.js does not reference the SDK', () => {
  assert.equal(Object.prototype.hasOwnProperty.call(packageJson, 'dependencies'), false);
  assert.equal(packageJson.devDependencies['@modelcontextprotocol/sdk'], '^1.32.3');
  assert.equal(/modelcontextprotocol/i.test(mcpSource), false);
});

test('the mcp subcommand prints the two migration commands and exits non-zero', () => {
  const result = spawnSync(process.execPath, [bin, 'mcp'], { encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /npx -y ai-context-doctor-mcp \[directory\]/);
  assert.match(result.stderr, /npx -y ai-context-doctor@0\.10\.2 mcp \[directory\]/);
  assert.equal(result.stderr.includes('ERR_MODULE_NOT_FOUND'), false);
  assert.equal(result.stderr.includes('modelcontextprotocol'), false);
});

test('package.json exports ./mcp and the pointed-to file exists', () => {
  assert.equal(packageJson.exports['./mcp'], './lib/mcp.js');
  assert.equal(fs.existsSync(path.join(root, 'lib', 'mcp.js')), true);
});
