'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const SCRIPT = path.resolve(__dirname, '..', 'scripts', 'release-preflight.mjs');
const loadScript = () => import(pathToFileURL(SCRIPT).href);

function write(root, rel, content) {
  const file = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function readJson(root, rel) {
  return JSON.parse(fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8'));
}

function writeJson(root, rel, value) {
  write(root, rel, `${JSON.stringify(value, null, 2)}\n`);
}

function git(root, args) {
  const result = spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' },
  });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  }
  return (result.stdout || '').trim();
}

function runCli(args, cwd) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' });
}

function commitFixture(root, message) {
  git(root, ['commit', '--allow-empty', '-q', '-m', message]);
  return git(root, ['rev-parse', 'HEAD']);
}

function makeFixture(t, { gitInit = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acd-preflight-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeJson(dir, 'package.json', { name: 'ai-context-doctor', version: '1.2.3' });
  writeJson(dir, 'package-lock.json', {
    name: 'ai-context-doctor',
    version: '1.2.3',
    lockfileVersion: 3,
    packages: { '': { name: 'ai-context-doctor', version: '1.2.3' } },
  });
  writeJson(dir, 'server.json', {
    version: '1.2.3',
    packages: [{ identifier: 'ai-context-doctor-mcp', version: '1.2.3' }],
  });
  write(dir, 'CHANGELOG.md', '# Changelog\n\n## 1.2.3\n\n- A change.\n\n## 1.2.2\n\n- Older.\n');
  writeJson(dir, 'plugin/package.json', { name: 'dsh-aiignore', version: '0.5.0' });
  writeJson(dir, 'plugin/package-lock.json', {
    name: 'dsh-aiignore',
    version: '0.5.0',
    lockfileVersion: 3,
    packages: { '': { name: 'dsh-aiignore', version: '0.5.0' } },
  });
  write(dir, 'plugin/CHANGELOG.md', '# Changelog\n\n## 0.5.0\n\n- A change.\n');
  writeJson(dir, 'mcp/package.json', { name: 'ai-context-doctor-mcp', version: '1.2.3' });
  writeJson(dir, 'mcp/package-lock.json', {
    name: 'ai-context-doctor-mcp',
    version: '1.2.3',
    lockfileVersion: 3,
    packages: { '': { name: 'ai-context-doctor-mcp', version: '1.2.3' } },
  });
  write(dir, 'mcp/CHANGELOG.md', '# Changelog\n\n## 1.2.3\n\n- A change.\n');
  write(dir, '.github/workflows/release.yml', [
    'name: Release',
    'on:',
    '  push:',
    '    tags: ["v*"]',
    'jobs:',
    '  publish:',
    '    steps:',
    '      - run: npm ci',
    '      - run: npm pack --pack-destination "$RUNNER_TEMP"',
    '      - run: npm publish',
    '',
  ].join('\n'));
  write(dir, '.github/workflows/release-plugin.yml', [
    'name: Release plugin',
    'on:',
    '  push:',
    '    tags: ["plugin-v*"]',
    'jobs:',
    '  publish:',
    '    steps:',
    '      - run: npm ci',
    '      - run: npm test',
    '',
  ].join('\n'));
  write(dir, '.github/workflows/release-mcp.yml', [
    'name: Release MCP package',
    'on:',
    '  push:',
    '    tags: ["mcp-v*"]',
    'jobs:',
    '  publish:',
    '    steps:',
    '      - run: npm ci',
    '      - run: npm test',
    '',
  ].join('\n'));
  if (gitInit) {
    git(dir, ['init', '-q']);
    git(dir, ['config', 'user.email', 'test@example.com']);
    git(dir, ['config', 'user.name', 'Test User']);
    git(dir, ['config', 'commit.gpgsign', 'false']);
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-q', '-m', 'initial commit']);
  }
  return dir;
}

function mutateJson(root, rel, mutate) {
  const value = readJson(root, rel);
  mutate(value);
  writeJson(root, rel, value);
}

test('offline preflight passes on a consistent fixture and lists every version', (t) => {
  const dir = makeFixture(t);
  const result = runCli([], dir);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  for (const expected of [
    'package.json: version 1.2.3',
    'package-lock.json: top-level "1.2.3", packages[""].version "1.2.3"',
    'CHANGELOG.md: heading "## 1.2.3" exists',
    'server.json: version "1.2.3", packages[0].version "1.2.3"',
    'plugin/package.json: version 0.5.0',
    'plugin/package-lock.json: top-level "0.5.0", packages[""].version "0.5.0"',
    'plugin/CHANGELOG.md: heading "## 0.5.0" exists',
    'mcp/package.json: version 1.2.3',
    'mcp/package-lock.json: top-level "1.2.3", packages[""].version "1.2.3"',
    'mcp/CHANGELOG.md: heading "## 1.2.3" exists',
    'server.json: version "1.2.3", packages[0].version "1.2.3"',
    '.github/workflows/release.yml: install at line 8',
    '.github/workflows/release-plugin.yml: install at line 8',
    '.github/workflows/release-mcp.yml: install at line 8',
    'Preflight passed.',
  ]) {
    assert.ok(result.stdout.includes(expected), `missing output: ${expected}\n${result.stdout}`);
  }
});

test('a package.json version mismatch fails and names the files', (t) => {
  const dir = makeFixture(t);
  mutateJson(dir, 'package.json', (pkg) => { pkg.version = '1.2.4'; });
  const result = runCli([], dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /package-lock\.json: .*expected 1\.2\.4/);
  assert.match(result.stdout, /CHANGELOG\.md: no "## 1\.2\.4"/);
  assert.match(result.stdout, /\[PASS\] server\.json: version "1\.2\.3", packages\[0\]\.version "1\.2\.3"/);
});

test('mcp package.json version mismatch fails and names mcp files and server.json', (t) => {
  const dir = makeFixture(t);
  mutateJson(dir, 'mcp/package.json', (pkg) => { pkg.version = '1.2.4'; });
  const result = runCli([], dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /mcp\/package-lock\.json: .*expected 1\.2\.4/);
  assert.match(result.stdout, /mcp\/CHANGELOG\.md: no "## 1\.2\.4" heading/);
  assert.match(result.stdout, /server\.json: .*expected 1\.2\.4/);
  assert.match(result.stdout, /server\.json: .*packages\[0\]\.version "1\.2\.3" != mcp\/package\.json "1\.2\.4"/);
});

test('only packages[""].version wrong in the lockfile fails, naming package-lock.json', (t) => {
  const dir = makeFixture(t);
  mutateJson(dir, 'package-lock.json', (lock) => { lock.packages[''].version = '9.9.9'; });
  const result = runCli([], dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /package-lock\.json: .*packages\[""\]\.version "9\.9\.9" != package\.json "1\.2\.3"/);
});

test('only packages[0].version wrong in server.json fails, naming server.json', (t) => {
  const dir = makeFixture(t);
  mutateJson(dir, 'server.json', (server) => { server.packages[0].version = '1.2.4'; });
  const result = runCli([], dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /server\.json: .*packages\[0\]\.version "1\.2\.4" != mcp\/package\.json "1\.2\.3"/);
});

test('a missing CHANGELOG heading fails and names CHANGELOG.md', (t) => {
  const dir = makeFixture(t);
  write(dir, 'CHANGELOG.md', '# Changelog\n\n## 1.2.2\n\n- Older.\n');
  const result = runCli([], dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /CHANGELOG\.md: no "## 1\.2\.3" heading/);
});

test('plugin package.json and lockfile disagreement fails and names plugin files', (t) => {
  const dir = makeFixture(t);
  mutateJson(dir, 'plugin/package.json', (pkg) => { pkg.version = '0.6.0'; });
  const result = runCli([], dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /plugin\/package-lock\.json: .*expected 0\.6\.0/);
  assert.match(result.stdout, /plugin\/CHANGELOG\.md: no "## 0\.6\.0" heading/);
});

test('workflow order: deleting the install step from release-mcp.yml fails', (t) => {
  const dir = makeFixture(t);
  write(dir, '.github/workflows/release-mcp.yml', [
    'name: Release MCP package',
    'jobs:',
    '  publish:',
    '    steps:',
    '      - run: npm test',
    '',
  ].join('\n'));
  const result = runCli([], dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /\.github\/workflows\/release-mcp\.yml: no npm install\/ci command found/);
});

test('commit messages: lowercase marker in the body fails', (t) => {
  const dir = makeFixture(t);
  commitFixture(dir, 'Prepare release\n\nThis body has [skip ci] in it.');
  const result = runCli([], dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /HEAD commit message: contains GitHub skip instruction\(s\): \[skip ci\]/);
});

test('commit messages: another marker form in the title fails', (t) => {
  const dir = makeFixture(t);
  commitFixture(dir, '[ci skip] Prepare release');
  const result = runCli([], dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /HEAD commit message: .*\[ci skip\]/);
});

test('commit messages: a plain unbracketed phrase is not a skip instruction', (t) => {
  const dir = makeFixture(t);
  commitFixture(dir, 'Prepare release\n\nThis is not a marker: skip ci please.');
  const result = runCli([], dir);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /HEAD commit message: no skip instructions/);
});

