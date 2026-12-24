/**
 * The facts of a kernel's refusal (`numerics/refusal.js` `KernelRefusal`) as
 * a test makes them up to read the words a method says of it: a value each,
 * a list of one where the fact is a list (the fields that split the cells
 * together, the batch of each, the names no protein has), and the value
 * wherever a fact of several parts holds a name.
 */

/** The facts that are a list, of every method's refusals. */
const LISTS = Object.freeze(new Set(['fields', 'batches', 'names']));

/**
 * The facts of several parts, of every method's refusals: the group of samples that all hold one category of a field,
 * and the samples left out for having no value of the fields asked for.
 *
 * @type {Readonly<Record<string, (value: unknown) => Object>>}
 */
const PARTS = Object.freeze({ one: value => ({ group: value, field: value, category: value }), without: value => ({ count: 2, fields: [value] }) });

/** The fact `key` of a refusal, made of `value`. */
export const factOf = (key, value) => (LISTS.has(key) ? [value] : PARTS[key]?.(value) ?? value);
