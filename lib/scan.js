'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const {
  isSecretLikeFile, isTemplateFile, isHandWrittenCode, isDeploymentScript, isDocumentationPath, isSourceFile, isEmittedFile,
  noiseCategory, statusFor, formatBytes, CATEGORY_WEIGHTS, LOCKFILES
} = require('./rules');
const { contextScore, isBinaryPath, binaryExtensionAsSpelled, getScoring } = require('./score');
const { LEVELS, levelFor, levelBlocksCategory, DEFAULT_LEVEL, BINARY_CATEGORY } = require('./levels');
const { evaluateAiignore } = require('./aiignore');

const ignoredDirs = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  'vendor'
]);

// Directory names that usually hold generated output. Since 0.9.0 the name is
// only a reason to look; `outputVerdict` decides per file (defect 2 of the
// 2026-12-21 study). Exact segment match, case-sensitive, `/` separators.
const GENERATED_DIR_REASONS = new Map([
  ['dist', 'generated build output'],
  ['build', 'generated build output'],
  ['coverage', 'test coverage output'],
  ['.next', 'framework output'],
  ['.turbo', 'framework cache']
]);

// Generated source is recognised by the one piece of evidence the privacy
// promise allows — the path — and never by reading the file: a directory that
// is called `generated` or `__generated__` is the convention tools and their
// readers agree on (`pkg/generated/openapi/zz_generated.openapi.go`).
const GENERATED_CODE_DIR_NAMES = new Set(['generated', '__generated__']);

const largeFileThresholdBytes = 1024 * 1024;

// Text-format images (0.9.3). SVG and EPS are vector graphics written as
// text, so they are not binary payloads by the definition of the binary term
// (bytes an LLM cannot read as text), and they are not noise either. A large
// one that reaches the model is still a large read: a 900 KB export is 900 KB
// of markup, often a single line with an embedded raster. It is reported and
// not scored. Counting it as binary would hit every front-end repository full
// of hand-written icons, and counting it as noise would be a new weight with
// nothing measured behind it.
//
// Decided by the name and the size only; the file is never opened. The limit
// is that of the strictest strength (64 KB): a file over it is held back for
// its size from strength 5 on. In the 40 public repositories of the study
// 1,193 of the 1,317 SVG files are under 16 KB, which is where the icon sets
// are; 50 are over 64 KB and hold 70 % of the SVG bytes. `.svgz` is gzip, not
// text, so it is not one of these.
const TEXT_IMAGE_EXTENSIONS = new Set(['svg', 'eps']);
const textImagePayloadThresholdBytes = 64 * 1024;

/**
 * A size limit as the report names it: `1 MB`, `64 KB`.
 *
 * @param {number} bytes
 * @returns {string}
 */
function formatLimit(bytes) {
  if (bytes % (1024 * 1024) === 0) return `${bytes / (1024 * 1024)} MB`;
  if (bytes % 1024 === 0) return `${bytes / 1024} KB`;
  return formatBytes(bytes);
}

/**
 * The extension that marks a file as a text-format image, lower-cased (`svg`
 * for `Hero.SVG`), or null. The whole extension has to match, so `.svgz` and
 * `.svg.gz` are not text-format images.
 *
 * @param {string} relativePath
 * @returns {'svg' | 'eps' | null}
 */
function textImageExtensionOf(relativePath) {
  const name = baseNameOf(String(relativePath).split(path.sep).join('/')).toLowerCase();
  const dot = name.lastIndexOf('.');
  if (dot < 0 || dot === name.length - 1) return null;
  const extension = name.slice(dot + 1);
  return TEXT_IMAGE_EXTENSIONS.has(extension) ? extension : null;
}

/**
 * Whether a file is a large text-format image payload: an `.svg` or `.eps`
 * over the limit.
 *
 * @param {string} relativePath
 * @param {number} size
 * @returns {boolean}
 */
function isTextImagePayload(relativePath, size) {
  return size > textImagePayloadThresholdBytes && textImageExtensionOf(relativePath) !== null;
}

/**
 * The lowest strength whose size limit holds a file of this size back, or
 * null when none does. The strengths are listed from Off upwards and their
 * limits only tighten, so the first match is the lowest.
 *
 * @param {number} size
 * @returns {object | null} Entry of LEVELS.
 */
function sizeHeldBackFromLevel(size) {
  return LEVELS.find((entry) => size > entry.maxBytes) || null;
}

// Measured on this repository (docs/research/token-estimation.md): one token
// covers between 3.08 and 4.32 bytes of source. Convert with the range instead
// of inventing a single precise number.
const bytesPerTokenMin = 3.08;
const bytesPerTokenMax = 4.32;

/**
 * Estimate the token range a byte count represents.
 *
 * @param {number} bytes
 * @returns {{ min: number, max: number }}
 */
function estimateTokens(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return { min: 0, max: 0 };
  return {
    min: Math.round(bytes / bytesPerTokenMax),
    max: Math.round(bytes / bytesPerTokenMin)
  };
}

const parentOf = (relativePath) => {
  const slash = relativePath.lastIndexOf('/');
  return slash === -1 ? '' : relativePath.slice(0, slash);
};

const baseNameOf = (relativePath) => {
  const slash = relativePath.lastIndexOf('/');
  return slash === -1 ? relativePath : relativePath.slice(slash + 1);
};

/**
 * The nearest ancestor directory whose name usually means generated output.
 *
 * `prefix` are the directory names between the repository root and the scanned
 * directory (null when unknown), so a scan of `<repo>/build/` knows that the
 * scan root itself is called `build`.
 *
 * @param {string} relativePath Portable path relative to the scanned root.
 * @param {string[] | null} prefix
 * @returns {{ path: string, name: string, aboveRoot: boolean } | null}
 */
function buildDirOf(relativePath, prefix) {
  const parts = relativePath.split('/');
  for (let index = parts.length - 2; index >= 0; index -= 1) {
    if (GENERATED_DIR_REASONS.has(parts[index])) {
      return { path: parts.slice(0, index + 1).join('/'), name: parts[index], aboveRoot: false };
    }
  }
  if (prefix !== null) {
    for (let index = prefix.length - 1; index >= 0; index -= 1) {
      if (GENERATED_DIR_REASONS.has(prefix[index])) {
        return { path: '', name: prefix[index], aboveRoot: true };
      }
    }
  }
  return null;
}

/**
 * Is a file in a directory called build/dist/coverage generated output?
 *
 * Per file, by evidence only (frozen design of 2026-12-21):
 *
 *   'generated'  the file sits in a directory called `generated` or
 *                `__generated__`.
 *   'output'     the file is something a tool emits (`.class`, `.min.js`,
 *                `.d.ts`, `.map`, `lcov.info`, a binary), or it is not
 *                hand-written source and git says it is ignored.
 *   null         the file is hand-written source by extension: never output
 *                because of the directory (`src/cmd/dist/build.go`,
 *                `buildSrc/.../build/X.java`, an ignored `build/tool.go`).
 *   'unknown'    a member of such a directory with no evidence either way
 *                (a tracked `README.md` next to build scripts, `dist/app.js`
 *                without git metadata). Not noise, not scored.
 *
 * Tracked does not mean hand-written and ignored does not mean generated, so
 * neither git fact decides alone.
 *
 * @param {string} basename
 * @param {{ path: string, name: string, aboveRoot: boolean } | null} dir
 * @param {object | null} evidence `{ git, generated, binary }` from the walk, or null.
 * @returns {'generated' | 'output' | 'unknown' | null}
 */
function outputVerdict(basename, dir, evidence) {
  if (evidence !== null && evidence.generated === true) return 'generated';
  if (dir === null) return null;
  if (isEmittedFile(basename)) return 'output';
  if (isSourceFile(basename)) return null;
  if (evidence !== null && evidence.binary === true) return 'output';
  if (evidence !== null && evidence.git === 'ignored') return 'output';
  return 'unknown';
}

