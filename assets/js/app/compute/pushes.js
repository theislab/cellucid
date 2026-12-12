/**
 * @fileoverview An embedding or a neighbor graph a notebook pushed
 * (`embedding.push`, `graph.push`, beside `field.push` for a column), kept
 * and shown as a computed one is.
 *
 * A push is a result of the method `pushed` (`methods/index.js`
 * `PUSHED_METHOD`): its recipe names the digests of the arrays pushed, the
 * key, and the cells its rows are of, so the same arrays pushed again are the
 * same result and other arrays under the key replace it. Its values go to
 * the dataset's computed store on the scope's rows (`data/kept/`: ascending
 * original positions), and it lands in the `computed` domain
 * (`computed-data.js` `land`), from where it is listed, mapped, shown, saved
 * and applied by the code that does so for any computed array.
 *
 * **Where the arrays are kept.** The step's parameters hold them, as
 * `field.push` does, and the history's pool keeps them, in memory or in the
 * browser's storage (`app/history/value-pool.js`). The copy in the computed
 * store is what the reader presents; it costs nothing to make again, so it
 * is the first to go when storage is short. **Made again** (`make`): the
 * step that pushed the result is found by its outcome, its parameters are
 * filled from the pool, and the same values are stored again under the same
 * id; nothing is computed. A result no step of the open history names any
 * more (a history cleared, a session read without its values) cannot be made
 * here: it is pushed again from the notebook.
 *
 * A pushed graph passes the one check of a stored graph
 * (`data/connectivity-edges.js`): square over its cells, weights finite and
 * not negative, exactly symmetric, each pair once.
 *
 * @module app/compute/pushes
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { quoteName } from '../actions/targets/names.js';
import { everyStep } from '../history/step-records.js';
import { typedArrayDigest } from '../history/value-pool.js';
import { NO_DATASET_OPEN } from '../../words/no-dataset.js';
import { computedKeyRefusal, requireElementKey } from '../../data/anndata/write/names.js';
import { connectivityEdgesOf } from '../../data/connectivity-edges.js';
import { throwIfAborted } from '../../utils/abort.js';
import { formatCountOf } from '../../utils/format-units.js';
import { indexOf, resultsMadeBy } from './computed-value.js';
import { takenKeys } from './keys.js';
import { PUSHED_METHOD } from './methods/index.js';
import { recipeId } from './recipe.js';

/** The actions that push an array, each with the output of `PUSHED_METHOD` it writes and what a sentence calls it. */
const PUSH_ACTIONS = Object.freeze({
  'embedding.push': Object.freeze({ role: 'embedding', what: 'embedding' }),
  'graph.push': Object.freeze({ role: 'graph', what: 'neighbor graph' }),
});

const refuse = (message, code = 'bad-params') => new ActionRefused(message, { code });

/** `values` as an array of `Type`: itself when it is one, else its numbers copied. */
function typed(values, Type) {
  return values instanceof Type ? values : Type.from(values);
}

/**
 * The cells a push names, as the scope they are (`defineScope`: ascending
 * original positions, null for every cell) and where each pushed row goes:
 * `order[i]` is the pushed row of scope row `i` (null when the rows are in
 * scope order already), `rowOf[p]` the scope row of original position `p`
 * (-1 outside; null when every cell is named in order).
 */
function scopeOf(params, nOriginal, what) {
  const name = quoteName(params.key);
  if (params.n_obs !== nOriginal) {
    throw refuse(`The ${what} ${name} is of a dataset of ${formatCountOf(params.n_obs, 'cell')} and this one has ${formatCountOf(nOriginal, 'cell')}: it belongs to another dataset.`, 'other-dataset');
  }
  if (params.cells === null) return { cells: null, n: nOriginal, order: null, rowOf: null };
  const given = typed(params.cells, Uint32Array);
  const n = given.length;
  if (n === 0) throw refuse(`The ${what} ${name} names no cell.`);
  let ascending = true;
  for (let i = 0; i < n; i++) {
    if (given[i] >= nOriginal) throw refuse(`The ${what} ${name} names the cell at position ${given[i]}, outside the ${formatCountOf(nOriginal, 'cell')} of the dataset.`);
    if (i > 0 && given[i] <= given[i - 1]) ascending = false;
  }
  let order = null;
  let cells = given;
  if (!ascending) {
    order = new Uint32Array(n);
    for (let i = 0; i < n; i++) order[i] = i;
    order.sort((a, b) => given[a] - given[b]);
    cells = new Uint32Array(n);
    for (let i = 0; i < n; i++) cells[i] = given[order[i]];
    for (let i = 1; i < n; i++) if (cells[i] === cells[i - 1]) throw refuse(`The ${what} ${name} names the cell at position ${cells[i]} twice.`);
  }
  if (n === nOriginal) return { cells: null, n, order, rowOf: null };
  const rowOf = new Int32Array(nOriginal).fill(-1);
  for (let i = 0; i < n; i++) rowOf[cells[i]] = i;
  return { cells, n, order, rowOf };
}

