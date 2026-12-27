'use strict';

// Pure helpers for the context-noise report. No I/O and no module-level state,
// so they can be unit tested directly.
//
// Every label needs evidence: a path pattern plus the file's own name or what
// git says about it. A bare directory name or a substring somewhere in the path
// is not evidence — that was defects 2, 4, 6 and 7 of the 2026-12-21 study.

// Files that are written by hand. A file with one of these is never
// "environment-like", never a "deployment script" because of where it sits,
// and never generated output because of the directory it is in. `.js`, `.mjs`
// and `.cjs` are left out on purpose: build tools emit them as often as people
// write them.
const SOURCE_EXTENSIONS = new Set([
  'go', 'java', 'kt', 'kts', 'scala', 'groovy', 'clj', 'cs', 'swift', 'dart', 'rs',
  'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh', 'm', 'mm', 'py', 'rb', 'php',
  'ts', 'tsx', 'jsx', 'mts', 'cts', 'vue', 'svelte',
  'ex', 'exs', 'erl', 'hs', 'lua', 'pl', 'r', 'jl'
]);

// Hand-written code for the two name heuristics ("environment-like",
// "deployment script"): the list above, plus languages build tools do not
// emit and a credential is not stored in. `src/secrets.js` is a module, not a
// secret (defect 4). Not used for build output, where a `.js` under `dist/`
// is output as soon as git says it is ignored.
const HAND_WRITTEN_EXTENSIONS = new Set([
  ...SOURCE_EXTENSIONS,
  'js', 'mjs', 'cjs', 'coffee', 'cljs', 'cljc', 'fs', 'fsx', 'vb',
  'ml', 'mli', 'elm', 'purs', 'rkt', 'zig', 'nim', 'proto', 'thrift', 'graphql', 'gql',
  'f90', 'for', 'pas', 'pp', 'adb', 'cob', 'asm', 'vhdl', 'sv'
]);

// Documentation: never "environment-like" or a "deployment script".
const DOCUMENTATION_EXTENSIONS = new Set([
  'md', 'markdown', 'mdx', 'rst', 'txt', 'adoc', 'asciidoc', 'org', 'pod', 'rdoc', 'texi'
]);

// The one list of lockfile names. Everything that treats a file as a lockfile
// reads it from here.
const LOCKFILES = new Set([
  // JavaScript
  'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb',
  // Rust, Go
  'Cargo.lock', 'go.sum',
  // Ruby, Python
  'Gemfile.lock', 'Pipfile.lock', 'poetry.lock', 'uv.lock', 'pdm.lock',
  // PHP, Elixir, Swift, CocoaPods, Dart, .NET, Gradle, Deno, Nix, Crystal
  'composer.lock', 'mix.lock', 'Package.resolved', 'Podfile.lock', 'pubspec.lock',
  'packages.lock.json', 'gradle.lockfile', 'deno.lock', 'flake.lock', 'shard.lock'
]);

// Matches names like `.env`, `.env.production`, `secrets.env`, `credentials.json`.
const secretLikePattern = /(^\.env(\..+)?$)|(\.env$)|(^credentials(\..+)?$)|(^secrets?(\..+)?$)|(\.pem$)|(\.key$)/i;
const templateSuffix = /\.(example|sample|template|dist)$/i;
// Languages an interpreter runs straight from the file. A deployment name with
// one of these is a deployment script: `deploy.sh`, `scripts/deploy.py`.
const SCRIPT_EXTENSIONS = new Set([
  // Shells
  'sh', 'bash', 'zsh', 'ksh', 'csh', 'tcsh', 'fish',
  // Windows
  'ps1', 'bat', 'cmd',
  // Interpreted languages
  'py', 'rb', 'pl', 'raku', 'p6', 'pl6', 'lua', 'tcl', 'awk'
]);

// Every extension that means hand-written code or prose except the script
// languages above: never a deployment script (`src/deployment.go`,
// `lib/deployer.ts`).
const NOT_DEPLOYMENT_EXTENSIONS = new Set([
  ...[...HAND_WRITTEN_EXTENSIONS].filter((extension) => !SCRIPT_EXTENSIONS.has(extension)),
  ...DOCUMENTATION_EXTENSIONS
]);

