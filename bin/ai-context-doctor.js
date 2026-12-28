#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const packageInfo = require('../package.json');
const { formatBytes, writeAiignore, parseRules, readPolicy, levelFor } = require('../lib');
// One walk feeds both the report and `--write` (it needs every scanned path).
const { collectFiles, buildReportFrom, explainPathDetail, formatLimit, BYTES_PER_TOKEN } = require('../lib/scan');
const { evaluateAiignore } = require('../lib/aiignore');

const args = process.argv.slice(2);

// `mcp` is not a scan: in 0.11.0 the read-only MCP server moved to the separate
// `ai-context-doctor-mcp` package, which carries the SDK. Print the migration
// notice and exit non-zero instead of trying to load a dependency we no longer
// ship. The `return` is at the top level, which works because Node wraps a
// CommonJS file in a function.
if (args[0] === 'mcp') {
  console.error('The `mcp` subcommand moved to the separate `ai-context-doctor-mcp` package in 0.11.0.');
  console.error('');
  console.error('Run the MCP server with:');
  console.error('  npx -y ai-context-doctor-mcp [directory]');
  console.error('  npx -y ai-context-doctor@0.10.2 mcp [directory]');
  console.error('');
  console.error('The second command is the 0.10.x fallback while the new package is not on npm yet. The scan itself is unchanged: npx -y ai-context-doctor [directory]');
  process.exit(1);
  return;
}

const KNOWN_FLAGS = ['--json', '--write', '--dry-run', '--help', '--version', '--explain'];

// Version of the `--json` contract, not of the package. It is part of every
// payload, errors included, so a consumer can pin the shape it parses. Bump it
// only for a breaking change (a field renamed, removed, retyped, or redefined);
// additive fields keep the same version. See README "JSON output".
//
// 2 (0.9.0): `healthScore` is redefined (size is no longer scored) and is
// `null` for an empty directory; `scoreBreakdown[].id` is `noise` or `binary`.
const SCHEMA_VERSION = 2;

// How many left-out suggestions the default `--write` text names per reason.
const WITHHELD_NAMES_SHOWN = 5;

const unknownFlag = args.find((arg) => arg.startsWith('--') && !KNOWN_FLAGS.includes(arg));

if (unknownFlag) {
  console.error(`Unknown option: ${unknownFlag}`);
  console.error('Run with --help to see the available options.');
  process.exit(1);
}

const jsonOutput = args.includes('--json');
const writeOutput = args.includes('--write');
const dryRun = args.includes('--dry-run');

if (args.includes('--help')) {
  printHelp();
  process.exit(0);
}

if (args.includes('--version')) {
  console.log(packageInfo.version);
  process.exit(0);
}

// --explain takes a value, so that value is not the directory to scan. Every
// other positional argument is a candidate target directory.
const explainIndex = args.indexOf('--explain');
let explainArg = null;
const consumedIndexes = new Set();

if (explainIndex !== -1) {
  explainArg = args[explainIndex + 1];
  if (explainArg === undefined || explainArg.startsWith('--')) {
    console.error('--explain needs a path, for example: --explain src/index.js');
    process.exit(1);
  }
  consumedIndexes.add(explainIndex);
  consumedIndexes.add(explainIndex + 1);
}

const positional = args.filter((arg, index) => !arg.startsWith('--') && !consumedIndexes.has(index));
const firstArg = positional[0];

if (dryRun && !writeOutput) {
  console.error('--dry-run only applies to --write. Pass both, or drop --dry-run.');
  process.exit(1);
}

const targetArg = firstArg;
const cwd = targetArg ? path.resolve(process.cwd(), targetArg) : process.cwd();

