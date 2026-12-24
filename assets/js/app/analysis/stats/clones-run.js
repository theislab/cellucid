/**
 * @fileoverview How far the T or B cells of each group are expanded, whether
 * that differs between the conditions of the samples, and which groups share
 * their clones.
 *
 * A sample whose receptors were read from more cells shows more expanded
 * cells, more clones and more overlap, whatever its cells are. So nothing
 * here moves with the number of cells read:
 *
 * - `same`: the chance that two of a group's cells in a sample are of one
 *   clone, Σn(n−1) / (N(N−1)) (Simpson 1949, the form without bias). It is
 *   ruled by the largest clones, and tested by its logarithm.
 * - `expanded`: the share of the group's cells in clones of so many cells
 *   (`expandedFrom`) in their sample, as it is expected were the same number
 *   of cells read in every sample (`readAt`, the fewest any counted one has).
 *   The expected share is exact, by the hypergeometric distribution (Hurlbert
 *   1971): no cell is drawn. It sees clones larger all over, where `same`
 *   sees the few largest, and is tested by its logit. `asRead` is the share as it stands.
 * - `shared`: how alike the clones of two groups are, 2Σxy / ((λx+λy)XY) in
 *   each sample (Morisita 1959), averaged over them: 0 with none in common,
 *   about 1 when the two are parts of one population. A sample says it from
 *   `LEAST_REPEATED` clones with two cells or more in one of the groups.
 *
 * The samples are the replicates. Each group is tested by itself on the
 * samples with enough of its cells, by the linear model every test of
 * samples stands on (`sample-design.js`), with its own variance.
 *
 * What was measured for each choice: developer docs, `41_decisions_clones.md`.
 *
 * Runs in the analysis worker (`COUNT_CLONES`). Pure (importable in Node).
 *
 * @module analysis/stats/clones-run
 */

import { exp, log } from '../../../numerics/det-math.js';
import { columnLast } from '../../../numerics/linear-models/design.js';
import { hypergeometricLogProbability } from '../../../numerics/special.js';
import { fitShares } from './share-model.js';
import { layOutSamples } from './sample-design.js';
import { sampleUnits } from './sample-units.js';
import { benjaminiHochbergAdjusted, bonferroniAdjusted } from './corrected-p-values.js';

/** What a count of nothing is taken for in a logarithm. */
export const PRIOR = 0.5;

/**
 * From how many clones with two cells or more in one of two groups a sample says how alike the groups are: of
 * fewer, chance alone puts the index of two halves of one population anywhere from 0.3 to 3.
 */
export const LEAST_REPEATED = 10;

/**
 * The cells of one sample and clone together, sample after sample.
 *
 * @param {ArrayLike<number>} cloneOf - Each cell's clone, -1 for none
 * @param {number} cloneCount
 * @param {ArrayLike<number>} sampleOf - Each cell's sample, -1 for none
 * @param {number} sampleCount
 * @returns {Uint32Array} The cells that have both
 */
function byCloneInSample(cloneOf, cloneCount, sampleOf, sampleCount) {
  const sorted = (/** @type {ArrayLike<number>} */ cells, /** @type {ArrayLike<number>} */ keyOf, /** @type {number} */ keys) => {
    const next = new Uint32Array(keys + 1);
    for (let k = 0; k < cells.length; k++) next[keyOf[cells[k]] + 1] += 1;
    for (let key = 0; key < keys; key++) next[key + 1] += next[key];
    const out = new Uint32Array(cells.length);
    for (let k = 0; k < cells.length; k++) out[next[keyOf[cells[k]]]++] = cells[k];
    return out;
  };
  let count = 0;
  for (let cell = 0; cell < cloneOf.length; cell++) if (cloneOf[cell] >= 0 && sampleOf[cell] >= 0) count += 1;
  const cells = new Uint32Array(count);
  let at = 0;
  for (let cell = 0; cell < cloneOf.length; cell++) if (cloneOf[cell] >= 0 && sampleOf[cell] >= 0) cells[at++] = cell;
  return sorted(sorted(cells, cloneOf, cloneCount), sampleOf, sampleCount);
}

/**
 * The chance that a cell of a clone of `size` is in one of `from` cells or
 * more, when `read` of its sample's `cells` are read and it is one of them.
 */