// A file under one of these directories is documentation whatever it is
// called (`docs/deploy.sh`). Case-insensitive, whole directory segments.
const DOCUMENTATION_DIRECTORIES = new Set(['docs', 'doc', 'documentation']);

const DEPLOYMENT_CONFIG_EXTENSIONS = new Set([
  'yaml', 'yml', 'json', 'toml', 'ini', 'cfg', 'conf', 'xml', 'properties', 'mk'
]);

function extensionOf(basename) {
  const name = String(basename).toLowerCase();
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot + 1);
}

/**
 * Whether a file is hand-written source by its extension. `index.d.ts` is an
 * emitted declaration although its extension reads as TypeScript.
 *
 * @param {string} basename
 * @returns {boolean}
 */
function isSourceFile(basename) {
  const name = String(basename);
  if (/\.[cm]?ts$/.test(name) && /\.d\.[cm]?ts$/.test(name)) return false;
  return SOURCE_EXTENSIONS.has(extensionOf(name));
}

/**
 * Whether a file is hand-written code for the name heuristics: the source
 * list plus JavaScript and the other languages in `HAND_WRITTEN_EXTENSIONS`.
 * `index.d.ts` is an emitted declaration although its extension reads as
 * TypeScript.
 *
 * @param {string} basename
 * @returns {boolean}
 */
function isHandWrittenCode(basename) {
  const name = String(basename);
  if (/\.[cm]?ts$/.test(name) && /\.d\.[cm]?ts$/.test(name)) return false;
  return HAND_WRITTEN_EXTENSIONS.has(extensionOf(name));
}

/**
 * Whether a file is something a build tool emits rather than a person writes.
 * Used as positive evidence that a committed `build/` or `dist/` directory is
 * output; a tracked directory without it is left alone.
 *
 * @param {string} basename
 * @returns {boolean}
 */
function isEmittedFile(basename) {
  const name = String(basename).toLowerCase();
  if (EMITTED_BASENAMES.has(name) || /\.bundle\.[cm]?js$/.test(name)) return true;
  if (/\.[cm]?ts$/.test(name)) return /\.d\.[cm]?ts$/.test(name);
  const extension = extensionOf(name);
  if (extension === 'js' || extension === 'css') return /\.min\.[cm]?js$/.test(name) || /\.min\.css$/.test(name);
  return EMITTED_EXTENSIONS.has(extension);
}

const EMITTED_EXTENSIONS = new Set([
  'map', 'class', 'pyc', 'pyo', 'o', 'obj', 'so', 'dylib', 'dll', 'jar', 'war', 'wasm', 'exe', 'whl', 'egg-info',
  'tsbuildinfo', 'metallib'
]);

const EMITTED_BASENAMES = new Set([
  'lcov.info', 'clover.xml', 'coverage-final.json', '.ds_store'
]);

/**
 * Whether a name looks like an environment or credential file.
 *
 * @param {string} basename
 * @returns {boolean}
 */
function isSecretLikeFile(basename) {
  const name = String(basename);
  // `Lib/secrets.py` and `src/secrets.js` are modules, not credentials.
  if (isHandWrittenCode(name) || DOCUMENTATION_EXTENSIONS.has(extensionOf(name))) return false;
  return secretLikePattern.test(name);
}

function isTemplateFile(basename) {
  const name = String(basename);
  const match = templateSuffix.exec(name);
  if (match === null) return false;
  // `.example`, `.sample` and `.template` say what they are. `.dist` does not:
  // `Make.dist` is a build script, only a config name plus `.dist`
  // (`app.ini.dist`, `.env.dist`) is a template.
  if (match[1].toLowerCase() !== 'dist') return true;
  const stem = name.slice(0, match.index);
  if (/^\.env(\..+)?$/.test(stem)) return true;
  return stem.replace(/^\./, '').includes('.');
}

