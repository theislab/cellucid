/**
 * @fileoverview The new columns of Add from a table (`from-table-dialog.js`)
 * as a person fills them: what each says of every category of the field, as
 * text, what it is read as, what stands in its way, and the parameters of
 * `field.from-table` they make together.
 *
 * Pure: no page.
 *
 * @module ui/modules/from-table-columns
 */

import { readColumn } from '../../../data/category-table.js';
import { numberOfText, numbersInWording } from '../../../utils/label-numbers.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { fieldOfSamples, whyNotOfSamples } from '../../analysis/stats/sample-fields.js';

/**
 * A column to be made.
 *
 * @typedef {object} NewColumn
 * @property {string} name
 * @property {boolean} on - Whether it is made
 * @property {'table'|'labels'|'hand'} origin
 * @property {Array<string|null>} texts - What was given of each category, null for nothing
 * @property {Map<number, string>} typed - What the person typed instead, by category
 * @property {Map<number, string[]>} differ - The categories of which the table says several things, with them
 * @property {string} separator - The table's
 * @property {'continuous'|'categorical'|null} kind - What the person chose; null: what it reads as
 * @property {'.'|','|null} decimal - The mark before the decimals, where the person chose it
 * @property {string|null} labels - The wording of the category names its numbers were read in
 */

/** @returns {NewColumn} */
export function newColumn(categories, given = {}) {
  return { name: '', on: true, origin: 'hand', texts: categories.map(() => null), typed: new Map(), differ: new Map(), separator: '', kind: null, decimal: null, labels: null, ...given };
}

/** The number each category's name says in one wording, as a column. */
export function columnOfLabels(categories, wording, name) {
  const texts = numbersInWording(categories, wording).map(number => (Number.isNaN(number) ? null : String(number)));
  return newColumn(categories, { name, origin: 'labels', labels: wording, kind: 'continuous', decimal: '.', texts });
}

/** What the column says of each category now: what was typed, else what was given. */
export function textsOf(column) {
  return column.texts.map((text, category) => (column.typed.has(category) ? column.typed.get(category).trim() || null : text));
}

/** The categories of which the table says several things, none typed instead. */
const differing = column => [...column.differ.keys()].filter(category => !column.typed.has(category));

/** Whether the column is one to make: on, with a value, none of a category of which the table says several things, and its numbers read one way. */
export function isMade(column) {
  if (!column.on || differing(column).length > 0) return false;
  const { asks, values } = readOf(column);
  return !asks && values.some(value => value !== null);
}

/** A text as the label of a category: one line. */
const labelOf = text => text.replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').replace(/[\s\p{Cc}]+/gu, ' ').trim();

/**
 * What the column is read as now.
 *
 * @param {NewColumn} column
 * @returns {{kind: 'continuous'|'categorical', canBeNumbers: boolean, values: Array<number|string|null>, words: string[],
 *   twoWays: string|null, decimal: '.'|','|null, asks: boolean}}
 *   `values`: one a category, null for none; `words`: of a column of numbers, what is none, each once; `twoWays`: a number that
 *   could be another one ("1,250"), read by `decimal`; `asks`: which of the two only the person can say
 */
export function readOf(column) {
  const texts = textsOf(column);
  const { kind: likely, numbers, twoWays, decimal } = readColumn(texts, column.separator, column.decimal);
  const kind = numbers === null ? 'categorical' : column.kind ?? likely;
  if (kind === 'categorical') return { kind, canBeNumbers: numbers !== null, twoWays, decimal, asks: false, values: texts.map(text => (text === null ? null : labelOf(text) || null)), words: [] };
  return {
    kind, canBeNumbers: true, twoWays, decimal, asks: twoWays !== null && decimal === null,
    values: numbers.map(number => (Number.isNaN(number) ? null : number)),
    words: [...new Set(texts.filter((text, category) => text !== null && Number.isNaN(numbers[category])))],
  };
}

/**
 * The parameters of `field.from-table` the columns that are on make: null
 * while none has a value. A column read from the labels stays so (another
 * file's labels are then read again), with a row only for what was typed.
 *
 * @param {string} fieldKey
 * @param {ReadonlyArray<string>} categories
 * @param {ReadonlyArray<NewColumn>} columns
 * @param {string|null} from - What the table was, in words
 */
