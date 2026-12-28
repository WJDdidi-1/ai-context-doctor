#!/usr/bin/env node
// Release preflight for ai-context-doctor.
//
// Offline mode (default): check the versions, changelog headings, commit
// message skip instructions, and workflow step order before anything is
// pushed or tagged.
//
// Post mode (--post): check the published state after a release: npm time and
// latest for each package, market/index.json entries, GitHub Releases for the
// plugins, and server.json against the MCP package's npm latest. --post runs
// the offline checks too.
//
// No dependencies: Node built-ins only, and no YAML parser (workflow steps are
// checked in text order, which is enough for the "install before test" bug).
//
// GitHub's skip instructions (checked case-insensitively in the commit
// message): `[skip ci]`, `[ci skip]`, `[no ci]`, `[skip actions]`,
// `[actions skip]`, and the `skip-checks` trailer. See
// https://docs.github.com/en/actions/how-tos/manage-workflow-runs/skip-workflow-runs
// (checked 2026-12-28; the bare words without brackets or trailer are not
// instructions).

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import process from 'node:process';

// Package directories checked by default.
export const PACKAGE_DIRS = [
  { dir: '.', tagPrefix: 'v' },
  { dir: 'plugin', tagPrefix: 'plugin-v' },
  { dir: 'mcp', tagPrefix: 'mcp-v', serverJson: true },
];

// Workflows whose install/test step order is checked (R3).
export const WORKFLOW_FILES = [
  '.github/workflows/release.yml',
  '.github/workflows/release-plugin.yml',
  '.github/workflows/release-mcp.yml',
];

// Tag prefixes for the market index plugins. Source: docs/release-checklist.md.
export const PLUGIN_TAG_PREFIXES = {
  'dsh-aiignore': 'plugin-v',
  'dsh-plugin-toolkit': 'plugin-v',
  'dsh-plugin-example': 'v',
};

export const MARKET_INDEX_PATH = 'market/index.json';
export const SKIP_MARKER_DOC_URL =
  'https://docs.github.com/en/actions/how-tos/manage-workflow-runs/skip-workflow-runs';
export const SKIP_MARKERS = ['[skip ci]', '[ci skip]', '[no ci]', '[skip actions]', '[actions skip]'];

const SKIP_TRAILER_RE = /^\s*skip-checks\s*:\s*true\s*$/i;

export function displayPath(root, file) {
  const path = relative(root, file).split('\\').join('/');
  return path || '.';
}

function readText(file) {
  try {
    return { ok: true, text: readFileSync(file, 'utf8') };
  } catch (error) {
    return { ok: false, error };
  }
}

function readJson(file) {
  const read = readText(file);
  if (!read.ok) return { ok: false, error: read.error };
  try {
    return { ok: true, value: JSON.parse(read.text) };
  } catch (error) {
    return { ok: false, error };
  }
}

function pass(label, message) {
  return { status: 'PASS', label, message };
}
function fail(label, message) {
  return { status: 'FAIL', label, message };
}
function unknown(label, message) {
  return { status: 'UNKNOWN', label, message };
}
function info(message) {
  return { status: 'NOTE', label: '', message };
}

function packagePrefix(pkg) {
  return pkg.dir === '.' ? '' : `${pkg.dir}/`;
}

export function packageFileLabel(pkg, name) {
  return `${packagePrefix(pkg)}${name}`;
}

export function packageVersionPath(pkg) {
  return pkg.dir === '.' ? 'package.json' : `${pkg.dir}/package.json`;
}

/**
 * Check one package directory's versions and changelog heading (R1).
 * `files` lets tests replace reads if needed; the CLI uses the real files.
 */
