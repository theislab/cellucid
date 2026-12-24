/**
 * @fileoverview What the two runs of Differential expression share, the one
 * that tests cells (`multi-variable-analysis.js`) and the one that tests
 * samples (`across-samples.js`): what they are given, checked; how far they
 * are; and why a gene was not tested, said.
 *
 * @module analysis/stats/differential-run
 */

import { createFrameThrottle } from '../shared/concurrency-utils.js';
import { cellsInSeveral } from '../shared/page-overlap.js';
import { runRefusal } from '../shared/run-refusals.js';
import { SCANPY_CORRECTIONS } from '../shared/scanpy-names.js';
import { formatCount, formatCountOf } from '../../../utils/format-units.js';
import { ContractError } from '../../../utils/errors.js';

/** Why a gene was not tested, said (`differential-rows.js` `UntestedReason`), with the counts of its row where one is held (else null). */
export const UNTESTED_SENTENCES = Object.freeze({
  'few-cells': row => `Too few measured cells${row === null ? '' : ` (A: ${row.nA}, B: ${row.nB})`}`,
  'few-samples': row => `Too few samples with a value${row === null ? '' : ` (${row.n === undefined ? `A: ${row.nA}, B: ${row.nB}` : row.n})`}`,
  'filtered-out': () => 'Left out by the expression filter (edgeR filterByExpr)',
  'not-expressed': () => 'Not expressed in any sample compared',
  'not-in-every-sample': () => 'Too few measured cells in some sample: edgeR\'s quasi-likelihood takes only genes every sample measured, limma-trend the others too',
});

/**
 * Throw unless every group is a name with its cells, ascending, each cell in
 * one of them.
 *
 * @param {ReadonlyArray<{name: string, cells: Uint32Array}>} groups
 * @param {number} pointCount
 */
export function requireDisjointGroups(groups, pointCount) {
  if (!Number.isSafeInteger(pointCount) || pointCount <= 0) {
    throw new ContractError('de-point-count', 'Differential expression requires an exact positive dataset pointCount');
  }
  groups.forEach((group, place) => {
    if (!group || typeof group.name !== 'string' || !(group.cells instanceof Uint32Array)) {
      throw new ContractError('de-group', `Differential expression group ${place + 1} must be { name, cells: Uint32Array }`);
    }
    let previous = -1;
    for (const cell of group.cells) {
      if (cell <= previous || cell >= pointCount) {
        throw Object.assign(new RangeError(`The cells of differential expression's group ${place + 1} must be sorted, unique and in the dataset`), { code: 'de-group-cells' });
      }
      previous = cell;
    }
  });
  const shared = cellsInSeveral(groups.map(({ cells }) => cells));
  if (shared > 0) {
    throw Object.assign(new RangeError(`Differential expression groups must be disjoint; they share ${formatCountOf(shared, 'cell')}`), { code: 'de-groups-share-cells' });
  }
}

/** Throw unless a run names a correction it knows and a minimum of cells it can flag a group by. */
export function requireCorrectionAndMinimum(correction, minCells) {
  if (typeof correction !== 'string' || !Object.hasOwn(SCANPY_CORRECTIONS, correction)) {
    throw new ContractError('de-correction', `Unknown multiple-testing correction: ${String(correction)}`);
  }
  if (!Number.isSafeInteger(minCells) || minCells < 2) {
    throw new ContractError('de-min-cells', 'minCells must be a safe integer of at least 2');
  }
}

/**
 * The genes a run reports: those asked for, each in the matrix, or every one.
 *
 * @param {ReadonlyArray<string>} allGenes - The matrix's
 * @param {ReadonlyArray<string>|null} asked
 * @param {string} matrix - The matrix as its reader names it
 * @returns {ReadonlyArray<string>}
 */
export function genesReported(allGenes, asked, matrix) {
  if (asked !== null) {
    const known = new Set(allGenes);
    const unknown = asked.find(gene => !known.has(gene));
    if (unknown !== undefined) {
      throw Object.assign(new RangeError(`Requested differential expression gene not found: ${unknown}`), { code: 'analysis-gene-not-found' });
    }
  }
  const genes = asked === null ? allGenes : [...asked];
  if (genes.length === 0) throw allGenes.length === 0 ? runRefusal('analysis-no-genes', { matrix }) : runRefusal('analysis-no-genes-to-test');
  return genes;
}

const DE_PHASES = Object.freeze(['Loading & Computing', 'Multiple Testing Correction']);

/**
 * Progress of one differential expression run: genes done of how many, told
 * to `onProgress` at most once per frame (genes complete by the thousand per
 * second) and to the run's job (`app/jobs/cancellable-job.js`), if any.
 */
export function createDifferentialProgress({ total, onProgress, isCurrent, job }) {
  let done = 0;
  let phaseIndex = 0;
  let stopped = false;
  const record = () => ({
    phase: DE_PHASES[phaseIndex],
    progress: Math.round((done / total) * 100),
    loaded: done,
    total,
    message: phaseIndex === 0
      ? `Analyzing genes (${formatCount(done)}/${formatCount(total)})`
      : 'Applying multiple testing correction…'
  });
  const updates = createFrameThrottle(update => {
    if (!stopped && isCurrent() && onProgress) onProgress(update);
  });
  const publish = () => {
    if (stopped) return;
    if (phaseIndex === 0) job?.items(done, total, 'genes');
    updates.push(record);
  };
  return {
    start() {
      job?.step('Testing genes');
      publish();
      updates.flush();
    },
    itemComplete(count = 1) {
      done += count;
      publish();
    },
    nextPhase() {
      phaseIndex = 1;
      job?.step('Applying multiple testing correction');
      publish();
      updates.flush();
    },
    /** No more updates: the run ended or is no longer wanted. */
    stop() {
      if (stopped) return;
      updates.flush();
      stopped = true;
      updates.cancel();
    }
  };
}
