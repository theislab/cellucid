/**
 * A run of Compute's methods for a test: each method resolved for a scope
 * and a latent space as the page resolves it, then computed in this thread
 * (`compute-inline.mjs`); and a method that reads the expression matrix
 * as a stream (`TOTALS_SPEC`), run by the page's own run (`run.js`) as an
 * action of its own (`passAction`).
 */
import { defineAction } from '../../assets/js/app/actions/catalog.js';
import { optionParamSchema } from '../../assets/js/app/actions/definitions/analysis.js';
import { keysAt } from '../../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../../assets/js/app/compute/methods/index.js';
import { MATRIX_OPTION } from '../../assets/js/app/compute/methods/shared.js';
import { createResolver } from '../../assets/js/app/compute/resolve.js';
import { createComputeRun } from '../../assets/js/app/compute/run.js';
import { MATRIX_TOTALS } from '../../assets/js/numerics/programs/matrix-totals.js';
import { computeInline } from './compute-inline.mjs';
import { defineExample } from './define-example.mjs';

export const LATENT_KEY = 'X_latent';

/**
 * One method of a run, resolved.
 *
 * @param {string} id - The method
 * @param {Object} options - The options that are not at their default
 * @param {{cells: number, width: number, entriesMost?: number|null, nonFinite?: number}} shape
 * @param {{feeds?: Object, arrays?: Object, graph?: string}} [of] - `feeds`: the inputs an earlier method of the run
 *   makes; `arrays`: the ones handed over; `graph`: the key of the graph read
 */
export function resolvedMethod(id, options, shape, { feeds = {}, arrays = {}, graph = 'connectivities' } = {}) {
  const method = methodOf(id);
  const params = { ...method.options.defaults(), ...options };
  const resolved = method.kernel.resolve(params, shape);
  return {
    method, params, resolved, shape, feeds, arrays,
    keys: keysAt(method, { params: { ...params, ...resolved.params } }).written,
    // The latent space and the graph; any other input reads nothing here (Leiden's categories to refine, none).
    inputs: {
      ...Object.fromEntries(method.inputs.map(input => [input.role, { key: null, columns: null }])),
      rep: { key: LATENT_KEY, columns: resolved.columns.rep ?? null }, graph: { key: graph, columns: null },
    },
  };
}

/**
 * Neighbors of a latent space, then the methods that read its graph, each
 * with its own options: what a run that needs neighbors first computes.
 *
 * @param {Float32Array} latent
 * @param {number} width
 * @param {Array<[string, Object]>} then - The later methods, each `[id, options]`
 * @param {Object} [neighbors] - The neighbors' own options
 */
export function runOnLatent(latent, width, then = [], neighbors = {}) {
  const cells = latent.length / width;
  const resolved = resolvedMethod('neighbors', neighbors, { cells, width });
  const used = resolved.resolved.params.dimensions;
  // The neighbors search the first columns, which the reader hands over alone (`fillObsmRows` at the recipe's
  // columns); a later method starts from the same ones.
  const start = used === width ? latent : Float32Array.from({ length: cells * used }, (_, at) => latent[Math.floor(at / used) * width + (at % used)]);
  const first = { ...resolved, arrays: { rep: { values: start } } };
  const run = [first, ...then.map(([id, options]) => resolvedMethod(id, options, { cells, width: used }, {
    feeds: { graph: { method: 0, output: 'connectivities' } }, arrays: { rep: { values: start } }, graph: first.keys.connectivities,
  }))];
  return { run, made: computeInline(run) };
}

/** An element of a method's made ones, by its slot and key. */
export function elementOf(made, slot, key) {
  const element = made.elements.find(candidate => candidate.slot === slot && candidate.key === key);
  if (element === undefined) throw new Error(`No element ${slot}['${key}'] was made (${made.elements.map(candidate => `${candidate.slot}['${candidate.key}']`).join(', ')}).`);
  return element;
}

/**
 * A method that reads the expression matrix: the reference pass program
 * (`matrix-totals`) over every gene, each cell's total its one output. It
 * is no method of the app's: the contracts of a pass in a run stand on it
 * before any method of the app reads the matrix.
 */