/**
 * Whether a path lies under a documentation directory (`docs/deploy.sh`).
 *
 * @param {string} relativePath Portable path relative to the scanned root.
 * @returns {boolean}
 */
function isDocumentationPath(relativePath) {
  return String(relativePath).split('/').slice(0, -1)
    .some((segment) => DOCUMENTATION_DIRECTORIES.has(segment.toLowerCase()));
}

/**
 * Whether a file is a deployment script by its own name, compared
 * case-insensitively word by word (`-`, `_` and `.` separate words):
 * `deploy*` and `deployment*` from the first word (`deploy.sh`,
 * `deploy-prod.sh`, `deployment.py`), `*deploy` from the end of any word
 * (`prod-deploy.sh`, `auto_deploy.pl`, `redeploy.sh`). A `deployment` that is
 * not the first word (`typha-deployment.yaml`, a Kubernetes manifest) is not
 * a deployment name. Then the extension: a script (`deploy.sh`, `deploy.py`)
 * or none (`bin/deploy`), or a configuration (`deploy.json`).
 *
 * The word somewhere in a directory name (`docs/deploying/`) is not evidence.
 * Code and prose that are not scripts are never deployment scripts whatever
 * they are called: compiled source (`src/deployment.go`, `lib/deployer.ts`),
 * documentation (`deploying.rst`) and anything under a documentation directory.
 *
 * @param {string} basename
 * @returns {boolean}
 */
function isDeploymentScript(basename) {
  const name = String(basename);
  const extension = extensionOf(name);
  const stem = extension === '' ? name : name.slice(0, name.length - extension.length - 1);
  const words = stem.toLowerCase().split(/[-_.]+/).filter((word) => word !== '');
  // A stem made only of separators (`-`, `-.js`: rollup's CLI test samples,
  // where `-` is a positional input) has no words, and reading the first one
  // stopped the whole scan with a TypeError.
  const deploymentName = words.length > 0 && (words[0].startsWith('deploy') || words.some((word) => word.endsWith('deploy')));
  if (!deploymentName) return false;
  if (NOT_DEPLOYMENT_EXTENSIONS.has(extension)) return false;
  return extension === '' || DEPLOYMENT_CONFIG_EXTENSIONS.has(extension) || SCRIPT_EXTENSIONS.has(extension);
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = units[0];

  for (let index = 1; index < units.length && value >= 1024; index += 1) {
    value /= 1024;
    unit = units[index];
  }

  return `${value.toFixed(value >= 10 ? 1 : 2)} ${unit}`;
}

/**
 * Labels for the noise categories. Since 0.9.0 the score has two dimensions
 * (see lib/score.js); this table only names the categories for `--explain`
 * and the per-category detail of the noise dimension.
 */
const CATEGORY_WEIGHTS = [
  { id: 'build', label: 'build output', weight: 40 },
  { id: 'large', label: 'large files', weight: 25 },
  { id: 'lockfile', label: 'lockfiles', weight: 20 },
  { id: 'log', label: 'logs', weight: 15 }
];

/**
 * Map a rule reason onto the category the strength filters it with.
 *
 * @param {string} reason Reason recorded by classifyPath.
 * @returns {'build' | 'large' | 'lockfile' | 'log'}
 */
function noiseCategory(reason) {
  if (reason === 'lockfile') return 'lockfile';
  if (reason === 'local log file') return 'log';
  if (reason === 'generated build output' || reason === 'test coverage output' || reason === 'framework output' || reason === 'framework cache' || reason === 'generated file') return 'build';
  return 'large';
}

/**
 * Per-category byte shares of a list of noise entries. Kept under the 0.8.0
 * name; the `lost` figures are the retired category ceilings and are shown
 * nowhere in the report since 0.9.0.
 *
 * @param {Array<{ reason: string, bytes: number }>} noise
 * @param {number} totalBytes
 * @returns {{ score: number, lost: number, breakdown: Array<object> }}
 */