test('commit messages: the official skip-checks trailer fails', (t) => {
  const dir = makeFixture(t);
  commitFixture(dir, 'Prepare release\n\nskip-checks: true');
  const result = runCli([], dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /HEAD commit message: .*skip-checks trailer/);
});

test('--range checks every commit in the range, including a clean HEAD', (t) => {
  const dir = makeFixture(t);
  const base = git(dir, ['rev-parse', 'HEAD']);
  const bad = commitFixture(dir, 'bad commit with [actions skip]');
  commitFixture(dir, 'clean follow-up');
  assert.equal(runCli([], dir).status, 0);
  const result = runCli(['--range', `${base}..HEAD`], dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, new RegExp(`${bad.slice(0, 12)} contains GitHub skip instruction`));
  assert.match(result.stdout, /\[actions skip\]/);
});

test('workflow order: deleting the install step fails and names release.yml', (t) => {
  const dir = makeFixture(t);
  write(dir, '.github/workflows/release.yml', [
    'name: Release',
    'jobs:',
    '  publish:',
    '    steps:',
    '      - run: npm pack --pack-destination "$RUNNER_TEMP"',
    '      - run: npm publish',
    '',
  ].join('\n'));
  const result = runCli([], dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /\.github\/workflows\/release\.yml: no npm install\/ci command found/);
});

