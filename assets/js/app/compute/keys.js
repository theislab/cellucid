/**
 * @fileoverview The name a result is written under and the key of each
 * element it writes, decided before anything is computed.
 *
 * - **The name.** A method scanpy names with `key_added` (`named`: neighbors,
 *   Leiden, UMAP) writes every key from one name: the one given, else the
 *   method's usual one for its parameters (`leiden`, `leiden_r0.5`,
 *   `X_umap_3d`). A method that writes scanpy's fixed keys (`set`: QC
 *   metrics, gene selection) writes those, and a given name is a suffix
 *   every key takes (`total_counts_raw`). `keysAt`
 *   (`methods/define-method.js`) is where keys follow from a name.
 * - **One number for every key.** A number is chosen over every key the
 *   method can write (its superset), so the keys of one result move
 *   together (`leiden_2` in obs and uns; `total_counts_2`,
 *   `n_genes_by_counts_2`, … together) whichever options a run has.
 * - **A key is a path of the store.** A given name that is no portable
 *   element name (`write/names.js` `requireElementKey`) refuses the run with
 *   the reason: the person chose it. A key made of the data (a field's
 *   name, a lineage) is written under the name a store can hold
 *   (`keysAt`: `rna:cell_type` gives `rna_cell_type_sizes`), and the run
 *   says which (`renamed`).
 * - **A key the dataset holds is never replaced.** The usual name takes the
 *   first number at which no key is one the file stores, one a computed
 *   element holds under another spelling, or one Cellucid or anndata keeps
 *   for itself (`write/names.js` `computedKeyRefusal`); a given name is
 *   refused, with the one that is free. Names are compared as a file system
 *   compares them (`folderKey`: letter case and Unicode form folded), since
 *   each becomes a folder of the group the element is written in.
 * - **Among computed keys, the person says** (`if_exists`): `replace` (a
 *   result holding a key this run writes leaves whole with this step, its
 *   other keys of the set too, and Undo brings it back), or `keep`
 *   (the next number no key of the dataset or of a computed result has).
 *   Running a step again with the same options therefore replaces what it
 *   made, also where the file's own key moved its name to a number.
 *
 * A method may write several elements in one slot, each under a key of its
 * own: every rule here asks about one element at a time (slot, key and,
 * in a dataset of several modalities, the modality whose element it is),
 * never about "the key of a result".
 *
 * The same rule runs on a replay on another dataset, with that dataset's
 * keys: the step's outcome says the keys it wrote there (`arrays`), and the
 * replay names them for its later steps (`app/history/replay.js`).
 *
 * Pure: importable in Node.
 *
 * @module app/compute/keys
 */

import { ELEMENT_SLOTS, modalityKey, perCell, slotOnGeneAxis } from '../../data/anndata/element-slots.js';
import { computedKeyRefusal, folderKey, requireElementKey } from '../../data/anndata/write/names.js';
import { keysAt, outputsOf, supersetOf } from './methods/define-method.js';
import { ContractError } from '../../utils/errors.js';

/** An element as a refusal names it: `obs['leiden']`, a modality's `mod['rna'].obs['total_counts']`. */
const elementWords = ({ slot, key, modality }) => (modality === null ? `${slot}['${key}']` : `mod['${modality}'].${slot}['${key}']`);

/**
 * @typedef {Object} TakenKeys - The keys in use on the dataset shown, asked one element at a time (`takenKeys`)
 * @property {(slot: string, key: string, modality: string|null) => boolean} file - Whether the element cannot
 *   take the key: the open file stores one there under it or under a name of its `folderKey`, or a computed
 *   element there holds a name of its `folderKey` and spelled otherwise
 * @property {(slot: string, key: string, modality: string|null) => string|null} computed - The id of the computed
 *   result mounted under exactly that key, or planned there by an earlier method of the run; null for none
 */