/**
 * Classify one path.
 *
 * The CLI report and the Harness plugin must agree on what counts as noise,
 * so both call this single function rather than keeping parallel rule lists.
 * A caller that has walked the tree passes the evidence the walk collected.
 * Without it only the path itself is evidence: an emitted file under `dist/`
 * is output, hand-written source never is, everything else there is unknown.
 *
 * @param {string} relativePath Path relative to the scanned root.
 * @param {number} [size] File size in bytes.
 * @param {object | null} [evidence] `{ dir, git, generated, binary }` from the walk.
 * @returns {{ noise?: { label: string, reason: string }, review?: { label: string, reason: string }, suggestion: string | null }}
 */
function classifyPath(relativePath, size = 0, evidence = null) {
  const normalized = relativePath.split(path.sep).join('/');
  const parts = normalized.split('/');
  const basename = parts[parts.length - 1];

  const dir = evidence === null ? buildDirOf(normalized, null) : evidence.dir;
  const verdict = outputVerdict(basename, dir, evidence);
  if (verdict === 'generated') {
    // Anchored to the scanned root. Until 0.9.1 the suggestion was the bare
    // name (`doc.go`, `page.tsx`, `__init__.py`), an ignore pattern that
    // matches at any depth: written to `.aiignore` it held back every
    // hand-written file of that name elsewhere. The report widens this to one
    // rule per generated directory (planGeneratedDirRules); this is what a
    // caller of the one-path API gets.
    return { noise: { label: normalized, reason: 'generated file' }, suggestion: `/${normalized}` };
  }
  if (verdict === 'output') {
    // A scan root that is itself called `build/` has no path to suggest.
    const rule = dir.aboveRoot ? null : `${dir.path}/`;
    return {
      noise: { label: dir.aboveRoot ? './' : rule, reason: GENERATED_DIR_REASONS.get(dir.name) },
      suggestion: rule
    };
  }

  if (LOCKFILES.has(basename)) {
    // Suggest the exact filename: `*.lock` would miss package-lock.json.
    return { noise: { label: normalized, reason: 'lockfile' }, suggestion: basename };
  }

  if (basename.endsWith('.log')) {
    return { noise: { label: normalized, reason: 'local log file' }, suggestion: '*.log' };
  }

  // A file over the size limit is not noise: it is held back by the strength
  // for its size alone and listed there (defect 8).

  // Hand-written code never goes under review, whatever it is called.
  if (isTemplateFile(basename) && isHandWrittenCode(basename) === false) {
    // Templates like .env.example are meant to be shared; note them, don't alarm.
    return { review: { label: normalized, reason: 'environment template (usually safe to share)' }, suggestion: null };
  }

  if (isSecretLikeFile(basename)) {
    return {
      review: { label: normalized, reason: 'environment-like file' },
      suggestion: basename.startsWith('.env') ? '.env*' : basename
    };
  }

  // By the file's own name only, and never for documentation whatever it is called.
  if (isDocumentationPath(normalized) === false && isDeploymentScript(basename)) {
    return { review: { label: normalized, reason: 'deployment script' }, suggestion: null };
  }

  return { suggestion: null };
}

/**
 * One walk, no scoring: the file list every report is built from.
 *
 * Level previews used to walk the tree once per strength, which made the panel
 * read the same directory five times. Collecting first lets `scanLevels` share
 * a single walk and still answer for every strength.
 *
 * @param {string} root Directory to scan.
 * @param {{ maxFiles?: number, maxBytes?: number }} [options]
 * @returns {{ entries: Array<{ relativePath: string, size: number, binary: boolean }>,
 *   totalFiles: number, totalBytes: number, largestBytes: number, binaryBytes: number,
 *   truncated: boolean, evidence: object }}
 */
function collectFiles(root, options = {}) {
  const maxFiles = Number.isFinite(options.maxFiles) ? options.maxFiles : Infinity;
  const maxBytes = Number.isFinite(options.maxBytes) ? options.maxBytes : Infinity;

  const entries = [];
  let totalFiles = 0;
  let totalBytes = 0;
  let largestBytes = 0;
  let binaryBytes = 0;
  let truncated = false;

  const walk = (dir) => {
    if (truncated) return;

    let children = [];
    try {
      children = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of children) {
      if (truncated) return;

      const absolutePath = path.join(dir, entry.name);
      const relativePath = (path.relative(root, absolutePath) || entry.name).split(path.sep).join('/');

      // Symlinks are neither followed nor scanned.
      if (entry.isDirectory()) {
        if (ignoredDirs.has(entry.name)) continue;
        walk(absolutePath);
        continue;
      }

      if (!entry.isFile()) continue;

      let stats;
      try {
        stats = fs.statSync(absolutePath);
      } catch {
        continue;
      }

      if (totalFiles + 1 > maxFiles || totalBytes + stats.size > maxBytes) {
        truncated = true;
        return;
      }

      totalFiles += 1;
      totalBytes += stats.size;
      if (stats.size > largestBytes) largestBytes = stats.size;
      const binary = isBinaryPath(relativePath);
      if (binary) binaryBytes += stats.size;

      entries.push({ relativePath, size: stats.size, binary });
    }
  };

  walk(root);

  return {
    entries, totalFiles, totalBytes, largestBytes, binaryBytes, truncated,
    evidence: collectEvidence(root, entries, { gitTimeoutMs: options.gitTimeoutMs })
  };
}

// Git is only asked for facts, once per scan. `core.fsmonitor` can point at a
// command in a repository's own config, so it is switched off before anything
// is read.
const GIT_GUARDS = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null'];
const GIT_TIMEOUT_MS = 30000;

function runGit(cwd, args, input, okStatuses, timeoutMs = GIT_TIMEOUT_MS) {
  let result;
  try {
    result = spawnSync('git', [...GIT_GUARDS, ...args], {
      cwd,
      input,
      // No `encoding`: with a string `input` only the default (Buffers) is valid.
      maxBuffer: 512 * 1024 * 1024,
      timeout: timeoutMs,
      stdio: ['pipe', 'pipe', 'ignore'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }
    });
  } catch {
    return null;
  }
  if (result.error !== undefined && result.error !== null) return null;
  if (!okStatuses.includes(result.status)) return null;
  return result.stdout;
}

/**
 * The work tree the scanned directory belongs to, or null when there is none.
 * The scanned directory itself and its ancestors are checked for `.git`.
 *
 * @param {string} root
 * @returns {string | null}
 */
