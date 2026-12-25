import fs from 'node:fs';
import path from 'node:path';
import { classifyPath, estimateTokens, matchesAiignore } from 'ai-context-doctor';
import { evidenceFor } from './evidence.js';

/** Directories a file manager never needs to page into. */
const HIDDEN = new Set(['.git']);

/** One page of a directory listing. Deep folders stay bounded. */
const MAX_ENTRIES = 200;

/** How many files a folder row looks at to earn its verdict. */
const MAX_VERDICT_FILES = 500;

/** Never walked when a folder row is judged: they are not the folder's own output. */
const SKIPPED = new Set(['.git', 'node_modules', '.venv', 'vendor']);

/**
 * Turn a requested directory into a path inside the workspace.
 *
 * Returns `null` for anything that would step outside it — the browser half is
 * a network client, so the path it sends is untrusted input.
 *
 * @param {string} root Absolute workspace root.
 * @param {string} requested Directory the client asked for, relative to root.
 * @returns {{ absolute: string, relative: string } | null}
 */
export function resolveDirectory(root, requested) {
  const normalized = String(requested === undefined || requested === null ? '' : requested)
    .split(path.sep).join('/')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
  if (normalized.split('/').some((part) => part === '..')) return null;
  const absolute = path.resolve(root, normalized);
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  if (absolute !== root && !absolute.startsWith(rootWithSep)) return null;
  return { absolute, relative: normalized };
}

/**
 * Classify one file the way the CLI would, with the evidence the scan collects.
 *
 * @param {string} root
 * @param {string} relative
 * @param {number} bytes
 */
function classifyFile(root, relative, bytes) {
  return classifyPath(relative, bytes, evidenceFor(root, relative, bytes));
}

/**
 * The files below a directory, bounded, with their sizes.
 *
 * @param {string} absolute
 * @param {string} relative
 * @param {{ relative: string, bytes: number }[]} out
 * @returns {{ relative: string, bytes: number }[]}
 */
function filesBelow(absolute, relative, out = []) {
  if (out.length >= MAX_VERDICT_FILES) return out;
  let dirents;
  try {
    dirents = fs.readdirSync(absolute, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const dirent of dirents) {
    if (out.length >= MAX_VERDICT_FILES) break;
    if (SKIPPED.has(dirent.name)) continue;
    const child = relative === '' ? dirent.name : `${relative}/${dirent.name}`;
    if (dirent.isDirectory()) filesBelow(path.join(absolute, dirent.name), child, out);
    else if (dirent.isFile()) {
      let bytes = 0;
      try {
        bytes = fs.statSync(path.join(absolute, dirent.name)).size;
      } catch {
        bytes = 0;
      }
      out.push({ relative: child, bytes });
    }
  }
  return out;
}

/**
 * What the file manager shows for one path.
 *
 * The verdict is the scanner's own classification with the scan's evidence, so
 * the tree and the report can never disagree about what counts as noise.
 *
 * A folder's name is not evidence (`dist` can hold hand-written scripts), so a
 * folder row is noise only when every file below it is output by the
 * classifier's own rules; then it offers the one rule that covers them all.
 *
 * @param {{ root: string, relative: string, type: 'dir' | 'file', bytes: number, rules: unknown[], state: object }} input
 */
function describe({ root, relative, type, bytes, rules, state }) {
  const skipped = state !== undefined ? state.skipped.get(relative) : undefined;
  const read = state !== undefined ? state.reads.get(relative) : undefined;

  let badge = type === 'dir' ? 'dir' : 'source';
  let reason = '';
  let classified = { suggestion: null };
  if (type === 'file') {
    classified = classifyFile(root, relative, bytes);
  } else {
    const files = filesBelow(path.join(root, relative), relative);
    const verdicts = files.map((file) => classifyFile(root, file.relative, file.bytes));
    const output = verdicts.filter((item) => item.noise !== undefined);
    if (files.length > 0 && output.length === verdicts.length) {
      badge = 'noise';
      reason = output[0].noise.reason;
      // A folder judged by the `generated` name is anchored when it sits at the
      // root: a bare `generated/` is an ignore pattern that matches such a
      // folder at any depth, and the report suggests `/generated/` for it.
      const generated = output.every((item) => item.noise.reason === 'generated file');
      classified = { suggestion: `${generated && relative.includes('/') === false ? '/' : ''}${relative}/` };
    }
  }
  if (classified.noise !== undefined) {
    badge = 'noise';
    reason = classified.noise.reason;
  } else if (classified.review !== undefined) {
    badge = 'review';
    reason = classified.review.reason;
  }

  // `classifyPath` already knows the widest rule that covers this file — `dist/`
  // for anything under it, `*.log` for logs, the exact name for a lockfile. The
  // panel offers that rule instead of one line per file, and only when the file
  // is not covered yet: proposing a rule that already exists teaches nothing.
  const ignored = Boolean(matchesAiignore(rules, relative));
  const suggestion = ignored === false && classified.suggestion !== null ? classified.suggestion : null;

  return {
    name: relative.split('/').pop(),
    path: relative,
    type,
    bytes,
    badge,
    reason,
    // `matchesAiignore` returns the rule that matched (or undefined); the panel
    // only needs to know whether one did.
    ignored,
    suggestion: badge === 'noise' ? suggestion : null,
    allowed: state !== undefined ? state.allowed.has(relative) : false,
    read: read !== undefined,
    blocked: skipped !== undefined,
    tries: skipped !== undefined ? skipped.attempts : 0,
    tokens: type === 'file' ? estimateTokens(bytes) : undefined
  };
}

/**
 * One directory, classified for the panel.
 *
 * @param {{ root: string, dir?: string, rules?: unknown[], state?: object }} input
 * @returns {object} `{ dir, parent, entries, truncated }` or `{ error }`.
 */
export function listDirectory({ root, dir = '', rules = [], state }) {
  const target = resolveDirectory(root, dir);
  if (target === null) return { error: 'outside-workspace' };

  let dirents;
  try {
    dirents = fs.readdirSync(target.absolute, { withFileTypes: true });
  } catch {
    return { error: 'not-a-directory' };
  }

  const entries = [];
  for (const dirent of dirents) {
    if (HIDDEN.has(dirent.name)) continue;
    const relative = target.relative === '' ? dirent.name : `${target.relative}/${dirent.name}`;
    const type = dirent.isDirectory() ? 'dir' : 'file';
    let bytes = 0;
    if (type === 'file') {
      try {
        bytes = fs.statSync(path.join(target.absolute, dirent.name)).size;
      } catch {
        bytes = 0;
      }
    }
    entries.push(describe({ root, relative, type, bytes, rules, state }));
  }

  entries.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
    if (a.type === 'dir') return a.name.localeCompare(b.name);
    return b.bytes - a.bytes;
  });

  const truncated = entries.length > MAX_ENTRIES;
  const parent = target.relative === '' ? null : target.relative.split('/').slice(0, -1).join('/');

  return {
    dir: target.relative,
    parent,
    entries: truncated ? entries.slice(0, MAX_ENTRIES) : entries,
    truncated,
    total: entries.length
  };
}