/**
 * The keys in use, as `decideKeys` asks them, from the keys of each group:
 * those the open file stores and those computed elements hold. Each group is
 * folded once, when first asked.
 *
 * A modality's element of a per-cell slot is also blocked by the global
 * element the dataset presents it as (`obs['rna:total_counts']`, as a
 * MuData written by `mdata.pull_obs()` or by mudata before 0.4 stores it):
 * the page shows both under one name.
 *
 * @param {Object} inUse
 * @param {(slot: string, modality: string|null) => Iterable<string>} inUse.stored - The keys of a group the open
 *   file stores (the stored base: no computed element), the person's own fields' keys with `obs`
 * @param {(slot: string, modality: string|null) => Iterable<{key: string, result: string}>} inUse.computed - The
 *   elements of a group computed results hold: the mounted ones, and the ones the run's earlier methods plan
 * @returns {TakenKeys}
 */
export function takenKeys({ stored, computed }) {
  /** @type {Map<string, {stored: Set<string>, exact: Map<string, string>, folded: Map<string, Set<string>>}>} */
  const groups = new Map();
  const groupOf = (slot, modality) => {
    const id = `${modality ?? ''}\u0000${slot}`;
    let group = groups.get(id);
    if (group === undefined) {
      group = { stored: new Set([...stored(slot, modality)].map(folderKey)), exact: new Map(), folded: new Map() };
      for (const { key, result } of computed(slot, modality)) {
        group.exact.set(key, result);
        const fold = folderKey(key);
        if (!group.folded.has(fold)) group.folded.set(fold, new Set());
        group.folded.get(fold).add(key);
      }
      groups.set(id, group);
    }
    return group;
  };
  return {
    file(slot, key, modality) {
      const fold = folderKey(key);
      const group = groupOf(slot, modality);
      if (group.stored.has(fold)) return true;
      if ([...(group.folded.get(fold) ?? [])].some(spelled => spelled !== key)) return true;
      return modality !== null && perCell(slot) && groupOf(slot, null).stored.has(folderKey(modalityKey(modality, key)));
    },
    computed(slot, key, modality) {
      return groupOf(slot, modality).exact.get(key) ?? null;
    },
  };
}

/**
 * The name and keys of a run, and what it replaces.
 *
 * @param {Object} run
 * @param {Object} run.method - A method of `defineMethod`
 * @param {{key_added: string|null, if_exists: 'replace'|'keep'}} run.params - The method's options, every one
 * @param {string|null} [run.modality] - The modality the run reads, in a dataset of several; its elements of a
 *   slot a modality has its own of are that modality's
 * @param {'var'|'raw'} [run.varAxis] - The gene axis of the matrix it reads (`element-slots.js` `varAxisOf`):
 *   its gene-axis elements are in `raw.var` and `raw.varm` for `raw.X`
 * @param {TakenKeys} run.taken
 * @returns {{refusal: null, name: string|null, keys: Record<string, string>,
 *   replaces: Array<{slot: string, key: string, modality: string|null, result: string}>,
 *   renamed: Array<{slot: string, key: string, modality: string|null, from: string}>}
 *   | {refusal: string, reason: 'not-portable'|'frame-index'|'reserved'|'reserved-prefix'|'held', free?: string}}
 *   `name`: a `named` result's (`leiden_2`), null for a set of fixed keys; `keys`: by output role, of the
 *   outputs this run writes; `replaces`: the mounted elements this run takes the place of (every element, under
 *   a key of the set, of a result holding a key it writes), in the outputs' order; `renamed`: each element this
 *   run writes under another key than its data made (`from`), in the outputs' order; `refusal`: one sentence,
 *   when the given name cannot be written, and `reason`, the rule that refuses it: a key no file can hold
 *   (`not-portable`), one `computedKeyRefusal` refuses (its `code`), or one the dataset holds (`held`, with the
 *   name that is `free`)
 */
