/**
 * @fileoverview A column of the cells made of what a table says of the
 * categories of another (`field.from-table`): each cell takes the value of
 * its category (the age of its donor), and one whose category has none, or
 * that has no category, has none. The column keeps the table's values
 * (`_operation.values`), so cells opened later take theirs, a donor's none
 * of whose cells was open before included.
 *
 * Pure.
 *
 * @module state/managers/field/table-column
 */

import { categoricalStorageForCodes, categoricalStorageForCount } from '../../../../data/categorical-storage-contract.js';
import { orderByName } from '../../../utils/category-order.js';

/**
 * The column's values, one a cell.
 *
 * @param {ArrayBufferView & ArrayLike<number>} codes - The category of each cell
 * @param {ReadonlyArray<number|null>} values - Each category's
 * @returns {Float32Array}
 */
export function numbersOfCells(codes, values) {
  const ofCode = Float32Array.from(values, value => value ?? NaN);
  const out = new Float32Array(codes.length);
  // A code past the last category is none (its storage's missing value).
  for (let cell = 0; cell < out.length; cell++) out[cell] = codes[cell] < ofCode.length ? ofCode[codes[cell]] : NaN;
  return out;
}

/**
 * The column's categories, by name, and the one of each cell.
 *
 * @param {ArrayBufferView & ArrayLike<number>} codes - The category of each cell
 * @param {ReadonlyArray<string|null>} values - Each category's
 * @returns {{categories: string[], codes: Uint8Array|Uint16Array|Uint32Array}}
 */
export function labelsOfCells(codes, values) {
  const distinct = [...new Set(values.filter(value => value !== null))];
  const categories = orderByName(distinct)?.map(at => distinct[at]) ?? distinct;
  const { TypedArrayClass, missingValue } = categoricalStorageForCount(categories.length, 'The values of a table');
  const place = new Map(categories.map((category, at) => [category, at]));
  const ofCode = values.map(value => place.get(value) ?? missingValue);
  const out = new TypedArrayClass(codes.length);
  for (let cell = 0; cell < out.length; cell++) out[cell] = codes[cell] < ofCode.length ? ofCode[codes[cell]] : missingValue;
  return { categories, codes: out };
}

/**
 * A table column with `cells` (ascending positions) given what the table
 * says of their categories in `source`; a cell that has a value keeps it.
 * Null where nothing changes.
 *
 * @param {{key: string, kind: string, codes?: ArrayBufferView, categories?: string[], values?: Float32Array, _operation: {values: Array<[string, string|number]>|null}}} field
 * @param {{categories: ReadonlyArray<string>, codes: ArrayBufferView}} source - Its categories as the file has them
 * @param {Uint32Array} cells
 * @returns {{codes: ArrayBufferView}|{values: Float32Array}|null}
 */
export function tableColumnGrown(field, source, cells) {
  const given = new Map(field._operation.values ?? []);
  if (given.size === 0) return null;
  const values = source.categories.map(category => given.get(category) ?? null);
  const isNumber = field.kind === 'continuous';
  const now = isNumber ? field.values : field.codes;
  const missing = isNumber ? NaN : categoricalStorageForCodes(field.codes, `User-defined field "${field.key}"`).missingValue;
  // A label renamed since is read off the cells that hold it (`open-cells.js` `derivedCodes`), not from the table.
  const ofCode = values.map(value => (value === null ? missing : isNumber ? value : (at => (at < 0 ? missing : at))(field.categories.indexOf(value))));
  let out = null;
  for (const cell of cells) {
    if (!Object.is(now[cell], missing)) continue;
    const code = source.codes[cell];
    const value = code < ofCode.length ? ofCode[code] : missing;
    if (Object.is(value, missing)) continue;
    out ??= now.slice();
    out[cell] = value;
  }
  return out === null ? null : isNumber ? { values: out } : { codes: out };
}
