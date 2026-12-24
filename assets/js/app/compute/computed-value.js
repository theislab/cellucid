/**
 * @fileoverview The value of the `computed` state domain: which results of
 * computations the open dataset is shown with, as plain JSON.
 *
 * ```
 * ComputedValue = { results: MountedResult[],            // in the order their keys joined
 *                   inputs: { [id]: { method, recipe } } }  // the recipes of results the mounted ones were computed from and that are mounted no more
 * MountedResult = { id, code, method, asked: { type, v, params },   // the action as it was dispatched
 *                   recipe, elements: [{ slot, key, modality, role, structure, digest, about }], summary,
 *                   own?: { [input role]: { field, values, categories } } }   // of each field of the person's own it read
 * ```
 *
 * A result is one run of one method, named by the hash of its recipe (`id`),
 * and its values by the code behind them (`code`, `data/kept/result-code.js`):
 * made again by another version of a method, it is the same result and
 * another value.
 * It is mounted with every element it wrote and leaves whole: when it is
 * removed, or when its method is run again under one of its keys
 * (`withResult`; whose key a run may take: `keys.js`). A result of a field of the person's own notes which
 * (`own`: its id in the `field-overlays` value, the digest of its codes or
 * values on the result's cells, and its categories' names, `own-fields.js`):
 * its recipe names only what the field said, so this is how what is by its
 * groups follows the field renamed since (`own-groups.js`). Nothing a machine decides is in the value (where its bytes
 * are, when it was made): two machines hold the same value for the same
 * state. The value holds no array, so it stays a few hundred bytes a result.
 *
 * Every function here is pure and answers a new value; a value is never
 * changed (the history keeps it by its hash). A result is found by its id,
 * and an element by the key the page calls it by (`pageKey`: a modality's
 * per-cell element is `obs/rna:total_counts`, as a stored one is
 * presented), through an index kept with the value object
 * (`indexOf`), never by a scan: staleness asks once for each pair of values
 * it compares (`app/history/parts.js`).
 *
 * **What a step made** is read from its outcome through one pair of
 * functions, `resultsMadeBy` and `arraysMadeBy`: a step of one run answers
 * one result (`result`, `arrays`), a ladder's step one a rung (`rungs`,
 * each with its own), and every reader (staleness, the parts of the value
 * a step is about, the Computed list, the pushes, a replay's names) asks
 * them, never the outcome's fields.
 *
 * @module app/compute/computed-value
 */

import { canonicalJson } from '../../data/anndata/transcode/kept-format.js';
import { elementOfKey } from '../../data/anndata/cellucid-records.js';
import { ELEMENT_SLOTS, presentedRef } from '../../data/anndata/element-slots.js';
import { lacksParts } from '../../data/anndata/missing-parts.js';
import { codesTogether, partsMissingCode } from '../../data/kept/result-code.js';
import { STRUCTURES } from './structures.js';
import { ContractError } from '../../utils/errors.js';