export function checkPackage(root, pkg) {
  const results = [];
  const pkgLabel = packageFileLabel(pkg, 'package.json');
  const lockLabel = packageFileLabel(pkg, 'package-lock.json');
  const changelogLabel = packageFileLabel(pkg, 'CHANGELOG.md');

  const pkgRead = readJson(join(root, pkg.dir, 'package.json'));
  let expected = null;
  if (!pkgRead.ok) {
    results.push(fail(pkgLabel, `cannot read package.json: ${pkgRead.error.message}`));
  } else if (!pkgRead.value || typeof pkgRead.value.version !== 'string' || pkgRead.value.version === '') {
    results.push(fail(pkgLabel, 'package.json has no string "version"'));
  } else {
    expected = pkgRead.value.version;
    results.push(pass(pkgLabel, `version ${expected}`));
  }

  const lockRead = readJson(join(root, pkg.dir, 'package-lock.json'));
  if (!lockRead.ok) {
    results.push(fail(lockLabel, `cannot read package-lock.json: ${lockRead.error.message}`));
  } else {
    const top = lockRead.value && lockRead.value.version;
    const rootEntry = lockRead.value && lockRead.value.packages && lockRead.value.packages[''];
    const nested = rootEntry && rootEntry.version;
    const actual = `top-level ${top === undefined ? '<missing>' : JSON.stringify(top)}, packages[""].version ${nested === undefined ? '<missing>' : JSON.stringify(nested)}`;
    const problems = [];
    if (typeof top !== 'string' || top === '') problems.push('top-level version is missing or not a string');
    if (typeof nested !== 'string' || nested === '') problems.push('packages[""].version is missing or not a string');
    if (expected !== null && top !== expected) problems.push(`top-level ${JSON.stringify(top)} != ${pkgLabel} ${JSON.stringify(expected)}`);
    if (expected !== null && nested !== expected) problems.push(`packages[""].version ${JSON.stringify(nested)} != ${pkgLabel} ${JSON.stringify(expected)}`);
    if (problems.length > 0) {
      results.push(fail(lockLabel, `${actual}${expected === null ? '' : `; expected ${expected}`} (${problems.join('; ')})`));
    } else {
      results.push(pass(lockLabel, actual));
    }
  }

  const changelogPath = join(root, pkg.dir, 'CHANGELOG.md');
  const changelogRead = readText(changelogPath);
  if (!changelogRead.ok) {
    results.push(fail(changelogLabel, `cannot read CHANGELOG.md: ${changelogRead.error.message}`));
  } else if (expected === null) {
    results.push(fail(changelogLabel, 'cannot check heading without a package.json version'));
  } else {
    const heading = `## ${expected}`;
    const hasHeading = changelogRead.text.replace(/\r/g, '').split('\n').some((line) => line === heading);
    if (hasHeading) {
      results.push(pass(changelogLabel, `heading "${heading}" exists`));
    } else {
      results.push(fail(changelogLabel, `no "${heading}" heading`));
    }
  }

  if (pkg.serverJson === true) {
    const serverLabel = 'server.json';
    const serverRead = readJson(join(root, 'server.json'));
    if (!serverRead.ok) {
      results.push(fail(serverLabel, `cannot read server.json: ${serverRead.error.message}`));
    } else {
      const top = serverRead.value && serverRead.value.version;
      const first = serverRead.value && Array.isArray(serverRead.value.packages)
        ? serverRead.value.packages[0] && serverRead.value.packages[0].version
        : undefined;
      const actual = `version ${top === undefined ? '<missing>' : JSON.stringify(top)}, packages[0].version ${first === undefined ? '<missing>' : JSON.stringify(first)}`;
      const problems = [];
      if (typeof top !== 'string' || top === '') problems.push('version is missing or not a string');
      if (typeof first !== 'string' || first === '') problems.push('packages[0].version is missing or not a string');
      if (expected !== null && top !== expected) problems.push(`version ${JSON.stringify(top)} != ${pkgLabel} ${JSON.stringify(expected)}`);
      if (expected !== null && first !== expected) problems.push(`packages[0].version ${JSON.stringify(first)} != ${pkgLabel} ${JSON.stringify(expected)}`);
      if (problems.length > 0) {
        results.push(fail(serverLabel, `${actual}${expected === null ? '' : `; expected ${expected}`} (${problems.join('; ')})`));
      } else {
        results.push(pass(serverLabel, actual));
      }
    }
  }

  return results;
}

