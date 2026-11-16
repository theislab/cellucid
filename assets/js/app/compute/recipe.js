/**
 * @fileoverview A computed result's recipe and the id it gives: what the
 * result's values depend on, and nothing else.
 *
 * ```
 * recipe = { method, params,          // every value the numbers depend on, the ones a rule derived included (the kernel's `resolve`)
 *            inputs: [{ role, slot, key, modality, from: { file } | { result }, columns: [from, to] | null }],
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

/** Throws unless `value` is finite JSON, naming where it is not. */
function requireFiniteJson(value, where) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`A recipe holds finite numbers: ${where} is ${String(value)}.`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => requireFiniteJson(item, `${where}[${index}]`));
    return;
  }
  if (!isPlainRecord(value)) throw new TypeError(`A recipe is plain JSON: ${where} is ${value === undefined ? 'undefined' : ArrayBuffer.isView(value) ? 'a typed array' : `a ${typeof value}`}.`);
  for (const [key, item] of Object.entries(value)) requireFiniteJson(item, `${where}.${key}`);
}

/**
 * The recipe of one run of a method.
 *
 * @param {Object} run
 * @param {{id: string, inputs: ReadonlyArray<{role: string, slot: string|null}>, outputs: ReadonlyArray<{role: string}>}} run.method
 * @param {{params: Object, seed: number|null, columns: Record<string, [number, number]>}} run.resolved - The kernel's `resolve`
 * @param {Record<string, {key: string, modality?: string|null, from: {file: string}|{result: string}, columns?: [number, number]|null}>} run.inputs -
 *   By input role: the array read, and where it is from (the file, by what its results are filed under, or a
 *   computed result, by its id). `columns`: the columns of it read where the input follows another that says
 *   them; the kernel's own (`resolved.columns`) come first
 * @param {{cells: string|null, n: number}} run.scope - The digest of the cells computed on (null: every cell of
 *   the file) and how many they are
 * @param {Record<string, string>} run.keys - `keys.js` `decideKeys`
 * @returns {Object}
 */
export function recipeOf({ method, resolved, inputs, scope, keys }) {
  const roles = method.inputs.map(input => input.role);
  for (const role of Object.keys(inputs)) if (!roles.includes(role)) throw new TypeError(`Method '${method.id}' has no input '${role}'.`);
  const recipe = {
    method: method.id,
    params: resolved.params,
    inputs: method.inputs.map(({ role, slot }) => {
      const input = inputs[role];
      if (input === undefined) throw new TypeError(`The recipe of '${method.id}' needs its input '${role}'.`);
      const from = 'result' in input.from ? { result: input.from.result } : { file: input.from.file };
      return { role, slot, key: input.key, modality: input.modality ?? null, from, columns: resolved.columns[role] ?? input.columns ?? null };
    }),
    scope: { cells: scope.cells, n: scope.n },
    seed: resolved.seed,
    keys: Object.fromEntries(method.outputs.map(({ role }) => [role, keys[role]])),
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