function scoreNoise(noise, totalBytes) {
  const bytesByCategory = new Map();
  for (const item of noise) {
    const id = noiseCategory(item.reason);
    bytesByCategory.set(id, (bytesByCategory.get(id) || 0) + item.bytes);
  }

  const breakdown = CATEGORY_WEIGHTS.map(({ id, label, weight }) => {
    const bytes = bytesByCategory.get(id) || 0;
    const share = totalBytes > 0 ? bytes / totalBytes : 0;
    const lost = Math.min(weight, weight * share);
    return {
      id,
      label,
      weight,
      bytes,
      share: Math.round(share * 1000) / 10,
      lost: Math.round(lost * 10) / 10
    };
  });

  const lost = Math.round(breakdown.reduce((sum, item) => sum + item.lost, 0) * 10) / 10;
  return { score: Math.max(0, Math.min(100, Math.round(100 - lost))), lost, breakdown };
}

/**
 * The status line for a score breakdown: it names the largest non-zero term
 * with the right noun, and never says "noise" when the noise term is 0.
 *
 * Ties go to noise, then binary, then actionable. A repository under 64 KB or
 * under 5 files is `Too little to judge` whatever its terms say.
 *
 * The wording is strong only when the largest term has lost at least half of
 * its ceiling (noise 30 of 60, binary 10 of 20, actionable 7.5 of 15); below
 * that the same term is named without the claim. `Binary files dominate` at
 * 0.7 of 20 points was an overstatement on the 2026-12-21 study.
 *
 * The binary sentence describes what the term measures, and nothing else: the
 * share of the repository's own bytes that sit in binary files, counted over
 * every scanned file whether a rule or the strength holds it back or not
 * (lib/score.js, `binaryBytes` from the walk). Until 0.10.2 it said the files
 * "dominate what reaches the model" or "a few ... reach the model", which is
 * the other score's business and read as a contradiction under a report that
 * lists the same files under "Blocked from the model"; "a few" was also about
 * the count, where the term is about bytes.
 *
 * @param {Array<{ id: string, lost: number }>} breakdown
 * @param {{ files?: number, bytes?: number }} [size]
 * @returns {string}
 */
function statusFor(breakdown, size = {}) {
  const files = Number.isFinite(size.files) ? size.files : Infinity;
  const bytes = Number.isFinite(size.bytes) ? size.bytes : Infinity;
  if (files < TOO_FEW_FILES || bytes < TOO_FEW_BYTES) return 'Too little to judge';
  const lostOf = (id) => {
    const item = (breakdown || []).find((entry) => entry.id === id);
    return item === undefined ? 0 : item.lost;
  };
  const noise = lostOf('noise');
  const binary = lostOf('binary');
  const actionable = lostOf('actionable');
  if (noise <= 0 && binary <= 0 && actionable <= 0) return 'Looks clean for an AI coding agent';
  // No "noise" in this one: the actionable term can be non-zero while the
  // noise term sits in the dead zone.
  if (actionable > noise && actionable > binary) {
    return actionable >= STRONG_AT.actionable
      ? 'Suggested rules would remove avoidable files'
      : 'A suggested rule would remove a few avoidable files';
  }
  if (noise >= binary) {
    return noise >= STRONG_AT.noise ? 'Fixable noise found' : 'A little fixable noise found';
  }
  return binary >= STRONG_AT.binary
    ? 'Binary files are a large share of the repository\'s bytes, held back or not'
    : 'Binary files are a small share of the repository\'s bytes, held back or not';
}

// Half of each term's ceiling: the line between the strong and the plain wording.
const STRONG_AT = { noise: 30, binary: 10, actionable: 7.5 };

const TOO_FEW_FILES = 5;
const TOO_FEW_BYTES = 64 * 1024;

module.exports = {
  CATEGORY_WEIGHTS,
  LOCKFILES,
  noiseCategory,
  scoreNoise,
  isSecretLikeFile,
  isTemplateFile,
  isDeploymentScript,
  isDocumentationPath,
  SCRIPT_EXTENSIONS,
  isSourceFile,
  isHandWrittenCode,
  HAND_WRITTEN_EXTENSIONS,
  DOCUMENTATION_EXTENSIONS,
  isEmittedFile,
  formatBytes,
  statusFor
};
