#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const packageInfo = require('../package.json');
const { scanRepository, explainPath, formatBytes, writeAiignore, parseRules, readPolicy, levelFor } = require('../lib');

const args = process.argv.slice(2);
const KNOWN_FLAGS = ['--json', '--write', '--dry-run', '--help', '--version', '--explain'];

// Version of the `--json` contract, not of the package. It is part of every
// payload, errors included, so a consumer can pin the shape it parses. Bump it
// only for a breaking change (a field renamed, removed, retyped, or redefined);
// additive fields keep the same version. See README "JSON output".
//
// 2 (0.9.0): `healthScore` is redefined (size is no longer scored) and is
// `null` for an empty directory; `scoreBreakdown[].id` is `noise` or `binary`.
const SCHEMA_VERSION = 2;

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
  console.log('  lockfiles, logs and files over 1 MB. There is no command-line option for it.');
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

function printScoreBreakdown(breakdown) {
  for (const item of breakdown) {
    const lost = (item.lost === 0 ? '0' : `-${item.lost}`).padStart(5);
    console.log(`  ${item.label.padEnd(22)} -${lost} / ${item.weight}`);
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

function printExplanation(result) {
  const category = result.category === null
    ? result.kind === 'review' ? 'none (review hint, not scored as noise)' : 'none (not context noise)'
    : result.category;

  console.log('AI Context Doctor — explain');
  console.log('');
  console.log(`Path: ${result.path}`);
  console.log(`Verdict: ${result.verdict}`);
  console.log(`Rule: ${result.blocked ? result.rule.description : 'none — no .aiignore rule or strength cutoff matches this path'}`);
  console.log(`Category: ${category}`);
  console.log(`Size: ${formatBytes(result.size)} (~${result.tokenEstimate.min}–${result.tokenEstimate.max} tokens)`);
  console.log(`Why: ${result.reason === null ? 'ordinary source file' : result.reason}`);

  const { points, effectiveScore, effectiveScoreIfAllowed } = result.scoreImpact;
  if (result.blocked !== true) {
    console.log(`Score impact: none — it already reaches the model today (effective score ${effectiveScore}/100).`);
  } else if (points > 0) {
    console.log(`Score impact: allowing it would cost ${points} points (${effectiveScore}/100 -> ${effectiveScoreIfAllowed}/100).`);
  } else if (points < 0) {
    console.log(`Score impact: allowing it would raise what reaches the model by ${Math.abs(points)} points (${effectiveScore}/100 -> ${effectiveScoreIfAllowed}/100).`);
  } else {
    console.log(`Score impact: allowing it would not change what reaches the model (${effectiveScore}/100).`);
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
  const explanation = explainPath(cwd, explainArg, { rules: localRules(), level });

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
    printExplanation(explanation);
  }
  process.exit(0);
}

const report = scanRepository(cwd, { rules: localRules(), level });

let writeResult = null;

if (writeOutput) {
  try {
    writeResult = writeAiignore(path.join(cwd, '.aiignore'), report.suggestedAiignore, { dryRun });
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
    console.log(`  ... and ${report.blockedDetails.length - 5} more (see --json).`);
  }
}
if (report.largeFiles.files > 0) {
  // Large is not useless: a big hand-written file is not noise and costs no
  // points. Whether it reaches the model is the strength's size limit at work.
  console.log('');
  console.log(`Large files over 1 MB: ${report.largeFiles.files} (${formatBytes(report.largeFiles.bytes)}) · not noise, not scored`);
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
const holdsBack = effects.filter((effect) => effect.newlyBlockedFiles > 0);
const alreadyBlocked = effects.filter((effect) =>
  effect.newlyBlockedFiles === 0 && effect.matchedFiles > 0 && effect.blockedByStrength === effect.matchedFiles);
const coveredByRule = effects.filter((effect) =>
  effect.newlyBlockedFiles === 0 && effect.matchedFiles > 0 && effect.blockedByStrength < effect.matchedFiles);
const plural = (count) => (count === 1 ? '' : 's');
const matches = (count) => (count === 1 ? 'matches' : 'match');
console.log('Suggested .aiignore:');
if (report.suggestedAiignore.length === 0) {
  console.log('No suggestions yet.');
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
      `${count} rule${plural(count)} would change what reaches the model by ${report.suggestedRulesPoints >= 0 ? '+' : ''}${report.suggestedRulesPoints} points at strength ${strength.level}.`
    );
  } else {
    if (holdsBack.length > 0) {
      // The count is of files, not of rules: `server.key` matches two files.
      const rules = holdsBack.length;
      const files = report.suggestionEffects.newlyBlockedFiles;
      const subject = `${rules} rule${plural(rules)} above would hold back ${files} file${plural(files)} that reach${files === 1 ? 'es' : ''} the model today`;
      console.log(
        report.suggestedRulesChangeTheScore === true
          ? `${subject} and change what reaches the model by ${report.suggestedRulesPoints >= 0 ? '+' : ''}${report.suggestedRulesPoints} points at strength ${strength.level}.`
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
  if (writeResult.added.length === 0) {
    // 2026-11-25: the report now filters rules the folder already has, so the
    // old test on report.suggestedAiignore would say "nothing to suggest" even
    // when the file is exactly what covered them. Count the existing rules.
    console.log(writeResult.existingRules > 0
      ? `${relative} already covers every suggestion.`
      : 'Nothing to suggest for this directory.');
  } else if (writeResult.dryRun) {
    console.log(`Would add ${writeResult.added.length} rule(s) to ${relative} (dry run, nothing written).`);
  } else if (writeResult.created) {
    console.log(`Created ${relative} with ${writeResult.added.length} rule(s).`);
  } else {
    console.log(`Added ${writeResult.added.length} rule(s) to ${relative}.`);
  }
  // Why the number stays is read from the same three classes as the lines
  // under the suggestions, one clause per class that is present. One blanket
  // clause for a mix said "the strength already blocks those files" in a
  // folder where the user's own `*.key` held back two of the three rules.
  if (writeResult.added.length > 0 && report.suggestedRulesChangeTheScore !== true) {
    const files = report.suggestionEffects.newlyBlockedFiles;
    const clauses = [];
    if (holdsBack.length > 0) {
      clauses.push(`the ${files} file${plural(files)} they ${writeResult.dryRun ? 'would hold' : 'hold'} back cost no points`);
    }
    if (alreadyBlocked.length > 0) {
      clauses.push(alreadyBlocked.length === effects.length
        ? 'the strength already blocks those files'
        : `the strength already blocks the files ${alreadyBlocked.length} of the rules above ${matches(alreadyBlocked.length)}`);
    }
    if (coveredByRule.length > 0) {
      clauses.push(coveredByRule.length === effects.length
        ? 'a rule already in .aiignore blocks those files'
        : `${coveredByRule.length} of the rules above ${matches(coveredByRule.length)} only files a rule already in .aiignore blocks`);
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