export function chanceExpanded(size, cells, read, from) {
  if (size < from) return 0;
  if (read >= cells) return 1;
  // Of the others read, how many are of its clone.
  const [others, marked, drawn] = [cells - 1, size - 1, read - 1];
  let fewer = 0;
  for (let own = Math.max(0, drawn - (others - marked)); own <= Math.min(from - 2, marked, drawn); own++) {
    fewer += exp(hypergeometricLogProbability(own, drawn, marked, others));
  }
  return Math.min(1, Math.max(0, 1 - fewer));
}

/**
 * @typedef {Object} CloneCounts - What each unit's cells hold
 * @property {Float64Array} cells - Of a clone, by unit
 * @property {Float64Array} clones
 * @property {Float64Array} pairs - Pairs of cells of one clone
 * @property {Array<Map<number, number>>} sizes - How many of its cells are in clones of each size in their sample
 * @property {Float64Array} cellsOfSample - Of a clone, by sample
 */

/**
 * @param {Uint32Array} ordered - `byCloneInSample`
 * @param {{cloneOf: ArrayLike<number>, sampleOf: ArrayLike<number>, sampleCount: number, cellUnit: ArrayLike<number>, unitCount: number}} of
 * @returns {CloneCounts}
 */
function countUnits(ordered, { cloneOf, sampleOf, sampleCount, cellUnit, unitCount }) {
  const [cells, clones, pairs] = [0, 1, 2].map(() => new Float64Array(unitCount));
  const sizes = Array.from({ length: unitCount }, () => new Map());
  const cellsOfSample = new Float64Array(sampleCount);
  const held = new Uint32Array(unitCount);
  for (let from = 0, to = 0; from < ordered.length; from = to) {
    const [clone, sample] = [cloneOf[ordered[from]], sampleOf[ordered[from]]];
    while (to < ordered.length && cloneOf[ordered[to]] === clone && sampleOf[ordered[to]] === sample) to += 1;
    cellsOfSample[sample] += to - from;
    for (let k = from; k < to; k++) if (cellUnit[ordered[k]] >= 0) held[cellUnit[ordered[k]]] += 1;
    for (let k = from; k < to; k++) {
      const unit = cellUnit[ordered[k]];
      if (unit < 0 || held[unit] === 0) continue;
      const own = held[unit];
      held[unit] = 0;
      cells[unit] += own;
      clones[unit] += 1;
      pairs[unit] += own * (own - 1) / 2;
      sizes[unit].set(to - from, (sizes[unit].get(to - from) ?? 0) + own);
    }
  }
  return { cells, clones, pairs, sizes, cellsOfSample };
}

/** How many pairs so many cells make. */
export const pairsIn = cells => cells * (cells - 1) / 2;

/** The share of a unit's cells in clones of `from` cells or more, were `read` cells of its sample read. */
function shareExpanded(sizes, cells, sampleCells, read, from) {
  let share = 0;
  for (const [size, held] of sizes) share += held * chanceExpanded(size, sampleCells, read, from);
  return cells === 0 ? NaN : share / cells;
}

/**
 * How alike the clones of every two groups are, averaged over the samples
 * with enough cells of both and enough clones repeated in one.
 *
 * @param {Uint32Array} ordered
 * @param {{cloneOf: ArrayLike<number>, sampleOf: ArrayLike<number>, sampleCount: number, groupOf: ArrayLike<number>, groupCount: number, minCells: number}} of
 * @returns {{shared: Float64Array, samples: Uint32Array, unsaid: number}} Groups × groups, NaN where no sample says it;
 *   `unsaid`: two groups some sample has the cells of, and none the repeated clones
 */
