/**
 * A file or folder of a sibling repository, for a contract that reads one: where it is, and that CI has it too. The
 * Node job of `.github/workflows/test.yml` checks out a part of each sibling, so a contract that reads a path outside
 * that part would pass beside a whole checkout and fail on every CI job.
 */
import assert from 'node:assert/strict';
import path from 'node:path';

import { siblingRoot } from '../../scripts/shared-files.mjs';
import { checkoutOf, readWorkflow } from './workflow.mjs';

const NODE_JOB = readWorkflow('test.yml').jobs.node;

/** The patterns of a checkout's `sparse-checkout`, in order. */
export const sparsePatterns = checkout => checkout['sparse-checkout'].split('\n').map(line => line.trim()).filter(Boolean);

/** Whether a no-cone sparse-checkout `pattern` (`*` within a name, `**` across folders, a folder's whole with `/` at its end) holds `file`. */
export function holds(pattern, file) {
  const source = pattern.replace(/^\//, '').split('**/').map(part => part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]*')).join('(?:.*/)?');
  return new RegExp(`^${source}${pattern.endsWith('/') ? '' : '$'}`).test(file);
}

/**
 * Where `file` of `repository` is (a folder read whole ends in `/`); null when the repository is not there
 * (`skipAbsentSibling`). A path the Node job does not check out fails the test.
 */
export function siblingFile(repository, file) {
  assert.ok(sparsePatterns(checkoutOf(NODE_JOB, repository)).some(pattern => holds(pattern, file)),
    `the Node job of .github/workflows/test.yml does not check out ${repository}'s ${file}: add it to the sparse-checkout there`);
  const root = siblingRoot(repository);
  return root === null ? null : path.join(root, file);
}
