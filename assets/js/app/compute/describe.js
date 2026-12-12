/**
 * @fileoverview A result's recipe in words: what it was computed from, a
 * row each, as its details table shows it and `compute.result` answers it.
 *
 * A row names a value of the recipe by the label of the option it is
 * (`Resolution`), or, for a value a rule derived, by the label the method
 * gives it (`recorded`: `Trees`, `Columns searched`). An input says what it
 * read in the words of its kind (`INPUT_KINDS`): an element by its slot and
 * key, a matrix as Data mapping names it, a result by its name, a gene list
 * by the names its genes were found by. An input
 * named by an option the recipe records (a root, the groups, the gene
 * families) is said in that option's row, after its value ("Ductal
 * (cell_type), its earliest cell; obs['cell_type'] (stored in the file)"),
 * so every row has a name of its own. Pure: importable in Node.
 *
 * @module app/compute/describe
 */

import { describeValue } from '../analysis/options/option-schema.js';
import { expressionMatrixName } from '../../data/data-mapping.js';
import { matrixValue, varAxisOf } from '../../data/anndata/element-slots.js';
import { formatCount, formatCountOf } from '../../utils/format-units.js';
import { upperFirst } from '../../utils/text-case.js';
import { inputOfRole, outputsOf } from './methods/define-method.js';
import { referenceWords, resultMethodOf } from './methods/index.js';
import { ContractError } from '../../utils/errors.js';

/**
 * A recipe value as text: a number as it is, a truth as yes or no, the
 * totals a normalising method read as where they are from, anything else as
 * JSON.
 */
function valueWords(key, value) {
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'string') return value;
  if (key === 'totals' && value !== null && typeof value === 'object') {
    return value.source === 'stored' ? `from obs['${value.key}'] (stored)` : 'summed from the matrix';
  }
  return JSON.stringify(value);
}

/** Where an input's values are from, in words. */
const fromWords = input => (typeof input.from.result === 'string' ? 'computed' : 'stored in the file');

/**
 * One input of a recipe, in the words of its kind: one that read nothing (a
 * labeling or a gene selection left to Automatic with none found, Leiden's
 * categories to refine left to none) says what the run took instead (the
 * input's own words, else its kind's: `define-method.js` `none`).
 */
function inputWords(input, declared) {
  switch (input.slot) {
    case 'X':
    case 'raw':
    case 'layers':
      return `${expressionMatrixName(matrixValue({ slot: input.slot, key: input.key, modality: input.modality }))} (${fromWords(input)})`;
    default:
      break;
  }
  if (Array.isArray(input.patterns)) {
    const names = input.key === null ? 'var_names' : `var['${input.key}']`;
    return `gene families ${input.patterns.map(pattern => pattern.family).join(', ')} by ${names}`;
  }
  // A gene list (its genes are its option's value) is found by the gene names of the axis read: a column of them, or
  // the axis's index where none is named.
  if (declared?.kind === 'geneList') return `its genes found by ${input.key === null ? `${input.slot}_names` : `${input.slot}['${input.key}']`}`;
  if (input.key === null) {
    const none = declared?.none ?? null;
    if (none === null) throw new ContractError('recipe-input-reads', `A recipe's ${declared?.kind ?? 'unknown'} input reads something: its key is not null.`);
    return none;
  }
  if (input.keys !== undefined) return `${Object.values(input.keys).map(key => `${input.slot}/${key}`).join(', ')} (${fromWords(input)})`;
  const columns = input.columns === null || input.columns === undefined ? '' : `, columns ${input.columns[0]} to ${input.columns[1] - 1}`;
  return `${input.slot}['${input.key}']${columns} (${fromWords(input)})`;
}

/**
 * The rows of a recipe.
 *
 * @param {{method: string, params: Record<string, unknown>, inputs: Array<{role: string, slot: string, key: string|null,
 *   modality?: string|null, from: {file?: string, result?: string}, columns?: [number, number]|null, keys?: Record<string, string>,
 *   patterns?: Array<{family: string}>}>, scope: {cells: string|null, n: number}, seed: number|null, keys: Record<string, string>}} recipe
 * @returns {Array<{name: string, value: string}>}
 */
export function recipeRows(recipe) {
  const method = resultMethodOf(recipe.method);
  // A pushed array's method stands for nothing: nothing computed it here.
  const reference = referenceWords(method, recipe.params);
  const rows = [{ name: 'Method', value: reference === null ? upperFirst(method.title) : `${upperFirst(method.title)} (${reference})` }];
  // What each input read, in words, by the option that names it; an input of no option, or of one the recipe does not
  // record, is a row of its own.
  const readBy = new Map();
  const ownRows = [];
  for (const input of recipe.inputs) {
    const declared = inputOfRole(method, input.role);
    const words = inputWords(input, declared);
    const option = declared?.option ?? null;
    if (option !== null && Object.hasOwn(recipe.params, option)) readBy.set(option, [...(readBy.get(option) ?? []), words]);
    else ownRows.push({ name: option === null ? upperFirst(input.role) : method.options.entry(option).label, value: words });
  }
  for (const [key, value] of Object.entries(recipe.params)) {
    const entry = method.options.keys.includes(key) ? method.options.entry(key) : null;
    const label = entry?.label ?? method.recorded[key];
    if (label === undefined) throw new ContractError('recorded-label', `Method '${method.id}' records '${key}' in a recipe and gives it no label (recorded).`);
    const said = entry === null ? valueWords(key, value) : describeValue(entry, value);
    rows.push({ name: label, value: [said, ...(readBy.get(key) ?? [])].join('; ') });
  }
  rows.push(...ownRows);
  rows.push({ name: 'Cells', value: recipe.scope.cells === null ? `${formatCount(recipe.scope.n)} (every cell of the file)` : formatCountOf(recipe.scope.n, 'cell') });
  if (recipe.seed !== null) rows.push({ name: 'Seed', value: String(recipe.seed) });
  // The outputs the recipe wrote, on the gene axis of the matrix it read (a pushed result holds one of its method's).
  const matrix = recipe.inputs.find(input => ['X', 'raw', 'layers'].includes(input.slot));
  const varAxis = matrix === undefined ? 'var' : varAxisOf(/** @type {import('../../data/anndata/element-slots.js').MatrixRef} */ ({ slot: matrix.slot, key: matrix.key, modality: matrix.modality ?? null }));
  const written = outputsOf(method, recipe.params, { varAxis }).filter(output => Object.hasOwn(recipe.keys, output.role));
  rows.push({ name: 'Written as', value: written.map(output => `${output.slot}['${recipe.keys[output.role]}']`).join(', ') });
  return rows;
}
