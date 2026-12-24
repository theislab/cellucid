/**
 * @fileoverview Compute's engine: what resolves, prices, runs and searches a
 * method, with every kernel and the programs they name. It is the part of
 * Compute no first view needs, so the page loads it once that view stands
 * (`actions.js` `loadComputeEngine`) and whatever asks for a run, a price or
 * a search waits for it there.
 *
 * @module app/compute/engine
 */

import { learnMachinePace, pageIdle } from '../worker-pool/pace-measure.js';
import { METHODS } from './methods/index.js';
import { priceRun } from './price.js';
import { createResolver } from './resolve.js';
import { createComputeRun } from './run.js';
import { createComputeSearch } from './search.js';

/**
 * @param {Omit<Parameters<typeof createResolver>[0] & Parameters<typeof createComputeRun>[0], 'resolver'>} owners - What
 *   `createResolver` and `createComputeRun` are made of
 */
export function createComputeEngine(owners) {
  const { state, queue, getAdapter } = owners;
  const resolver = createResolver(owners);
  const run = createComputeRun({ ...owners, resolver });
  const stages = new Map(METHODS.map(method => [method, run.implementationOf(method)]));
  return Object.freeze({
    resolver,
    /** The stages of a method's action (`run.js` `implementationOf`). */
    stagesOf: method => /** @type {ReturnType<typeof run.implementationOf>} */ (stages.get(method)),
    make: run.make,
    /** What the plot's gestures ask before they dispatch a step (`search.js`). */
    search: createComputeSearch({ queue, resolver, state, run }),
    priceRun: (type, params, options) => priceRun(resolver, type, params, options),
    learnPace: async () => {
      await pageIdle();
      const nearer = await (getAdapter()?.measureLinkAtRest() ?? false);
      return await learnMachinePace() || nearer;
    },
    close: run.close,
  });
}
