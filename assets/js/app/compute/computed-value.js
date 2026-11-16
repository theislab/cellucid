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
 * and an element by its key, through an index kept with the value object
 * (`indexOf`), never by a scan: staleness asks once for each pair of values
 * it compares (`app/history/parts.js`).
 *
 * @module app/compute/computed-value
 */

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
 * How an element is named among the mounted ones: `slot/key`, under its
 * modality when it has one (`rna:var/highly_variable`).
 * @param {{slot: string, key: string, modality?: string|null}} element
 */
export function elementKey({ slot, key, modality = null }) {
  return modality === null ? `${slot}/${key}` : `${modality}:${slot}/${key}`;
}

/** @type {WeakMap<object, {byId: Map<string, MountedResult>, byKey: Map<string, {result: MountedResult, element: MountedElement}>}>} */
const indexes = new WeakMap();

/**
 * The index of a value: each mounted result by its id, and each mounted
 * element (with its result) by its key. Made once for a value object.
 * @param {ComputedValue} value
 */
export function indexOf(value) {
  let index = indexes.get(value);
  if (index === undefined) {
    index = { byId: new Map(), byKey: new Map() };
    for (const result of value.results) {
      index.byId.set(result.id, result);
      for (const element of result.elements) index.byKey.set(elementKey(element), { result, element });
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
 * `value` with `result` mounted. Every element another result presents under
 * one of its keys leaves (a result left with none is mounted no more); a
 * result of the same id is replaced where it stands, any other joins last.
 *
 * @param {ComputedValue} value
 * @param {MountedResult} result
 * @returns {ComputedValue}
 */
export function withResult(value, result) {
  const taken = new Set(result.elements.map(elementKey));
  const frozen = Object.freeze({ ...result, elements: Object.freeze(result.elements.map(element => Object.freeze({ ...element }))) });
  const results = [];
  let placed = false;
  for (const other of value.results) {
    if (other.id === result.id) {
      results.push(frozen);
      placed = true;
      continue;
    }
    const kept = other.elements.filter(element => !taken.has(elementKey(element)));
    if (kept.length === other.elements.length) results.push(other);
    else if (kept.length > 0) results.push(Object.freeze({ ...other, elements: Object.freeze(kept) }));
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
 * result with its scope and the elements it presents.
 * @param {ComputedValue} value
 */
export function mountRequestsOf(value) {
  return value.results.map(result => ({
    id: result.id,
    scope: { digest: result.recipe?.scope?.cells ?? null },
    elements: result.elements.map(({ slot, key, modality, about }) => ({ slot, key, modality: modality ?? null, about })),
  }));
}

/**
 * The value two values mount between them: `value`, then what `mounted` presents that no element of `value` is under.
 * @param {ComputedValue} mounted
 * @param {ComputedValue} value
 * @returns {ComputedValue}
 */
export function unionOf(mounted, value) {
  let out = value;
  const index = indexOf(value);
  for (const result of mounted.results) {
    if (index.byId.has(result.id)) continue;
    const free = result.elements.filter(element => !index.byKey.has(elementKey(element)));
    if (free.length === 0) continue;
    const results = [...out.results, free.length === result.elements.length ? result : Object.freeze({ ...result, elements: Object.freeze(free) })];
    out = Object.freeze({ results: Object.freeze(results), inputs: out.inputs });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The part of a value a step is about (the owner contract, `app/actions/domains.js`)

/** A result as a part: its id and each element it presents with its digest. */
function presented(result) {
  return { id: result.id, elements: result.elements.map(element => ({ at: elementKey(element), digest: element.digest })) };
}

/**
 * Which part of the value a step made: the result its outcome names
 * (`result`, the id a computation's step answers), or none.
 * @param {{outcome: {result?: unknown}|null}} of
 */
export function computedPartMade(of) {
  return typeof of.outcome?.result === 'string' ? { result: of.outcome.result } : undefined;
}

/**
 * Whether a value presents the stored array `{slot, key}`: a step whose
 * parameters name it reads that part of the value.
 * @param {ComputedValue|null|undefined} value
 * @param {{slot: string, key: string}} array
 */
export function computedHolds(value, { slot, key }) {
  return value !== null && value !== undefined && indexOf(value).byKey.has(elementKey({ slot, key }));
}

/**
 * Which part of the value a step read. A step that made a result: the
 * results it was computed from (its recipe's inputs), and the keys it was
 * mounted under (what they held was replaced). Any other step: what is
 * under the keys of the stored arrays its parameters name (`of.arrays`: a
 * coloring by a computed column, a mapping set to a computed graph).
 * Undefined (the whole value) for a step that did neither, or that made a
 * result its own value after it does not hold.
 * @param {{outcome: {result?: unknown}|null, after: ComputedValue|null|undefined, arrays?: ReadonlyArray<{slot: string, key: string}>}} of
 */
export function computedPartRead(of) {
  const id = of.outcome?.result;
  if (typeof id !== 'string') {
    const named = of.arrays ?? [];
    return named.length === 0 ? undefined : { results: [], keys: named.map(({ slot, key }) => elementKey({ slot, key })) };
  }
  if (of.after === undefined || of.after === null) return undefined;
  const made = indexOf(of.after).byId.get(id);
  if (made === undefined) return undefined;
  return { results: inputIdsOf(made.recipe), keys: made.elements.map(elementKey) };
}

/**
 * That part of a value: a result as it is presented (undefined when the
 * value does not mount it), or the results read, each as presented or null,
 * with what each key holds (the result's id and the element's digest, or
 * null).
 * @param {ComputedValue|null|undefined} value
 * @param {{result: string}|{results: string[], keys: string[]}} which
 */
export function computedPart(value, which) {
  if (value === null || value === undefined) return undefined;
  const index = indexOf(value);
  if ('result' in which) {
    const result = index.byId.get(which.result);
    return result === undefined ? undefined : presented(result);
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
