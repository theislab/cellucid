/**
 * @fileoverview Compute on the page: the implementations of the `compute.*`
 * actions (`app/actions/definitions/compute.js`), and the one handle the
 * Compute rows, the Computed list and a session's load work through.
 *
 * `installCompute` makes the page's queue (`queue.js`), what resolves and
 * runs a method (`resolve.js`, `run.js`), what a landed result shows
 * (`landing.js`) and the list of results (`results.js`), provides every
 * `compute.<method>` with its stages and its estimate (the run's price,
 * `price.js`), and gives the computed data its maker and its landing
 * (`computed-data.js` `provide`). The other actions are short:
 *
 * - `compute.remove`: a result leaves the dataset, named by an element it
 *   wrote; one others were computed from is refused with their names
 *   unless they are to go too;
 * - `compute.list`, `compute.result`: the results and one result, as plain
 *   data, with the history's word on which are out of date and why;
 * - `compute.price`: what a method would cost here, never a refusal for
 *   its size;
 * - `compute.cancel`: stop the running computation, or one that waits.
 *
 * @module app/compute/actions
 */

import { reportActionFailure } from '../actions/control-dispatch.js';
import { ActionRefused } from '../actions/dispatcher.js';
import { listNames, quoteName } from '../actions/targets/names.js';
import { indexOf } from './computed-value.js';
import { recipeRows } from './describe.js';
import { createLanding } from './landing.js';
import { METHODS, methodOf, resultMethodOf } from './methods/index.js';
import { landingMs, priceRun as priceOf } from './price.js';
import { createComputeQueue } from './queue.js';
import { createPushes } from './pushes.js';
import { createResolver } from './resolve.js';
import { createResultReads } from './results.js';
import { createComputeRun } from './run.js';

/**
 * What `compute.result` says of one element, from what its record keeps about it.
 *
 * @returns {{slot: string, key: string, final: boolean, encoding: string, shape: number[], categories?: Array<{name: string, cells: number}>,
 *   cellsWithoutValue?: number, entries?: number}}
 */
function elementAbout(element) {
  const about = element.about ?? {};
  /** @type {ReturnType<typeof elementAbout>} */
  const out = { slot: element.slot, key: element.key, final: element.role === 'final', encoding: String(about.encoding ?? ''), shape: Array.isArray(about.shape) ? about.shape.map(Number) : [] };
  if (Array.isArray(about.categories)) out.categories = about.categories.map((name, at) => ({ name: String(name), cells: Number(about.sizes?.[at] ?? 0) }));
  if (Number.isSafeInteger(about.missing)) out.cellsWithoutValue = about.missing;
  if (Number.isSafeInteger(about.nnz)) out.entries = about.nnz;
  return out;
}

/** An element's facts as `compute.result` answers them (the catalog's snake case). */
function snakeElement(/** @type {ReturnType<typeof elementAbout>} */ said) {
  const { cellsWithoutValue, ...rest } = said;
  return cellsWithoutValue === undefined ? rest : { ...rest, cells_without_value: cellsWithoutValue };
}

/**
 * @param {{
 *   actions: ReturnType<typeof import('../actions/dispatcher.js').createActionDispatcher>,
 *   state: object,
 *   viewer: object,
 *   computed: ReturnType<typeof import('./computed-data.js').createComputedData>,
 *   getAdapter: () => (object|null),
 *   getHistory: () => (object|null),
 *   datasetKey: () => string,
 *   makeJob?: (options: object) => import('../jobs/cancellable-job.js').CancellableJob,
 * }} owners - `makeJob`: makes the running computation's job (a page without notifications gives its own); `getAdapter()`: the adapter of the dataset shown; `getHistory()`: its history; `datasetKey()`:
 *   what names the dataset shown in a result's recipe
 * @returns {Readonly<{queue: object, priceRun: Function, results: Function, result: Function, showActions: Function,
 *   make: Function, reapplyMs: Function, remove: () => void}>}
 */
