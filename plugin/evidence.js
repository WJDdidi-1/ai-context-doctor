import doctor from 'ai-context-doctor';

// How long one answer about a path stays valid. Git is only asked for a
// member of a build directory (an ignored `dist/app.js`), never for source.
const CACHE_MS = 5000;
const CACHE_MAX = 5000;
const cache = new Map();

/**
 * The evidence the scanner would collect for one path: what git says about it
 * (tracked, ignored, untracked), whether it is binary, and the build directory
 * it sits in. `null` when there is nothing to say — an ordinary source file,
 * or a library older than 0.9.0, which has no `evidenceForPath`.
 *
 * With the evidence the guard and the file tree give the same answer as the
 * CLI for the same repository. Without it (no git metadata, git not
 * installed) a plain script under `dist/` is no longer called noise: it is
 * "unsure", and the panel leaves it alone.
 *
 * @param {string} root Absolute workspace root.
 * @param {string} relative Path below the root, with `/`.
 * @param {number} bytes File size.
 * @returns {object | null}
 */
export function evidenceFor(root, relative, bytes = 0) {
  const ask = doctor.evidenceForPath;
  if (typeof ask !== 'function') return null;
  const key = `${root}\0${relative}`;
  const now = Date.now();
  const cached = cache.get(key);
  if (cached !== undefined && now - cached.at < CACHE_MS) return cached.value;
  const value = ask(root, relative, bytes);
  cache.set(key, { at: now, value });
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return value;
}

/** Test seam. */
export function resetEvidenceCache() {
  cache.clear();
}
