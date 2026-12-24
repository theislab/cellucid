/**
 * @fileoverview The facts of an analysis's result: what stands as a table
 * behind the (i) of its line. A fact with a tone is a caution, and there is
 * no other list of them: the line takes its color from the tones
 * (`ui/components/result-line.js`), and an agent is given the same words
 * with the result's rows (`describeResult`, `about.cautions`).
 *
 * Pure (importable in Node).
 * @module analysis/shared/result-facts
 */

/**
 * @typedef {{label: string, value: string, tone?: 'info'|'warning'|'danger'|null}} ResultFact - A word or two, and the
 *   sentence. `tone`: of a caution, what a reader must know before they trust the numbers
 * @typedef {{label: string, onClick: () => void}} ResultAction - A button under the table
 * @typedef {{text: string|readonly string[], facts?: ResultFact[], actions?: ResultAction[]}} ResultSay - What an analysis
 *   says of its result. `text`: of several, the fullest first; the line says the one that fits. Its tone is its facts'
 */

/**
 * The cautions among a result's facts, as an agent reads them with its rows
 * (`describeResult`): the words a person reads behind the line's (i).
 *
 * @param {ReadonlyArray<ResultFact>} facts
 * @returns {string[]}
 */
export const cautionsOf = facts => facts.filter(({ tone }) => tone !== null && tone !== undefined).map(({ label, value }) => `${label}: ${value}`);
