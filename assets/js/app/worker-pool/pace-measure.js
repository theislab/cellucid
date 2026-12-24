/**
 * @fileoverview This machine's pace before anything large was computed on
 * it: one short run of a kernel program on a small graph made here, so the
 * first prices a person reads are of their machine and not of the one the
 * programs' rates were measured on, nor of what a few milliseconds' runs on
 * a small dataset happened to take (`kernel-run.js` `kernelPace`).
 *
 * - **When.** Compute's form asks for it once it has said a price
 *   (`../compute/actions.js` `learnPace`), and it starts when the page is
 *   idle: the form is drawn and priced without waiting for it, and priced
 *   again in place once the pace is known. It is made once for a browser and
 *   its cores, and a computation that starts meanwhile stops it.
 * - **What.** Leiden, one clustering a worker: it goes through a graph from
 *   vertex to vertex as the neighbor search, the layouts and the clustering
 *   do, and its workers post each other nothing, so its pace is the
 *   machine's own on either transport (`kernelPace`). Of the programs tried it says the first
 *   prices of the others best (developer doc 40, the price, has the
 *   measurement). It takes about half a second, the start of the pool's
 *   workers in it, which the run that follows finds running.
 *
 * @module worker-pool/pace-measure
 */

import { LEIDEN } from '../../numerics/programs/leiden.js';
import { measureKernelPace, paceMeasured } from './kernel-run.js';

/** The clusterings made, each a worker's: a pool of fewer workers makes several a worker. */
const CLUSTERINGS = 8;

/** The graph's vertices, few enough that making it holds the page for a few milliseconds. */
const VERTICES = 8192;

/**
 * Its edges: every vertex to the one this many places on (round the end), at
 * this weight. As many a vertex as a neighbor graph has, at distances spread
 * over all of it, so following them reads memory as a dataset's graph does.
 */
const EDGES = Object.freeze([
  [84, 0.11], [164, 0.77], [1624, 0.96], [1664, 0.96], [2031, 0.59], [2225, 0.67], [2442, 0.81], [2865, 0.51], [3727, 0.2], [3955, 0.17], [4070, 0.7],
]);

/** The most the measure waits for the page to be idle, in milliseconds: a page that draws every frame never is. */
const IDLE_WITHIN_MS = 2000;

/** The graph, symmetric, as `CSR` with each row's columns ascending. */
function smallGraph() {
  const steps = [...EDGES, ...EDGES.map(([places, weight]) => [VERTICES - places, weight])].sort((left, right) => left[0] - right[0]);
  const indptr = new Int32Array(VERTICES + 1);
  const indices = new Int32Array(VERTICES * steps.length);
  const data = new Float32Array(indices.length);
  // The first of the steps that go round the end, whose columns come before the others' in the row.
  let round = steps.length;
  for (let vertex = 0, at = 0; vertex < VERTICES; vertex++) {
    while (round > 0 && vertex + steps[round - 1][0] >= VERTICES) round--;
    for (let k = 0; k < steps.length; k++, at++) {
      const [places, weight] = steps[(round + k) % steps.length];
      indices[at] = (vertex + places) % VERTICES;
      data[at] = weight;
    }
    indptr[vertex + 1] = at;
  }
  return { indptr, indices, data };
}

/** Resolves once `scope` is idle (Safari says it of no page: on its next task). */
export const pageIdle = (scope = globalThis) => new Promise(resolve => {
  if (typeof scope.requestIdleCallback === 'function') scope.requestIdleCallback(resolve, { timeout: IDLE_WITHIN_MS });
  else setTimeout(resolve, 0);
});

/** The measure asked for and not answered yet: whoever asks meanwhile hears the same answer. @type {Promise<boolean>|null} */
let learning = null;

/**
 * Learn this machine's pace by the short measure where none was made (module overview).
 *
 * @param {typeof globalThis} [scope] - The page's global object (a stand-in in tests)
 * @returns {Promise<boolean>} Whether this measure was made: false where one was before or the pace is held, or where a
 *   computation runs
 */
export function learnMachinePace(scope = globalThis) {
  if (paceMeasured()) return Promise.resolve(false);
  learning ??= pageIdle(scope).then(() => measureKernelPace(LEIDEN, {
    params: { resolutions: Array(CLUSTERINGS).fill(1), iterations: 2, randomness: 0.01, seed: 0, subset: false },
    inputs: { ...smallGraph(), selfWeight: new Float32Array(0), subset: new Int32Array(0) },
  })).finally(() => { learning = null; });
  return learning;
}