function groupsSharing(ordered, { cloneOf, sampleOf, sampleCount, groupOf, groupCount, minCells }) {
  const shared = new Float64Array(groupCount * groupCount);
  const samples = new Uint32Array(groupCount * groupCount);
  const [cells, both, repeated] = [groupCount, groupCount * groupCount, groupCount * groupCount].map(size => new Float64Array(size));
  const few = new Set();
  const held = new Uint32Array(groupCount);
  let from = 0;
  for (let sample = 0; sample < sampleCount; sample++) {
    cells.fill(0);
    both.fill(0);
    repeated.fill(0);
    for (let to = from; from < ordered.length && sampleOf[ordered[from]] === sample; from = to) {
      const clone = cloneOf[ordered[from]];
      const groups = [];
      while (to < ordered.length && cloneOf[ordered[to]] === clone && sampleOf[ordered[to]] === sample) {
        const group = groupOf[ordered[to++]];
        if (group < 0) continue;
        if (held[group]++ === 0) groups.push(group);
      }
      for (const one of groups) {
        cells[one] += held[one];
        for (const other of groups) {
          both[one * groupCount + other] += one === other ? held[one] * (held[one] - 1) : held[one] * held[other];
          if (held[one] > 1 && held[other] > 1) repeated[one * groupCount + other] += 1;
        }
      }
      for (const group of groups) held[group] = 0;
    }
    const enough = group => cells[group] >= Math.max(2, minCells);
    const alike = group => both[group * groupCount + group] / (cells[group] * (cells[group] - 1));
    for (let one = 0; one < groupCount; one++) {
      for (let other = 0; other < one; other++) {
        if (!enough(one) || !enough(other)) continue;
        if (repeated[one * groupCount + one] + repeated[other * groupCount + other] - repeated[one * groupCount + other] < LEAST_REPEATED) {
          few.add(one * groupCount + other);
          continue;
        }
        const value = 2 * both[one * groupCount + other] / ((alike(one) + alike(other)) * cells[one] * cells[other]);
        for (const at of [one * groupCount + other, other * groupCount + one]) {
          shared[at] += value;
          samples[at] += 1;
        }
      }
    }
  }
  return { shared: shared.map((sum, at) => (samples[at] === 0 ? NaN : sum / samples[at])), samples, unsaid: [...few].filter(at => samples[at] === 0).length };
}

/**
 * @typedef {Object} CloneTest - One of the two numbers, compared between the conditions; by group
 * @property {Float64Array} statistic - t of two conditions (the second over the first), F of more
 * @property {Float64Array} pValue
 * @property {Float64Array} adjustedP
 * @property {Float64Array} change - Of two: `same`, how many times larger the chance is; `expanded`, the odds; NaN of more
 * @property {Array<{condition: number, statistic: Float64Array, pValue: Float64Array, adjustedP: Float64Array, change: Float64Array}>|null} against -
 *   With a reference and more than two conditions: each other one over it
 */

/**
 * @typedef {Object} ClonesRun
 * @property {{group: Int32Array, sample: Int32Array, condition: Int32Array, cells: Float64Array, clones: Float64Array, same: Float64Array,
 *   expanded: Float64Array, asRead: Float64Array}} units - A sample's cells of a group and condition, those with enough cells
 * @property {number} readAt - The cells of every sample `expanded` is expected at; NaN with no unit
 * @property {Array<{sample: number, group: number, condition: number, cells: number}>} few - Left out for too few cells
 * @property {{same: CloneTest, expanded: CloneTest}|null} test - Null without conditions
 * @property {Array<{design: import('./sample-design.js').SampleDesign, refusal: null}|{design: null, refusal: import('./sample-design.js').DesignRefusal}>} designs - By group
 * @property {{name: string, sample: number, use: string}|null} differs - A field adjusted for that is none of the samples
 * @property {{shared: Float64Array, samples: Uint32Array, unsaid: number}|null} sharing - Null of one group
 */

/**
 * @param {Object} input
 * @param {ArrayLike<number>} input.cloneOf - Each cell's clone, -1 for none
 * @param {number} input.cloneCount
 * @param {ArrayLike<number>} input.sampleOf - Each cell's sample, -1 for none
 * @param {number} input.sampleCount
 * @param {ArrayLike<number>} input.groupOf - Each cell's group, -1 for none
 * @param {number} input.groupCount
 * @param {ArrayLike<number>|null} input.conditionOf - Each cell's condition, -1 for none, the reference first; null: nothing is compared
 * @param {number} input.conditionCount
 * @param {Uint8Array|null} input.scope - The cells the numbers are of; a clone's size counts every open cell of its sample
 * @param {ReadonlyArray<import('./sample-design.js').CellField>} [input.covariates]
 * @param {boolean} [input.paired]
 * @param {boolean} [input.reference]
 * @param {number} input.minCells - The fewest cells with a clone a sample counts from
 * @param {number} input.expandedFrom - Of how many cells an expanded clone is
 * @param {'bh'|'bonferroni'} [input.correction]
 * @returns {ClonesRun}
 */
