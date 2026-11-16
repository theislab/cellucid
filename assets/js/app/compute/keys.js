/**
 * @fileoverview The name a result is written under and the key of each
 * element it writes, decided before anything is computed.
 *
 * - **The name** is the one given (`key_added`), else the method's usual
 *   one for its parameters (`leiden`, `leiden_r0.5`, `X_umap`, `X_umap_3d`,
 *   `neighbors`). Each output's key follows from the name as the method
 *   says (`name.keys`: scanpy's own keys).
 * - **A key the file stores is never replaced.** The usual name then takes
 *   the first number that no key of the file has (`leiden_2`); a given name
 *   is refused, with the one that is free.
 * - **Among computed keys, the person says** (`if_exists`): `replace` (the
 *   elements mounted under the keys leave with this step; a result left
 *   with no element leaves whole, and Undo brings them back), or `keep`
 *   (the next number no key of the file or of a computed result has).
 *   Running a step again with the same options therefore replaces what it
 *   made, also where the file's own key moved its name to a number.
 *
 * A method may write several elements in one slot, each under a key of its
 * own: every rule here asks about one `(slot, key)` at a time, never about
 * "the key of a result".
 *
 * The same rule runs on a replay on another dataset, with that dataset's
 * keys: the step's outcome says the keys it wrote there (`arrays`), and the
 * replay names them for its later steps (`app/history/replay.js`).
 *
 * Pure: importable in Node.
 *
 * @module app/compute/keys
 */

import { requireElementKey } from '../../data/anndata/write/names.js';
import { keysOf } from './methods/define-method.js';

/** What a slot's elements are called where a refusal names one. */
const slotWords = (slot, key) => `${slot}['${key}']`;

/**
 * @typedef {Object} TakenKeys - The keys in use, asked one element at a time
 * @property {(slot: string, key: string) => boolean} file - Whether the open file stores an element there
 * @property {(slot: string, key: string) => string|null} computed - The id of the computed result mounted
 *   there, or null
 */

/**
 * The name and keys of a run, and what it replaces.
 *
 * @param {Object} run
 * @param {{id: string, title: string, outputs: ReadonlyArray<{role: string, slot: string}>, name: {base: Function, keys: Function}}} run.method
 * @param {{key_added: string|null, if_exists: 'replace'|'keep'}} run.params - The method's options, every one
 * @param {TakenKeys} run.taken
 * @returns {{refusal: null, name: string, keys: Record<string, string>, replaces: Array<{slot: string, key: string, result: string}>}
 *   | {refusal: string}} `keys`: by output role; `replaces`: the mounted elements this run takes the place of, in
 *   the outputs' order; `refusal`: one sentence, when the given name cannot be written
 */
export function decideKeys({ method, params, taken }) {
  const given = params.key_added !== null;
  const base = given ? params.key_added : method.name.base(params);
  const numbered = number => (number === 1 ? base : `${base}_${number}`);
  const elementsOf = name => {
    const keys = keysOf(method, params, name);
    return { keys, elements: method.outputs.map(output => ({ slot: output.slot, key: keys[output.role] })) };
  };
  if (given) {
    try {
      for (const { slot, key } of elementsOf(base).elements) requireElementKey(key, `The ${slot} key`);
    } catch (error) {
      if (error instanceof TypeError) return { refusal: error.message };
      throw error;
    }
  }
  const stored = name => elementsOf(name).elements.find(({ slot, key }) => taken.file(slot, key));
  const mounted = name => elementsOf(name).elements.some(({ slot, key }) => taken.computed(slot, key) !== null);
  // The first number no key of the file has: where a result of this name is written on this dataset.
  let number = 1;
  while (stored(numbered(number)) !== undefined) number++;
  if (given && number > 1) {
    const held = stored(base);
    return { refusal: `The file stores ${slotWords(held.slot, held.key)}, and a computed result never replaces what the file stores: give another name (${numbered(number)} is free).` };
  }
  if (params.if_exists === 'keep') {
    while (stored(numbered(number)) !== undefined || mounted(numbered(number))) number++;
  }
  const name = numbered(number);
  const { keys, elements } = elementsOf(name);
  const replaces = [];
  for (const { slot, key } of elements) {
    const result = taken.computed(slot, key);
    if (result !== null) replaces.push({ slot, key, result });
  }
  return { refusal: null, name, keys, replaces };
}