export function installCompute({ actions, state, viewer, computed, getAdapter, getHistory, datasetKey, makeJob = undefined }) {
  const queue = createComputeQueue(makeJob === undefined ? {} : { makeJob });
  const reads = createResultReads({ computed, getHistory });
  const resolver = createResolver({ state, computed, getAdapter, datasetKey, stateOf: reads.stateOf });
  // An embedding or a neighbor graph a notebook pushes: stored and landed as a computed result is, and made
  // again by the same maker (`pushes.js`).
  const pushes = createPushes({ state, computed, getAdapter, getHistory, catalog: actions.catalog });
  const landing = createLanding({ state, viewer, statusOf: id => computed.statusOf(id), getHistory, catalog: actions.catalog });

  /**
   * Show the result `id` now, as the buttons of its row do: each element by
   * the action that shows it, each a step. What the notification of a run
   * whose result was not shown offers.
   *
   * @param {string} id
   */
  function showLater(id) {
    const row = reads.rows().find(each => each.id === id);
    if (row === undefined) return;
    void (async () => {
      for (const shows of landing.showActions(row)) await actions.dispatch(shows.type, shows.params);
    })().catch(error => reportActionFailure(error, { category: 'analysis' }));
  }

  const run = createComputeRun({ actions, computed, queue, resolver, getAdapter, getHistory, pushes, landing, showLater });
  computed.provide({ make: run.make, lands: landing.lands });

  /**
   * What a run of `compute.<method>` would cost here (`price.js` `priceRun`).
   *
   * @param {string} type - `compute.<method>`
   * @param {Object} [params] - The options that are not at their default
   * @param {{signal?: AbortSignal|null}} [options]
   */
  const priceRun = (type, params = {}, options = {}) => priceOf(resolver, type, params, options);

  /** One result with everything its details show. */
  function details(name) {
    const row = reads.row(name);
    const result = indexOf(computed.value()).byId.get(row.id);
    const method = resultMethodOf(result.method);
    const summary = result.summary ?? {};
    return {
      ...row,
      recipe: recipeRows(result.recipe),
      summary,
      summaryRows: method.summary.filter(entry => Object.hasOwn(summary, entry.key)).map(entry => ({ key: entry.key, label: entry.label, value: summary[entry.key], unit: entry.unit })),
      notes: result.summary === null ? [] : method.diagnostics(summary),
      scanpy: method.code({ ...method.options.defaults(), ...result.asked.params }),
      differsFromScanpy: [...method.differsFromScanpy],
      cite: method.cite.map(entry => `${entry.text} doi:${entry.doi}`),
      elementsAbout: result.elements.map(elementAbout),
    };
  }

  const removers = [pushes.provide(actions)];
  for (const method of METHODS) {
    const { handler, ...stages } = run.implementationOf(method);
    removers.push(actions.provide(method.action, (params, ctx) => handler(params, /** @type {any} */ (ctx)), stages));
    removers.push(actions.provideEstimate(method.action, async (params, { signal, meta }) => {
      // A step applied again in its place computes nothing: it costs what landing its result does.
      if (meta?.rewrite !== null && meta?.rewrite !== undefined) return { ms: landingMs(), bytes: null, what: `lands ${method.title} again` };
      const price = await priceRun(method.action, params, { signal });
      return { ms: price.ms, bytes: price.downloadBytes, what: price.words };
    }));
  }

  removers.push(actions.provide('compute.remove', async ({ result: name, with_dependents: withDependents }, { signal, heavy }) => {
    const row = reads.row(name);
    if (row.dependants.length > 0 && withDependents !== true) {
      throw new ActionRefused(`${quoteName(row.result)} is what ${listNames(row.dependants)} ${row.dependants.length === 1 ? 'was' : 'were'} computed from: remove ${row.dependants.length === 1 ? 'it' : 'them'} too (with_dependents), or keep it.`, { code: 'has-dependents', type: 'compute.remove' });
    }
    const value = computed.value();
    const ids = [row.id, ...row.dependants.map(dependant => indexOf(value).byKey.get(dependant).result.id)];
    const { removed } = await computed.remove(ids, { signal, heavy });
    return { removed: removed.length, results: [row.result, ...row.dependants].join(', ') };
  }));

  removers.push(actions.provide('compute.list', () => ({
    results: reads.rows().map(row => ({ result: row.result, method: row.method, keys: row.keys, cells: row.cells, state: row.state, stale: row.stale, stale_reasons: row.staleReasons })),
    queue: queue.state().runs.map(each => ({ run: each.place, method: each.method, state: each.state, progress: each.progress, remaining_ms: each.remainingMs })),
  })));

  removers.push(actions.provide('compute.result', ({ result: name }) => {
    const all = details(name);
    return {
      result: all.result, method: all.method, state: all.state, recipe: all.recipe, elements: all.elementsAbout.map(snakeElement), summary: all.summary,
      notes: all.notes, scanpy: all.scanpy, differs_from_scanpy: all.differsFromScanpy, cite: all.cite, stale: all.stale, stale_reasons: all.staleReasons,
    };
  }));

  removers.push(actions.provide('compute.price', async ({ method: id, cells, options = [] }, { signal }) => {
    const method = methodOf(id);
    const params = { cells };
    for (const { option, value } of options) {
      if (!method.options.keys.includes(option)) {
        throw new ActionRefused(`${quoteName(option)} is no option of ${method.title}; its options are ${listNames(method.options.keys)}.`, { code: 'bad-params', type: 'compute.price' });
      }
      params[option] = value;
    }
    const price = await priceRun(method.action, params, { signal });
    return {
      ms: price.ms, peak_bytes: price.peakBytes, download_bytes: price.downloadBytes, workers: price.workers, transport: price.transport, estimated: price.estimated,
      steps: price.steps, limit: price.limit, smaller: price.smaller === null ? null : { cells: price.smaller.cells, ms: price.smaller.ms, peak_bytes: price.smaller.peakBytes },
      words: price.words,
    };
  }));

  removers.push(actions.provide('compute.cancel', ({ run: place }) => ({ stopped: queue.cancel(place ?? null) })));

  return Object.freeze({
    queue,
    priceRun,
    /** The mounted results as rows (`results.js`). */
    results: () => reads.rows(),
    /** One result with its recipe in words, its numbers, the scanpy line and the differences. */
    result: details,
    /** The actions that show a row's elements (`landing.js`). */
    showActions: row => landing.showActions(row),
    /** Have the mounted result `id` made now (its values are not in this browser). */
    make: id => computed.make(id),
    /**
     * What applying a recorded step of `type` again in its place costs, in milliseconds: for a method's
     * action the landing of its result (it computes nothing there); null for any other action.
     * @param {string} type
     */
    reapplyMs: type => (run.methodOfAction(type) === null ? null : landingMs()),
    remove() {
      for (const remove of removers.splice(0)) remove();
      computed.provide({ make: null, lands: null });
      run.close();
      queue.close();
    },
  });
}