// R3: first install command must appear before the first test/pack/publish
// command in the workflow text. Commands inside YAML comments are ignored so a
// comment cannot mask a missing step.
export function checkWorkflow(root, relPath) {
  const file = join(root, relPath);
  const read = readText(file);
  if (!read.ok) return fail(relPath, `cannot read workflow: ${read.error.message}`);
  const lines = read.text.replace(/\r/g, '').split('\n');
  const testRe = /\b(?:npm\s+(?:test|pack|publish)|node\s+--test)\b/;
  let install = null;
  let test = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*#/.test(line)) continue;
    if (install === null && isInstallStepLine(line)) install = { line: i + 1, text: line.trim() };
    if (test === null && testRe.test(line)) test = { line: i + 1, text: line.trim() };
    if (install !== null && test !== null) break;
  }
  if (install === null) return fail(relPath, 'no npm install/ci command found');
  if (test === null) return fail(relPath, 'no npm test/pack/publish or node --test command found');
  if (install.line >= test.line) {
    return fail(
      relPath,
      `install at line ${install.line} (${install.text}) must come before test/pack at line ${test.line} (${test.text})`,
    );
  }
  return pass(relPath, `install at line ${install.line} (${install.text}) before test/pack at line ${test.line} (${test.text})`);
}

// R3: `npm ci` always installs a workflow's own dependencies. `npm install`
// only counts when it has no package arguments on that line: a line such as
// `npm install "ai-context-doctor@$VERSION"` installs a test fixture, not the
// runner's own dependencies. Any word after `npm install` that does not start
// with `-` is therefore a package argument and disqualifies the line.
function isInstallStepLine(line) {
  if (/\bnpm\s+ci\b/.test(line)) return true;
  const match = /\bnpm\s+install\b(.*)$/.exec(line);
  if (!match) return false;
  const rest = match[1].replace(/#.*$/, '');
  const words = rest.trim().split(/\s+/).filter(Boolean);
  return words.every((word) => word.startsWith('-'));
}

// R2: skip instructions in a commit message. Case-insensitive bracket tokens
// plus GitHub's skip-checks trailer. Bare words (for example "skip ci" with no
// brackets) are deliberately not matched.
export function findSkipInstructions(message) {
  const text = String(message || '');
  const lower = text.toLowerCase();
  const found = [];
  for (const token of SKIP_MARKERS) {
    if (lower.includes(token.toLowerCase())) found.push(token);
  }
  const lines = text.replace(/\r/g, '').split('\n');
  let last = lines.length - 1;
  while (last >= 0 && lines[last].trim() === '') last -= 1;
  if (last >= 0 && SKIP_TRAILER_RE.test(lines[last])) found.push('skip-checks trailer');
  return found;
}

function git(root, args) {
  return spawnSync('git', args, { cwd: root, encoding: 'utf8' });
}

export function resolveRef(root, ref) {
  const result = git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  if (result.error) return { ok: false, error: result.error };
  if (result.status !== 0) return { ok: true, exists: false, commit: null };
  return { ok: true, exists: true, commit: (result.stdout || '').trim() };
}

function commitMessage(root, commit) {
  const result = git(root, ['log', '-1', '--format=%B', commit]);
  if (result.error) return { ok: false, error: result.error };
  if (result.status !== 0) {
    return { ok: false, error: new Error((result.stderr || `git log failed for ${commit}`).trim()) };
  }
  return { ok: true, message: (result.stdout || '').replace(/\r\n/g, '\n') };
}

function checkMessage(label, message) {
  const found = findSkipInstructions(message);
  if (found.length > 0) {
    return fail(label, `contains GitHub skip instruction(s): ${found.join(', ')}`);
  }
  return pass(label, 'no skip instructions');
}

export function checkCommitMessages(root, options = {}) {
  const results = [];
  if (options.range) {
    const listed = git(root, ['rev-list', options.range]);
    if (listed.error) return [fail('commit messages', `cannot run git: ${listed.error.message}`)];
    if (listed.status !== 0) {
      return [fail('commit messages', `cannot list commits in range ${options.range}: ${(listed.stderr || '').trim()}`)];
    }
    const commits = (listed.stdout || '').split(/\s+/).filter(Boolean);
    if (commits.length === 0) {
      results.push(pass('commit messages', `range ${options.range}: 0 commits`));
      return results;
    }
    let bad = 0;
    for (const sha of commits) {
      const got = commitMessage(root, sha);
      if (!got.ok) {
        results.push(fail('commit messages', `cannot read ${sha.slice(0, 12)}: ${got.error.message}`));
        bad += 1;
        continue;
      }
      const found = findSkipInstructions(got.message);
      if (found.length > 0) {
        results.push(fail('commit messages', `${sha.slice(0, 12)} contains GitHub skip instruction(s): ${found.join(', ')}`));
        bad += 1;
      }
    }
    if (bad === 0) {
      results.push(pass('commit messages', `range ${options.range}: ${commits.length} commit(s), no skip instructions`));
    }
    return results;
  }

  let commit = null;
  let label = 'HEAD commit message';
  if (options.tag) {
    const resolved = resolveRef(root, `refs/tags/${options.tag}`);
    if (!resolved.ok) return [fail('commit messages', `cannot run git: ${resolved.error.message}`)];
    if (resolved.exists) {
      commit = resolved.commit;
      label = `tag ${options.tag} (${commit.slice(0, 12)}) commit message`;
    }
  }
  if (commit === null) {
    const head = git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']);
    if (head.error) return [fail('commit messages', `cannot run git: ${head.error.message}`)];
    if (head.status !== 0 || !(head.stdout || '').trim()) {
      return [fail('commit messages', `cannot resolve HEAD${options.tag ? ` for prospective tag ${options.tag}` : ''}`)];
    }
    commit = (head.stdout || '').trim();
    if (options.tag) label = `HEAD commit message (prospective tag ${options.tag}; tag not found)`;
  }
  const got = commitMessage(root, commit);
  if (!got.ok) return [fail('commit messages', `cannot read ${commit.slice(0, 12)}: ${got.error.message}`)];
  results.push(checkMessage(label, got.message));
  return results;
}

// R2: tag/version agreement. Existing tags are checked at the commit they
// point to; a tag that does not exist yet is checked against HEAD.
export function checkTag(root, tag) {
  const results = [];
  const prefixOrder = [...PACKAGE_DIRS].sort((a, b) => b.tagPrefix.length - a.tagPrefix.length);
  const pkg = prefixOrder.find((candidate) => tag.startsWith(candidate.tagPrefix));
  if (!pkg) {
    const expected = PACKAGE_DIRS.map((candidate) => `${candidate.tagPrefix}<version> (${candidate.dir})`).join(' or ');
    return [fail(`--tag ${tag}`, `unknown tag prefix; expected ${expected}`)];
  }
  const packagePath = packageVersionPath(pkg);
  const resolved = resolveRef(root, `refs/tags/${tag}`);
  if (!resolved.ok) {
    return [fail(`--tag ${tag}`, `cannot run git: ${resolved.error.message}`)];
  }
  let commit;
  let where;
  if (resolved.exists) {
    commit = resolved.commit;
    where = `tag commit ${commit.slice(0, 12)}`;
  } else {
    const head = git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']);
    if (head.error) return [fail(`--tag ${tag}`, `cannot run git: ${head.error.message}`)];
    if (head.status !== 0 || !(head.stdout || '').trim()) {
      return [fail(`--tag ${tag}`, 'cannot resolve HEAD for a tag that does not exist yet')];
    }
    commit = (head.stdout || '').trim();
    where = `HEAD ${commit.slice(0, 12)} (tag not found locally; treated as the tag to be pushed)`;
  }
  const shown = git(root, ['show', `${commit}:${packagePath}`]);
  if (shown.error) return [fail(`--tag ${tag}`, `cannot run git: ${shown.error.message}`)];
  if (shown.status !== 0) {
    return [fail(`--tag ${tag}`, `cannot read ${packagePath} at ${commit.slice(0, 12)}: ${(shown.stderr || '').trim()}`)];
  }
  let version;
  try {
    version = JSON.parse(shown.stdout).version;
  } catch (error) {
    return [fail(`--tag ${tag}`, `${packagePath} at ${commit.slice(0, 12)} is not valid JSON: ${error.message}`)];
  }
  if (typeof version !== 'string' || version === '') {
    return [fail(`--tag ${tag}`, `${packagePath} at ${commit.slice(0, 12)} has no version`)];
  }
  const expected = `${pkg.tagPrefix}${version}`;
  if (tag !== expected) {
    return [fail(`--tag ${tag}`, `${where}: ${packagePath} version is ${version}, so the tag must be ${expected}`)];
  }
  return [pass(`--tag ${tag}`, `${where}: ${packagePath} version ${version} matches tag`)];
}

function checkRefs(root, refs, coreVersion) {
  const results = [];
  for (const ref of refs) {
    const target = isAbsolute(ref) ? ref : resolve(root, ref);
    const label = displayPath(root, target);
    if (!existsSync(target)) {
      results.push(fail(`--ref ${label}`, 'file does not exist'));
      continue;
    }
    const read = readText(target);
    if (!read.ok) {
      results.push(fail(`--ref ${label}`, `cannot read file: ${read.error.message}`));
      continue;
    }
    if (coreVersion === null) {
      results.push(fail(`--ref ${label}`, 'cannot check core version: package.json has no version'));
      continue;
    }
    if (read.text.includes(coreVersion)) {
      results.push(pass(`--ref ${label}`, `contains core version ${coreVersion}`));
    } else {
      results.push(fail(`--ref ${label}`, `does not contain core version ${coreVersion}`));
    }
  }
  return results;
}

export function coreVersion(root) {
  const pkg = readJson(join(root, 'package.json'));
  return pkg.ok && pkg.value && typeof pkg.value.version === 'string' ? pkg.value.version : null;
}

// Run all offline checks (R1, R2, R3, R5; R5 only when --ref is passed).
export function runOfflineChecks(root, options = {}) {
  const results = [];
  for (const pkg of PACKAGE_DIRS) {
    results.push(...checkPackage(root, pkg));
  }
  if (options.tag) results.push(...checkTag(root, options.tag));
  results.push(...checkCommitMessages(root, { tag: options.tag, range: options.range }));
  for (const workflow of WORKFLOW_FILES) {
    results.push(checkWorkflow(root, workflow));
  }
  if (options.refs && options.refs.length > 0) {
    results.push(...checkRefs(root, options.refs, coreVersion(root)));
  }
  return results;
}

// ---------------------------------------------------------------------------
// Post-release checks (R4).
// ---------------------------------------------------------------------------

function defaultRunner(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  return {
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    error: result.error || null,
  };
}

function runnerError(result, fallback) {
  if (result.error) return result.error.message;
  return (result.stderr || result.stdout || fallback || '').trim();
}

function lowerError(result) {
  return `${result.error ? result.error.message : ''}\n${result.stderr || ''}\n${result.stdout || ''}`.toLowerCase();
}

function npmFailureStatus(result) {
  const text = lowerError(result);
  if (/econnrefused|enotfound|eai_again|etimedout|econnreset|network|socket hang up|proxy|timeout|registry.*unreachable/.test(text)) {
    return 'UNKNOWN';
  }
  if (/enoent|spawn.*npm|not recognized|command not found/.test(text)) return 'UNKNOWN';
  if (/e404|404|not found/.test(text)) return 'FAIL';
  return 'UNKNOWN';
}

function ghFailureStatus(result) {
  const text = lowerError(result);
  if (/enoent|spawn.*gh|not recognized|command not found/.test(text)) return 'UNKNOWN';
  if (/not logged|authentication|bad credentials|requires authentication|http 401|http 403|rate limit|secondary rate|connect|enotfound|eai_again|etimedout|timeout|tls|ssl/.test(text)) {
    return 'UNKNOWN';
  }
  if (/release not found|not found|http 404/.test(text)) return 'FAIL';
  return 'UNKNOWN';
}

function npmJson(result) {
  const raw = (result.stdout || '').trim();
  if (raw === '') return { ok: false };
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: true, value: raw };
  }
}

