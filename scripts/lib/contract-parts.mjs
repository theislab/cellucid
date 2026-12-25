/**
 * The contract suite in parts: `npm test -- --part=k/n` runs one of them, as
 * the test workflow does, a machine a part; with `--of-the-machine`, a part of
 * the files that ask something of the machine
 * (`scripts/lib/machine-contracts.mjs`).
 *
 * A part is every n-th file of the sorted list. The files that take minutes
 * are the numbered shares of one test (`…-1-of-2`, `…-2-of-2`) and the
 * families named alike (`compute-validation-…`), so neighbors in the list go
 * to different parts, and the parts come out alike without a record of times
 * that a new file would leave behind (the decision record of testing has what
 * each part takes on each system). Every file is in exactly one part.
 *
 * @module scripts/lib/contract-parts
 */
import { ContractError } from '../../assets/js/utils/errors.js';

/**
 * The files of part `part` (`k/n`) of `files`.
 *
 * @param {ReadonlyArray<string>} files - Sorted
 * @param {string} part
 * @returns {string[]}
 */
export function filesOfPart(files, part) {
  const [, k, n] = /^([1-9]\d*)\/([1-9]\d*)$/.exec(part) ?? [];
  if (k === undefined || Number(k) > Number(n)) {
    throw new ContractError('test-part-form', `--part is k/n with k from 1 to n, as 2/3, not "${part}".`);
  }
  return files.filter((_, index) => index % Number(n) === Number(k) - 1);
}