/**
 * @typedef {object} MountedElement
 * @property {string} slot - `obs`, `obsm`, `obsp`, `var`, `varm` or `uns`
 * @property {string} key
 * @property {string|null} modality
 * @property {string} role - `final` (what was asked for) or `intermediate` (computed on the way)
 * @property {string} structure - What it is among the structures a method makes (a labeling, an embedding, a graph)
 * @property {string} digest - Of its values
 * @property {any} about - What a list needs of it without its values (its kind, its categories, its width)
 *
 * @typedef {object} OwnNote - A field of the person's own a result read
 * @property {string|null} field - Its id in the `field-overlays` value; null for labels no field of theirs held then
 * @property {string} values - The digest of its codes or values on the result's cells
 * @property {ReadonlyArray<string>|null} categories - What its categories were called, by code; null for a numeric field
 *
 * @typedef {object} ClustersNote - The numbered clusters a result read. A column may show others since, under the same
 *   numbers, so they are known by their values (`clusters-read.js`)
 * @property {string|null} of - The digest of those values (`state/domains/fields.js`, "Numbered groups"); null where none was known
 * @property {Readonly<Record<string, string>>} [called] - Once their column shows them no more: what each one renamed was
 *   called last, by the name the result has for it
 *
 * @typedef {object} CellsNote - The field whose categories named a result's cells: its recipe holds only which cells they are
 * @property {string|null} field - Of a field of the person's own, its id in the `field-overlays` value; null for a column of the dataset
 * @property {string} key - The column's key in the dataset; for a field of the person's own, its name then
 * @property {ReadonlyArray<string|number|boolean>} categories - What its categories were called, by code: a number, or
 *   yes or no, where the column holds those
 * @property {ReadonlyArray<string|number|boolean>} [stored] - What the dataset calls them, of a column of it with one renamed then
 * @property {ClustersNote} [clusters] - Of a column of numbered clusters
 *
 * @typedef {object} MountedResult
 * @property {string} id - The hash of its recipe
 * @property {string} code - The code behind its values (`data/kept/result-code.js`): each method with its fingerprint
 * @property {string} method
 * @property {{type: string, v: number, params: any}} asked - The action as it was dispatched
 * @property {any} recipe
 * @property {ReadonlyArray<MountedElement>} elements
 * @property {any} summary
 * @property {Readonly<Record<string, OwnNote>>} [own] - By input role, each field of the person's own it read
 * @property {Readonly<Record<string, ClustersNote>>} [clusters] - By input role, each column of numbered clusters it read
 * @property {CellsNote} [cellsBy] - What its cells were named by, where that is categories of a field
 * @property {{cells: string|null, n: number}} [cellsShown] - Of a run on the visible cells its modality measured only some
 *   of: the cells the view showed, as a recipe names a scope (`recipe.scope`, which holds the measured ones)
 * @property {ReadonlyArray<{role: string, made: number}>} [inputsApart] - The inputs it read as they were though
 *   they were made on other cells than its own, each by how many (`input-cells.js` `inputApart` says it)
 * @property {string} [neededBy] - The action it was made first for (`compute.umap`); absent where it was asked for itself
 *
 * @typedef {{results: ReadonlyArray<MountedResult>, inputs: Readonly<Record<string, {method: string, recipe: any}>>}} ComputedValue
 */

/**
 * The value with nothing computed: what a dataset opens with, and what a saved state without the domain means.
 * @type {ComputedValue}
 */
export const EMPTY_COMPUTED = Object.freeze({ results: Object.freeze([]), inputs: Object.freeze({}) });

/**
 * How an element is named where it **is**: `slot/key`, under its modality
 * when it has one (`rna:var/highly_variable`, `rna:obs/total_counts`). The
 * store, the mount table, `uns['cellucid']['computed']` and a copy's plan
 * name it so.
 * @param {{slot: string, key: string, modality?: string|null}} element
 */
export function elementKey({ slot, key, modality = null }) {
  return modality === null ? `${slot}/${key}` : `${modality}:${slot}/${key}`;
}

/**
 * The output of `method` that `element` of `result` was written for: a
 * family's (one instance a value) for each of its instances. Undefined for
 * an element no output of it declares (a pushed array).
 *
 * @param {{outputs: ReadonlyArray<any>}} method
 * @param {{recipe: {keys?: Record<string, string>}}} result
 * @param {{key: string, structure: string}} element
 */
export function outputOfElement(method, result, element) {
  const roles = Object.entries(result.recipe.keys ?? {}).filter(([, key]) => key === element.key).map(([role]) => role);
  return method.outputs.find(output => output.structure === element.structure && roles.some(role => role === output.role || role.startsWith(`${output.role}.`)));
}

/**
 * The key the page finds an element by: `elementKey` of the element as the
 * cells present it (`element-slots.js` `presentedRef`), so a stored modality
 * latent and a computed one are read, mapped and named alike.
 * @param {{slot: string, key: string, modality?: string|null}} element
 */
export const pageKey = element => elementKey(presentedRef(element));

/** @type {WeakMap<object, {byId: Map<string, MountedResult>, byKey: Map<string, {result: MountedResult, element: MountedElement}>}>} */
const indexes = new WeakMap();

/**
 * The index of a value: each mounted result by its id, and each mounted
 * element (with its result) by the key the page finds it by (`pageKey`).
 * Made once for a value object.
 * @param {ComputedValue} value
 */
