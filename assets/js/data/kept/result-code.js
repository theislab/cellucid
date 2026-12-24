/**
 * What code is behind the values of a result, computed (Compute's) or an
 * analysis's, as one text.
 *
 * A result's id is the hash of its recipe: what was asked. Which code
 * answered is not in it, and a mend of a method changes its values under the
 * same id. So the values say it themselves, by their **code**: each method
 * behind them with the fingerprint of its code (`<method>:<fingerprint>`,
 * `scripts/kept-code-fingerprints.mjs`), the result's own method and those
 * of every computed result it read, sorted, each once, a space between. An
 * analysis's result has one the same way, by the analysis's name
 * (`analysis/shared/result-provenance.js` records it). An
 * array a notebook pushed has none of this app's code behind it: its code
 * is the empty text.
 *
 * Values read while parts of a dataset's file were missing, taken as zero
 * (`data/anndata/missing-parts.js`), are other values under the same id too:
 * their code also names that reading, by its mark (`partsMissingCode`), so
 * they answer for nothing once the parts are there, or in another visit.
 *
 * Values answer for a result when its id **and** its code are the same as
 * asked: one comparison of two texts, made by every place that holds values
 * (the computed store, the mounted view, a session file, a saved AnnData).
 * A code is made of the codes of the values that were read (`resultCode`),
 * never looked up again from the recipe, so it stays true wherever the
 * values travel. Whether values are of this app's code as it is now is read
 * from their code alone (`otherCodeOf`), without the results they came from.
 *
 * @module data/kept/result-code
 */

import { KEPT_CODE_FINGERPRINTS } from '../anndata/transcode/kept-code-fingerprints.js';
import { ContractError } from '../../utils/errors.js';

/** The form of a code: `<method>:<fingerprint>` for each method behind the values, a space between; empty for none. */
export const RESULT_CODE_PATTERN = /^([a-z0-9-]+:[0-9a-f]{16}( [a-z0-9-]+:[0-9a-f]{16})*)?$/;

/** The fingerprint of the code that decides the values of a method or an analysis now; null for a method that computes nothing here. */
function methodFingerprint(method) {
  const kind = `compute:${method}`;
  return Object.hasOwn(KEPT_CODE_FINGERPRINTS, kind) ? KEPT_CODE_FINGERPRINTS[kind] : null;
}

/** What stands in a method's place in the part of a code that names a reading with parts of the file missing. */
const PARTS_MISSING = 'parts-missing';

const partsOf = code => (code === '' ? [] : code.split(' '));
const methodPartsOf = code => partsOf(code).filter(part => !part.startsWith(`${PARTS_MISSING}:`));

/** Everything behind values of the codes `codes` together, as one code. */
export const codesTogether = codes => [...new Set([...codes].flatMap(partsOf))].sort().join(' ');

/** The code of values read while parts of the file were missing: that reading's `mark` (`missing-parts.js`). */
export const partsMissingCode = mark => `${PARTS_MISSING}:${mark}`;

/** The marks of the readings with parts missing behind values of `code`; none for values read whole. */
export const partsMissingIn = code => partsOf(code).filter(part => part.startsWith(`${PARTS_MISSING}:`)).map(part => part.slice(PARTS_MISSING.length + 1));

/**
 * The code of the values `method` makes now from values of the codes `read`.
 *
 * @param {string} method - A method of Compute, or an analysis as the actions name it
 * @param {Iterable<string>} [read] - The code of each computed result it reads
 * @returns {string}
 */
export function resultCode(method, read = []) {
  const own = methodFingerprint(method);
  return codesTogether([own === null ? '' : `${method}:${own}`, ...read]);
}

/**
 * The methods behind values of `code` whose code is another now (or that
 * are here no more), each once; empty for values of today's code.
 *
 * @param {string} code
 * @returns {string[]}
 */
export function otherCodeOf(code) {
  const others = methodPartsOf(code).map(part => part.split(':')).filter(([method, fingerprint]) => methodFingerprint(method) !== fingerprint);
  return [...new Set(others.map(([method]) => method))];
}

/** The methods behind values of `code`. */
export const methodsOf = code => [...new Set(methodPartsOf(code).map(part => part.slice(0, part.indexOf(':'))))];

/** Whether `code` is the code of a result's values. */
export const isResultCode = code => typeof code === 'string' && RESULT_CODE_PATTERN.test(code);

/** `code`, refused unless it is the code of a result's values. */
export function requireResultCode(code) {
  if (!isResultCode(code)) throw new ContractError('computed-result-code', 'The values of a result name the code behind them: each method with its fingerprint.');
  return code;
}