function readNpmView(run, name, field) {
  return run('npm', ['view', name, field, '--json']);
}

function latestOf(result) {
  const parsed = npmJson(result);
  if (!parsed.ok) return null;
  const value = parsed.value;
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value) && value.length > 0) return String(value[0]).trim();
  return null;
}

function pluginRepoSlug(url) {
  if (typeof url !== 'string') return null;
  const match = url.trim().replace(/^git\+/, '').replace(/\.git$/, '').match(/^https:\/\/github\.com\/([^/]+\/[^/]+)/);
  return match ? match[1] : null;
}

function versionsOf(plugin) {
  if (!plugin || !Array.isArray(plugin.versions)) return [];
  return plugin.versions.map((entry) => (typeof entry === 'string' ? entry : entry && entry.version)).filter(Boolean);
}

// Run post-release checks with an injectable command runner so tests can use
// temporary fixtures without network access. The CLI passes the real runner.
export function runPostChecks(root, options = {}) {
  const results = [];
  const run = options.run || defaultRunner;

  // R4a: each local package version is published (in npm time) and npm latest
  // equals the local version.
  const latestByPackage = new Map();
  for (const pkg of PACKAGE_DIRS) {
    const pkgLabel = packageFileLabel(pkg, 'package.json');
    const pkgRead = readJson(join(root, pkg.dir, 'package.json'));
    if (!pkgRead.ok || !pkgRead.value || typeof pkgRead.value.name !== 'string' || typeof pkgRead.value.version !== 'string') {
      results.push(fail(pkgLabel, 'cannot read package name/version for npm post-release check'));
      continue;
    }
    const { name, version } = pkgRead.value;
    const versionResult = readNpmView(run, name, 'version');
    if (versionResult.error || versionResult.status !== 0) {
      const status = npmFailureStatus(versionResult);
      const message = `cannot read npm latest for ${name}: ${runnerError(versionResult, 'npm view failed')}`;
      results.push(status === 'FAIL' ? fail(`npm ${name}`, message) : unknown(`npm ${name}`, message));
    } else {
      const latest = latestOf(versionResult);
      if (latest === null) {
        results.push(unknown(`npm ${name}`, 'npm view returned no latest version'));
      } else {
        latestByPackage.set(name, latest);
        if (latest !== version) {
          results.push(fail(`npm ${name}@${version}`, `npm latest is ${latest}, local package version is ${version} (local behind or ahead of npm)`));
        } else {
          results.push(pass(`npm ${name}@${version}`, `npm latest is ${version}`));
        }
      }
    }
    const timeResult = readNpmView(run, name, 'time');
    if (timeResult.error || timeResult.status !== 0) {
      const status = npmFailureStatus(timeResult);
      const message = `cannot read npm publish times for ${name}: ${runnerError(timeResult, 'npm view time failed')}`;
      results.push(status === 'FAIL' ? fail(`npm ${name} time`, message) : unknown(`npm ${name} time`, message));
    } else {
      const parsed = npmJson(timeResult);
      if (!parsed.ok || parsed.value === null || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) {
        results.push(unknown(`npm ${name} time`, 'npm view time did not return a JSON object'));
      } else if (!Object.prototype.hasOwnProperty.call(parsed.value, version) || !parsed.value[version]) {
        results.push(fail(`npm ${name}@${version}`, `local version ${version} is not in npm time (not published)`));
      } else {
        results.push(pass(`npm ${name}@${version} time`, `published ${parsed.value[version]}`));
      }
    }
  }

  // R4b/c: every market plugin's npm latest is in versions[] and has a GitHub
  // Release in its source repository under the tag prefix from the checklist.
  const marketRead = readJson(join(root, MARKET_INDEX_PATH));
  if (!marketRead.ok) {
    results.push(fail(MARKET_INDEX_PATH, `cannot read market index: ${marketRead.error.message}`));
  } else if (!marketRead.value || !Array.isArray(marketRead.value.plugins)) {
    results.push(fail(MARKET_INDEX_PATH, 'market index has no plugins[] array'));
  } else {
    for (const plugin of marketRead.value.plugins) {
      const name = plugin && plugin.name;
      if (typeof name !== 'string' || name === '') {
        results.push(fail(MARKET_INDEX_PATH, 'plugin entry has no name'));
        continue;
      }
      const prefix = PLUGIN_TAG_PREFIXES[name];
      if (!prefix) {
        results.push(unknown(`market ${name}`, `no tag prefix in PLUGIN_TAG_PREFIXES for "${name}" (update the table in scripts/release-preflight.mjs)`));
      }
      const latestResult = readNpmView(run, name, 'version');
      let latest = null;
      if (latestResult.error || latestResult.status !== 0) {
        const status = npmFailureStatus(latestResult);
        const message = `cannot read npm latest for market plugin ${name}: ${runnerError(latestResult, 'npm view failed')}`;
        results.push(status === 'FAIL' ? fail(`market ${name}`, message) : unknown(`market ${name}`, message));
      } else {
        latest = latestOf(latestResult);
        if (latest === null) {
          results.push(unknown(`market ${name}`, 'npm view returned no latest version'));
        } else {
          const versions = versionsOf(plugin);
          if (versions.includes(latest)) {
            results.push(pass(`market ${name}@${latest}`, `npm latest ${latest} is listed in ${MARKET_INDEX_PATH}`));
          } else {
            results.push(fail(`market ${name}@${latest}`, `npm latest ${latest} is not in market/index.json versions[] (${versions.join(', ') || 'empty'})`));
          }
        }
      }
      if (!prefix) {
        // Without a tag prefix we cannot build the expected tag; this was
        // already recorded as UNKNOWN above and the exit code will be non-zero.
        continue;
      }
      if (latest === null) {
        results.push(unknown(`release ${name}`, 'cannot check GitHub Release without npm latest'));
        continue;
      }
      const slug = pluginRepoSlug(plugin.repository && plugin.repository.url);
      if (!slug) {
        results.push(unknown(`release ${name}`, 'cannot derive GitHub owner/repo from market repository.url'));
        continue;
      }
      const tag = `${prefix}${latest}`;
      const releaseResult = run('gh', ['release', 'view', tag, '-R', slug, '--json', 'tagName']);
      if (releaseResult.error || releaseResult.status !== 0) {
        const status = ghFailureStatus(releaseResult);
        const message = `gh release view ${tag} -R ${slug} failed: ${runnerError(releaseResult, 'gh release view failed')}`;
        results.push(status === 'FAIL' ? fail(`release ${slug} ${tag}`, message) : unknown(`release ${slug} ${tag}`, message));
      } else {
        const parsed = npmJson(releaseResult);
        const returnedTag = parsed.ok && parsed.value && typeof parsed.value === 'object'
          ? parsed.value.tagName
          : null;
        if (returnedTag !== null && returnedTag !== tag) {
          results.push(fail(`release ${slug} ${tag}`, `gh release view returned tagName ${JSON.stringify(returnedTag)}`));
        } else {
          results.push(pass(`release ${slug} ${tag}`, 'GitHub Release exists'));
        }
      }
    }
  }

  // R4d: server.json must match the MCP package's npm latest; when it does,
  // remind that the MCP Registry entry needs its own workflow run.
  const serverPkg = PACKAGE_DIRS.find((pkg) => pkg.serverJson === true);
  if (!serverPkg) {
    results.push(fail('server.json', 'no package in PACKAGE_DIRS is marked serverJson'));
  } else {
    const serverPkgLabel = packageFileLabel(serverPkg, 'package.json');
    const serverPkgRead = readJson(join(root, serverPkg.dir, 'package.json'));
    const serverPkgName = serverPkgRead.ok && serverPkgRead.value ? serverPkgRead.value.name : null;
    if (typeof serverPkgName !== 'string' || serverPkgName === '') {
      results.push(fail('server.json', `cannot read ${serverPkgLabel} name for server.json check`));
    } else {
      let serverLatest = latestByPackage.has(serverPkgName) ? latestByPackage.get(serverPkgName) : null;
      if (serverLatest === null) {
        const latestResult = readNpmView(run, serverPkgName, 'version');
        if (latestResult.error || latestResult.status !== 0) {
          const status = npmFailureStatus(latestResult);
          const message = `cannot read npm latest for ${serverPkgName}: ${runnerError(latestResult, 'npm view failed')}`;
          results.push(status === 'FAIL' ? fail('server.json', message) : unknown('server.json', message));
        } else {
          serverLatest = latestOf(latestResult);
        }
      }
      const serverRead = readJson(join(root, 'server.json'));
      if (!serverRead.ok) {
        results.push(fail('server.json', `cannot read server.json: ${serverRead.error.message}`));
      } else if (serverLatest === null) {
        results.push(unknown('server.json', `cannot compare server.json without npm latest for ${serverPkgName}`));
      } else {
        const top = serverRead.value && serverRead.value.version;
        const first = serverRead.value && Array.isArray(serverRead.value.packages)
          ? serverRead.value.packages[0] && serverRead.value.packages[0].version
          : undefined;
        if (top !== serverLatest || first !== serverLatest) {
          results.push(fail('server.json', `version ${JSON.stringify(top)}, packages[0].version ${JSON.stringify(first)}; npm latest for ${serverPkgName} is ${serverLatest}`));
        } else {
          results.push(pass('server.json', `version ${top} and packages[0].version ${first} match npm latest ${serverLatest}`));
          results.push(info(`server.json matches npm latest ${serverLatest}. The MCP Registry entry does not update itself; run the Publish to MCP Registry workflow manually.`));
        }
      }
    }
  }

  return results;
}