/** An embedding's rows on the scope's rows: `{values, shape}`, finite numbers or NaN (a cell without a position). */
function embeddingOf(params, scope, given) {
  const name = quoteName(params.key);
  const dimensions = params.dimensions;
  if (given.length !== scope.n * dimensions) {
    throw refuse(`The embedding ${name} holds ${formatCountOf(given.length, 'number')} for ${formatCountOf(scope.n, 'cell')} of ${dimensions} coordinates: ${formatCountOf(scope.n * dimensions, 'number')} are needed.`);
  }
  for (let i = 0; i < given.length; i++) {
    if (given[i] === Infinity || given[i] === -Infinity) throw refuse(`The embedding ${name} holds an infinite coordinate (row ${Math.floor(i / dimensions)}).`);
  }
  if (scope.order === null) return { values: given, shape: [scope.n, dimensions] };
  const values = new Float32Array(given.length);
  for (let row = 0; row < scope.n; row++) {
    const from = scope.order[row] * dimensions;
    for (let d = 0; d < dimensions; d++) values[row * dimensions + d] = given[from + d];
  }
  return { values, shape: [scope.n, dimensions] };
}

/**
 * A graph among the scope's cells in compressed rows, each row's entries in
 * the order of their columns: `{indptr, indices, data}` over scope rows.
 */
function graphOf(params, scope, { indptr, indices: neighbors, data: weights }) {
  const name = quoteName(params.key);
  const { n } = scope;
  if (indptr.length !== n + 1) throw refuse(`The neighbor graph ${name} has ${formatCountOf(indptr.length, 'row start')} for ${formatCountOf(n, 'cell')}: one more than its cells are needed.`);
  const nnz = neighbors.length;
  if (weights.length !== nnz) throw refuse(`The neighbor graph ${name} has ${formatCountOf(nnz, 'neighbor')} and ${formatCountOf(weights.length, 'weight')}: one weight an entry is needed.`);
  if (indptr[0] !== 0 || indptr[n] !== nnz) throw refuse(`The neighbor graph ${name}: its row starts begin at 0 and end at its ${formatCountOf(nnz, 'entry', 'entries')}.`);
  for (let row = 0; row < n; row++) if (indptr[row + 1] < indptr[row]) throw refuse(`The neighbor graph ${name}: the row starts go down at row ${row}.`);
  const outPtr = new Uint32Array(n + 1);
  const indices = new Uint32Array(nnz);
  const data = new Float32Array(nnz);
  let at = 0;
  let pairs = [];
  for (let row = 0; row < n; row++) {
    const from = scope.order === null ? row : scope.order[row];
    const start = indptr[from];
    const end = indptr[from + 1];
    let sorted = true;
    for (let i = start; i < end; i++) {
      const position = neighbors[i];
      const column = scope.rowOf === null ? position : (position < scope.rowOf.length ? scope.rowOf[position] : -1);
      if (column < 0 || column >= n) throw refuse(`The neighbor graph ${name} names the cell at position ${position} as a neighbor, which is not one of its ${formatCountOf(n, 'cell')}.`);
      indices[at + i - start] = column;
      data[at + i - start] = weights[i];
      if (i > start && column < indices[at + i - start - 1]) sorted = false;
    }
    if (!sorted) {
      pairs = [];
      for (let i = 0; i < end - start; i++) pairs.push([indices[at + i], data[at + i]]);
      pairs.sort((a, b) => a[0] - b[0]);
      for (let i = 0; i < pairs.length; i++) {
        indices[at + i] = pairs[i][0];
        data[at + i] = pairs[i][1];
      }
    }
    at += end - start;
    outPtr[row + 1] = at;
  }
  return { indptr: outPtr, indices, data };
}

/** The digest an array of a push is named by in its recipe (the form the history's pool names an array by); null for none. */
async function digestOf(array) {
  return array === null ? null : typedArrayDigest(array);
}

/**
 * @param {{
 *   state: {cellIdentity: {nOriginal: number}|null},
 *   computed: ReturnType<typeof import('./computed-data.js').createComputedData>,
 *   getAdapter: () => (Object|null),
 *   getHistory: () => (Object|null),
 *   catalog: {get: (type: string) => {version: number}},
 * }} options - `getAdapter`: the adapter of the dataset shown (its computed store, scopes and stored keys);
 *   `getHistory`: the history of the dataset shown (the steps that pushed, and their parameters);
 *   `catalog`: the action catalog (the version a result records its action at)
 */
