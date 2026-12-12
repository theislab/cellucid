/**
 * @fileoverview A computed result's recipe and the id it gives: what the
 * result's values depend on, and nothing else.
 *
 * ```
 * recipe = { method, params,          // every value the numbers depend on, the ones a rule derived included (the kernel's `resolve`)
 *            inputs: [{ role, slot, key, modality, from: { file } | { result }, columns: [from, to] | null,
 *                       directed?: true,                      // a graph read as the directed graph it is (a neighbors result's distances)
 *                       keys?: { [role]: key },               // a result read: every element of it read, by its method's role
 *                       patterns?: [{ family, source, flags }] }],   // gene families: the name patterns, in the option's order
 *            scope: { cells: digest | null, n },   // null: every cell of the file
 *            seed, keys: { [output role]: key } }
 * id = SHA-256 of the recipe's canonical JSON, as lowercase hex
 * ```
 *
 * Two runs with one recipe are one result, computed once and found by its
 * id from then on (`data/kept/computed-store.js` `claim`); how a person
 * named the cells or left a default is not in it. The canonical JSON is the
 * kept formats' (`data/anndata/transcode/kept-format.js` `canonicalJson`:
 * sorted keys, no spaces), with numbers as JavaScript writes them. A recipe
 * is finite JSON: a number that is not finite, an `undefined` and a typed
 * array are refused, since each would be written as something another
 * recipe is also written as. Python and R never compute an id: they read it.
 *
 * Pure: importable in Node.
 *
 * @module app/compute/recipe
 */

import { canonicalJson } from '../../data/anndata/transcode/kept-format.js';
import { isPlainRecord } from '../../utils/exact-record.js';
import { sha256Hex } from '../../utils/sha256.js';
import { inputOfRole, inputsAt, outputsOf } from './methods/define-method.js';
import { ContractError } from '../../utils/errors.js';

/** Throws unless `value` is finite JSON, naming where it is not. */
function requireFiniteJson(value, where) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new ContractError('recipe-finite', `A recipe holds finite numbers: ${where} is ${String(value)}.`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => requireFiniteJson(item, `${where}[${index}]`));
    return;
  }
  if (!isPlainRecord(value)) throw new ContractError('recipe-plain', `A recipe is plain JSON: ${where} is ${value === undefined ? 'undefined' : ArrayBuffer.isView(value) ? 'a typed array' : `a ${typeof value}`}.`);
  for (const [key, item] of Object.entries(value)) requireFiniteJson(item, `${where}.${key}`);
}

/**
 * The recipe of one run of a method.
 *
 * @param {Object} run
 * @param {Object} run.method - A method of `defineMethod`
 * @param {{params: Object, seed: number|null, columns: Record<string, [number, number]>}} run.resolved - The kernel's `resolve`
 * @param {Record<string, {slot?: string, key: string|null, modality?: string|null, from: {file: string}|{result: string},
 *   columns?: [number, number]|null, directed?: boolean, keys?: Record<string, string>, patterns?: Array<Object>}>} run.inputs -
 *   By input role: the array read, and where it is from (the file, by what its results are filed under, or a
 *   computed result, by its id). `slot`: where it is, when its kind does not fix it (a matrix's `X`, `raw` or
 *   `layers`; a gene column of `raw.var`; a result's naming element). `columns`: the columns of it read where the
 *   input follows another that says them; the kernel's own (`resolved.columns`) come first. `directed`: a graph
 *   read as a directed one; `keys`: of a result read; `patterns`: of the gene families read
 * @param {{cells: string|null, n: number}} run.scope - The digest of the cells computed on (null: every cell of
 *   the file) and how many they are
 * @param {Record<string, string>} run.keys - `keys.js` `decideKeys`
 * @returns {Object}
 */
export function recipeOf({ method, resolved, inputs, scope, keys }) {
  for (const role of Object.keys(inputs)) if (inputOfRole(method, role) === undefined) throw new ContractError('recipe-input-role', `Method '${method.id}' has no input '${role}'.`);
  const recipe = {
    method: method.id,
    params: resolved.params,
    // A list of labelings is recorded as the labelings read, each by its instance role, in the list's order.
    inputs: inputsAt(method, Object.keys(inputs)).map(({ role, kind, slot }) => {
      const input = inputs[role];
      if (input === undefined) throw new ContractError('recipe-input-needed', `The recipe of '${method.id}' needs its input '${role}'.`);
      const at = input.slot ?? slot;
      if (typeof at !== 'string') throw new ContractError('recipe-input-slot', `The recipe of '${method.id}' needs where its input '${role}' is (slot): a ${kind} is in no one slot.`);
      const from = 'result' in input.from ? { result: input.from.result } : { file: input.from.file };
      const extra = {};
      if (kind === 'result') extra.keys = { ...input.keys };
      if (kind === 'families') extra.patterns = input.patterns.map(pattern => ({ ...pattern }));
      if (kind === 'graph' && input.directed === true) extra.directed = true;
      return { role, slot: at, key: input.key, modality: input.modality ?? null, from, columns: resolved.columns[role] ?? input.columns ?? null, ...extra };
    }),
    scope: { cells: scope.cells, n: scope.n },
    seed: resolved.seed,
    keys: Object.fromEntries(outputsOf(method, resolved.params).map(({ role }) => [role, keys[role]])),
  };
  requireFiniteJson(recipe, 'recipe');
  return recipe;
}

/**
 * The id of a recipe: the SHA-256 of its canonical JSON, as 64 lowercase hex
 * digits.
 *
 * @param {Object} recipe
 * @returns {Promise<string>}
 */
export function recipeId(recipe) {
  requireFiniteJson(recipe, 'recipe');
  return sha256Hex(new TextEncoder().encode(canonicalJson(recipe)));
}
