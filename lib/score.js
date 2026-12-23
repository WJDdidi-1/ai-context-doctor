'use strict';

const { noiseCategory } = require('./rules');

/**
 * A score out of three deductions, all on the repository's own content.
 *
 * 0.8.0 also charged for volume, file count and "one file dominating". On 40
 * public repositories 82 % of all lost points went to size, 21 of 40 lost the
 * full 40 points for it, and no rule could change any of that (study of
 * 2026-12-21, section 4). Size says how long a read would be, not whether the
 * bytes are worth reading, and an agent reads a subset anyway. Since 0.9.0
 * size is printed next to the score and costs nothing.
 *
 * healthScore = 100 − noise term − binary term − actionable term:
 *
 *   - context noise: the share of likely-unneeded text (generated output,
 *     lockfiles, logs, generated source). 0 below 1 %, linear to 60 at 30 %.
 *   - binary payloads: the share of bytes an LLM cannot read as text. 0 below
 *     1 %, linear to 20 at 10 %.
 *   - actionable: 5 points per suggested rule that would remove noise the
 *     default strength does not already block (at least 64 KB or 1 % of the
 *     bytes), capped at 15. The only place suggested rules affect a score.
 *
 * The thresholds were frozen on 2026-12-21 before the 40-repository rerun:
 * v1 is the formula above; v2 (noise cap at 15 %, binary cap at 5 %, actionable
 * 10 per rule capped at 30) is the pre-registered alternative that ships only
 * if v1 puts 12 or more of the 40 repositories at exactly 100. Nothing else
 * is tuned after the numbers are seen.
 */
const SCORING_VERSIONS = {
  v1: {
    noiseFloorShare: 0.01, noiseCapShare: 0.30, noisePoints: 60,
    binaryFloorShare: 0.01, binaryCapShare: 0.10, binaryPoints: 20,
    actionablePerRule: 5, actionableCap: 15, actionableMinBytes: 64 * 1024, actionableMinShare: 0.01
  },
  v2: {
    noiseFloorShare: 0.01, noiseCapShare: 0.15, noisePoints: 60,
    binaryFloorShare: 0.01, binaryCapShare: 0.05, binaryPoints: 20,
    actionablePerRule: 10, actionableCap: 30, actionableMinBytes: 64 * 1024, actionableMinShare: 0.01
  }
};

// The shipped formula. `useScoring` exists for the pre-registered fork only.
let scoring = SCORING_VERSIONS.v1;

function useScoring(version) {
  const next = SCORING_VERSIONS[version];
  if (next === undefined) throw new Error(`Unknown scoring version: ${version}`);
  scoring = next;
  return scoring;
}

const DIMENSIONS = [
  { id: 'noise', label: 'context noise', weight: 60, hint: 'likely-unneeded text in the repository: generated output, lockfiles, logs, generated source' },
  { id: 'binary', label: 'binary payloads', weight: 20, hint: 'bytes an LLM cannot read as text' },
  { id: 'actionable', label: 'actionable rules', weight: 15, hint: 'noise a suggested rule would remove and the default strength does not already block' }
];

const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'tif', 'tiff', 'psd', 'ai',
  'pdf', 'zip', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'tar',
  'dmg', 'pkg', 'exe', 'msi', 'dll', 'so', 'dylib', 'bin', 'wasm', 'class', 'jar',
  'mp3', 'wav', 'flac', 'aac', 'm4a', 'mp4', 'mov', 'avi', 'mkv', 'webm',
  'ttf', 'otf', 'woff', 'woff2', 'eot',
  'sqlite', 'db', 'realm', 'parquet', 'avro',
  'stl', 'obj', 'fbx', 'blend'
]);

/**
 * Whether an extension marks a file as binary rather than text.
 *
 * @param {string} filePath
 * @returns {boolean}
 */
function binaryExtensionOf(filePath) {
  const name = String(filePath).toLowerCase();
  const dot = name.lastIndexOf('.');
  if (dot < 0 || dot === name.length - 1) return null;
  const extension = name.slice(dot + 1);
  return BINARY_EXTENSIONS.has(extension) ? extension : null;
}

function isBinaryPath(filePath) {
  return binaryExtensionOf(filePath) !== null;
}

/**
 * The extension that marks a file as binary, spelled as the file spells it
 * (`PNG` for `LOGO.PNG`), or null. `.aiignore` matching is case-sensitive, so
 * a rule for the bytes has to use the spelling the files use.
 *
 * @param {string} filePath
 * @returns {string | null}
 */