export function createPushes({ state, computed, getAdapter, getHistory, catalog }) {
  function adapterNow() {
    const adapter = getAdapter();
    if (adapter === null || state.cellIdentity === null || state.cellIdentity === undefined) throw new ActionRefused(NO_DATASET_OPEN, { code: 'no-dataset' });
    return adapter;
  }

  /**
   * What a push is, before anything is stored: its recipe and id, the
   * element to store on the scope's rows, and what its outcome says.
   */
  async function planOf(type, params, signal) {
    const { role, what } = PUSH_ACTIONS[type];
    const output = PUSHED_METHOD.outputs.find(each => each.role === role);
    try {
      requireElementKey(params.key, `The ${output.slot} key`);
    } catch (error) {
      throw refuse(error.message);
    }
    const adapter = adapterNow();
    const placed = scopeOf(params, state.cellIdentity.nOriginal, what);
    const scope = await adapter.defineScope(placed.cells);
    try {
      return await planOn(type, params, signal, { role, what, output, placed, scope });
    } catch (error) {
      // Refused or stopped once its cells were named: they are named for nothing.
      await over(adapter, scope.digest);
      throw error;
    }
  }

  /** A push that named the scope `digest` has ended: its cells are let go unless its result, or a history, names them. */
  const over = (adapter, digest) => (digest === null || adapter === null ? Promise.resolve() : adapter.releaseScopes([digest]).catch(() => {}));

  /** The rest of a push's plan, once its cells are named (`planOf`). */
  async function planOn(type, params, signal, { role, what, output, placed, scope }) {
    throwIfAborted(signal);
    let element;
    let recorded;
    const said = { cells: placed.n };
    const cells = params.cells === null ? null : typed(params.cells, Uint32Array);
    if (role === 'embedding') {
      const values = typed(params.values, Float32Array);
      element = { slot: output.slot, key: params.key, role: 'final', array: embeddingOf(params, placed, values) };
      recorded = { dimensions: params.dimensions, arrays: { values: await digestOf(values), cells: await digestOf(cells) } };
    } else {
      const pushed = { indptr: typed(params.indptr, Uint32Array), indices: typed(params.indices, Uint32Array), data: typed(params.data, Float32Array) };
      const graph = graphOf(params, placed, pushed);
      try {
        await connectivityEdgesOf({ format: 'csr', shape: [placed.n, placed.n], ...graph }, placed.n);
      } catch (error) {
        throw refuse(`The neighbor graph ${quoteName(params.key)} is not one Cellucid can show: ${error?.message ?? String(error)}.`);
      }
      element = { slot: output.slot, key: params.key, role: 'final', sparse: { format: 'csr', shape: [placed.n, placed.n], ...graph } };
      recorded = { arrays: { indptr: await digestOf(pushed.indptr), indices: await digestOf(pushed.indices), data: await digestOf(pushed.data), cells: await digestOf(cells) } };
      said.edges = graph.indices.length;
    }
    throwIfAborted(signal);
    const recipe = {
      method: PUSHED_METHOD.id, params: recorded, inputs: [], scope: { cells: scope.digest, n: scope.n }, seed: null, keys: { [role]: params.key },
    };
    return { type, role, what, output, key: params.key, element, recipe, id: await recipeId(recipe), said };
  }

  /** The record of a planned push in the computed store: found there, or its element stored now. */
  async function keep(plan, signal) {
    const adapter = adapterNow();
    const claim = await adapter.computedClaim(plan.id);
    if (claim.write === undefined || claim.write === null) return claim.record;
    try {
      await adapter.computedPut(claim.write, plan.element, { signal });
      return await adapter.computedFinish(claim.write, { recipe: plan.recipe, method: PUSHED_METHOD.id, summary: plan.said, made: { ms: 0, workers: 0, transport: 'handed', memoryBits: 32 } });
    } catch (error) {
      await adapter.computedAbort(claim.write).catch(() => {});
      if (signal?.aborted) throw error;
      throw refuse(`The ${plan.what} ${quoteName(plan.key)} could not be stored in this browser: ${error?.message ?? String(error)}`, 'not-stored');
    }
  }

  /**
   * A pushed key follows the one names rule of every computed key (`keys.js` `takenKeys`, `write/names.js`):
   * no name Cellucid or anndata keeps for itself, and none the file stores there, under the key or a name the
   * file's folders count the same (letter case, Unicode form). It never replaces what a computation wrote:
   * only an array pushed before under the same key, which it replaces.
   */
  async function requireFreeKey(plan, signal) {
    const { slot } = plan.output;
    const reserved = computedKeyRefusal(slot, plan.key);
    if (reserved !== null) throw refuse(reserved.words, 'name-taken');
    const value = computed.value();
    const stored = await adapterNow().storedKeys(slot, { modality: null, signal });
    const taken = takenKeys({
      stored: () => stored,
      computed: () => value.results.flatMap(result => result.elements.filter(element => element.slot === slot && (element.modality ?? null) === null).map(element => ({ key: element.key, result: result.id }))),
    });
    const held = taken.computed(slot, plan.key, null);
    if (held !== null) {
      if (indexOf(value).byId.get(held)?.method === PUSHED_METHOD.id) return;
      throw refuse(`${slot}[${quoteName(plan.key)}] was computed here; push the ${plan.what} under another key, or remove that result first.`, 'name-taken');
    }
    if (taken.file(slot, plan.key, null)) {
      throw refuse(`The dataset holds ${slot}[${quoteName(plan.key)}], or a name that differs from it only in letter case; push the ${plan.what} under another key.`, 'name-taken');
    }
  }

  async function push(type, params, { signal = null, heavy = null } = {}) {
    const plan = await planOf(type, params, signal);
    let record;
    try {
      await requireFreeKey(plan, signal);
      record = await keep(plan, signal);
    } finally {
      await over(getAdapter(), plan.recipe.scope.cells);
    }
    const kept = record.elements.find(element => element.slot === plan.output.slot && element.key === plan.key);
    if (kept === undefined) throw new TypeError(`The kept result ${plan.id} holds no ${plan.output.slot}['${plan.key}'].`);
    const { version } = catalog.get(type);
    const asked = params.show === true;
    const landed = await computed.land({
      results: [{
        id: plan.id, method: PUSHED_METHOD.id,
        // What was asked, without its arrays (a value of the state holds none): the step holds them.
        asked: { type, v: version, params: { key: plan.key, n_obs: params.n_obs, ...(plan.role === 'embedding' ? { dimensions: params.dimensions } : {}) } },
        recipe: plan.recipe,
        elements: [{ slot: kept.slot, key: kept.key, modality: kept.modality ?? null, role: kept.role, structure: plan.output.structure, digest: kept.digest, about: kept.about }],
        summary: record.summary ?? plan.said,
      }],
    }, { show: asked, signal, heavy });
    // Why its landing showed less than asked, and whether it is shown (asked, or a view that showed no embedding
    // took it), as a computation's outcome says it (`run.js`).
    return {
      result: plan.id, name: plan.key, arrays: [{ slot: plan.output.slot, key: plan.key }], ...plan.said,
      notes: landed.notes, ...(asked || landed.shown ? { shown: landed.shown } : {}),
    };
  }

  /** The step of the open history that pushed the result `id` (its outcome names it), or null. */
  function stepThatPushed(id) {
    const history = getHistory();
    if (history === null || history === undefined) return null;
    for (const tracker of history.allTrackers()) {
      for (const step of everyStep(tracker)) {
        if (Object.hasOwn(PUSH_ACTIONS, step.type ?? '') && resultsMadeBy(step.outcome).includes(id)) return { history, step };
      }
    }
    return null;
  }

  const handlers = Object.freeze({
    'embedding.push': (params, ctx) => push('embedding.push', params, ctx),
    'graph.push': (params, ctx) => push('graph.push', params, ctx),
  });

  return Object.freeze({
    /** The implementations of `embedding.push` and `graph.push`. */
    handlers,
    /** Provide both to `dispatcher`; returns what withdraws them (the page's teardown). */
    provide(dispatcher) {
      const withdraw = Object.entries(handlers).map(([type, handler]) => dispatcher.provide(type, handler));
      return () => { for (const each of withdraw) each(); };
    },
    /**
     * Store the pushed result `id` again (what `computed-data.js` `provide`'s
     * `make` does for a result of the method `pushed`): from the parameters
     * of the step that pushed it, read back from the history's pool. Nothing
     * is dispatched and no step is recorded.
     *
     * @param {{id: string}} target
     * @param {{signal?: AbortSignal|null}} [options]
     */
    async make({ id }, { signal = null } = {}) {
      const found = stepThatPushed(id);
      if (found === null) {
        throw new ActionRefused('This array was pushed from a notebook and its values are no longer kept with the history here; push it again from the notebook.', { code: 'unavailable' });
      }
      const params = await found.history.paramsOf(found.step);
      throwIfAborted(signal);
      const plan = await planOf(found.step.type, params, signal);
      try {
        if (plan.id !== id) throw new TypeError(`The step that pushed ${id} gives another result (${plan.id}) on the cells open now.`);
        await keep(plan, signal);
      } finally {
        await over(getAdapter(), plan.recipe.scope.cells);
      }
    },
  });
}