test('workflow order: test before install fails and names release-plugin.yml', (t) => {
  const dir = makeFixture(t);
  write(dir, '.github/workflows/release-plugin.yml', [
    'name: Release plugin',
    'jobs:',
    '  publish:',
    '    steps:',
    '      - run: npm test',
    '      - run: npm ci',
    '',
  ].join('\n'));
  const result = runCli([], dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /\.github\/workflows\/release-plugin\.yml: install at line 6 .* must come before test\/pack at line 5/);
});

test('workflow order: npm install with package arguments is not an install step; existing release-plugin.yml passes', async (t) => {
  const dir = makeFixture(t);
  write(dir, '.github/workflows/release-plugin.yml', [
    'name: Release plugin',
    'jobs:',
    '  publish:',
    '    steps:',
    '      - run: npm install --no-save --package-lock=false --no-audit --no-fund "ai-context-doctor@$VERSION"',
    '      - run: npm test',
    '',
  ].join('\n'));
  const result = runCli([], dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /\.github\/workflows\/release-plugin\.yml: no npm install\/ci command found/);

  const { checkWorkflow } = await loadScript();
  const actual = checkWorkflow(path.resolve(__dirname, '..'), '.github/workflows/release-plugin.yml');
  assert.equal(actual.status, 'PASS', actual.message);

  // A bare `npm install` (flags only, no package word) is still an install step.
  write(dir, '.github/workflows/release-plugin.yml', [
    'name: Release plugin',
    'jobs:',
    '  publish:',
    '    steps:',
    '      - run: npm install --no-audit --no-fund',
    '      - run: npm test',
    '',
  ].join('\n'));
  assert.equal(runCli([], dir).status, 0);
});

