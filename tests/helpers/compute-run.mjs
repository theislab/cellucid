/**
 * A run of Compute's methods for a test: each method resolved for a scope
 * and a latent space as the page resolves it, then computed in this thread
 * (`compute-inline.mjs`).
 */
import { keysOf } from '../../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../../assets/js/app/compute/methods/index.js';
import { computeInline } from './compute-inline.mjs';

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
    keys: keysOf(method, params, params.key_added ?? method.name.base(params)),
    inputs: { rep: { key: LATENT_KEY, columns: resolved.columns.rep ?? null }, graph: { key: graph, columns: null } },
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
  const first = resolvedMethod('neighbors', neighbors, { cells, width }, { arrays: { rep: { values: latent } } });
  const used = first.resolved.params.dimensions;
  // The neighbors searched the first columns: a later method starts from the same ones.
  const start = used === width ? latent : Float32Array.from({ length: cells * used }, (_, at) => latent[Math.floor(at / used) * width + (at % used)]);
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
