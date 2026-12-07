/**
 * @fileoverview The value of the `computed` state domain: which results of
 * computations the open dataset is shown with, as plain JSON.
 *
 * ```
 * ComputedValue = { results: MountedResult[],            // in the order their keys joined
 *                   inputs: { [id]: { method, recipe } } }  // the recipes of results the mounted ones were computed from and that are mounted no more
 * MountedResult = { id, method, asked: { type, v, params },   // the action as it was dispatched
 *                   recipe, elements: [{ slot, key, modality, role, structure, digest, about }], summary }
 * ```
 *
 * A result is one run of one method, named by the hash of its recipe (`id`).
 * It is mounted with the elements it still presents: another result made
 * under one of its keys takes that key, and a result left with no element is
 * mounted no more. Nothing a machine decides is in the value (where its bytes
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
import { presentedRef } from '../../data/anndata/element-slots.js';
import { STRUCTURES } from './structures.js';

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
 * @typedef {object} MountedResult
 * @property {string} id - The hash of its recipe
 * @property {string} method
 * @property {{type: string, v: number, params: any}} asked - The action as it was dispatched
 * @property {any} recipe
 * @property {ReadonlyArray<MountedElement>} elements
 * @property {any} summary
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
function inputIdsOf(recipe) {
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
 * `value` with `result` mounted. Another result that presents an element
 * under one of its keys leaves whole: a result's keys are one set (a gene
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
 * result with its scope and the elements it presents, each with the form
 * its structure is written in (the reader imports nothing of `app/`, so the
 * request says it).
 * @param {ComputedValue} value
 */
export function mountRequestsOf(value) {
  return value.results.map(result => ({
    id: result.id,
    scope: { digest: result.recipe?.scope?.cells ?? null },
    elements: result.elements.map(({ slot, key, modality, structure, about }) => ({ slot, key, modality: modality ?? null, form: formOfStructure(structure), about })),
  }));
}

/** The form an element of a structure is written in; a structure the table does not have is refused by name. */
function formOfStructure(structure) {
  if (typeof structure !== 'string' || !Object.hasOwn(STRUCTURES, structure)) throw new TypeError(`A computed element is of a structure the table holds, not '${String(structure)}'.`);
  return STRUCTURES[structure].form;
}

/**
 * The value two values mount between them: `value`, then each result of `mounted` none of whose keys an element of
 * `value` is under (a result's keys are one set, as `withResult` mounts them).
 * @param {ComputedValue} mounted
 * @param {ComputedValue} value
 * @returns {ComputedValue}
 */
export function unionOf(mounted, value) {
  let out = value;
  const index = indexOf(value);
  for (const result of mounted.results) {
    if (index.byId.has(result.id) || result.elements.some(element => index.byKey.has(pageKey(element)))) continue;
    out = Object.freeze({ results: Object.freeze([...out.results, result]), inputs: out.inputs });
  }
  return out;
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

/** A result as a part: its id and each element it presents with its digest. */
function presented(result) {
  return { id: result.id, elements: result.elements.map(element => ({ at: pageKey(element), digest: element.digest })) };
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