export const TOTALS_SPEC = Object.freeze({
  id: 'pass-totals',
  family: 'prepare',
  scanpy: null,
  reference: () => ({ package: 'scuttle', function: 'perCellQCMetrics' }),
  title: 'pass totals',
  does: 'each cell\'s total over the matrix',
  writes: 'obs pass_total',
  tip: 'Each cell\'s total over the matrix, for the contracts.',
  options: [MATRIX_OPTION],
  inputs: [{ role: 'matrix', kind: 'expression', option: 'matrix' }],
  outputs: [{ role: 'total', structure: 'obs.numbers', final: true }],
  name: { form: 'set', keys: { total: 'pass_total' } },
  kernel: {
    programs: [MATRIX_TOTALS],
    resolve: () => ({ params: {}, seed: null, columns: {} }),
    chain: () => ({
      steps: [{ program: MATRIX_TOTALS, params: {}, inputLengths: { genes: 0 }, links: {}, streams: { X: { matrix: 'matrix', order: 'scopeRow' } } }],
      takes: {},
      gives: { total: { step: 0, parts: { values: 'total' } } },
    }),
    elements: ({ arrays }) => ({ total: { column: { kind: 'numbers', values: arrays.total.values } } }),
    summary: ({ summaries, filled }) => ({ cells: summaries[0].cells, entries: summaries[0].entries, read: filled.matrix.matrix.entries }),
  },
  recorded: {},
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'entries', label: 'Entries', type: 'integer' },
    { key: 'read', label: 'Entries read', type: 'integer' },
  ],
  notes: () => [],
  diagnostics: [],
  describe: () => 'Summed the matrix',
  sentence: () => 'Summed the matrix of every cell',
  code: () => 'adata.X.sum(axis=1)',
  cite: [{ text: 'An example paper.', doi: '10.1000/example' }],
  differsFromReference: ['It is a test of a pass.'],
});

/** `TOTALS_SPEC` as a method. */
export const TOTALS_METHOD = defineExample(TOTALS_SPEC);

/**
 * The action of a method the app's Compute does not install (its catalog
 * entry, for a page's `extra`): it prepares, records a step and reads what
 * a method's action does.
 */
export function passAction(method) {
  return defineAction({
    type: method.action, title: `Compute ${method.title}`, summary: `Compute ${method.title}.`, group: 'Compute',
    params: {
      type: 'object', additionalProperties: false,
      properties: Object.fromEntries(method.options.entries.map(entry => [entry.key, { ...optionParamSchema(entry, { labelled: false }), default: entry.default }])),
    },
    touches: ['computed', 'mapping', 'views', 'active-field', 'filters', 'colors', 'highlights', 'camera'],
    reads: ['cells', 'computed', 'mapping', 'field-overlays', 'filters', 'visibility', 'views', 'highlights', 'expression'],
    effect: 'state', prepares: true, rerun: true,
    describe: () => method.describe(), code: () => method.code(),
  });
}

/**
 * Install `method`'s action on a compute page (`compute-page.mjs`, whose
 * `extra` holds `passAction(method)`): the page's own run (`run.js`), on
 * the page's queue and reader, with a resolver of the page. Its step is
 * dispatched with every option (`act(params)`). `references`,
 * `addressSeen`: what a method that reads a reference opens it with
 * (`run.js`; `compute-page.mjs` `referencesOf`) and the addresses the
 * person has seen.
 *
 * @param {Object} page
 * @param {Object} method
 * @param {string} datasetKey
 * @param {{references?: Object|null, addressSeen?: (address: string) => Promise<boolean>}} [reading]
 * @returns {{act: (params?: Object, options?: Object) => Promise<Object>, run: ReturnType<typeof createComputeRun>}}
 */
export function installPassMethod(page, method, datasetKey, { references = null, addressSeen = undefined } = {}) {
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => datasetKey, stateOf: () => 'ready' });
  const run = createComputeRun({
    actions: page.dispatcher, computed: page.computed, queue: page.compute.queue, resolver, getAdapter: () => page.adapter, getHistory: () => page.history,
    pushes: null, landing: { attention: () => null, undisturbed: () => true }, showLater: () => {},
    references, addressSeen, datasetKey: () => datasetKey,
  });
  const { handler, ...stages } = run.implementationOf(method);
  const remove = page.dispatcher.provide(method.action, (params, ctx) => handler(params, /** @type {any} */ (ctx)), stages);
  return {
    run,
    resolver,
    act: (params = {}, options = {}) => page.act(method.action, { ...method.options.defaults(), ...params }, options),
    remove() {
      remove();
      run.close();
    },
  };
}