export function decideKeys({ method, params, modality = null, varAxis = 'var', taken }) {
  const given = typeof params.key_added === 'string' ? params.key_added : null;
  const written = new Set(outputsOf(method, params, { varAxis }).map(output => output.role));
  const slots = supersetOf(method, params).map(output => {
    const slot = slotOnGeneAxis(output.slot, varAxis);
    return { role: output.role, slot, modality: ELEMENT_SLOTS[slot].modality ? modality : null };
  });
  /** @typedef {{name: string|null, keys: Record<string, string>, renamed: Record<string, string>, any: Array<{role: string, slot: string, key: string, modality: string|null}>}} AtNumber */
  /** @type {Map<number, AtNumber>} */
  const numbered = new Map();
  // Every key the method can write at a number, as the elements they name.
  const at = number => {
    if (!numbered.has(number)) {
      const { name, superset, written: keys, renamed } = keysAt(method, { params, number });
      numbered.set(number, { name, keys, renamed, any: slots.map(element => ({ ...element, key: superset[element.role] })) });
    }
    return /** @type {AtNumber} */ (numbered.get(number));
  };

  // A key is a path of the store: a given name that is not portable is refused with the reason (a key made of the
  // data, a field's name in PAGA's `<groups>_sizes` or a lineage in `gene_trends_<lineage>`, is made portable by
  // `keysAt`, so only the given name can fail here).
  for (const { slot, key } of at(1).any) {
    try {
      requireElementKey(key, `The ${slot} key`);
    } catch (error) {
      if (error instanceof TypeError) return { refusal: error.message, reason: 'not-portable' };
      throw error;
    }
    const reserved = given === null ? null : computedKeyRefusal(slot, key);
    if (reserved !== null) return { refusal: reserved.words, reason: reserved.code };
  }

  /** The first element at a number that keeps the result from being written there, or undefined. */
  const blockerAt = (number, { orComputed }) => at(number).any.find(element => computedKeyRefusal(element.slot, element.key) !== null
    || taken.file(element.slot, element.key, element.modality)
    || (orComputed && taken.computed(element.slot, element.key, element.modality) !== null));
  /**
   * The first number from `from` that nothing blocks. A key that blocks one
   * number and is the same at the next, or is reserved at both (a reserved
   * start stays at the start), blocks every number: the method's keys do not
   * follow its name, which is a fault of its definition, not of the data.
   */
  const firstFree = (from, rule) => {
    let number = from;
    for (let blocker = blockerAt(number, rule); blocker !== undefined; blocker = blockerAt(number, rule)) {
      const next = at(number + 1).any.find(element => element.role === blocker.role);
      if (next.key === blocker.key || (computedKeyRefusal(blocker.slot, blocker.key) !== null && computedKeyRefusal(next.slot, next.key) !== null)) {
        throw new ContractError('name-keys-every-number', `Method '${method.id}': name.keys gives '${next.key}' to its output '${blocker.role}' at every number, so ${elementWords(blocker)} never frees.`);
      }
      number++;
    }
    return number;
  };

  // The first number no key of the dataset has: where a result of this name is written on this dataset.
  let number = firstFree(1, { orComputed: false });
  if (given !== null && number > 1) {
    const held = /** @type {{slot: string, key: string, modality: string|null}} */ (blockerAt(1, { orComputed: false }));
    return {
      refusal: `The dataset holds ${elementWords(held)} (or a name that differs from it only in letter case), and a computed result never `
        + `replaces it: give another name (${given}_${number} is free).`,
      reason: 'held',
      free: `${given}_${number}`,
    };
  }
  if (params.if_exists === 'keep') number = firstFree(number, { orComputed: true });
  const { name, keys, renamed: madeOf, any } = at(number);
  // A result this run writes a key of is replaced whole: its keys are one set (a gene selection of another flavour
  // wrote other columns of it), so none of them stays beside this run's.
  const displaced = new Set();
  for (const { role, slot, key, modality: of } of any) {
    const result = written.has(role) ? taken.computed(slot, key, of) : null;
    if (result !== null) displaced.add(result);
  }
  const replaces = [];
  for (const { slot, key, modality: of } of any) {
    const result = taken.computed(slot, key, of);
    if (result !== null && displaced.has(result)) replaces.push({ slot, key, modality: of, result });
  }
  const renamed = any.filter(({ role }) => Object.hasOwn(keys, role) && Object.hasOwn(madeOf, role)).map(({ role, slot, key, modality: of }) => ({ slot, key, modality: of, from: madeOf[role] }));
  return { refusal: null, name, keys, replaces, renamed };
}