test('--tag checks nonexistent tags against HEAD and existing tags at their commit', (t) => {
  const dir = makeFixture(t);
  const pass = runCli(['--tag', 'v1.2.3'], dir);
  assert.equal(pass.status, 0, pass.stderr + pass.stdout);
  assert.match(pass.stdout, /--tag v1\.2\.3: HEAD .*package\.json version 1\.2\.3 matches tag/);
  const fail = runCli(['--tag', 'v1.2.4'], dir);
  assert.notEqual(fail.status, 0);
  assert.match(fail.stdout, /--tag v1\.2\.4: .*package\.json version is 1\.2\.3, so the tag must be v1\.2\.3/);
  assert.equal(runCli(['--tag', 'plugin-v0.5.0'], dir).status, 0);
  assert.notEqual(runCli(['--tag', 'plugin-v0.5.1'], dir).status, 0);
  assert.equal(runCli(['--tag', 'mcp-v1.2.3'], dir).status, 0);
  assert.notEqual(runCli(['--tag', 'mcp-v1.2.4'], dir).status, 0);
  assert.notEqual(runCli(['--tag', 'nonsense'], dir).status, 0);
  git(dir, ['tag', 'v1.2.3']);
  const existing = runCli(['--tag', 'v1.2.3'], dir);
  assert.equal(existing.status, 0, existing.stderr + existing.stdout);
  assert.match(existing.stdout, /--tag v1\.2\.3: tag commit .* matches tag/);
  git(dir, ['tag', 'v1.2.4']);
  const wrongTag = runCli(['--tag', 'v1.2.4'], dir);
  assert.notEqual(wrongTag.status, 0);
  assert.match(wrongTag.stdout, /--tag v1\.2\.4: .*package\.json version is 1\.2\.3, so the tag must be v1\.2\.3/);
});

test('--ref checks files for the core version and fails on missing files', (t) => {
  const dir = makeFixture(t);
  write(dir, 'tutorial/install.md', 'Install ai-context-doctor 1.2.3 or newer.\n');
  write(dir, 'tutorial/old.md', 'Install ai-context-doctor 1.2.2.\n');
  const ok = runCli(['--ref', 'tutorial/install.md'], dir);
  assert.equal(ok.status, 0, ok.stderr + ok.stdout);
  assert.match(ok.stdout, /--ref tutorial\/install\.md: contains core version 1\.2\.3/);
  const bad = runCli(['--ref', 'tutorial/old.md'], dir);
  assert.notEqual(bad.status, 0);
  assert.match(bad.stdout, /--ref tutorial\/old\.md: does not contain core version 1\.2\.3/);
  const missing = runCli(['--ref', 'tutorial/missing.md'], dir);
  assert.notEqual(missing.status, 0);
  assert.match(missing.stdout, /--ref tutorial\/missing\.md: file does not exist/);
  assert.equal(runCli([], dir).status, 0);
});

// ---------------------------------------------------------------------------
// --post tests: unit-level with a fake command runner (no network).
// ---------------------------------------------------------------------------

function makePostFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acd-preflight-post-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeJson(dir, 'package.json', { name: 'ai-context-doctor', version: '1.2.3' });
  writeJson(dir, 'plugin/package.json', { name: 'dsh-aiignore', version: '0.5.0' });
  writeJson(dir, 'mcp/package.json', { name: 'ai-context-doctor-mcp', version: '1.2.3' });
  writeJson(dir, 'server.json', {
    version: '1.2.3',
    packages: [{ identifier: 'ai-context-doctor-mcp', version: '1.2.3' }],
  });
  writeJson(dir, 'market/index.json', {
    plugins: [
      {
        name: 'dsh-aiignore',
        repository: { url: 'https://github.com/WJDdidi-1/ai-context-doctor', directory: 'plugin' },
        versions: [{ version: '0.5.0' }],
      },
      {
        name: 'dsh-plugin-toolkit',
        repository: { url: 'https://github.com/WJDdidi-1/dsh-plugin-toolkit' },
        versions: [{ version: '0.24.0' }],
      },
      {
        name: 'dsh-plugin-example',
        repository: { url: 'https://github.com/WJDdidi-1/dsh-plugin-example' },
        versions: [{ version: '0.1.8' }],
      },
    ],
  });
  return dir;
}