function findWorkTreeRoot(root) {
  let dir = path.resolve(root);
  for (let depth = 0; depth < 64; depth += 1) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

/**
 * The evidence a walk collects, shared by every report built from it.
 *
 * When git is unavailable, fails or times out, `tracked` stays null and every
 * member of a build directory without artifact or marker evidence is
 * `unknown`: the same answer a tree without `.git` gets.
 *
 * A scan root inside a submodule (a worktree `.git` file, a linked worktree, a
 * symlink to either) is asked in its own repository.
 *
 * @param {string} root
 * @param {Array<{ relativePath: string, size: number, binary: boolean }>} entries
 * @param {{ gitTimeoutMs?: number }} [options] `gitTimeoutMs` overrides how long
 * one git call may take (default 30 s); the tests use it with a stub that hangs.
 * No file contents are read: the README promises that, so a "Code generated"
 * header is not looked for and generated source outside a `generated/`
 * directory is not recognised.
 *
 * @returns {{ prefix: string[] | null, tracked: Set<string> | null, ignored: Set<string>, generated: Set<string> }}
 */
function collectEvidence(root, entries, options = {}) {
  const timeoutMs = Number.isFinite(options.gitTimeoutMs) ? options.gitTimeoutMs : GIT_TIMEOUT_MS;
  let realRoot = root;
  try {
    realRoot = fs.realpathSync(root);
  } catch {
    realRoot = root;
  }
  const workTree = findWorkTreeRoot(realRoot);
  let prefix = null;
  let tracked = null;
  const ignored = new Set();

  if (workTree !== null) {
    prefix = path.relative(workTree, realRoot).split(path.sep).filter((item) => item !== '');
    const members = entries.filter((entry) => buildDirOf(entry.relativePath, prefix) !== null);
    if (members.length > 0) {
      const trackedPaths = new Set();
      if (askGit(realRoot, members.map((entry) => entry.relativePath), '', trackedPaths, ignored, timeoutMs)) {
        tracked = trackedPaths;
      }
    }
  }

  const generated = new Set();
  for (const entry of entries) {
    if (entry.relativePath.split('/').slice(0, -1).some((segment) => GENERATED_CODE_DIR_NAMES.has(segment))) {
      generated.add(entry.relativePath);
    }
  }

  return { prefix, tracked, ignored, generated };
}

/**
 * Ask one repository about paths below `cwd`: which are tracked, which are
 * ignored. Both answers are added relative to the scanned root (`base` is the
 * path from there to `cwd`).
 *
 * A path inside a submodule is not this repository's to answer: `git
 * check-ignore` refuses it and stops the whole batch with an error, so such
 * paths are passed to the submodule's own git instead. A submodule that was
 * never checked out has an empty directory and nothing to ask about.
 *
 * @param {string} cwd A directory of the repository to ask.
 * @param {string[]} paths Paths below `cwd`.
 * @param {string} base The same directory, as a path from the scanned root.
 * @param {Set<string>} tracked Filled with tracked paths.
 * @param {Set<string>} ignored Filled with ignored paths.
 * @param {number} timeoutMs
 * @returns {boolean} false when git did not answer at all.
 */
function askGit(cwd, paths, base, tracked, ignored, timeoutMs) {
  const listed = runGit(cwd, ['ls-files', '--stage', '-z'], undefined, [0], timeoutMs);
  if (listed === null) return false;
  const localTracked = new Set();
  const submodules = [];
  for (const record of listed.toString('utf8').split('\0')) {
    const tab = record.indexOf('\t');
    if (tab === -1) continue;
    const file = record.slice(tab + 1);
    // `160000 <commit> 0\t<name>` is a submodule, not a file.
    if (record.startsWith('160000 ')) submodules.push(file);
    else {
      localTracked.add(file);
      tracked.add(base + file);
    }
  }

  const own = [];
  const nested = new Map();
  for (const item of paths) {
    const owner = submodules.find((dir) => item.startsWith(`${dir}/`));
    if (owner === undefined) own.push(item);
    else if (nested.has(owner)) nested.get(owner).push(item.slice(owner.length + 1));
    else nested.set(owner, [item.slice(owner.length + 1)]);
  }

  for (let start = 0; start < own.length; start += 20000) {
    const chunk = own.slice(start, start + 20000);
    const answered = runGit(cwd, ['check-ignore', '-z', '--stdin'], `${chunk.join('\0')}\0`, [0, 1], timeoutMs);
    if (answered === null) continue;
    for (const item of answered.toString('utf8').split('\0')) {
      if (item !== '') ignored.add(base + item);
    }
  }

  for (const [dir, inner] of nested) {
    const innerRoot = path.join(cwd, dir);
    if (fs.existsSync(path.join(innerRoot, '.git'))) {
      askGit(innerRoot, inner, `${base}${dir}/`, tracked, ignored, timeoutMs);
    }
  }
  return true;
}

/**
 * The evidence for one path, as the scan would collect it. The Harness plugin
 * asks this for a file it is about to read, so the plugin and the CLI give the
 * same answer for the same repository; a plugin that runs where git is not
 * available gets the no-git answers.
 *
 * @param {string} root Directory the path is relative to.
 * @param {string} relativePath Path below it.
 * @param {number} [size] File size in bytes.
 * @returns {{ dir: object, git: string | null, generated: boolean, binary: boolean } | null}
 */
function evidenceForPath(root, relativePath, size = 0) {
  const entry = {
    relativePath: String(relativePath).split(path.sep).join('/'),
    size,
    binary: isBinaryPath(relativePath)
  };
  return evidenceFor(entry, collectEvidence(root, [entry]));
}

function evidenceFor(entry, evidence) {
  if (evidence === undefined || evidence === null) return null;
  const dir = buildDirOf(entry.relativePath, evidence.prefix);
  const generated = evidence.generated.has(entry.relativePath);
  if (dir === null && !generated) return null;
  const git = dir === null || evidence.tracked === null ? null
    : evidence.ignored.has(entry.relativePath) ? 'ignored'
      : evidence.tracked.has(entry.relativePath) ? 'tracked'
        : 'untracked';
  return { dir, git, generated, binary: entry.binary };
}

/**
 * Suggested `.aiignore` lines for generated output: the widest rule that
 * still matches only files the scan itself holds back as output.
 *
 * 0.8.0 suggested the bare directory name (`dist/`), which also matched every
 * hand-written `dist/` and `build/` directory and, once written, held back
 * source (defect 3). The bare name is now only used when every directory of
 * that name is pure output; otherwise the rule is the exact path.
 *
 * @param {Array<{ path: string, dir: string | null, output: boolean }>} members Files in a directory named build/dist/coverage.
 * @param {Iterable<string>} allPaths Every scanned path, for the bare-name check.
 * @returns {string[]}
 */
function planOutputDirRules(members, allPaths) {
  const flagged = new Set(members.filter((item) => item.output && item.dir !== null).map((item) => item.path));
  const total = new Map();
  const flaggedCount = new Map();
  for (const item of members) {
    if (item.dir === null) continue;
    total.set(item.dir, (total.get(item.dir) || 0) + 1);
    if (item.output) flaggedCount.set(item.dir, (flaggedCount.get(item.dir) || 0) + 1);
  }

  const candidates = [];
  const seen = new Set();
  const push = (rule) => {
    if (!seen.has(rule)) {
      seen.add(rule);
      candidates.push(rule);
    }
  };

  // Subtree purity, only for directories that hold output and something else.
  const subTotal = new Map();
  const subFlagged = new Map();
  const mixedDirs = new Set([...total.keys()].filter((dir) => flaggedCount.get(dir) !== total.get(dir)));
  for (const item of members) {
    if (item.dir === null || !mixedDirs.has(item.dir)) continue;
    for (let anc = parentOf(item.path); ; anc = parentOf(anc)) {
      subTotal.set(anc, (subTotal.get(anc) || 0) + 1);
      if (flagged.has(item.path)) subFlagged.set(anc, (subFlagged.get(anc) || 0) + 1);
      if (anc === item.dir || anc === '') break;
    }
  }

  for (const item of members) {
    if (!item.output || item.dir === null) continue;
    if (!mixedDirs.has(item.dir)) {
      push(`${item.dir}/`);
      continue;
    }
    let rule = item.path;
    for (let anc = parentOf(item.path); ; anc = parentOf(anc)) {
      if ((subFlagged.get(anc) || 0) === subTotal.get(anc)) {
        rule = `${anc}/`;
        break;
      }
      if (anc === item.dir || anc === '') break;
    }
    push(rule);
  }

  // Is the bare name safe? Only when no scanned path with a directory of that
  // name was left through.
  const unflaggedByName = new Map();
  for (const path of allPaths) {
    if (flagged.has(path)) continue;
    const parts = path.split('/');
    const names = new Set();
    for (let index = 0; index < parts.length - 1; index += 1) {
      if (GENERATED_DIR_REASONS.has(parts[index])) names.add(parts[index]);
    }
    for (const name of names) {
      unflaggedByName.set(name, (unflaggedByName.get(name) || 0) + 1);
    }
  }

  const rules = [];
  const bareUsed = new Set();
  for (const candidate of candidates) {
    let rule = null;
    if (candidate.endsWith('/') && unflaggedByName.get(nameOf(candidate)) === undefined) {
      if (!bareUsed.has(nameOf(candidate))) {
        bareUsed.add(nameOf(candidate));
        rule = `${nameOf(candidate)}/`;
      }
    } else {
      // A root-level `dist/` is spelled like the bare name but must not reach
      // `src/cmd/dist/`, so it is anchored to the scanned root.
      rule = candidate.endsWith('/') && !candidate.slice(0, -1).includes('/') ? `/${candidate}` : candidate;
    }
    // The last check, against every scanned path: a rule that would hold back
    // a file the scan itself lets through is not suggested.
    if (rule !== null && coversOnlyOutput(rule, allPaths, flagged)) rules.push(rule);
  }
  return rules;
}

const nameOf = (directoryRule) => baseNameOf(directoryRule.slice(0, -1));

/**
 * Suggested `.aiignore` lines for generated source: one rule per directory
 * called `generated` or `__generated__`, with its path.
 *
 * The name of the directory is the whole evidence, so everything below it is
 * held back by the scan and the rule covers exactly those files. 0.9.1
 * suggested the bare file name instead, which as an ignore pattern matches at
 * any depth and held back hand-written source: 1,037 `doc.go` in kubernetes,
 * 4,022 `page.tsx` in next.js, 498 `__init__.py` in pytorch (B-024). The
 * outermost such directory is used, so a nested one does not add a second
 * rule for files the first already covers. A pattern with a `/` in it is
 * matched against the whole path (see `matchesPattern`), and the root-level
 * directory gets the leading `/` that tells a bare name apart.
 *
 * @param {Array<{ entry: { relativePath: string }, verdict: string | null }>} classified
 * @returns {string[]}
 */
function planGeneratedDirRules(classified) {
  const rules = [];
  const seen = new Set();
  for (const { entry, verdict } of classified) {
    if (verdict !== 'generated') continue;
    const parts = String(entry.relativePath).split(path.sep).join('/').split('/');
    const index = parts.slice(0, -1).findIndex((segment) => GENERATED_CODE_DIR_NAMES.has(segment));
    // Every generated file sits under such a directory (collectEvidence); the
    // anchored path is what is left if that ever stops holding.
    const directory = parts.slice(0, index + 1).join('/');
    const rule = index === -1 ? `/${parts.join('/')}` : index === 0 ? `/${directory}/` : `${directory}/`;
    if (seen.has(rule)) continue;
    seen.add(rule);
    rules.push(rule);
  }
  return rules;
}

/**
 * Does a directory rule match no scanned path other than flagged output?
 * Only paths that lie in a directory of that name can match, so the others
 * are not tried.
 *
 * @param {string} rule A directory rule, bare (`dist/`) or with a path (`/dist/`, `a/dist/`).
 * @param {Iterable<string>} allPaths
 * @param {Set<string>} flagged Output paths.
 * @returns {boolean}
 */
function coversOnlyOutput(rule, allPaths, flagged) {
  const directory = rule.replace(/^\//, '').replace(/\/$/, '');
  const anchored = rule.startsWith('/');
  const inDirectory = (item) => item.startsWith(`${directory}/`)
    || (anchored ? false : item.includes(`/${directory}/`) || item.endsWith(`/${directory}`));
  for (const item of allPaths) {
    if (flagged.has(item) || !inDirectory(item)) continue;
    if (evaluateAiignore([rule], item).blocked === true) return false;
  }
  return true;
}

/**
 * Which category a blocked file belongs to.
 *
 * Noise has a category the strength filters on. A file held back only for its
 * size is `large`, a clean file blocked by a hand-written rule is `review` or
 * `other`; calling either "noise" would be a lie.
 *
 * A binary file is `binary` only where the strength lists that category (see
 * `binaryCategory` in blockInfoFor). At strength 3 it is not a category the
 * strength knows, so a binary file over the size limit is still `large` there.
 *
 * From strength 4 on the binary category comes before `review`: an
 * environment-like name is a hint about a file that reaches the model, and a
 * `.env.png` is held back there as a binary file whatever its name says. At
 * strength 3 the hint keeps the label, as before.
 */
function blockCategoryFor(classification, size, binaryCategory = false) {
  if (classification.noise !== undefined) return noiseCategory(classification.noise.reason);
  if (binaryCategory === true) return BINARY_CATEGORY;
  if (classification.review !== undefined) return 'review';
  return size > largeFileThresholdBytes ? 'large' : 'other';
}

function uniqueValues(values) {
  return [...new Set(values.filter((value) => value !== null && value !== undefined))];
}

/**
 * Explain why a path does not reach the model.
 *
 * Two ways out, in the same order the guard applies them: a rule the user
 * wrote, or the strength they chose. Returning the *reason* rather than a
 * boolean is the whole point — "blocked" without a rule and category leaves a
 * user unable to tell a hand-written rule from the strength they picked.
 *
 * @param {string} relativePath
 * @param {number} size
 * @param {object} classification Result of classifyPath.
 * @param {string[]} rules
 * @param {object | null} level
 * @param {boolean} [binary] Whether the walk found a binary extension (`binary`
 *   on an entry of collectFiles). It is read here and never folded into the
 *   classification: a binary file must not get a noise reason, or its bytes
 *   would be counted in the noise term as well as the binary one.
 * @returns {object}
 */
function blockInfoFor(relativePath, size, classification, rules, level, binary = false) {
  // `path.relative` answers with the host's separator; rules are written with
  // `/` and the report is read on every platform, so compare and report the
  // portable form. Without this, a rule typed on the web never matches a file
  // walked on Windows.
  const portable = relativePath.split(path.sep).join('/');
  const reason = classification.noise === undefined ? null : classification.noise.reason;
  const hasLevel = level !== null && level !== undefined;
  // Binary is a category from strength 4 on, decided by the extension alone.
  const binaryCategory = binary === true && hasLevel && levelBlocksCategory(level, BINARY_CATEGORY) === true;
  const category = blockCategoryFor(classification, size, binaryCategory);
  const levelNumber = level === null || level === undefined ? null : level.level;
  const levelLabel = level === null || level === undefined ? null : level.label;

  // The rules are ordered and a `!` line can release an earlier match, so the
  // decision is last-match-wins rather than "any rule matched". A match carries
  // the exact line that decided it; testing for a boolean here once blocked
  // every file as soon as the folder had any rule at all. `released` says the
  // last line was a `!` that undid an earlier block, so `--explain` can name it.
  const decision = rules.length > 0
    ? evaluateAiignore(rules, portable)
    : { blocked: false, rule: null, released: false };
  if (decision.blocked === true) {
    return {
      blocked: true,
      path: portable,
      source: 'rule',
      blockedBy: 'rule',
      rule: decision.rule,
      released: false,
      category,
      level: levelNumber,
      levelLabel
    };
  }

  if (hasLevel) {
    // The size limit applies to anything, exactly like the guard: a level that
    // says "nothing over 1 MB" has to mean it.
    if (size > level.maxBytes) {
      return {
        blocked: true,
        path: portable,
        source: 'level',
        blockedBy: 'level',
        levelReason: 'size',
        rule: null,
        released: false,
        category,
        level: levelNumber,
        levelLabel,
        limitBytes: level.maxBytes
      };
    }
    // The size limit comes first, as before: a binary file over the limit is
    // held back for its size (levelReason "size"), whatever its category.
    if (binaryCategory === true || (reason !== null && levelBlocksCategory(level, noiseCategory(reason)) === true)) {
      return {
        blocked: true,
        path: portable,
        source: 'level',
        blockedBy: 'level',
        levelReason: 'category',
        rule: null,
        released: false,
        category,
        level: levelNumber,
        levelLabel
      };
    }
  }

  return {
    blocked: false,
    source: null,
    blockedBy: null,
    levelReason: null,
    // A negation that matched nothing before it still leaves the path allowed,
    // but it did not decide anything, so only a real release names a rule.
    rule: decision.released === true ? decision.rule : null,
    released: decision.released === true,
    category,
    level: levelNumber,
    levelLabel
  };
}

// Categories that are not noise, so they have no row in CATEGORY_WEIGHTS.
const BLOCK_CATEGORY_LABELS = { [BINARY_CATEGORY]: 'binary files' };

/**
 * Name the decision behind a path, for `--explain`.
 *
 * `blockInfoFor` already applies rules, size cutoff and category cutoff in the
 * same order as the guard; this only turns its answer into a sentence a user
 * can act on ("which rule did it?") without re-implementing the order.
 *
 * A path kept by a `!` line is not blocked, but the negation is still the line
 * that decided it, so it gets a decision too — otherwise the output claimed no
 * rule matched when one clearly did.
 *
 * @param {object} block Result of blockInfoFor.
 * @returns {{ source: 'aiignore' | 'strength', rule: string, description: string } | null}
 */
function describeBlockDecision(block) {
  if (block.released === true) {
    return {
      source: 'aiignore',
      rule: block.rule,
      description: `.aiignore rule "${block.rule}" (re-included)`
    };
  }

  if (block.blocked !== true) return null;

  if (block.source === 'rule') {
    return {
      source: 'aiignore',
      rule: block.rule,
      description: `.aiignore rule "${block.rule}"`
    };
  }

  if (block.levelReason === 'size') {
    const limit = formatBytes(block.limitBytes);
    return {
      source: 'strength',
      rule: `max file size ${limit}`,
      description: `strength ${block.level} (${block.levelLabel}) skips files over ${limit}`
    };
  }

  const category = CATEGORY_WEIGHTS.find((item) => item.id === block.category);
  const label = category === undefined ? BLOCK_CATEGORY_LABELS[block.category] || block.category : category.label;
  return {
    source: 'strength',
    rule: `category ${block.category}`,
    description: `strength ${block.level} (${block.levelLabel}) skips ${label}`
  };
}

/**
 * Collapse per-file explanations into the path-labelled entries the report has
 * always exposed. `files` keeps every individual path, so a directory label no
 * longer hides which rule matched which file inside it.
 */
function summarizeBlockGroup(group) {
  const files = group.files;
  const rules = uniqueValues(files.map((file) => file.rule));
  const categories = uniqueValues(files.map((file) => file.category));
  const levels = uniqueValues(files.map((file) => file.level));
  const levelLabels = uniqueValues(files.map((file) => file.levelLabel));
  const sources = uniqueValues(files.map((file) => file.source));
  const sameRule = rules.length === 1 && files.every((file) => file.rule === rules[0]);

  return {
    path: group.path,
    bytes: group.bytes,
    reason: group.reason,
    rule: sameRule ? rules[0] : null,
    rules,
    category: categories.length === 1 ? categories[0] : 'mixed',
    categories,
    level: levels.length === 1 ? levels[0] : null,
    levelLabel: levelLabels.length === 1 ? levelLabels[0] : null,
    blockedBy: sources.length === 1 ? sources[0] : 'mixed',
    source: sources.length === 1 ? sources[0] : 'mixed',
    files
  };
}

function emptyScope() {
  return { files: 0, bytes: 0, largestBytes: 0, binaryBytes: 0, noiseBytes: 0, noiseByCategory: new Map() };
}

function addNoise(scope, classification, size) {
  scope.noiseBytes += size;
  const id = noiseCategory(classification.noise.reason);
  scope.noiseByCategory.set(id, (scope.noiseByCategory.get(id) || 0) + size);
}

function allowIn(scope, entry, classification) {
  scope.files += 1;
  scope.bytes += entry.size;
  if (entry.size > scope.largestBytes) scope.largestBytes = entry.size;
  if (entry.binary === true) scope.binaryBytes += entry.size;
  if (classification.noise !== undefined) addNoise(scope, classification, entry.size);
}

function scoreScope(scope, actionableRules) {
  return contextScore({
    files: scope.files,
    bytes: scope.bytes,
    largestBytes: scope.largestBytes,
    binaryBytes: scope.binaryBytes,
    noise: [...scope.noiseByCategory].map(([id, bytes]) => ({ reason: id, bytes })),
    actionableRules
  });
}

// The suggested rules that count toward the actionable term: each would remove
// raw noise bytes the default strength does not already block, and at least
// 64 KB or 1 % of the scanned bytes.
function actionableRuleSet(classified, suggestedRules, totalBytes) {
  const defaultLevel = levelFor(DEFAULT_LEVEL);
  const formula = getScoring();
  const counted = [];
  for (const rule of suggestedRules) {
    let removed = 0;
    for (const { entry, classification } of classified) {
      if (classification.noise === undefined) continue;
      if (blockInfoFor(entry.relativePath, entry.size, classification, [], defaultLevel, entry.binary).blocked === true) continue;
      if (evaluateAiignore([rule], entry.relativePath).blocked === true) removed += entry.size;
    }
    if (removed >= formula.actionableMinBytes || (totalBytes > 0 && removed / totalBytes >= formula.actionableMinShare)) {
      counted.push(rule);
    }
  }
  return counted;
}

// What each suggested rule does at this strength. That a rule matches a file
// says nothing on its own: a lockfile matches its rule at Balanced and is held
// back by the strength with or without it, while a key file matches its rule
// and still reaches the model. So for every rule the matched files are split
// into the ones blocked today (`blockedFiles`, of which `blockedByStrength` are
// held back even with no rules at all) and the ones writing the rule would
// hold back (`newlyBlockedFiles`). `newlyBlockedFiles` at the top is one count
// per file, since two rules can match the same file (`dist/` and `app.min.js`).
function suggestionEffectsFor(classified, suggestedRules, rules, level) {
  const effects = suggestedRules.map((rule) => ({
    rule,
    matchedFiles: 0,
    blockedFiles: 0,
    blockedByStrength: 0,
    newlyBlockedFiles: 0,
    newlyBlockedBytes: 0
  }));
  const newlyBlockedPaths = new Set();

  for (const { entry, classification } of classified) {
    const portable = entry.relativePath.split(path.sep).join('/');
    let newlyBlockedHere = false;
    effects.forEach((effect) => {
      if (evaluateAiignore([effect.rule], portable).blocked !== true) return;
      effect.matchedFiles += 1;
      if (blockInfoFor(entry.relativePath, entry.size, classification, rules, level, entry.binary).blocked === true) {
        effect.blockedFiles += 1;
        if (blockInfoFor(entry.relativePath, entry.size, classification, [], level, entry.binary).blocked === true) {
          effect.blockedByStrength += 1;
        }
        return;
      }
      effect.newlyBlockedFiles += 1;
      effect.newlyBlockedBytes += entry.size;
      newlyBlockedHere = true;
    });
    if (newlyBlockedHere) newlyBlockedPaths.add(portable);
  }

  return { rules: effects, newlyBlockedFiles: newlyBlockedPaths.size };
}

const BINARY_RULE_LIMIT = 3;

/**
 * `.aiignore` rules for the binary payloads that reach the model today.
 *
 * The binary term is a share of bytes and no noise rule ever matched a binary
 * file, so a repository of images lost the full 20 points and was told "No
 * suggestions yet" (2026-12-21 first-run study). A rule cannot raise AI
 * Context Health, which describes the repository's own files; it can keep the
 * bytes from the model, which is what "What reaches the model" measures.
 *
 * One rule per extension, `*.png`: every file with that extension is binary by
 * the same table the term is computed with. The term is a share of the bytes
 * that reach the model, so that is what the floor is taken on:
 *
 * - with the reaching binary bytes under the floor share (1 %), the term is
 *   already 0 for what reaches the model and no rule can move it;
 * - an extension gets a rule when holding back its bytes takes the share to
 *   the floor, which is exactly when its rule moves "What reaches the model"
 *   on its own (a 2 MB lockfile the strength holds back does not count
 *   against a 4 KB image);
 * - when no extension does that alone but the extensions together are over
 *   the floor, they are suggested together, and only all of them move it.
 *
 * A wildcard is suggested only when every scanned path it matches is a binary
 * file; otherwise the binary files of that extension are named by path (see
 * `rulesForExtension`).
 *
 * At most three rules, largest first. A file the strength or a rule already
 * holds back is not counted: no rule would change anything for it.
 *
 * @param {Array<{ relativePath: string, size: number }>} entries Binary files that reach the model today.
 * @param {number} reachingBytes Bytes that reach the model today.
 * @param {Array<{ relativePath: string, size: number, binary: boolean }>} [allEntries] Every scanned path.
 * @returns {string[]}
 */
function binaryPayloadRules(entries, reachingBytes, allEntries) {
  const byExtension = new Map();
  for (const entry of entries) {
    const extension = binaryExtensionAsSpelled(entry.relativePath);
    if (extension === null) continue;
    byExtension.set(extension, (byExtension.get(extension) || 0) + entry.size);
  }
  if (byExtension.size === 0 || reachingBytes <= 0) return [];
  const floor = getScoring().binaryFloorShare;
  const reachingBinaryBytes = [...byExtension.values()].reduce((sum, bytes) => sum + bytes, 0);
  if (reachingBinaryBytes / reachingBytes <= floor) return [];

  const ordered = [...byExtension.entries()].sort((a, b) => b[1] - a[1]);
  const alone = ordered.filter(([, bytes]) => (reachingBinaryBytes - bytes) / (reachingBytes - bytes) <= floor);
  const rules = [];
  for (const [extension] of alone.length > 0 ? alone : ordered) {
    if (rules.length >= BINARY_RULE_LIMIT) break;
    rules.push(...rulesForExtension(extension, entries.filter((entry) => binaryExtensionAsSpelled(entry.relativePath) === extension), allEntries, BINARY_RULE_LIMIT - rules.length));
  }
  return rules;
}

// `*.png` matches a file called `logo.png`, and everything under a directory
// called `source.png` as well: an unanchored pattern is tried against every
// path segment. Hand-written source kept under such a directory would be held
// back with the images, and no suggested rule may cover a file the scan lets
// through. So the wildcard is matched against every scanned path with the
// ignore matcher first; where it would cover a file that is not binary, the
// binary files of that extension are named by path instead, largest first,
// within the room left under the limit.
function rulesForExtension(extension, files, allEntries, limit) {
  const wildcard = `*.${extension}`;
  const portable = (entry) => entry.relativePath.split(path.sep).join("/");
  const coversText = allEntries !== undefined && allEntries !== null
    && allEntries.some((entry) => entry.binary !== true && evaluateAiignore([wildcard], portable(entry)).blocked === true);
  if (!coversText) return [wildcard];
  return files
    .sort((a, b) => b.size - a.size)
    .slice(0, limit)
    .map((entry) => `/${portable(entry)}`);
}

/**
 * Turn one collected walk into one report for one strength.
 */
function buildReportFrom(root, collected, options = {}, forcedAllowedPaths = null, forcedBlockedPaths = null) {
  // parseRules hands back a Set; a hand-written list may be an array. Both mean
  // the same thing here, and silently dropping a Set is what once made rules
  // look inert in the score while the guard still obeyed them.
  const rules = options.rules === undefined || options.rules === null ? [] : Array.from(options.rules);
  // What the folder already says. `--write` filters these out (planAiignore),
  // but the report used to list them anyway: a folder with `dist/` in
  // .aiignore was told to add `dist/`. Two answers to one question make a
  // first run look broken, so the report now filters the same way.
  const knownRules = new Set(rules.map((rule) => String(rule).trim()));
  const level = options.level === undefined || options.level === null ? null : levelFor(options.level);
  const evidence = collected.evidence === undefined ? null : collected.evidence;
  // `--explain` asks "what would the score be if this one path were allowed?".
  // Forcing one path through every pass keeps that counterfactual consistent
  // with the real report instead of rebuilding the arithmetic in the CLI.
  const forceAllowed = (entry) =>
    forcedAllowedPaths !== null && forcedAllowedPaths.has(entry.relativePath);
  // `--explain` on a binary file asks "what would holding it back change?".
  const forceBlocked = (entry) =>
    forcedBlockedPaths !== null && forcedBlockedPaths.has(entry.relativePath);

  const noise = new Map();
  const review = new Map();
  const suggestions = new Set();
  const blockedDetails = [];
  const blockedGroups = new Map();
  const allowed = emptyScope();
  // The same walk without the rules: what the strength alone would let through.
  // Comparing the two answers the only question a suggestion has to answer —
  // does writing this rule change anything?
  const allowedWithoutRules = emptyScope();
  const outputMembers = [];
  const reachingBinary = [];
  const largeFiles = { files: 0, bytes: 0 };
  const unknownOutput = { files: 0, bytes: 0 };
  // Text-format images over the limit that reach the model at this strength
  // and under these rules. One the strength or a rule already holds back is
  // listed there instead, and is not counted twice.
  const textImagePayloads = [];

  // The classification depends on neither the rules nor the strength: do it once.
  const classified = collected.entries.map((entry) => {
    const itemEvidence = evidenceFor(entry, evidence);
    const dir = itemEvidence === null ? null : itemEvidence.dir;
    return {
      entry,
      classification: classifyPath(entry.relativePath, entry.size, itemEvidence),
      verdict: outputVerdict(baseNameOf(entry.relativePath), dir, itemEvidence),
      dir: dir === null || dir.aboveRoot ? null : dir.path
    };
  });

  for (const { entry, classification, verdict, dir } of classified) {
    const reason = classification.noise === undefined ? null : classification.noise.reason;
    // Every member of such a directory counts for the suggested rules, the
    // hand-written source among them: a rule must not cover what the scan lets
    // through (defect 3).
    if (verdict !== null || dir !== null) outputMembers.push({ path: entry.relativePath, dir, output: verdict === 'output' });
    const block = blockInfoFor(entry.relativePath, entry.size, classification, rules, level, entry.binary);
    const blocked = forceAllowed(entry) ? false : forceBlocked(entry) || block.blocked === true;

    if (blocked) {
      // One entry per file, with the exact rule that matched and the category
      // and strength in force. A bare count could never answer "why this one?".
      const detail = {
        path: block.path,
        bytes: entry.size,
        reason,
        category: block.category,
        rule: block.rule,
        matchedRule: block.rule,
        blockedBy: block.blockedBy,
        source: block.source,
        level: block.level,
        levelLabel: block.levelLabel
      };
      if (block.levelReason !== null) detail.levelReason = block.levelReason;
      if (block.limitBytes !== undefined) detail.limitBytes = block.limitBytes;
      blockedDetails.push(detail);

      // Keep the old path-labelled view (directories stay `dist/`) while
      // carrying every file that contributed to it.
      const label = classification.noise === undefined ? block.path : classification.noise.label;
      const group = blockedGroups.get(label) || { path: label, bytes: 0, reason, files: [] };
      group.bytes += entry.size;
      group.files.push(detail);
      blockedGroups.set(label, group);
    } else {
      allowIn(allowed, entry, classification);
      if (entry.binary === true) reachingBinary.push(entry);
    }
    // Listed whatever the strength does with them.
    if (entry.size > largeFileThresholdBytes && classification.noise === undefined) {
      largeFiles.files += 1;
      largeFiles.bytes += entry.size;
    }
    if (block.blocked !== true && entry.binary !== true && isTextImagePayload(entry.relativePath, entry.size)) {
      textImagePayloads.push({ path: entry.relativePath, bytes: entry.size });
    }

    const blockWithoutRules = blockInfoFor(entry.relativePath, entry.size, classification, [], level, entry.binary);
    if (forceAllowed(entry) || blockWithoutRules.blocked !== true) {
      allowIn(allowedWithoutRules, entry, classification);
    }

    if (classification.noise !== undefined) {
      const label = classification.noise.label;
      const item = noise.get(label) || { size: 0, reason: classification.noise.reason, blocked: true };
      item.size += entry.size;
      // A label is only "already handled" when every byte under it is.
      item.blocked = item.blocked === true && blocked === true;
      noise.set(label, item);
    }
    if (classification.review !== undefined) {
      if (!review.has(classification.review.label)) {
        review.set(classification.review.label, classification.review.reason);
      }
    }
    if (verdict === 'unknown') {
      unknownOutput.files += 1;
      unknownOutput.bytes += entry.size;
    }
    // Output directories and generated files get their rules from
    // planOutputDirRules and planGeneratedDirRules below; everything else
    // suggests what classifyPath found.
    if (verdict !== 'output' && verdict !== 'generated' && classification.suggestion) {
      suggestions.add(classification.suggestion);
    }
  }

  const scopeWith = (activeRules, atLevel) => {
    const scope = emptyScope();
    for (const { entry, classification } of classified) {
      const block = blockInfoFor(entry.relativePath, entry.size, classification, activeRules, atLevel, entry.binary);
      if (forceAllowed(entry) || block.blocked !== true) allowIn(scope, entry, classification);
    }
    return scope;
  };

  for (const rule of planOutputDirRules(outputMembers, collected.entries.map((entry) => entry.relativePath))) {
    suggestions.add(rule);
  }
  for (const rule of planGeneratedDirRules(classified)) suggestions.add(rule);
  for (const rule of binaryPayloadRules(reachingBinary, allowed.bytes, collected.entries)) suggestions.add(rule);
  const suggestedRules = [...suggestions];
  const hasSuggestions = suggestedRules.length > 0;
  const allowedWithSuggestions = hasSuggestions ? scopeWith(suggestedRules, level) : null;

  const { totalFiles, totalBytes, largestBytes, binaryBytes, truncated } = collected;

  const noiseEntries = [...noise.entries()].map(([label, item]) => ({
    path: label,
    reason: item.reason,
    bytes: item.size,
    blocked: item.blocked === true
  }));
  const noiseBytes = noiseEntries.reduce((sum, item) => sum + item.bytes, 0);
  const noisePercent = totalBytes === 0 ? 0 : Math.round((noiseBytes / totalBytes) * 100);
  const usefulPercent = Math.max(0, 100 - noisePercent);

  const scanned = emptyScope();
  scanned.files = totalFiles;
  scanned.bytes = totalBytes;
  scanned.largestBytes = largestBytes;
  scanned.binaryBytes = binaryBytes;
  for (const item of noiseEntries) addNoise(scanned, { noise: { reason: item.reason } }, item.bytes);

  // With today's categories the default strength blocks all noise, so the
  // actionable term is 0 until a rule finds noise the strength misses.
  const actionableRules = hasSuggestions ? actionableRuleSet(classified, suggestedRules, totalBytes) : [];
  const scored = scoreScope(scanned, actionableRules);
  const effective = scoreScope(allowed, []);

  const effectiveWithSuggestions = allowedWithSuggestions === null ? effective : scoreScope(allowedWithSuggestions, []);
  const effectiveWithoutRules = scoreScope(allowedWithoutRules, []);

  const topNoise = [...noise.entries()].sort((a, b) => b[1].size - a[1].size).slice(0, 5);
  // Rules the folder already has are not suggested twice.
  const suggestedAiignore = suggestedRules.filter((rule) => !knownRules.has(String(rule).trim()));

  const nothing = totalFiles === 0;
  const healthScore = nothing ? null : scored.score;
  const effectiveScore = nothing ? null : effective.score;

  const report = {
    repo: path.basename(root),
    scannedFiles: totalFiles,
    scannedBytes: totalBytes,
    healthScore,
    status: nothing ? 'Nothing to scan' : statusFor(scored.breakdown, { files: totalFiles, bytes: totalBytes }),
    noisePercent,
    usefulPercent,
    topNoise: topNoise.map(([label, item]) => ({
      path: label,
      bytes: item.size,
      reason: item.reason
    })),
    scoreBreakdown: scored.breakdown,
    scoreLost: nothing ? 0 : scored.lost,
    effectiveScore,
    // What the strength alone would let through, and whether the rules in force
    // changed it. A suggestion that moves neither is noise in the output.
    effectiveScoreWithoutRules: nothing ? null : effectiveWithoutRules.score,
    rulesChangeTheScore: nothing ? false : effective.score !== effectiveWithoutRules.score,
    // Would writing the suggested rules move the number at this strength, and by how much?
    suggestedRulesChangeTheScore: nothing ? false : effectiveWithSuggestions.score !== effective.score,
    suggestedRulesPoints: nothing ? 0 : effectiveWithSuggestions.score - effective.score,
    actionableRules,
    effectiveBreakdown: effective.breakdown,
    effectiveLost: effective.lost,
    // Bytes the policy keeps out of the model's view. Everything, not just the
    // noise entries: a 300 KB file refused for its size is still bytes blocked,
    // and counting only noise made this disagree with blockedFiles.
    blockedBytes: totalBytes - allowed.bytes,
    blockedFiles: totalFiles - allowed.files,
    allowedBytes: allowed.bytes,
    allowedFiles: allowed.files,
    largestBytes,
    binaryBytes,
    // Reported, never scored (0.9.0): size, the files over the size limit, and
    // the build-directory members with no evidence either way.
    size: scored.size,
    largeFiles,
    unknownOutput,
    // Reported, never scored (0.9.3): the text-format images over `overBytes`
    // that reach the model, largest first. `files` and `bytes` are the count
    // and the total, as for `largeFiles`; `list` names every file.
    textImagePayloads: {
      overBytes: textImagePayloadThresholdBytes,
      files: textImagePayloads.length,
      bytes: textImagePayloads.reduce((sum, item) => sum + item.bytes, 0),
      list: [...textImagePayloads].sort((a, b) => b.bytes - a.bytes || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    },
    gitMetadata: evidence !== null && evidence.tracked !== null,
    // The path-labelled view, enriched: at most one entry per noise label or
    // blocked file, so existing consumers keep working and every entry now
    // explains its rule, category and strength.
    blocked: [...blockedGroups.values()]
      .sort((a, b) => b.bytes - a.bytes)
      .map(summarizeBlockGroup),
    // Every blocked file, one entry each, including files no noise rule would
    // have flagged but a hand-written .aiignore rule still keeps from the model.
    blockedDetails,
    blockedReasons: blockedDetails,
    review: [...review.entries()].map(([label, reason]) => ({ path: label, reason })),
    suggestedAiignore,
    // One entry per suggested rule, in the same order: which files it would
    // hold back and which the strength already holds back.
    suggestionEffects: suggestionEffectsFor(classified, suggestedAiignore, rules, level),
    tokenEstimate: {
      noise: estimateTokens(noiseBytes),
      useful: estimateTokens(Math.max(0, totalBytes - noiseBytes))
    }
  };

  if (truncated) {
    report.truncated = true;
  }

  return report;
}

function scanRepository(root, options = {}) {
  const collected = collectFiles(root, options);
  return buildReportFrom(root, collected, options);
}

/**
 * The same report for several strengths, from **one** directory walk.
 *
 * The panel shows what each strength would let through, and walking the tree
 * once per strength meant reading every file five times for one screen.
 *
 * @param {string} root Directory to scan.
 * @param {{ maxFiles?: number, maxBytes?: number, rules?: string[], levels: number[] }} options
 * @returns {Array<{ level: number, report: object }>}
 */
function scanLevels(root, options = {}) {
  const levels = Array.isArray(options.levels) ? options.levels : [];
  const collected = collectFiles(root, options);
  return levels.map((level) => ({
    level,
    report: buildReportFrom(root, collected, { ...options, level })
  }));
}

function buildReport(root, options = {}) {
  return scanRepository(root, options);
}

/**
 * Turn a user-supplied `--explain` path into the portable, root-relative form
 * the scan stores, or '' when it points outside the scanned root.
 */
function normalizeExplainPath(root, targetPath) {
  const raw = String(targetPath === undefined || targetPath === null ? '' : targetPath).trim();
  if (raw === '') return '';

  let candidate = raw;
  if (path.isAbsolute(candidate)) {
    candidate = path.relative(root, candidate);
    if (
      candidate === '' ||
      candidate === '..' ||
      candidate.startsWith(`..${path.sep}`) ||
      path.isAbsolute(candidate)
    ) {
      return '';
    }
  }

  return candidate
    .split(path.sep).join('/')
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/\/+/g, '/')
    .replace(/\/+$/, '');
}

/**
 * Explain why one path would or would not reach the model.
 *
 * The scan already knows the rules, the strength and the per-file category; this
 * returns the same decision as one structured object so the CLI can name the
 * rule instead of printing a bare "blocked" count.
 *
 * @param {string} root Directory that was scanned.
 * @param {string} targetPath Path to explain, relative to `root` (absolute paths
 *   inside `root` also work).
 * @param {{ maxFiles?: number, maxBytes?: number, rules?: string[], level?: number }} [options]
 * @returns {object} `found: false` when the path was not part of the scan.
 */
function explainPath(root, targetPath, options = {}) {
  return explainPathDetail(root, targetPath, options).explanation;
}

/**
 * `explainPath`, plus the byte side of the same question for the text
 * renderer: how many bytes reach the model today, and how many would with this
 * one file allowed or held back. The score can stay put while the bytes move
 * (a blocked 2 MB font in a repository whose "what reaches the model" score is
 * already at its floor), so `--explain` prints both. The figures come from the
 * same reports the scores do, and they are not added to the explanation: the
 * `--explain --json` document and the `explain_path` tool result are a frozen
 * contract, so only the CLI's text reads them.
 *
 * @returns {{ explanation: object, reachesModel: null | { today: number, ifAllowed: number, ifHeldBack: number } }}
 *   `reachesModel` is null when the path was not part of the scan.
 */
function explainPathDetail(root, targetPath, options = {}) {
  const collected = collectFiles(root, options);
  const rules = options.rules === undefined || options.rules === null ? [] : Array.from(options.rules);
  const level = options.level === undefined || options.level === null ? null : levelFor(options.level);
  const normalized = normalizeExplainPath(root, targetPath);

  const entry = normalized === ''
    ? undefined
    : collected.entries.find((item) => item.relativePath === normalized);

  if (entry === undefined) {
    const explanation = {
      found: false,
      path: normalized === '' ? String(targetPath === undefined || targetPath === null ? '' : targetPath) : normalized,
      root,
      scannedFiles: collected.totalFiles,
      truncated: collected.truncated
    };
    return { explanation, reachesModel: null };
  }

  const itemEvidence = evidenceFor(entry, collected.evidence);
  const classification = classifyPath(entry.relativePath, entry.size, itemEvidence);
  const block = blockInfoFor(entry.relativePath, entry.size, classification, rules, level, entry.binary === true);
  const blocked = block.blocked === true;
  // From strength 4 on a binary file is held back as a category, and says so
  // the way a lockfile does. At strength 3 it is no category the strength
  // knows, so it stays null and `binary` below says what it is.
  const binaryCategory = classification.noise === undefined && block.category === BINARY_CATEGORY;
  // A binary file is neither noise nor an ordinary source file: it costs
  // points as a share of bytes, and saying "ordinary source file" hid that.
  // Where the strength holds it back as a binary file, its name does not come
  // first: a `.env.png` is binary there, the way `blockedDetails` reports it.
  // At strength 3 the review hint still wins.
  const binary = entry.binary === true && classification.noise === undefined && (binaryCategory || classification.review === undefined);
  // The review hint describes a file that is nothing else.
  const reviewed = classification.review !== undefined && binary !== true;
  const category = classification.noise !== undefined ? noiseCategory(classification.noise.reason) : binaryCategory ? BINARY_CATEGORY : null;
  // A large text-format image (0.9.3) is in no term: text, so not binary; an
  // image, so not ordinary source either. Noise and review say what they are
  // first: a generated export under `generated/` is generated output. The
  // field is set exactly when `kind` is `text-image`.
  const textImageExtension = classification.noise === undefined && classification.review === undefined && binary !== true && isTextImagePayload(entry.relativePath, entry.size)
    ? textImageExtensionOf(entry.relativePath)
    : null;
  const heldBackFrom = textImageExtension === null ? null : sizeHeldBackFromLevel(entry.size);
  const reason = classification.noise !== undefined ? classification.noise.reason
    : reviewed ? classification.review.reason
      : binary ? (block.blockedBy === 'level' && binaryCategory
        ? 'binary file by extension: held back by the strength, so it does not reach the model'
        : 'binary payload by extension: counted in the binary payloads term, not as context noise')
        : textImageExtension !== null
          ? `large text-format image payload (over ${formatLimit(textImagePayloadThresholdBytes)}): ${blocked ? 'held back, so it does not reach the model' : 'it reaches the model'} · not scored`
          : entry.size > largeFileThresholdBytes ? 'large file (not noise: held back by the size limit only)' : null;
  const decision = describeBlockDecision(block);
  const released = block.released === true;
  const report = buildReportFrom(root, collected, options);
  const ifAllowed = decision === null ? report : buildReportFrom(root, collected, options, new Set([entry.relativePath]));
  const effectiveIfAllowed = ifAllowed.effectiveScore;
  // What a `.aiignore` rule that held this one file back would change.
  const ifHeldBack = blocked || binary !== true ? report : buildReportFrom(root, collected, options, null, new Set([entry.relativePath]));
  const effectiveIfHeldBack = ifHeldBack.effectiveScore;

  const explanation = {
    found: true,
    path: entry.relativePath,
    absolutePath: path.join(root, entry.relativePath),
    size: entry.size,
    truncated: collected.truncated,
    verdict: blocked ? 'blocked' : 'not blocked',
    // The text renderer prints the `Rule:` line from `blocked` truthiness, but
    // the JSON contract and the type declaration define it as the verdict. A
    // released path has to name its `!` rule in text while staying `false` in
    // JSON, so hand the text renderer a falsy-serialising Boolean object rather
    // than redefining the field.
    blocked: released ? new Boolean(false) : blocked,
    category,
    reason,
    kind: classification.noise !== undefined ? 'noise' : reviewed ? 'review' : binary ? 'binary' : textImageExtension !== null ? 'text-image' : 'ordinary',
    binary,
    // Since 0.9.3: set when `kind` is `text-image`, null for every other
    // file. `heldBackFromLevel` is the lowest strength whose size limit holds
    // the file back, null when none does.
    textImage: textImageExtension === null ? null : {
      extension: textImageExtension,
      overBytes: textImagePayloadThresholdBytes,
      heldBackFromLevel: heldBackFrom === null ? null : heldBackFrom.level,
      heldBackFromLabel: heldBackFrom === null ? null : heldBackFrom.label
    },
    rule: decision,
    scoreImpact: {
      healthScore: report.healthScore,
      effectiveScore: report.effectiveScore,
      effectiveScoreIfAllowed: effectiveIfAllowed,
      points: Math.round((report.effectiveScore - effectiveIfAllowed) * 10) / 10,
      // Since 0.9.1: for a binary file that reaches the model, what holding
      // it back with a rule would change. Health never moves: no rule can
      // raise it.
      effectiveScoreIfHeldBack: effectiveIfHeldBack,
      heldBackPoints: Math.round((effectiveIfHeldBack - report.effectiveScore) * 10) / 10
    },
    tokenEstimate: estimateTokens(entry.size)
  };

  return {
    explanation,
    reachesModel: { today: report.allowedBytes, ifAllowed: ifAllowed.allowedBytes, ifHeldBack: ifHeldBack.allowedBytes }
  };
}

// The range `estimateTokens` converts with, for anything that prints the
// estimate next to its basis.
const BYTES_PER_TOKEN = { min: bytesPerTokenMin, max: bytesPerTokenMax };

module.exports = {
  scanRepository,
  buildReport,
  // Not in the public entry: the CLI builds the report from its own walk.
  buildReportFrom,
  scanLevels,
  collectFiles,
  classifyPath,
  evidenceForPath,
  explainPath,
  // Not in the public entry: the CLI's text renderer prints the byte side.
  explainPathDetail,
  BYTES_PER_TOKEN,
  estimateTokens,
  // Not in the public entry: the CLI prints the limit of the report line.
  formatLimit
};
