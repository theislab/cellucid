/**
 * @fileoverview A computed result's recipe and the id it gives: what the
 * result's values depend on, and nothing else.
 *
 * ```
 * recipe = { method, params,          // every value the numbers depend on, the ones a rule derived included (the kernel's `resolve`)
 *            inputs: [{ role, slot, key, modality, from: { file } | { result } | { own } | { shown } | { library }, columns: [from, to] | null,   // `INPUT_FORMS`
 *                       directed?: true,                      // a graph read as the directed graph it is (a neighbors result's distances)
 *                       gene?: name,                          // the one gene or protein read of a matrix (its slot and key)
 *                       keys?: { [role]: key },               // a result read: every element of it read, by its method's role
 *                       patterns?: [{ family, source, flags }],      // gene families: the name patterns, in the option's order
 *                       without?: { names, patterns },        // a gene selection of no column: every gene but those a pattern names
 *                       genesBy?: sha256 | null,             // a library file: the table of gene names its genes were found by
 *                       orthologsBy?: sha256 | null }],      // and, where its method finds the other organism's genes, of orthologs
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

/**
 * The forms of an input's `from`: what holds the array it read, a form a key,
 * whose value names it. Everything that asks where an input is from asks
 * `inputFormOf` and reads its line here, so a form is one line and one branch where
 * its values are found (`resolve.js`) and handed over (`run.js`).
 *
 * - `file`: the file, by what its dataset is filed under (`datasetKey`);
 * - `result`: a computed result, by its id;
 * - `own`: a field of the person's own, by the digest of what it says of the
 *   run's cells (`own-fields.js`);
 * - `shown`: a gene's or a protein's values as the page showed them, by the
 *   digest of what they are on the run's cells, as a field of the person's
 *   own is (`resolve.js` `geneShown`);
 * - `library`: a file of Cellucid's library or the person's own, by the
 *   SHA-256 of its content, so one file is one input whichever door it came
 *   through (`library-inputs.js`). It is in no slot of the dataset (`slot`
 *   and `key` null).
 *
 * `words`: how a recipe's rows say it (`describe.js`); `fill`: how the price
 * measures handing it over, apart from the other forms (`price.js`
 * `fillKindOf`).
 *
 * @type {Readonly<Record<string, {words: string, fill: string}>>}
 */
export const INPUT_FORMS = Object.freeze({
  file: Object.freeze({ words: 'stored in the file', fill: 'read' }),
  result: Object.freeze({ words: 'computed', fill: 'computed' }),
  own: Object.freeze({ words: 'your field', fill: 'own' }),
  shown: Object.freeze({ words: 'as shown', fill: 'own' }),
  library: Object.freeze({ words: 'library file', fill: 'own' }),
});

/** @typedef {{file: string}|{result: string}|{own: string}|{shown: string}|{library: string}} InputFrom - An input's `from`: one form (`INPUT_FORMS`) and what names it */

/**
 * The form of an input's `from` (`INPUT_FORMS`).
 *
 * @param {InputFrom} from
 * @returns {string}
 */
export function inputFormOf(from) {
  const [form, ...more] = Object.keys(from ?? {}).filter(key => Object.hasOwn(INPUT_FORMS, key));
  if (form === undefined || more.length > 0 || typeof from[form] !== 'string') {
    throw new ContractError('recipe-input-from', `An input is from one of ${Object.keys(INPUT_FORMS).join(', ')}, named by a text: ${JSON.stringify(from)} is not.`);
  }
  return form;
}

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
 * Whether a gene selection read of a run (a `genes` input) is every gene of
 * its axis: no column marks them (`key` null), and none is left out by its
 * name (`without`: the isotype controls and hashtags of a panel of proteins).
 *
 * @param {{key: string|null, without?: Object}} input
 */
export const everyGeneRead = input => input.key === null && input.without === undefined;

/**
 * The recipe of one run of a method.
 *
 * @param {Object} run
 * @param {Object} run.method - A method of `defineMethod`
 * @param {{params: Object, seed: number|null, columns: Record<string, [number, number]>}} run.resolved - The kernel's `resolve`
 * @param {Record<string, {slot?: string, key: string|null, modality?: string|null, from: InputFrom,
 *   columns?: [number, number]|null, directed?: boolean, gene?: string, keys?: Record<string, string>, patterns?: Array<Object>, without?: Object, genesBy?: string|null, orthologsBy?: string|null}>} run.inputs -
 *   By input role: the array read, and where it is from (`INPUT_FORMS`). `slot`: where it is, when its kind does not fix it (a matrix's `X`, `raw` or
 *   `layers`; a gene column of `raw.var`; a result's naming element). `columns`: the columns of it read where the
 *   input follows another that says them; the kernel's own (`resolved.columns`) come first. `directed`: a graph
 *   read as a directed one; `gene`: of a value read of a matrix; `keys`: of a result read; `patterns`: of the gene families read; `without`: of a gene selection that
 *   leaves genes out by name (`everyGeneRead`); `genesBy`: of a library
 *   file, the digest of the table of gene names its genes were found by (null: by none), `orthologsBy`: of the table of
 *   orthologs, for a method that finds the genes of the other organism (left out by any other)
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
      const form = inputFormOf(input.from);
      const at = form === 'library' ? null : input.slot ?? slot;
      if (form !== 'library' && typeof at !== 'string') throw new ContractError('recipe-input-slot', `The recipe of '${method.id}' needs where its input '${role}' is (slot): a ${kind} is in no one slot.`);
      const from = { [form]: input.from[form] };
      const extra = {};
      if (kind === 'result') extra.keys = { ...input.keys };
      if (kind === 'families') extra.patterns = input.patterns.map(pattern => ({ ...pattern }));
      if (kind === 'genes' && input.without !== undefined) extra.without = { names: input.without.names, patterns: input.without.patterns.map(pattern => ({ ...pattern })) };
      if (kind === 'graph' && input.directed === true) extra.directed = true;
      if (kind === 'value' && input.gene !== undefined) extra.gene = input.gene;
      if (kind === 'library') {
        extra.genesBy = input.genesBy ?? null;
        if (input.orthologsBy !== undefined) extra.orthologsBy = input.orthologsBy;
      }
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