function binaryExtensionAsSpelled(filePath) {
  if (binaryExtensionOf(filePath) === null) return null;
  const name = String(filePath);
  return name.slice(name.lastIndexOf('.') + 1);
}

const clamp01 = (value) => (value < 0 ? 0 : value > 1 ? 1 : value);
const round1 = (value) => Math.round(value * 10) / 10;

// 0 below the floor, linear to 1 at the cap, flat at both ends.
function rampFraction(share, floor, cap) {
  if (share < floor) return 0;
  return clamp01((share - floor) / (cap - floor));
}

/**
 * Score one body of context — a folder, or the reads of one conversation.
 *
 * @param {object} input
 * @param {number} input.files How many files are in play (reported, not scored).
 * @param {number} input.bytes How many bytes they hold (reported, not scored).
 * @param {number} [input.largestBytes] Biggest single file (reported, not scored).
 * @param {number} [input.binaryBytes] Bytes in binary files.
 * @param {Array<{ bytes: number, reason: string }>} [input.noise] Noise entries to weigh.
 * @param {string[]} [input.actionableRules] Suggested rules that count toward the actionable term.
 * @returns {{ score: number, lost: number, breakdown: Array<object>, size: object }}
 */
function contextScore(input = {}) {
  const files = Number.isFinite(input.files) ? input.files : 0;
  const bytes = Number.isFinite(input.bytes) ? input.bytes : 0;
  const largestBytes = Number.isFinite(input.largestBytes) ? input.largestBytes : 0;
  const binaryBytes = Number.isFinite(input.binaryBytes) ? input.binaryBytes : 0;
  const noise = Array.isArray(input.noise) ? input.noise : [];
  const actionableRules = Array.isArray(input.actionableRules) ? input.actionableRules : [];
  const formula = scoring;

  const bytesByCategory = new Map();
  for (const item of noise) {
    const id = noiseCategory(item.reason);
    bytesByCategory.set(id, (bytesByCategory.get(id) || 0) + item.bytes);
  }
  const noiseBytes = [...bytesByCategory.values()].reduce((sum, value) => sum + value, 0);
  const noiseShare = bytes > 0 ? clamp01(noiseBytes / bytes) : 0;
  const binaryShare = bytes > 0 ? clamp01(binaryBytes / bytes) : 0;

  const measures = {
    noise: {
      points: rampFraction(noiseShare, formula.noiseFloorShare, formula.noiseCapShare),
      weight: formula.noisePoints,
      share: noiseShare,
      bytes: noiseBytes,
      detail: [...bytesByCategory].map(([id, itemBytes]) => ({
        id,
        label: id,
        bytes: itemBytes,
        share: Math.round((itemBytes / (bytes > 0 ? bytes : 1)) * 1000) / 10
      }))
    },
    binary: {
      points: rampFraction(binaryShare, formula.binaryFloorShare, formula.binaryCapShare),
      weight: formula.binaryPoints,
      share: binaryShare,
      bytes: binaryBytes,
      detail: null
    },
    actionable: {
      points: clamp01((actionableRules.length * formula.actionablePerRule) / formula.actionableCap),
      weight: formula.actionableCap,
      share: 0,
      bytes: 0,
      detail: actionableRules.map((rule) => ({ id: 'rule', label: rule, bytes: 0, share: 0 }))
    }
  };

  const breakdown = DIMENSIONS.map((dimension) => {
    const measure = measures[dimension.id];
    const weight = dimension.id === 'actionable' ? formula.actionableCap : measure.weight;
    const lost = dimension.id === 'actionable'
      ? Math.min(formula.actionableCap, actionableRules.length * formula.actionablePerRule)
      : round1(weight * measure.points);
    return {
      id: dimension.id,
      label: dimension.label,
      hint: dimension.hint,
      weight,
      lost,
      points: Math.round(measure.points * 1000) / 10,
      share: Math.round(measure.share * 1000) / 10,
      bytes: measure.bytes,
      detail: measure.detail
    };
  });

  const lost = round1(breakdown.reduce((sum, item) => sum + item.lost, 0));
  return {
    score: Math.max(0, Math.min(100, Math.round(100 - lost))),
    lost,
    breakdown,
    // Reported, never scored: an agent reads a subset of a repository, so
    // size says nothing about whether the bytes are worth reading.
    size: {
      files,
      bytes,
      largestBytes,
      largestPercent: bytes > 0 ? round1((largestBytes / bytes) * 100) : 0
    }
  };
}

module.exports = { contextScore, DIMENSIONS, isBinaryPath, binaryExtensionOf, binaryExtensionAsSpelled, SCORING_VERSIONS, useScoring, getScoring: () => scoring };