export function runClones({ cloneOf, cloneCount, sampleOf, sampleCount, groupOf, groupCount, conditionOf, conditionCount, scope, covariates = [], paired = false, reference = false, minCells, expandedFrom, correction = 'bh' }) {
  const pointCount = cloneOf.length;
  const compares = conditionOf !== null;
  const taken = Int32Array.from({ length: pointCount }, (_, cell) => (cloneOf[cell] >= 0 && sampleOf[cell] >= 0 && (scope === null || scope[cell] === 1) ? groupOf[cell] : -1));
  const counts = new Uint32Array(compares ? conditionCount : 1);
  const placeOf = cell => (taken[cell] < 0 ? -1 : compares ? conditionOf[cell] : 0);
  for (let cell = 0; cell < pointCount; cell++) if (placeOf(cell) >= 0) counts[placeOf(cell)] += 1;
  const groups = Array.from(counts, count => new Uint32Array(count));
  counts.fill(0);
  for (let cell = 0; cell < pointCount; cell++) {
    const condition = placeOf(cell);
    if (condition >= 0) groups[condition][counts[condition]++] = cell;
  }
  const laidOut = { groups, samples: { codes: sampleOf, missingCode: -1 }, categories: { codes: taken, count: groupCount }, pointCount };
  const { units, designs, differs } = compares
    ? layOutSamples({ ...laidOut, question: groups.length === 2 ? 'groups' : 'any', covariates, paired, reference, minCellsPerSample: minCells })
    : { units: sampleUnits({ ...laidOut, minCellsPerSample: minCells }), designs: [], differs: null };
  const ordered = byCloneInSample(cloneOf, cloneCount, sampleOf, sampleCount);
  const { cells, clones, pairs, sizes, cellsOfSample } = countUnits(ordered, { cloneOf, sampleOf, sampleCount, cellUnit: units.cellUnit, unitCount: units.unitCount });
  const groupOfUnit = new Int32Array(units.unitCount);
  for (let group = 0; group < groupCount; group++) groupOfUnit.fill(group, units.firstUnit[group], units.firstUnit[group + 1]);
  const all = Array.from({ length: units.unitCount }, (_, unit) => unit);
  const readAt = all.reduce((least, unit) => Math.min(least, cellsOfSample[units.unitSample[unit]]), Infinity);
  const shareAt = read => Float64Array.from(all, unit => shareExpanded(sizes[unit], cells[unit], cellsOfSample[units.unitSample[unit]], read, expandedFrom));
  const expanded = shareAt(readAt);

  // Those too small to count, to be named.
  const every = sampleUnits({ ...laidOut, minCellsPerSample: 1 });
  const few = [];
  for (let group = 0; group < groupCount; group++) {
    for (let unit = every.firstUnit[group]; unit < every.firstUnit[group + 1]; unit++) {
      if (every.unitCells[unit] < minCells) few.push({ sample: every.unitSample[unit], group, condition: every.unitGroup[unit], cells: every.unitCells[unit] });
    }
  }

  const readOf = Float64Array.from(all, unit => cells[unit] * readAt / cellsOfSample[units.unitSample[unit]]);
  const adjusted = pValues => (correction === 'bonferroni' ? bonferroniAdjusted : benjaminiHochbergAdjusted)(pValues).adjustedPValues;
  /** One number of every group, fitted on its own samples. */
  const testOf = valuesOf => {
    const none = () => ({ statistic: new Float64Array(groupCount).fill(NaN), pValue: new Float64Array(groupCount).fill(NaN), change: new Float64Array(groupCount).fill(NaN) });
    const whole = none();
    const others = reference && conditionCount > 2 ? Array.from({ length: conditionCount - 1 }, (_, at) => ({ condition: at + 1, ...none() })) : null;
    designs.forEach(({ design }, group) => {
      if (design === null) return;
      const values = valuesOf(design.fitUnits);
      const fit = (matrix, tested) => fitShares({ values, types: 1, samples: design.fitUnits.length, matrix, columns: design.columns, tested });
      // The model's coefficient of two is the first less the second; what is told is the second over the first.
      const put = (into, { statistic, pValue, coefficient }, way) => {
        into.statistic[group] = way * statistic[0];
        into.pValue[group] = pValue[0];
        into.change[group] = exp(way * coefficient[0]);
      };
      put(whole, fit(design.matrix, design.tested), groups.length === 2 ? -1 : 1);
      // Of two conditions the whole test is the one against the reference.
      if (others !== null) design.against?.forEach((condition, at) => put(others[condition - 1], fit(columnLast(design.matrix, design.columns, design.columns - design.tested + at), 1), 1));
    });
    return { ...whole, adjustedP: adjusted(whole.pValue), against: others?.map(one => ({ ...one, adjustedP: adjusted(one.pValue) })) ?? null };
  };
  const logit = fitUnits => {
    // One prior for every sample of the group: of the fewest of its cells any has among those read.
    const least = fitUnits.reduce((fewest, unit) => Math.min(fewest, readOf[unit]), Infinity);
    return Float64Array.from(fitUnits, unit => log((expanded[unit] * least + PRIOR) / ((1 - expanded[unit]) * least + PRIOR)));
  };
  return {
    units: {
      group: groupOfUnit, sample: Int32Array.from(units.unitSample), condition: Int32Array.from(units.unitGroup), cells, clones,
      same: Float64Array.from(all, unit => pairs[unit] / pairsIn(cells[unit])), expanded, asRead: shareAt(Infinity),
    },
    readAt: Number.isFinite(readAt) ? readAt : NaN,
    few,
    test: !compares || differs !== null ? null : { same: testOf(fitUnits => Float64Array.from(fitUnits, unit => log((pairs[unit] + PRIOR) / pairsIn(cells[unit])))), expanded: testOf(logit) },
    designs, differs,
    sharing: groupCount < 2 ? null : groupsSharing(ordered, { cloneOf, sampleOf, sampleCount, groupOf: taken, groupCount, minCells }),
  };
}

