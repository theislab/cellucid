/**
 * The code said to be behind a golden's values, in the form
 * `data/kept/result-code.js` gives it: the fingerprint of each method is made
 * of its name alone. No version of a kernel has it, so a mend of one changes
 * no byte of a golden.
 */

import { createHash } from 'node:crypto';

/**
 * @param {string} method - A method of Compute, or an analysis
 * @param {Iterable<string>} [read] - The code of each result it read
 */
export function goldenCodeOf(method, read = []) {
  const own = `${method}:${createHash('sha256').update(`golden ${method}`).digest('hex').slice(0, 16)}`;
  return [...new Set([own, ...[...read].flatMap(code => code.split(' '))])].sort().join(' ');
}
