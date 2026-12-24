/**
 * @fileoverview Which of two groups a number is over, and how that is said:
 * the one rule of it, for every analysis and method that compares two groups.
 *
 * One of the two is the reference, and the number is the other's over it: a
 * ratio, a difference or a statistic above 0 is more of the other. The
 * reference is the one chosen as such (a Reference, Differential expression's
 * Group B, a screen's control). Where none is, it is the one whose name says
 * it is the control, the healthy or the time before, and where no name says
 * so the one listed first (`app/utils/field-roles.js` `referenceAmong`, which
 * every form asks through the data layer). A field's categories stand as its
 * legend lists them, highlight pages as their panel does.
 *
 * What is compared is always named first, and the reference after it.
 *
 * @module words/over-reference
 */

/**
 * Two of a kind as they are listed, as a test takes them and its words name
 * them: what is compared, then its reference.
 *
 * @template T
 * @param {ReadonlyArray<T>} listed - The two
 * @param {number} [reference] - The place of the reference among them; a result lists its reference first
 * @returns {[T, T]}
 */
export const comparedFirst = (listed, reference = 0) => [listed[1 - reference], listed[reference]];

/** A comparison's name, in a title, a list and beside a number: "after over before". */
export const overReference = (/** @type {string} */ compared, /** @type {string} */ reference) => `${compared} over ${reference}`;

/** The same of several, each compared with the one reference, by what they are: "each condition over before". */
export const eachOverReference = (/** @type {string} */ of, /** @type {string} */ reference) => `each ${overReference(of, reference)}`;

/** The same of two groups a person chose side by side, in a title: "T cells vs B cells". */
export const versusReference = (/** @type {string} */ compared, /** @type {string} */ reference) => `${compared} vs ${reference}`;

/** The same in a sentence: "after against before". */
export const againstReference = (/** @type {string} */ compared, /** @type {string} */ reference) => `${compared} against ${reference}`;

/** The same in a file's and an agent's column: "after_over_before". */
export const columnOverReference = (/** @type {string} */ compared, /** @type {string} */ reference) => `${compared}_over_${reference}`;

/** What is above 0 and below it, at the two ends of a scale: "more after", "more before". */
export const endsOver = (/** @type {string} */ compared, /** @type {string} */ reference) => ({ above: `more ${compared}`, below: `more ${reference}` });

/** The same of a scale whose ends say nothing by themselves: "Above 0: more after. Below 0: more before", without its full stop. */
export const zeroBetween = (/** @type {{above: string, below: string}} */ { above, below }) => `Above 0: ${above}. Below 0: ${below}`;

/** What a number's sign says: "above 0, more in after". */
export const aboveZero = (/** @type {string} */ compared, more = 'more') => `above 0, ${more} in ${compared}`;
