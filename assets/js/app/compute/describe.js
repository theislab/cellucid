/**
 * @fileoverview A result's recipe in words: what it was computed from, a
 * row each, as its details table shows it and `compute.result` answers it.
 *
 * A row names a value of the recipe by the label of the option it is
 * (`Resolution`), or, for a value a rule derived, by the label the method
 * gives it (`recorded`: `Trees`, `Columns searched`). Pure: importable in
 * Node.
 *
 * @module app/compute/describe
 */

import { describeValue } from '../analysis/options/option-schema.js';
import { formatCount, formatCountOf } from '../../utils/format-units.js';
import { upperFirst } from '../../utils/text-case.js';
import { resultMethodOf } from './methods/index.js';

/** A recipe value as text: a number as it is, a truth as yes or no, anything else as JSON. */
function valueWords(value) {
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

/**
 * The rows of a recipe.
 *
 * @param {{method: string, params: Record<string, unknown>, inputs: Array<{role: string, slot: string|null, key: string,
 *   from: {file?: string, result?: string}, columns: [number, number]|null}>, scope: {cells: string|null, n: number},
 *   seed: number|null, keys: Record<string, string>}} recipe
 * @returns {Array<{name: string, value: string}>}
 */
export function recipeRows(recipe) {
  const method = resultMethodOf(recipe.method);
  // A pushed array's method names no scanpy function: nothing computed it here.
  const rows = [{ name: 'Method', value: method.scanpy === null ? upperFirst(method.title) : `${upperFirst(method.title)} (sc.${method.scanpy})` }];
  for (const [key, value] of Object.entries(recipe.params)) {
    const entry = method.options.keys.includes(key) ? method.options.entry(key) : null;
    const label = entry?.label ?? method.recorded[key];
    if (label === undefined) throw new TypeError(`Method '${method.id}' records '${key}' in a recipe and gives it no label (recorded).`);
    rows.push({ name: label, value: entry === null ? valueWords(value) : describeValue(entry, value) });
  }
  for (const input of recipe.inputs) {
    const declared = method.inputs.find(candidate => candidate.role === input.role);
    const label = declared?.option === null || declared === undefined ? upperFirst(input.role) : method.options.entry(declared.option).label;
    const columns = input.columns === null ? '' : `, columns ${input.columns[0]} to ${input.columns[1] - 1}`;
    const from = typeof input.from.result === 'string' ? 'computed' : 'stored in the file';
    rows.push({ name: label, value: `${input.slot}['${input.key}']${columns} (${from})` });
  }
  rows.push({ name: 'Cells', value: recipe.scope.cells === null ? `${formatCount(recipe.scope.n)} (every cell of the file)` : formatCountOf(recipe.scope.n, 'cell') });
  if (recipe.seed !== null) rows.push({ name: 'Seed', value: String(recipe.seed) });
  // The outputs the recipe wrote (a pushed result holds one of its method's).
  rows.push({ name: 'Written as', value: method.outputs.filter(output => Object.hasOwn(recipe.keys, output.role)).map(output => `${output.slot}['${recipe.keys[output.role]}']`).join(', ') });
  return rows;
}