function postReplies() {
  const ok = (stdout) => ({ status: 0, stdout: `${stdout}\n`, stderr: '', error: null });
  const time = (version) => ok(JSON.stringify({ created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z', [version]: '2026-01-01T00:00:00Z' }));
  return {
    'npm view ai-context-doctor version --json': ok('"1.2.3"'),
    'npm view ai-context-doctor time --json': time('1.2.3'),
    'npm view dsh-aiignore version --json': ok('"0.5.0"'),
    'npm view dsh-aiignore time --json': time('0.5.0'),
    'npm view ai-context-doctor-mcp version --json': ok('"1.2.3"'),
    'npm view ai-context-doctor-mcp time --json': time('1.2.3'),
    'npm view dsh-plugin-toolkit version --json': ok('"0.24.0"'),
    'npm view dsh-plugin-example version --json': ok('"0.1.8"'),
    'gh release view plugin-v0.5.0 -R WJDdidi-1/ai-context-doctor --json tagName': ok('{"tagName":"plugin-v0.5.0"}'),
    'gh release view plugin-v0.24.0 -R WJDdidi-1/dsh-plugin-toolkit --json tagName': ok('{"tagName":"plugin-v0.24.0"}'),
    'gh release view v0.1.8 -R WJDdidi-1/dsh-plugin-example --json tagName': ok('{"tagName":"v0.1.8"}'),
  };
}

function fakeRunner(replies) {
  const calls = [];
  const run = (command, args) => {
    const key = [command, ...args].join(' ');
    calls.push(key);
    return replies[key] || { status: 1, stdout: '', stderr: `unexpected command: ${key}`, error: null };
  };
  return { run, calls };
}

function resultsWith(results, labelPart) {
  return results.filter((item) => item.label.includes(labelPart));
}

test('post: consistent fake registry/releases/market/server pass and print the Registry reminder', async (t) => {
  const dir = makePostFixture(t);
  const { runPostChecks, summarize } = await loadScript();
  const { run } = fakeRunner(postReplies());
  const results = runPostChecks(dir, { run });
  assert.deepEqual(summarize(results), { failures: 0, unknowns: 0, passes: 13 });
  assert.ok(results.some((item) => item.status === 'NOTE' && /MCP Registry/.test(item.message)));
  assert.ok(results.some((item) => item.label === 'npm ai-context-doctor@1.2.3'));
  assert.ok(results.some((item) => item.label === 'npm dsh-aiignore@0.5.0'));
  assert.ok(results.some((item) => item.label === 'npm ai-context-doctor-mcp@1.2.3'));
  assert.ok(results.some((item) => item.label === 'market dsh-plugin-toolkit@0.24.0'));
  assert.ok(results.some((item) => item.label === 'release WJDdidi-1/dsh-plugin-toolkit plugin-v0.24.0'));
});

test('post: a local version missing from npm time fails', async (t) => {
  const dir = makePostFixture(t);
  const { runPostChecks } = await loadScript();
  const replies = postReplies();
  replies['npm view dsh-aiignore time --json'] = { status: 0, stdout: '{"created":"x"}\n', stderr: '', error: null };
  const results = runPostChecks(dir, { run: fakeRunner(replies).run });
  const bad = resultsWith(results, 'npm dsh-aiignore@0.5.0');
  assert.ok(bad.some((item) => item.status === 'FAIL' && /not in npm time/.test(item.message)));
});

test('post: npm latest behind the local package version fails', async (t) => {
  const dir = makePostFixture(t);
  const { runPostChecks } = await loadScript();
  const replies = postReplies();
  replies['npm view dsh-aiignore version --json'] = { status: 0, stdout: '"0.4.0"\n', stderr: '', error: null };
  const results = runPostChecks(dir, { run: fakeRunner(replies).run });
  const bad = resultsWith(results, 'npm dsh-aiignore@0.5.0');
  assert.ok(bad.some((item) => item.status === 'FAIL' && /npm latest is 0\.4\.0/.test(item.message)));
  const market = resultsWith(results, 'market dsh-aiignore@0.4.0');
  assert.ok(market.some((item) => item.status === 'FAIL' && /not in market\/index\.json/.test(item.message)));
});

test('post: market latest missing from versions[] fails', async (t) => {
  const dir = makePostFixture(t);
  mutateJson(dir, 'market/index.json', (index) => {
    index.plugins.find((plugin) => plugin.name === 'dsh-plugin-toolkit').versions = [{ version: '0.23.0' }];
  });
  const { runPostChecks } = await loadScript();
  const results = runPostChecks(dir, { run: fakeRunner(postReplies()).run });
  const bad = resultsWith(results, 'market dsh-plugin-toolkit@0.24.0');
  assert.ok(bad.some((item) => item.status === 'FAIL' && /not in market\/index\.json/.test(item.message)));
});

test('post: a missing GitHub Release fails, while an unavailable gh is UNKNOWN', async (t) => {
  const dir = makePostFixture(t);
  const { runPostChecks } = await loadScript();
  const replies = postReplies();
  replies['gh release view plugin-v0.24.0 -R WJDdidi-1/dsh-plugin-toolkit --json tagName'] = {
    status: 1, stdout: '', stderr: 'release not found', error: null,
  };
  const missing = runPostChecks(dir, { run: fakeRunner(replies).run });
  assert.ok(resultsWith(missing, 'release WJDdidi-1/dsh-plugin-toolkit plugin-v0.24.0').some((item) => item.status === 'FAIL'));
  replies['gh release view plugin-v0.24.0 -R WJDdidi-1/dsh-plugin-toolkit --json tagName'] = {
    status: null, stdout: '', stderr: '', error: Object.assign(new Error('spawnSync gh ENOENT'), { code: 'ENOENT' }),
  };
  const unavailable = runPostChecks(dir, { run: fakeRunner(replies).run });
  assert.ok(resultsWith(unavailable, 'release WJDdidi-1/dsh-plugin-toolkit plugin-v0.24.0').some((item) => item.status === 'UNKNOWN'));
});

test('post: a network npm error is UNKNOWN and cannot look like success', async (t) => {
  const dir = makePostFixture(t);
  const { runPostChecks } = await loadScript();
  const replies = postReplies();
  replies['npm view dsh-plugin-toolkit version --json'] = {
    status: 1, stdout: '', stderr: 'npm error code ENOTFOUND\nnpm error network request to registry failed', error: null,
  };
  const results = runPostChecks(dir, { run: fakeRunner(replies).run });
  assert.ok(resultsWith(results, 'market dsh-plugin-toolkit').some((item) => item.status === 'UNKNOWN'));
  assert.ok(resultsWith(results, 'release dsh-plugin-toolkit').some((item) => item.status === 'UNKNOWN'));
});

test('post: a plugin missing from the tag-prefix table is UNKNOWN', async (t) => {
  const dir = makePostFixture(t);
  mutateJson(dir, 'market/index.json', (index) => {
    index.plugins.push({
      name: 'mystery-plugin',
      repository: { url: 'https://github.com/WJDdidi-1/mystery' },
      versions: [{ version: '0.1.0' }],
    });
  });
  const replies = postReplies();
  replies['npm view mystery-plugin version --json'] = { status: 0, stdout: '"0.1.0"\n', stderr: '', error: null };
  const { runPostChecks } = await loadScript();
  const results = runPostChecks(dir, { run: fakeRunner(replies).run });
  assert.ok(resultsWith(results, 'market mystery-plugin').some((item) => item.status === 'UNKNOWN' && /PLUGIN_TAG_PREFIXES/.test(item.message)));
});

test('post: server.json differing from npm latest fails; matching prints a reminder', async (t) => {
  const dir = makePostFixture(t);
  mutateJson(dir, 'server.json', (server) => { server.packages[0].version = '1.2.2'; });
  const { runPostChecks } = await loadScript();
  const bad = runPostChecks(dir, { run: fakeRunner(postReplies()).run });
  assert.ok(bad.some((item) => item.status === 'FAIL' && item.label === 'server.json'));
  assert.ok(bad.some((item) => item.status === 'FAIL' && item.label === 'server.json' && /npm latest for ai-context-doctor-mcp is 1\.2\.3/.test(item.message)));
  assert.ok(!bad.some((item) => item.status === 'NOTE'));
  const okDir = makePostFixture(t);
  const okResults = runPostChecks(okDir, { run: fakeRunner(postReplies()).run });
  assert.ok(okResults.some((item) => item.status === 'NOTE' && /does not update itself/.test(item.message)));
});

test('post: missing market/index.json fails', async (t) => {
  const dir = makePostFixture(t);
  fs.rmSync(path.join(dir, 'market', 'index.json'));
  const { runPostChecks } = await loadScript();
  const results = runPostChecks(dir, { run: fakeRunner(postReplies()).run });
  assert.ok(results.some((item) => item.status === 'FAIL' && item.label === 'market/index.json'));
});
