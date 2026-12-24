/**
 * @fileoverview The fields of the cells that say something of the samples:
 * the same value in every cell of a sample, more than one value over them,
 * and of categories at most half as many as samples. A field of more
 * categories tells every sample from every other (their names do), so
 * whatever it is held against it seems to explain.
 *
 * Two such fields may part the samples alike (a tissue and its ontology
 * term): they are one row, under the first of the names a person reads.
 *
 * Pure (importable in Node).
 *
 * @module analysis/stats/sample-fields
 */

import { fieldOfUnits } from './sample-units.js';
import { saysTheSame } from './share-explained.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { missingCategoryCode } from '../../../data/categorical-storage-contract.js';

/**
 * Why a field of the cells is none of the samples': it `differs` within one,
 * every sample has the `same` value (or none has any), or it has `many`
 * categories.
 *
 * @typedef {'differs'|'same'|'many'} NotOfSamples
 */

/**
 * What a field says of each sample, or why it is none of theirs.
 *
 * @param {{cellUnit: Int32Array, unitCount: number}} samples - Each cell's sample (`sampleUnits`)
 * @param {{codes: ArrayLike<number>, missingCode: number}|{values: ArrayLike<number>}} field
 * @returns {{ofSamples: Int32Array|Float64Array, why: null}|{ofSamples: null, why: NotOfSamples, sample: number, categories: number}}
 *   `sample`: the first whose cells hold several values (−1: none does)
 */
export function fieldOfSamples(samples, field) {
  const { ofUnit, differsIn } = fieldOfUnits(samples, field);
  if (differsIn >= 0) return { ofSamples: null, why: 'differs', sample: differsIn, categories: 0 };
  const held = new Set(ofUnit instanceof Int32Array ? ofUnit.filter(code => code >= 0) : ofUnit.filter(value => !Number.isNaN(value)));
  if (held.size < 2) return { ofSamples: null, why: 'same', sample: -1, categories: held.size };
  if (ofUnit instanceof Int32Array && 2 * held.size > samples.unitCount) return { ofSamples: null, why: 'many', sample: -1, categories: held.size };
  return { ofSamples: ofUnit, why: null };
}

/**
 * What was found of fields the page holds (`knownToDiffer`), by the samples' codes and the field's own array, while the
 * others are the same.
 * @type {WeakMap<ArrayLike<number>, WeakMap<ArrayLike<number>, {of: unknown[], differs: boolean}>>}
 */
const FOUND = new WeakMap();

/**
 * Whether a field of the page is known to differ within a sample, with
 * nothing read for it: the page holds them all, and two cells of one sample
 * hold two values. The pass ends at the first such sample, which a field of
 * the cells has near its start; what it found is kept with the arrays.
 *
 * @typedef {{loaded?: boolean, codes?: ArrayLike<number>|null, categories?: ReadonlyArray<unknown>|null, values?: ArrayLike<number>|null}} PageField
 * @param {PageField|null} field
 * @param {ReadonlyArray<PageField|null>} parted - The fields that part the cells into samples: that of the samples, and
 *   what a sample may have several of in the test (the conditions compared), each of them a sample of its own there
 * @returns {boolean} False too where one of them is not read, or is a number
 */
export function knownToDiffer(field, parted) {
  const held = field?.loaded === true ? field.codes ?? field.values ?? null : null;
  if (held === null || !parted.every(by => by?.loaded === true && by.codes?.length === held.length && Array.isArray(by.categories))) return false;
  const found = FOUND.get(parted[0].codes) ?? new WeakMap();
  FOUND.set(parted[0].codes, found);
  const kept = found.get(held);
  const of = [field.categories, ...parted.flatMap(({ codes, categories }) => [codes, categories])];
  if (kept !== undefined && kept.of.length === of.length && kept.of.every((one, at) => one === of[at])) return kept.differs;
  const differs = differsWithin(held, field.codes ? missingCategoryCode(held) : NaN, parted.map(({ codes, categories }) => ({ codes, count: categories.length, missing: missingCategoryCode(codes) })));
  found.set(held, { of, differs });
  return differs;
}

/** Whether two cells alike in every one of `parted` hold two values. */
function differsWithin(held, noValue, parted) {
  const partCount = parted.reduce((product, { count }) => product * count, 1);
  /** The first value of each part: a slot a part, or where there would be more of them than cells, those met. */
  const slots = partCount <= held.length ? new Float64Array(partCount).fill(NaN) : null;
  const met = new Map();
  cells: for (let cell = 0; cell < held.length; cell++) {
    const value = held[cell];
    if (value === noValue || Number.isNaN(value)) continue;
    let part = 0;
    for (const { codes, count, missing } of parted) {
      if (codes[cell] === missing) continue cells;
      part = part * count + codes[cell];
    }
    const first = slots === null ? met.get(part) ?? NaN : slots[part];
    if (!Number.isNaN(first)) {
      if (first !== value) return true;
    } else if (slots === null) met.set(part, value);
    else slots[part] = value;
  }
  return false;
}

/**
 * Why a field is none of the samples', in a few words; null for one that is.
 *
 * @param {{why: NotOfSamples|null, categories?: number}} told - As `fieldOfSamples` says it
 * @param {number} samples - How many there are
 * @returns {string|null}
 */
export function whyNotOfSamples(told, samples) {
  if (told.why === null) return null;
  if (told.why === 'differs') return 'differs within a sample';
  if (told.why === 'same') return told.categories === 0 ? 'no sample has a value' : 'the same in every sample';
  return `${formatCountOf(told.categories, 'category', 'categories')} for ${formatCountOf(samples, 'sample')}`;
}

/**
 * Fields that part the samples alike, as one: the first in order whose name
 * is not an id's, with the others' names.
 *
 * @template {{name: string, ofSamples: Int32Array|Float64Array}} F
 * @param {ReadonlyArray<F>} fields
 * @param {(name: string) => boolean} isIdentifier
 * @returns {Array<F & {same: string[]}>} In the order of each one's first
 */
export function fieldsToldApart(fields, isIdentifier) {
  /** @type {F[][]} */
  const groups = [];
  for (const field of fields) {
    const group = groups.find(([first]) => saysTheSame(first.ofSamples, field.ofSamples));
    if (group === undefined) groups.push([field]);
    else group.push(field);
  }
  return groups.map(group => {
    const named = group.find(({ name }) => !isIdentifier(name)) ?? group[0];
    return { ...named, same: group.filter(field => field !== named).map(({ name }) => name) };
  });
}