export function indexOf(value) {
  let index = indexes.get(value);
  if (index === undefined) {
    index = { byId: new Map(), byKey: new Map() };
    for (const result of value.results) {
      index.byId.set(result.id, result);
      for (const element of result.elements) index.byKey.set(pageKey(element), { result, element });
    }
    indexes.set(value, index);
  }
  return index;
}

/** The ids of the results a recipe was computed from, each once, in the recipe's order. */
export function inputIdsOf(recipe) {
  const ids = [];
  for (const input of recipe?.inputs ?? []) {
    const id = input?.from?.result;
    if (typeof id === 'string' && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * The recipes of results the mounted ones were computed from, directly or
 * through another, that are mounted no more: what makes each of them again.
 * `known`: the recipes at hand (the value before, with what just left it).
 */
function inputsOf(results, known) {
  const mounted = new Set(results.map(result => result.id));
  const out = {};
  const walk = recipe => {
    for (const id of inputIdsOf(recipe)) {
      if (mounted.has(id) || Object.hasOwn(out, id)) continue;
      const kept = known.get(id);
      if (kept === undefined) continue;
      out[id] = kept;
      walk(kept.recipe);
    }
  };
  for (const result of results) walk(result.recipe);
  return Object.fromEntries(Object.keys(out).sort().map(id => [id, out[id]]));
}

/**
 * A value of `results`, with the recipes it needs of what `before` held; `before` itself when nothing differs.
 * @param {MountedResult[]} results
 * @param {ComputedValue} before
 * @returns {ComputedValue}
 */
function valueOf(results, before) {
  const known = new Map(Object.entries(before.inputs));
  for (const result of before.results) known.set(result.id, { method: result.method, recipe: result.recipe });
  const inputs = inputsOf(results, known);
  const same = results.length === before.results.length && results.every((result, at) => result === before.results[at])
    && JSON.stringify(inputs) === JSON.stringify(before.inputs);
  return same ? before : Object.freeze({ results: Object.freeze(results), inputs: Object.freeze(inputs) });
}

/**
 * `value` with `result` mounted. An earlier result that presents an element
 * under one of its keys (of its own method: `computed-data.js` `land` lets
 * no other be taken) leaves whole: a result's keys are one set (a gene
 * selection of another flavour wrote other columns of it), so none of them
 * stays beside the new one's. A result of the same id is replaced where it
 * stands, any other joins last.
 *
 * @param {ComputedValue} value
 * @param {MountedResult} result
 * @returns {ComputedValue}
 */
export function withResult(value, result) {
  const taken = new Set(result.elements.map(pageKey));
  const frozen = Object.freeze({ ...result, elements: Object.freeze(result.elements.map(element => Object.freeze({ ...element }))) });
  const results = [];
  let placed = false;
  for (const other of value.results) {
    if (other.id === result.id) {
      results.push(frozen);
      placed = true;
      continue;
    }
    if (!other.elements.some(element => taken.has(pageKey(element)))) results.push(other);
  }
  if (!placed) results.push(frozen);
  return valueOf(results, value);
}

/**
 * `value` without the results `ids` name (each mounted no more with every
 * element it presents).
 * @param {ComputedValue} value
 * @param {Iterable<string>} ids
 * @returns {ComputedValue}
 */
export function withoutResults(value, ids) {
  const gone = new Set(ids);
  return valueOf(value.results.filter(result => !gone.has(result.id)), value);
}

/**
 * The results mounted in `value` that were computed from one of `ids`,
 * directly or through another mounted result, in mount order: what removing
 * those leaves without what it was made from.
 * @param {ComputedValue} value
 * @param {Iterable<string>} ids
 * @returns {string[]}
 */
export function dependantsOf(value, ids) {
  const from = new Set(ids);
  const out = [];
  let grew = true;
  while (grew) {
    grew = false;
    for (const result of value.results) {
      if (from.has(result.id) || !inputIdsOf(result.recipe).some(id => from.has(id))) continue;
      from.add(result.id);
      out.push(result.id);
      grew = true;
    }
  }
  return value.results.filter(result => out.includes(result.id)).map(result => result.id);
}

/**
 * What the reader presents of `value` (`AnnDataReaderClient.mount`): each
 * result with the code behind its values, its scope and the elements it presents, each with the form
 * its structure is written in (the reader imports nothing of `app/`, so the
 * request says it).
 * @param {ComputedValue} value
 */
export function mountRequestsOf(value) {
  return value.results.map(result => ({
    id: result.id,
    code: result.code,
    scope: { digest: result.recipe?.scope?.cells ?? null },
    elements: result.elements.map(({ slot, key, modality, structure, about }) => ({ slot, key, modality: modality ?? null, form: formOfStructure(structure), about })),
  }));
}

/** The form an element of a structure is written in; a structure the table does not have is refused by name. */
function formOfStructure(structure) {
  if (typeof structure !== 'string' || !Object.hasOwn(STRUCTURES, structure)) throw new ContractError('computed-structure-unknown', `A computed element is of a structure the table holds, not '${String(structure)}'.`);
  return STRUCTURES[structure].form;
}

/**
 * The value two values mount between them, while the page moves from `mounted` to `value`: `value`, then of each other
 * result of `mounted` the elements no element of `value` is under the key of. A result one of whose keys `value` takes
 * keeps the rest of them until the move is over (`settle`): what is put back meanwhile still names them.
 * @param {ComputedValue} mounted
 * @param {ComputedValue} value
 * @returns {ComputedValue}
 */
export function unionOf(mounted, value) {
  const { byId, byKey } = indexOf(value);
  const beside = mounted.results.filter(result => !byId.has(result.id)).flatMap(result => {
    const elements = result.elements.filter(element => !byKey.has(pageKey(element)));
    if (elements.length === result.elements.length) return [result];
    return elements.length === 0 ? [] : [Object.freeze({ ...result, elements: Object.freeze(elements) })];
  });
  return beside.length === 0 ? value : Object.freeze({ results: Object.freeze([...value.results, ...beside]), inputs: value.inputs });
}

/** @type {WeakMap<object, Map<string, string>>} */
const codesInFile = new WeakMap();

/**
 * The code behind an element the file holds, as the file's own record of
 * the computed results written into it says (`uns['cellucid']['computed']`),
 * by the key the page finds it by; the empty text for what is the file's
 * own: an element it does not record, or a matrix, which no result writes.
 *
 * @param {ReadonlyArray<{code: string, keys: ReadonlyArray<string>}>} recorded - `getFileMetadata().computed`
 * @param {{slot: string, key: string, modality?: string|null}} element
 */
export function codeInFile(recorded, element) {
  if (!Object.hasOwn(ELEMENT_SLOTS, element.slot)) return '';
  let codes = codesInFile.get(recorded);
  if (codes === undefined) {
    codes = new Map(recorded.flatMap(({ code, keys }) => keys.map(elementOfKey).filter(at => at !== null).map(at => [pageKey(at), code])));
    codesInFile.set(recorded, codes);
  }
  return codes.get(pageKey(element)) ?? '';
}

/**
 * The code behind an element as the open file is read now: what the file
 * records of it (`codeInFile`), and, of one whose stored parts are not all
 * there, that they were missing (`data/anndata/missing-parts.js`).
 *
 * @param {{getFileMetadata: () => {computed: ReadonlyArray<{code: string, keys: ReadonlyArray<string>}>}, missingParts?: () => import('../../data/anndata/missing-parts.js').MissingPartsSaid|null}} adapter
 * @param {{slot: string, key: string|null, modality?: string|null}} element - A matrix's `key` is null
 */
export function codeOfStored(adapter, element) {
  const made = typeof element.key === 'string' ? codeInFile(adapter.getFileMetadata().computed, /** @type {any} */ (element)) : '';
  const missing = adapter.missingParts?.() ?? null;
  return lacksParts(missing, element) ? codesTogether([made, partsMissingCode(missing.mark)]) : made;
}

// ---------------------------------------------------------------------------
// What a step made

/** The outcomes of a step that each name one result: a ladder's rungs, else the outcome itself. */
const madeOutcomes = outcome => {
  if (outcome === null || typeof outcome !== 'object') return [];
  return Array.isArray(outcome.rungs) ? outcome.rungs.filter(rung => rung !== null && typeof rung === 'object') : [outcome];
};

/**
 * The ids of the results a step made, by its outcome (as its action
 * answered it, or as its step recorded it): a ladder's every rung, in
 * order, else the one result it names; none for a step that made none.
 *
 * @param {unknown} outcome
 * @returns {string[]}
 */
export function resultsMadeBy(outcome) {
  return madeOutcomes(outcome).map(made => made.result).filter(id => typeof id === 'string');
}

/**
 * The stored arrays a step's outcome says it made, as it lists them (each
 * `{slot, key, modality?}`, unchecked: `app/history/replay.js`
 * `arraysOfOutcome` holds them to that form): a ladder's rungs' one after
 * another, else its own; undefined where it lists none.
 *
 * @param {unknown} outcome
 * @returns {unknown[]|undefined}
 */
export function arraysMadeBy(outcome) {
  const lists = madeOutcomes(outcome).map(made => made.arrays);
  if (lists.length === 0 || lists.some(arrays => !Array.isArray(arrays))) return undefined;
  return lists.flat();
}

/**
 * The rungs of one ladder `result` stands in: the results mounted in
 * `results` of its method whose recipes are its own but for the value
 * `each` and the keys (another resolution of the same graph, cells and
 * seed), it among them, by that value, ascending.
 *
 * @template {{id: string, method: string, recipe: any}} R
 * @param {ReadonlyArray<R>} results
 * @param {R} result
 * @param {string} each - The option the method's sweep sets
 * @returns {R[]}
 */
export function siblingsOf(results, result, each) {
  const apart = of => canonicalJson({ ...of.recipe, params: { ...of.recipe.params, [each]: null }, keys: null });
  const own = apart(result);
  return results.filter(other => other.method === result.method && typeof other.recipe?.params?.[each] === 'number' && apart(other) === own)
    .sort((a, b) => a.recipe.params[each] - b.recipe.params[each]);
}

// ---------------------------------------------------------------------------
// The part of a value a step is about (the owner contract, `app/actions/domains.js`)

/**
 * The results a step made (`resultsMadeBy`), as the value it left holds them; none it does not hold.
 *
 * @param {ComputedValue|null|undefined} value
 * @param {unknown} outcome
 * @returns {MountedResult[]}
 */
export function resultsLeft(value, outcome) {
  if (value === null || value === undefined) return [];
  return resultsMadeBy(outcome).map(id => indexOf(value).byId.get(id)).filter(result => result !== undefined);
}

/** A result as a part: its id and each element it presents with its digest. */
function presented(result) {
  return { id: result.id, elements: result.elements.map(element => ({ at: pageKey(element), digest: element.digest })) };
}

/**
 * The value as a comparison of two states sees it (`app/actions/domains.js`
 * `canonical`): the code behind each result's values says nothing (null),
 * since they are compared themselves, by their digests. The value itself is
 * what a restore puts back.
 *
 * @param {ComputedValue} value
 */
export function canonicalComputed(value) {
  return { ...value, results: value.results.map(result => ({ ...result, code: null })) };
}

/**
 * Which part of the value a step made: the results its outcome names
 * (`resultsMadeBy`: a ladder's every rung), or none.
 * @param {{outcome: unknown}} of
 */
export function computedPartMade(of) {
  const made = resultsMadeBy(of.outcome);
  return made.length === 0 ? undefined : { made };
}

/**
 * The keys the results a step made are mounted under, whatever holds them,
 * or undefined for a step that made none its own value after it holds.
 * @param {{outcome: unknown, after: ComputedValue|null|undefined}} of
 */
export function computedPartOver(of) {
  const keys = resultsMadeBy(of.outcome).flatMap(id => (of.after ? indexOf(of.after).byId.get(id)?.elements ?? [] : [])).map(pageKey);
  return keys.length === 0 ? undefined : { results: [], keys: [...new Set(keys)] };
}

/**
 * Whether a value presents the stored array `{slot, key, modality}` (a
 * name of the page: `obs/rna:total_counts`, `rna:var/highly_variable`): a
 * step whose parameters name it reads that part of the value.
 * @param {ComputedValue|null|undefined} value
 * @param {{slot: string, key: string, modality?: string|null}} array
 */
export function computedHolds(value, array) {
  return value !== null && value !== undefined && indexOf(value).byKey.has(pageKey(array));
}

/**
 * Which part of the value a step read: what is under the keys of the
 * stored arrays it names (`of.arrays`, `history/parts.js` `arraysOfStep`:
 * a coloring by a computed column, a mapping set to a computed graph, the
 * latent space the cells a computation runs on are read through); and of
 * a step that made results (a ladder's rungs), the results they were
 * computed from (their recipes' inputs) and the keys they were mounted
 * under (what those held was replaced). Undefined (the whole value) for a
 * step that did neither, or that made a result its own value after it
 * does not hold. Every key is the page's (`pageKey`), each array with its
 * modality, once.
 * @param {{outcome: unknown, after: ComputedValue|null|undefined, arrays?: ReadonlyArray<{slot: string, key: string, modality?: string|null}>}} of
 */
export function computedPartRead(of) {
  const named = (of.arrays ?? []).map(pageKey);
  const ids = resultsMadeBy(of.outcome);
  if (ids.length === 0) return named.length === 0 ? undefined : { results: [], keys: [...new Set(named)] };
  if (of.after === undefined || of.after === null) return undefined;
  const made = ids.map(id => indexOf(of.after).byId.get(id));
  if (made.some(result => result === undefined)) return undefined;
  const inputs = [];
  for (const result of made) for (const id of inputIdsOf(result.recipe)) if (!inputs.includes(id)) inputs.push(id);
  return { results: inputs, keys: [...new Set([...made.flatMap(result => result.elements.map(pageKey)), ...named])] };
}

/**
 * That part of a value: the results made, each as it is presented or null
 * where the value does not mount it, or the results read, each as presented
 * or null, with what each key holds (the result's id and the element's
 * digest, or null).
 * @param {ComputedValue|null|undefined} value
 * @param {{made: string[]}|{results: string[], keys: string[]}} which
 */
export function computedPart(value, which) {
  if (value === null || value === undefined) return undefined;
  const index = indexOf(value);
  if ('made' in which) {
    return which.made.map(id => {
      const result = index.byId.get(id);
      return result === undefined ? null : presented(result);
    });
  }
  return {
    results: which.results.map(id => {
      const result = index.byId.get(id);
      return result === undefined ? null : presented(result);
    }),
    under: which.keys.map(key => {
      const held = index.byKey.get(key);
      return held === undefined ? null : { id: held.result.id, digest: held.element.digest };
    }),
  };
}

// ---------------------------------------------------------------------------
// In words

/** "561,947 cells" of a result, from its recipe's scope, or null when it does not say. */
function cellsOf(result, countOf) {
  const n = result.recipe?.scope?.n;
  return Number.isSafeInteger(n) ? countOf(n, 'cell') : null;
}

/**
 * What differs between two values, a line an element: "Computed: obs/leiden
 * added (leiden, 561,947 cells)", "… replaced", "… removed".
 *
 * @param {ComputedValue} a
 * @param {ComputedValue} b
 * @param {(count: number, noun: string) => string} countOf - A count with its noun (`utils/format-units.js` `formatCountOf`)
 * @returns {string[]}
 */
export function describeComputed(a, b, countOf) {
  const before = indexOf(a).byKey;
  const after = indexOf(b).byKey;
  const lines = [];
  for (const [key, { result, element }] of after) {
    const was = before.get(key);
    if (was !== undefined && was.result.id === result.id && was.element.digest === element.digest) continue;
    const cells = cellsOf(result, countOf);
    lines.push(`Computed: ${key} ${was === undefined ? 'added' : 'replaced'} (${result.method}${cells === null ? '' : `, ${cells}`})`);
  }
  for (const key of before.keys()) if (!after.has(key)) lines.push(`Computed: ${key} removed`);
  return lines;
}

/**
 * Whether an element of `result` holds other values here than the state
 * names: `status`, the result as the reader found it (`computed-data.js`
 * `statusOf`).
 *
 * @param {MountedResult} result
 * @param {{made: boolean, digests: Readonly<Record<string, string|null>>}|null} status
 */
export function valuesDiffer(result, status) {
  if (status === null || status.made !== true) return false;
  return result.elements.some(element => {
    const here = status.digests[elementKey(element)];
    // An element landed before it was ever computed names no values to differ from.
    return typeof here === 'string' && element.digest !== '' && here !== element.digest;
  });
}