function printHelp() {
  console.log('AI Context Doctor');
  console.log('');
  console.log('Find what your AI coding agent should not read.');
  console.log('');
  console.log('Usage:');
  console.log('  npx -y ai-context-doctor [directory]');
  console.log('  npx -y ai-context-doctor [directory] --explain <path>');
  console.log('  npx -y ai-context-doctor-mcp [directory]   Start the read-only MCP server (separate package; 0.10.x fallback: ai-context-doctor@0.10.2 mcp).');
  console.log('');
  console.log('Options:');
  console.log('  --help      Show this help.');
  console.log('  --version   Print the package version.');
  console.log('  --json      Print the report as JSON for scripts and CI.');
  console.log('  --explain   Explain why one file is or is not blocked, and what letting it through would cost.');
  console.log('  --write     Add the suggested rules to .aiignore in the scanned directory.');
  console.log('  --dry-run   With --write, show what would be added without writing.');
  console.log('');
  console.log('Strength:');
  console.log('  How much is held back on its own, whatever the .aiignore rules say. It is read');
  console.log('  from .aiignore.policy.json in the scanned directory: { "level": 1 } is Off, where');
  console.log('  only .aiignore rules apply. Without that file it is 3, Balanced: generated output,');
  console.log('  lockfiles, logs and files over 1 MB. Strength 4 and 5 also hold back binary files.');
  console.log('  There is no command-line option for it.');
  console.log('');
  console.log('Examples:');
  console.log('  npx -y ai-context-doctor');
  console.log('  npx -y ai-context-doctor ../some-repo');
  console.log('  npx -y ai-context-doctor --explain src/index.js');
  console.log('  npx -y ai-context-doctor --write');
  console.log('  npx -y ai-context-doctor --write --dry-run');
  console.log('');
  console.log('What it does:');
  console.log('  Scans a local directory for obvious context noise.');
  console.log('  Prints a heuristic, screenshot-friendly report.');
  console.log('');
  console.log('Notes:');
  console.log('  No login. No API key. No files uploaded.');
  console.log('  Results are heuristic, not a precise token or security analysis.');
}

function exitWithDirectoryError() {
  const target = targetArg || cwd;
  if (jsonOutput) {
    console.log(JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      error: 'not-a-readable-directory',
      message: `${target} is not a readable directory.`,
      target
    }, null, 2));
    process.exit(1);
  }
  console.log('AI Context Doctor');
  console.log('');
  console.error(`Error: ${target} is not a readable directory.`);
  process.exit(1);
}

function assertReadableDirectory(dir) {
  let stats;

  try {
    stats = fs.statSync(dir);
    fs.accessSync(dir, fs.constants.R_OK);
  } catch {
    exitWithDirectoryError();
  }

  if (!stats.isDirectory()) {
    exitWithDirectoryError();
  }
}

// `lost of weight`, right-aligned in a fixed column. Until 0.9.0 a dash was
// printed as the column separator, which put two minus signs in a row
// (`- -3.9 / 60`, `--21.7 / 60` on the demo repository) and made a lost
// number read as gained.
function printScoreBreakdown(breakdown) {
  for (const item of breakdown) {
    const lost = (item.lost === 0 ? '0' : `-${item.lost}`).padStart(5);
    console.log(`  ${item.label.padEnd(22)}${lost} / ${item.weight}`);
  }
}

function printTable(items, emptyMessage) {
  if (items.length === 0) {
    console.log(emptyMessage);
    return;
  }

  items.forEach((item, index) => {
    const name = `${index + 1}. ${item.path}`.padEnd(28);
    const size = formatBytes(item.bytes).padStart(9);
    console.log(`${name} ${size}   ${item.reason}`);
  });
}

