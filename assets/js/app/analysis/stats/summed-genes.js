/**
 * @fileoverview Every gene of a matrix summed over the cells of each unit (a
 * sample's cells of one group or one cell type, `sample-units.js`), in one
 * pass over its non-zero entries on the analysis workers: what a test across
 * samples fits and a map of the samples is made of. Raw values as stored,
 * whatever the expression transform.
 *
 * @module analysis/stats/summed-genes
 */

import { OperationType } from '../operations/operations.js';
import { GeneRoute } from '../data/gene-route.js';
import { createRunTunerFor, runGeneStream, taskGenes } from '../shared/gene-stream-runner.js';
import { createUnitSums } from './unit-sums.js';

/** Names the workers' context of each run. */
let contextCounter = 0;

/**
 * @typedef {Object} SummedGenes
 * @property {ReturnType<typeof createUnitSums>} sums - genes × units
 * @property {Object} tuning - What the run's tuner says of itself
 */

/**
 * @param {Object} input
 * @param {Object} input.dataLayer
 * @param {Object} input.computeManager
 * @param {string} input.backend - Where the genes are summed (`computeManager.selectBackend`)
 * @param {number} input.poolSize
 * @param {ReadonlyArray<string>} input.genes - The matrix's
 * @param {string} input.matrix
 * @param {{cellUnit: Int32Array, unitCount: number, unitCells: Uint32Array}} input.units
 * @param {import('../../jobs/cancellable-job.js').CancellableJob|null} input.job
 * @param {AbortSignal|null} input.signal
 * @param {AbortSignal} input.stop - Ends the reads of a run no longer wanted
 * @param {() => boolean} input.isCurrent
 * @param {(genes: number) => void} input.onGenes - So many more are summed
 * @returns {Promise<SummedGenes|null>} Null when the run is no longer current
 */
export async function sumGenesOfUnits({ dataLayer, computeManager, backend, poolSize, genes, matrix, units, job, signal, stop, isCurrent, onGenes }) {
  const { unitCount } = units;
  // Computing in the workers, the genes go to them over a gene route: their values never cross this thread.
  const route = backend === 'worker' ? await GeneRoute.open({ dataLayer, pool: computeManager.workerPool(), signal }) : null;
  const contextId = `samples-${++contextCounter}`;
  // Set inside the try: a cancel during the broadcast leaves the context in the workers that already took it, so the
  // clear is owed from the moment it is sent.
  try {
    await computeManager.broadcast(
      OperationType.GROUP_SUMMARY_SET_CONTEXT,
      () => ({ contextId, cellGroup: units.cellUnit.slice(), groupCount: unitCount }),
      { signal, retainAs: contextId }
    );
    if (!isCurrent()) return null;
    const sums = createUnitSums(genes.length, units.unitCells);
    const tuner = createRunTunerFor(dataLayer, poolSize, genes.length);
    const completed = await runGeneStream({
      dataLayer, genes, tuner, route, matrix, values: null, job, signal, stop, isCurrent,
      dispatch: (task, onTiming) => computeManager.execute(
        OperationType.GROUP_SUMMARY_COMPUTE_GENES,
        { contextId, ...taskGenes(task), cutoff: 0, bins: 0 },
        { ...(task.worker === null ? { backend } : { backend, worker: task.worker }), transfer: true, signal, onTiming }
      ),
      onResult: (task, summary) => {
        task.indices.forEach((gene, k) => sums.keep(gene, summary, k * unitCount));
        onGenes(task.genes.length);
      }
    });
    return completed ? { sums, tuning: tuner.snapshot() } : null;
  } finally {
    await computeManager.broadcast(OperationType.GROUP_SUMMARY_CLEAR_CONTEXT, () => ({ contextId }), { releases: contextId });
    // Queued on each worker behind the run's tasks.
    if (route !== null) void route.close().catch(error => console.warn('[Analysis] Closing the gene route failed:', error));
  }
}