export function factsParamsOf(fieldKey, categories, columns, from) {
  const made = columns.filter(isMade).map(column => ({ column, ...readOf(column) }));
  if (made.length === 0) return null;
  const given = made.map(({ column, kind, values }) => {
    if (column.labels === null || kind !== 'continuous') return { values, labels: null };
    const said = numbersInWording(categories, column.labels);
    // A number taken out by hand is said by no wording: its rows then say them all.
    if (said.some((number, category) => !Number.isNaN(number) && values[category] === null)) return { values, labels: null };
    return { values: values.map((value, category) => (value === said[category] ? null : value)), labels: column.labels };
  });
  return {
    field: { source: 'obs', key: fieldKey },
    columns: made.map(({ column, kind }, at) => ({ name: column.name.trim(), kind, ...(given[at].labels === null ? {} : { labels: given[at].labels }) })),
    rows: categories.map((category, at) => ({ category, values: given.map(({ values }) => values[at]) })).filter(({ values }) => values.some(value => value !== null)),
    ...(from === null ? {} : { from }),
  };
}

/**
 * Why the column is not made though it is on, in a few words; null: it is.
 *
 * @param {NewColumn} column
 * @param {ReadonlyArray<string>} categories
 */
export function whyNotMade(column, categories) {
  const several = differing(column);
  if (several.length === 0) {
    const { asks, twoWays } = readOf(column);
    if (asks) return `not added: does ${twoWays} mean ${['.', ','].map(decimal => numberOfText(twoWays, { decimal })).sort((left, right) => right - left).join(' or ')}?`;
    return isMade({ ...column, on: true }) ? null : 'no value yet';
  }
  const [first] = several;
  return `not added: ${categories[first]} has ${column.differ.get(first).slice(0, 2).join(' and ')}${several.length === 1 ? '' : `; ${formatCountOf(several.length - 1, 'other')} too`}`;
}

/**
 * What is wrong with the name of a column to be made, in a few words; null: nothing.
 *
 * @param {NewColumn} column
 * @param {ReadonlyArray<NewColumn>} columns
 * @param {(name: string, kind: string) => boolean} isTaken - Whether a field that is not replaced has the name
 */
export function whyNotNamed(column, columns, isTaken) {
  const name = column.name.trim();
  if (name === '') return 'needs a name';
  if (columns.some(other => other !== column && isMade(other) && other.name.trim() === name)) return 'two columns of this name';
  return isTaken(name, readOf(column).kind) ? 'a field has this name' : null;
}

/** What the column holds, in a few words: "16 values", "13 numbers, none for >89", "13 numbers (1,250 is 1.25)". */
export function heldBy(column) {
  const { kind, values, words, twoWays, decimal } = readOf(column);
  const held = values.filter(value => value !== null).length;
  if (kind === 'categorical') return formatCountOf(held, 'value');
  const without = words.length === 0 ? '' : `, none for ${words.slice(0, 3).join(', ')}${words.length > 3 ? ` and ${words.length - 3} more` : ''}`;
  const read = twoWays === null ? twoWays : String(numberOfText(twoWays, { decimal }));
  return `${formatCountOf(held, 'number')}${read === twoWays ? '' : ` (${twoWays} is ${read})`}${without}`;
}

/**
 * The samples' share of each category, as few cells as say it: one of every
 * sample with every category it has cells of.
 *
 * @param {{codes: ArrayLike<number>, missingCode: number}} samples
 * @param {{codes: ArrayLike<number>, missingCode: number}} field
 * @returns {{samples: {cellUnit: Int32Array, unitCount: number}, categoryOf: Int32Array}}
 */
export function samplesByCategory(samples, field) {
  /** @type {Map<number, Set<number>>} */
  const categoriesOf = new Map();
  for (let cell = 0; cell < samples.codes.length; cell++) {
    const sample = samples.codes[cell];
    if (sample === samples.missingCode) continue;
    let of = categoriesOf.get(sample);
    if (of === undefined) categoriesOf.set(sample, of = new Set());
    of.add(field.codes[cell] === field.missingCode ? -1 : field.codes[cell]);
  }
  const pairs = [...categoriesOf.values()].flatMap((categories, unit) => [...categories].map(category => [unit, category]));
  return {
    samples: { cellUnit: Int32Array.from(pairs, ([unit]) => unit), unitCount: categoriesOf.size },
    categoryOf: Int32Array.from(pairs, ([, category]) => category),
  };
}

/** Whether Samples will list the column by itself, or why not (`fieldOfSamples`). */
export function saidOfSamples({ samples, categoryOf }, column) {
  const { kind, values } = readOf(column);
  const labels = [...new Set(values)].filter(value => value !== null);
  const ofPair = category => (category < 0 ? null : values[category]);
  const field = kind === 'categorical'
    ? { codes: Int32Array.from(categoryOf, category => labels.indexOf(ofPair(category))), missingCode: -1 }
    : { values: Float64Array.from(categoryOf, category => ofPair(category) ?? NaN) };
  const why = whyNotOfSamples(fieldOfSamples(samples, field), samples.unitCount);
  return why === null ? 'Samples will list it' : `not listed by Samples: ${why}`;
}