export function summarize(results) {
  return {
    failures: results.filter((result) => result.status === 'FAIL').length,
    unknowns: results.filter((result) => result.status === 'UNKNOWN').length,
    passes: results.filter((result) => result.status === 'PASS').length,
  };
}

export function formatResult(result) {
  const prefix = result.status === 'NOTE' ? `[NOTE] ${result.message}` : `[${result.status}] ${result.label}: ${result.message}`;
  return prefix;
}

export function parseArgs(argv) {
  const options = { post: false, tag: null, range: null, refs: [], help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--post') options.post = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--tag' || arg === '--range' || arg === '--ref') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`${arg} requires a value`);
      i += 1;
      if (arg === '--tag') options.tag = value;
      else if (arg === '--range') options.range = value;
      else options.refs.push(value);
    } else if (arg.startsWith('--tag=')) options.tag = arg.slice('--tag='.length);
    else if (arg.startsWith('--range=')) options.range = arg.slice('--range='.length);
    else if (arg.startsWith('--ref=')) options.refs.push(arg.slice('--ref='.length));
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (options.tag === '') throw new Error('--tag requires a value');
  if (options.range === '') throw new Error('--range requires a value');
  return options;
}

export function usage() {
  return [
    'Usage: node scripts/release-preflight.mjs [options]',
    '',
    'Offline checks (default): package.json / package-lock.json / CHANGELOG.md',
    'versions, mcp server.json versions, HEAD commit message skip instructions,',
    'and install-before-test step order in the release workflows.',
    '',
    'Options:',
    '  --post             also check npm latest/time, market/index.json, GitHub',
    '                     Releases, and server.json against npm latest (network)',
    '  --tag <ref>        check that tag (or HEAD if it does not exist yet) matches',
    '                     the package version, and check the tag commit message',
    '  --range <a>..<b>   check every commit message in the git range instead of HEAD',
    '  --ref <path>       assert this file contains the core version (repeatable)',
    '  -h, --help         show this help',
  ].join('\n');
}

export function runPreflight(root, options = {}) {
  const results = [...runOfflineChecks(root, options)];
  if (options.post) results.push(...runPostChecks(root, options));
  const summary = summarize(results);
  return { results, ...summary, ok: summary.failures === 0 && summary.unknowns === 0 };
}

export function main(argv = process.argv.slice(2), root = process.cwd()) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`release-preflight: ${error.message}`);
    console.error(usage());
    process.exitCode = 1;
    return;
  }
  if (options.help) {
    console.log(usage());
    return;
  }
  const outcome = runPreflight(root, options);
  for (const result of outcome.results) console.log(formatResult(result));
  if (outcome.ok) {
    console.log(options.post ? 'Preflight post passed.' : 'Preflight passed.');
  } else {
    console.error(
      `Preflight failed: ${outcome.failures} failure(s), ${outcome.unknowns} unknown(s).`,
    );
    process.exitCode = 1;
  }
}

const isDirectRun = process.argv[1]
  && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isDirectRun) main();
