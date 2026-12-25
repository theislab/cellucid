/**
 * A file's name from a folder, written with '/' on every system.
 *
 * `path.relative()` separates with `\` on Windows, so a name it gives and a
 * list, a pattern or a key that says `app/main.js` never meet there. The
 * scripts and tests name a file through this one function
 * (`tests/other-systems-contract.test.mjs`).
 *
 * @module scripts/lib/relative-path
 */
import path from 'node:path';

/**
 * `file` from `folder`, '/'-separated.
 *
 * @param {string} folder
 * @param {string} file
 * @returns {string}
 */
export function relativePath(folder, file) {
  return path.relative(folder, file).split(path.sep).join('/');
}
