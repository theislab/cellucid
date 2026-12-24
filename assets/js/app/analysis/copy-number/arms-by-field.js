/**
 * @fileoverview The copy number of the groups of any field of the cells, by
 * chromosome arm: what the Genome heatmap draws where its rows are not the
 * groups the result was run by. The mean over a group's cells of each cell's
 * own mean on an arm, which the result keeps for every cell, so no run is
 * needed and no number is another than a run by that field would give for
 * its arms.
 *
 * @module analysis/copy-number/arms-by-field
 */

import { createSlicedYield, finishStepsInSlices } from '../shared/concurrency-utils.js';

/** Cells summed before the thread may be handed back: well under a millisecond's work. */
const CELLS_A_STEP = 1 << 16;

/**
 * @typedef {Object} CellGroups
 * @property {ArrayLike<number>} codes - Of each cell: the place of its category; past the last for a cell of none
 * @property {ReadonlyArray<string>} categories - By the names they have now
 */

/**
 * Add each cell's value to its group's place in `sums`, and one to its
 * group's count; a cell of no group, or without a value, counts nowhere.
 *
 * @returns {Generator<void, void, void>}
 */
function* addSteps({ codes }, values, sums, counts) {
  for (let from = 0; from < codes.length; from += CELLS_A_STEP) {
    const to = Math.min(codes.length, from + CELLS_A_STEP);
    for (let cell = from; cell < to; cell++) {
      const group = codes[cell];
      const value = values[cell];
      if (group >= counts.length || Number.isNaN(value)) continue;
      sums[group] += value;
      counts[group]++;
    }
    yield;
  }
}

/**
 * The table of `table`'s arms in the groups of another field: a window an
 * arm, each as wide as the windows it stands for.
 *
 * @param {import('../../compute/genome-table.js').GenomeTable} table - The result's own
 * @param {CellGroups} groups
 * @param {(arm: string) => Promise<ArrayLike<number>>} valuesOf - Each cell's mean on an arm; NaN where the cell was not in the run
 * @param {{signal?: AbortSignal|null, yieldIfSliceSpent?: () => Promise<void>|undefined}} [options] - `yieldIfSliceSpent`, one for
 *   every arm: values the page holds already come in the same task, and arm after arm would hold its thread
 * @returns {Promise<import('../../compute/genome-table.js').GenomeTable>}
 */
export async function armsByField(table, groups, valuesOf, { signal = null, yieldIfSliceSpent = createSlicedYield() } = {}) {
  const { arms, starts, ends, spans } = table;
  const { categories } = groups;
  /** Each group's mean on each arm, an arm at a time. @type {Float64Array[]} */
  const byArm = [];
  for (const { name } of arms) {
    const sums = new Float64Array(categories.length);
    const counts = new Float64Array(categories.length);
    await finishStepsInSlices(addSteps(groups, await valuesOf(name), sums, counts), { signal, yieldIfSliceSpent });
    byArm.push(sums.map((sum, group) => sum / counts[group]));
  }
  // A cell of the run has a value on every arm: a group with none on the first was not in it.
  const held = [...categories.keys()].filter(group => !Number.isNaN(byArm[0][group]));
  const means = Float64Array.from(held.flatMap(group => byArm.map(arm => arm[group])));
  const oneEach = stretches => stretches.map(({ name, from, to }) => ({ name, from: arms.findIndex(arm => arm.from >= from), to: arms.findIndex(arm => arm.to === to) + 1 }));
  return {
    groups: held.map(group => categories[group]), windows: arms.length, chromosomes: oneEach(table.chromosomes),
    arms: arms.map(({ name, chromosome }, arm) => ({ name, chromosome, from: arm, to: arm + 1 })),
    spans: Int32Array.from(arms, ({ from, to }) => spans.subarray(from, to).reduce((sum, span) => sum + span, 0)),
    starts: Float64Array.from(arms, ({ from }) => starts[from]), ends: Float64Array.from(arms, ({ from, to }) => ends.subarray(from, to).reduce((last, end) => Math.max(last, end), 0)),
    genes: null, means, armMeans: means,
  };
}