/**
 * The clones of two cells or more in a sample, the largest first.
 *
 * @param {{cloneOf: ArrayLike<number>, cloneCount: number, sampleOf: ArrayLike<number>, sampleCount: number, groupOf: ArrayLike<number>, groupCount: number, scope: Uint8Array|null, expandedFrom: number}} input
 * @returns {{clone: Int32Array, cells: Uint32Array, samples: Uint32Array, largest: Uint32Array, group: Int32Array, groupCells: Uint32Array}} `largest`: its cells in the
 *   sample that has most of it; `group`: the group most of its cells are of, -1 for none
 */
export function largestClones({ cloneOf, cloneCount, sampleOf, sampleCount, groupOf, groupCount, scope, expandedFrom }) {
  const ordered = byCloneInSample(cloneOf, cloneCount, sampleOf, sampleCount);
  const [cells, samples, largest] = [0, 1, 2].map(() => new Uint32Array(cloneCount));
  for (let from = 0, to = 0; from < ordered.length; from = to) {
    const [clone, sample] = [cloneOf[ordered[from]], sampleOf[ordered[from]]];
    let own = 0;
    for (; to < ordered.length && cloneOf[ordered[to]] === clone && sampleOf[ordered[to]] === sample; to++) if (scope === null || scope[ordered[to]] === 1) own += 1;
    if (own === 0) continue;
    cells[clone] += own;
    samples[clone] += 1;
    largest[clone] = Math.max(largest[clone], own);
  }
  const listed = Array.from(largest.keys()).filter(clone => largest[clone] >= expandedFrom).sort((left, right) => cells[right] - cells[left] || left - right);
  const row = new Int32Array(cloneCount).fill(-1);
  listed.forEach((clone, at) => { row[clone] = at; });
  const inGroup = new Uint32Array(listed.length * groupCount);
  for (const cell of ordered) if (row[cloneOf[cell]] >= 0 && groupOf[cell] >= 0 && (scope === null || scope[cell] === 1)) inGroup[row[cloneOf[cell]] * groupCount + groupOf[cell]] += 1;
  const [group, groupCells] = [new Int32Array(listed.length).fill(-1), new Uint32Array(listed.length)];
  for (let at = 0; at < listed.length; at++) {
    for (let of = 0; of < groupCount; of++) {
      if (inGroup[at * groupCount + of] > groupCells[at]) [group[at], groupCells[at]] = [of, inGroup[at * groupCount + of]];
    }
  }
  const pick = of => Uint32Array.from(listed, clone => of[clone]);
  return { clone: Int32Array.from(listed), cells: pick(cells), samples: pick(samples), largest: pick(largest), group, groupCells };
}