// An exact byte count with thousands separators (`2,262,054`). The reader of
// `--explain` is comparing two numbers; `2.09 MB -> 4.25 MB` hides how much moved.
function withSeparators(bytes) {
  return String(bytes).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function printExplanation(result, reachesModel) {
  const category = result.category === null
    ? result.kind === 'review' ? 'none (review hint, not scored as noise)'
      : result.kind === 'binary' ? 'binary payloads (scored as a share of bytes; not context noise)'
        : result.kind === 'text-image' ? 'none (text-format image payload; not scored)' : 'none (not context noise)'
    : result.category;

  console.log('AI Context Doctor — explain');
  console.log('');
  console.log(`Path: ${result.path}`);
  console.log(`Verdict: ${result.verdict}`);
  console.log(`Rule: ${result.blocked ? result.rule.description : 'none — no .aiignore rule or strength cutoff matches this path'}`);
  console.log(`Category: ${category}`);
  // The token range is not counted: it is the byte size divided by the range
  // lib/scan.js measures tokens with, and the line says so since 0.10.2.
  console.log(`Size: ${formatBytes(result.size)} (~${withSeparators(result.tokenEstimate.min)}–${withSeparators(result.tokenEstimate.max)} tokens, estimated from the bytes at ${BYTES_PER_TOKEN.min}–${BYTES_PER_TOKEN.max} bytes per token)`);
  console.log(`Why: ${result.reason === null ? 'ordinary source file' : result.reason}`);

  // The score and the bytes are two facts, printed as two lines since 0.10.2.
  // Until 0.10.1 a blocked file whose allowance left the score alone read as
  // if nothing would change ("would not change what reaches the model"), while
  // the bytes that reach the model grew by the file's size.
  const reachingBytesLine = (heldOrAllowed, whenTheScoreStays) => {
    const reaches = reachesModel;
    if (reaches === null || reaches === undefined) return;
    const after = heldOrAllowed === 'held back' ? reaches.ifHeldBack : reaches.ifAllowed;
    const moved = after - reaches.today;
    const tail = whenTheScoreStays && moved !== 0 ? ' The score does not move; the bytes do.' : '';
    console.log(`Bytes reaching the model: ${withSeparators(reaches.today)} -> ${withSeparators(after)} if ${heldOrAllowed} (${moved >= 0 ? '+' : '-'}${withSeparators(Math.abs(moved))}, this file).${tail}`);
  };

  const { points, effectiveScore, effectiveScoreIfAllowed } = result.scoreImpact;
  if (result.blocked !== true && result.kind === 'binary') {
    // A binary file that reaches the model is not free: it is in the share of
    // bytes the binary term is computed from. A rule can keep it out of what
    // reaches the model; no rule moves AI Context Health.
    const { healthScore, effectiveScoreIfHeldBack, heldBackPoints } = result.scoreImpact;
    console.log(`Score impact: it reaches the model today and counts in the binary payloads term (health ${healthScore}/100, reaches the model ${effectiveScore}/100).`);
    console.log(heldBackPoints > 0
      ? `A .aiignore rule that held it back would change what reaches the model by +${heldBackPoints} points (${effectiveScore}/100 -> ${effectiveScoreIfHeldBack}/100); AI Context Health stays at ${healthScore}/100, because it describes the repository's own files.`
      : `A .aiignore rule that held it back would not change what reaches the model (${effectiveScore}/100), and no rule changes AI Context Health (${healthScore}/100), because it describes the repository's own files.`);
    reachingBytesLine('held back', heldBackPoints <= 0);
  } else if (result.blocked !== true && result.kind === 'text-image') {
    // Text, so it is in no term (0.9.3). Until 0.9.2 this said "ordinary
    // source file", which left a 900 KB export looking like a 2 KB source
    // file. A rule keeps the bytes from the model and moves no number, and the
    // scan suggests none: hand-written icons have the same extensions.
    const { healthScore } = result.scoreImpact;
    console.log(`Score impact: none — it is not scored: it reaches the model today (what reaches the model ${effectiveScore}/100), and no .aiignore rule would change either score (health ${healthScore}/100).`);
  } else if (result.blocked !== true) {
    console.log(`Score impact: none — it already reaches the model today (effective score ${effectiveScore}/100).`);
  } else if (points > 0) {
    console.log(`Score impact: allowing it would cost ${points} points (${effectiveScore}/100 -> ${effectiveScoreIfAllowed}/100).`);
    reachingBytesLine('allowed', false);
  } else if (points < 0) {
    console.log(`Score impact: allowing it would raise what reaches the model by ${Math.abs(points)} points (${effectiveScore}/100 -> ${effectiveScoreIfAllowed}/100).`);
    reachingBytesLine('allowed', false);
  } else {
    console.log(`Score impact: allowing it would not change what reaches the model (${effectiveScore}/100).`);
    reachingBytesLine('allowed', true);
  }
  if (result.kind === 'text-image' && result.textImage !== null && result.textImage.heldBackFromLevel !== null) {
    // The size limits are the strengths' own: this names the first one that
    // keeps the file out, with its limit.
    const from = levelFor(result.textImage.heldBackFromLevel);
    console.log(`Held back from strength ${from.level} (${from.label}) on, for its size (over ${formatBytes(from.maxBytes)}).`);
  }
}

assertReadableDirectory(cwd);

// The CLI reads the same two files the guard reads, so its numbers describe what
// an agent in this folder would actually be handed — not a hypothetical scan.
function localRules() {
  try {
    return parseRules(fs.readFileSync(path.join(cwd, '.aiignore'), 'utf8'));
  } catch {
    return [];
  }
}

const level = readPolicy(cwd);

if (explainArg !== null) {
  // The text renderer also prints the byte side (`reachesModel`), which the
  // `--json` document deliberately leaves out.
  const { explanation, reachesModel } = explainPathDetail(cwd, explainArg, { rules: localRules(), level });

  if (explanation.found !== true) {
    const message = `${explainArg} is not a file in the scanned directory ${cwd}.`;
    if (jsonOutput) {
      fs.writeSync(1, `${JSON.stringify({
        schemaVersion: SCHEMA_VERSION,
        error: 'unknown-path',
        message,
        path: explainArg,
        target: cwd
      }, null, 2)}\n`);
    } else {
      console.error(`Error: ${message}`);
      console.error('Pass a path relative to that directory, or run without --explain to see the scanned files.');
    }
    process.exit(2);
  }

  if (jsonOutput) {
    fs.writeSync(1, `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...explanation }, null, 2)}\n`);
  } else {
    printExplanation(explanation, reachesModel);
  }
  process.exit(0);
}

// One walk: the report is built from it, and `--write` needs every scanned
// path to tell a suggestion the existing rules already cover from one that
// would hold back a file that reaches the model today.
const collected = collectFiles(cwd);
const scanOptions = { rules: localRules(), level };
const report = buildReportFrom(cwd, collected, scanOptions);

let writeResult = null;

if (writeOutput) {
  try {
    writeResult = writeAiignore(path.join(cwd, '.aiignore'), report.suggestedAiignore, {
      dryRun,
      paths: collected.entries.map((entry) => entry.relativePath)
    });
  } catch (error) {
    if (jsonOutput) {
      fs.writeSync(1, `${JSON.stringify({
        schemaVersion: SCHEMA_VERSION,
        error: error.code || 'write-failed',
        message: error.message,
        target: path.join(cwd, '.aiignore')
      }, null, 2)}\n`);
      process.exit(1);
    }
    console.error(`Error: ${error.message}`);
    process.exit(1);
  }
}

if (jsonOutput) {
  // The score depends on the strength the rules were read at, so a script that
  // compares two runs has to record which strength produced each number.
  const strength = levelFor(level);
  const output = {
    schemaVersion: SCHEMA_VERSION,
    ...report,
    strength: strength.level,
    strengthLabel: strength.label,
    ...(writeResult
      ? {
          write: {
            path: writeResult.path,
            created: writeResult.created,
            added: writeResult.added,
            withheld: writeResult.withheld || [],
            written: writeResult.written,
            dryRun: writeResult.dryRun
          }
        }
      : {})
  };
  // `process.exit` does not wait for a pipe to drain: on Node 18/20 a `--json`
  // report larger than one pipe buffer (the blocked-file list pushed it past
  // 8 KiB) arrived truncated, and `JSON.parse` then failed for scripts that
  // capture stdout. Writing straight to the descriptor is synchronous, so the
  // exit that follows cannot cut the document in half.
  fs.writeSync(1, `${JSON.stringify(output, null, 2)}\n`);
  process.exit(0);
}

const { repo, scannedFiles, scannedBytes, healthScore, noisePercent, usefulPercent } = report;
const strength = levelFor(level);

console.log('AI Context Doctor');
console.log('');
console.log(`Repo: ${repo}`);
console.log(`Scanned: ${scannedFiles} files, ${formatBytes(scannedBytes)}`);
console.log('');

if (healthScore === null) {
  // An empty folder has no score. Calling it a clean 100 promised a health
  // check that never happened.
  console.log('Nothing to scan: this directory holds no files, so there is no score.');
  console.log('');
  console.log('Next step:');
  console.log('Run this in the repository your coding agent will read.');
  process.exit(0);
}

// Since 0.9.0 size is printed here and costs nothing: on real repositories
// most lost points went to volume and file count, which no rule can change.
console.log(`Size: ${formatBytes(scannedBytes)} in ${scannedFiles} files · not scored: an agent reads a subset.`);
console.log('');
console.log(`AI Context Health: ${healthScore}/100`);
console.log("  Describes the repository's own content, whatever the strength; removing noise files from the repository is what raises it.");
console.log(`Status: ${report.status}`);
console.log('Where the points go:');
printScoreBreakdown(report.scoreBreakdown);
console.log('');
console.log(`What reaches the model: ${report.effectiveScore}/100`);
console.log(`  the current strength plus .aiignore rules · strength ${strength.level} (${strength.label}) · ${formatBytes(report.allowedBytes)} of ${formatBytes(scannedBytes)} let through`);
if (report.blockedDetails.length > 0) {
  console.log('');
  console.log('Blocked from the model:');
  for (const item of report.blockedDetails.slice(0, 5)) {
    const cause = item.rule !== null
      ? `rule ${item.rule}`
      : item.levelReason === 'size'
        ? `file > ${formatBytes(item.limitBytes)}`
        : 'category rule';
    const atLevel = item.level === null ? '' : ` at strength ${item.level} (${item.levelLabel})`;
    console.log(`- ${item.path.padEnd(26)} ${formatBytes(item.bytes).padStart(9)}   ${item.category} · ${cause}${atLevel}`);
  }
  if (report.blockedDetails.length > 5) {
    // Name the field: the JSON report is long, and "see --json" did not say
    // where the rest of this list is. `blockedReasons` is the same array.
    const count = report.blockedDetails.length - 5;
    console.log(`  ... and ${count} more blocked file${count === 1 ? '' : 's'}: the full list is \`blockedDetails\` in the --json output.`);
  }
}
if (report.largeFiles.files > 0) {
  // Large is not useless: a big hand-written file is not noise and costs no
  // points. Whether it reaches the model is the strength's size limit at work.
  console.log('');
  console.log(`Large files over 1 MB: ${report.largeFiles.files} (${formatBytes(report.largeFiles.bytes)}) · not noise, not scored`);
}
if (report.textImagePayloads.files > 0) {
  // Text, so not a binary payload; an image, so not ordinary source: in no
  // term. Printed only when there is one, like the two lines around it.
  const { files, bytes, overBytes } = report.textImagePayloads;
  console.log('');
  console.log(`Text-format image payloads over ${formatLimit(overBytes)}: ${files} file${files === 1 ? '' : 's'} (${formatBytes(bytes)}) · not scored · the full list is \`textImagePayloads.list\` in the --json output.`);
}
if (report.unknownOutput.files > 0) {
  console.log('');
  console.log(`Unsure: ${report.unknownOutput.files} files (${formatBytes(report.unknownOutput.bytes)}) are in a build/, dist/ or coverage/ directory with no evidence either way · not scored`);
}
console.log('');
console.log('Context noise estimate:');
console.log(`${noisePercent}% likely noise`);
console.log(`${usefulPercent}% likely useful source context`);
console.log('');
console.log('Top context waste:');
printTable(report.topNoise, 'No obvious context waste found.');
console.log('');
console.log('Review before sharing:');
if (report.review.length === 0) {
  console.log('No environment-like files or deployment scripts found.');
} else {
  for (const item of report.review) {
    console.log(`- ${item.path.padEnd(24)} ${item.reason}`);
  }
}
console.log('');
// What each suggested rule does at this strength. Every rule is in exactly
// one of three classes, and both the lines under the suggestions and the
// reason `--write` gives read them: it would hold back files that reach the
// model today, or every file it matches is held back by the strength, or
// every file it matches is held back already but at least one only by a
// rule the folder has in .aiignore.
const effects = report.suggestionEffects.rules;
const classesOf = (list) => ({
  holdsBack: list.filter((effect) => effect.newlyBlockedFiles > 0),
  alreadyBlocked: list.filter((effect) =>
    effect.newlyBlockedFiles === 0 && effect.matchedFiles > 0 && effect.blockedByStrength === effect.matchedFiles),
  coveredByRule: list.filter((effect) =>
    effect.newlyBlockedFiles === 0 && effect.matchedFiles > 0 && effect.blockedByStrength < effect.matchedFiles)
});
const { holdsBack, alreadyBlocked, coveredByRule } = classesOf(effects);
const plural = (count) => (count === 1 ? '' : 's');
const matches = (count) => (count === 1 ? 'matches' : 'match');
const points = (value) => `${value >= 0 ? '+' : ''}${value} point${Math.abs(value) === 1 ? '' : 's'}`;
console.log('Suggested .aiignore:');
if (report.suggestedAiignore.length === 0) {
  const binaryLost = (report.scoreBreakdown.find((item) => item.id === 'binary') || { lost: 0 }).lost;
  if (binaryLost > 0) {
    // Points were taken for binary payloads and no rule is suggested: say
    // why, instead of a bare "No suggestions yet". The blocked paths are the
    // ones the strength or the folder's rules already hold back.
    const heldBack = new Set(report.blockedDetails.map((item) => item.path));
    const reaching = collected.entries.filter((entry) => entry.binary === true && !heldBack.has(entry.relativePath.split(path.sep).join('/')));
    const reachingBytes = reaching.reduce((sum, entry) => sum + entry.size, 0);
    // The binary term of what reaches the model, from the same arithmetic the
    // scan uses to decide whether a rule is worth suggesting.
    const reachingLost = (report.effectiveBreakdown.find((item) => item.id === 'binary') || { lost: 0 }).lost;
    console.log(`Binary payloads cost ${binaryLost} of 20 points of AI Context Health.`);
    if (reachingBytes === 0) {
      console.log('No .aiignore rule would change anything: every binary file is already held back, and that score describes the repository\'s own files — only removing them from the repository raises it.');
    } else if (reachingLost === 0) {
      console.log('No .aiignore rule is worth writing for it: the binary files that still reach the model are under 1% of the bytes that reach the model, too little to move what reaches the model.');
    } else {
      // The scan suggests a rule whenever the binary term of what reaches the
      // model is above the floor, so an empty list here means the folder already
      // has that rule (a `!` line lets a file through it).
      console.log(`No .aiignore rule is suggested for the ${reaching.length} binary file${plural(reaching.length)} that still reach${reaching.length === 1 ? 'es' : ''} the model: the rules that would hold them back are already in .aiignore.`);
    }
  } else {
    console.log('No suggestions yet.');
  }
} else {
  for (const suggestion of report.suggestedAiignore) {
    console.log(suggestion);
  }
  // Two different facts about a suggested rule at the current strength used
  // to share one sentence. A rule matches files that reach the model today, so
  // writing it holds them back, whether or not that moves the score (a key
  // file is not scored as noise). Or every file it matches is already held
  // back by the strength, so writing it changes nothing (0.8.0 semantics for
  // a lockfile at Balanced). Each sentence is printed only for its own case;
  // a rule whose files a rule already in .aiignore blocks gets neither.

  console.log('');
  if (holdsBack.length > 0 && alreadyBlocked.length === 0 && holdsBack.length === effects.length && report.suggestedRulesChangeTheScore === true) {
    const count = report.suggestedAiignore.length;
    console.log(
      `${count} rule${plural(count)} would change what reaches the model by ${points(report.suggestedRulesPoints)} at strength ${strength.level}.`
    );
  } else {
    if (holdsBack.length > 0) {
      // The count is of files, not of rules: `server.key` matches two files.
      const rules = holdsBack.length;
      const files = report.suggestionEffects.newlyBlockedFiles;
      const subject = `${rules} rule${plural(rules)} above would hold back ${files} file${plural(files)} that reach${files === 1 ? 'es' : ''} the model today`;
      console.log(
        report.suggestedRulesChangeTheScore === true
          ? `${subject} and change what reaches the model by ${points(report.suggestedRulesPoints)} at strength ${strength.level}.`
          : `${subject}; what reaches the model stays at ${report.effectiveScore}/100.`
      );
    }
    if (alreadyBlocked.length > 0) {
      const count = alreadyBlocked.length;
      console.log(
        count === effects.length
          ? `At strength ${strength.level} the strength already blocks these files: writing them changes nothing that reaches the model.`
          : `At strength ${strength.level} the strength already blocks the files ${count} of the rules above ${matches(count)}: writing ${count === 1 ? 'it' : 'them'} changes nothing that reaches the model.`
      );
    }
  }
}
if (writeResult) {
  console.log('');
  console.log('.aiignore:');
  const relative = path.relative(cwd, writeResult.path) || '.aiignore';
  const withheld = writeResult.withheld || [];
  const coveredCount = withheld.filter(([, why]) => why === 'covered').length;
  const releasedCount = withheld.filter(([, why]) => why === 'released').length;
  if (writeResult.added.length === 0) {
    // 2026-11-25: the report now filters rules the folder already has, so the
    // old test on report.suggestedAiignore would say "nothing to suggest" even
    // when the file is exactly what covered them. Count the existing rules.
    // Since 0.9.1 the rules already in the file can also cover a suggestion
    // without being the same line (`*.key` for `server.key`), and a `!` line
    // can stand in the way of one; both are listed below.
    console.log(releasedCount > 0
      ? `Nothing ${writeResult.dryRun ? 'would be' : 'was'} added to ${relative}.`
      : writeResult.existingRules > 0
        ? `${relative} already covers every suggestion.`
        : 'Nothing to suggest for this directory.');
  } else if (writeResult.dryRun) {
    console.log(`Would add ${writeResult.added.length} rule(s) to ${relative} (dry run, nothing written).`);
  } else if (writeResult.created) {
    console.log(`Created ${relative} with ${writeResult.added.length} rule(s).`);
  } else {
    console.log(`Added ${writeResult.added.length} rule(s) to ${relative}.`);
  }
  // Since 0.9.1: say which suggestions were left out, and why. Each is named
  // on the line of its reason, at most five; any more are counted, and the
  // list is complete in `write.withheld`.
  const notAdded = writeResult.dryRun ? 'would not be added' : 'not added';
  const named = (why) => {
    const shown = withheld.filter(([, reason]) => reason === why).slice(0, WITHHELD_NAMES_SHOWN).map(([rule]) => rule);
    const rest = withheld.filter(([, reason]) => reason === why).length - shown.length;
    return `${shown.join(', ')}${rest > 0 ? `, and ${rest} more in \`write.withheld\` in the --json output` : ''}`;
  };
  for (const line of [
    coveredCount > 0
      ? `${coveredCount} suggestion${plural(coveredCount)} ${coveredCount === 1 ? 'is' : 'are'} already covered by a rule in ${relative}; ${notAdded}: ${named('covered')}.`
      : null,
    releasedCount > 0
      ? `${releasedCount} suggestion${plural(releasedCount)} ${releasedCount === 1 ? 'matches' : 'match'} a file that a \`!\` rule in ${relative} lets through; ${notAdded}: ${named('released')}.`
      : null
  ]) {
    if (line !== null) console.log(line);
  }
  // Why the number stays is read from the same three classes as the lines
  // under the suggestions, one clause per class that is present. One blanket
  // clause for a mix said "the strength already blocks those files" in a
  // folder where the user's own `*.key` held back two of the three rules.
  // Since 0.9.1 the classes are read for the rules that were added: the ones
  // the file already covers are not written, so they are not "they".
  const added = writeResult.added;
  const written = classesOf(effects.filter((effect) => added.includes(effect.rule)));
  if (added.length > 0 && report.suggestedRulesChangeTheScore !== true) {
    // The files the rules that were added hold back, each counted once. The
    // count over every suggested rule also counted the files behind
    // suggestions that were left out: `server.key` next to `!server.key` made
    // the line say two files where the one rule added holds back one.
    const heldBackToday = new Set(report.blockedDetails.map((item) => item.path));
    const files = collected.entries.filter((entry) => {
      const portable = entry.relativePath.split(path.sep).join('/');
      if (heldBackToday.has(portable)) return false;
      return added.some((rule) => evaluateAiignore([rule], portable).blocked === true);
    }).length;
    const clauses = [];
    if (written.holdsBack.length > 0) {
      clauses.push(`the ${files} file${plural(files)} they ${writeResult.dryRun ? 'would hold' : 'hold'} back cost${files === 1 ? 's' : ''} no points`);
    }
    if (written.alreadyBlocked.length > 0) {
      clauses.push(written.alreadyBlocked.length === added.length
        ? 'the strength already blocks those files'
        : `the strength already blocks the files ${written.alreadyBlocked.length} of the rules above ${matches(written.alreadyBlocked.length)}`);
    }
    console.log(`They do not change the score at strength ${strength.level}${clauses.length > 0 ? `: ${clauses.join(', and ')}` : ''}.`);
  }
}

console.log('');
console.log('Next step:');
if (writeResult && writeResult.written) {
  console.log('Commit .aiignore so your agent and your teammates share the same list.');
} else {
  console.log('Run this before asking your coding agent to inspect a larger repo.');
}
