/**
 * @fileoverview The statistics of a marker run, one lane per group and
 * statistic: filled from the workers' packed answers as tasks end, and
 * corrected for multiple testing a group at a time once every gene is in.
 *
 * **The code fingerprint of Marker genes covers this module**
 * (`scripts/kept-code-fingerprints.mjs`): keep here only what decides the
 * numbers a run keeps.
 *
 * Pure (importable in Node).
 *
 * @module genes-panel/marker-lanes
 */

import { benjaminiHochbergAdjusted, bonferroniAdjusted } from '../stats/corrected-p-values.js';
import { formatCountOf } from '../../../utils/format-units.js';

/**
 * A lane per tested group; the groups not tested (the reference, small
 * groups skipped) share one lane of NaN per statistic, never written: a
 * field of a thousand groups mostly skipped holds only what it tests
 * (`MARKER_RESULT_BYTES_PER_GROUP_GENE` a group and gene).
 *
 * @param {Uint8Array} tested - One flag per group
 * @param {number} geneCount
 */
export function createMarkerLanes(tested, geneCount) {
  const lane = ArrayType => {
    const untested = new ArrayType(geneCount).fill(NaN);
    return Array.from(tested, flag => (flag === 1 ? new ArrayType(geneCount).fill(NaN) : untested));
  };
  return {
    pValuesByGroup: lane(Float64Array),
    scoresByGroup: lane(Float32Array),
    log2FoldChangeByGroup: lane(Float32Array),
    meanInGroupByGroup: lane(Float32Array),
    pctInByGroup: lane(Float32Array),
    pctRefByGroup: lane(Float32Array),
    aurocByGroup: lane(Float32Array),
  };
}

/** The packed worker result's arrays a run keeps, one value per gene and group. */
const MARKER_BATCH_LANES = Object.freeze([
  ['pValues', Float64Array],
  ['scores', Float32Array],
  ['auroc', Float32Array],
  ['log2FoldChange', Float32Array],
  ['meanInGroup', Float32Array],
  ['percentInGroup', Float32Array],
  ['percentOutGroup', Float32Array],
]);

/**
 * Check one task's packed worker result (`MARKERS_COMPUTE_GENES`: gene `k`'s
 * value for group `g` at `k * groupCount + g`) and store each gene's
 * statistics in every group's lanes.
 *
 * @param {{genes: string[], indices: number[]}} task
 * @param {number} groupCount
 * @param {Uint8Array} tested
 * @param {Object} packed
 * @param {ReturnType<typeof createMarkerLanes>} lanes
 */
export function ingestMarkerBatch(task, groupCount, tested, packed, lanes) {
  const genes = task.indices.length;
  if (packed === null || typeof packed !== 'object' || Array.isArray(packed) ||
      packed.genes !== genes || packed.groupCount !== groupCount) {
    throw new TypeError(
      `Marker worker returned an invalid result for ${genes === 1 ? `"${task.genes[0]}"` : formatCountOf(genes, 'gene')}`
    );
  }
  for (const [name, ArrayType] of MARKER_BATCH_LANES) {
    if (!(packed[name] instanceof ArrayType) || packed[name].length !== genes * groupCount) {
      throw new TypeError(`Marker worker ${name} must be a ${ArrayType.name} with one value per gene and group`);
    }
  }
  const { pValues, scores, auroc, log2FoldChange, meanInGroup, percentInGroup, percentOutGroup } = packed;
  for (let k = 0; k < genes; k++) {
    const geneIndex = task.indices[k];
    const base = k * groupCount;
    for (let g = 0; g < groupCount; g++) {
      const p = pValues[base + g];
      // NaN is the worker's word for "not tested for this gene": the group is
      // not tested, is the reference, or a side held too few measured cells.
      if (!Number.isNaN(p) && !(p >= 0 && p <= 1)) {
        throw new RangeError(`Marker worker p-value for "${task.genes[k]}" group ${g} must be between 0 and 1`);
      }
      // A group not tested keeps its shared lanes of NaN.
      if (tested[g] !== 1) {
        if (!Number.isNaN(p)) throw new RangeError(`Marker worker tested group ${g}, which is not to be tested`);
        continue;
      }
      lanes.pValuesByGroup[g][geneIndex] = p;
      lanes.scoresByGroup[g][geneIndex] = scores[base + g];
      lanes.aurocByGroup[g][geneIndex] = auroc[base + g];
      lanes.log2FoldChangeByGroup[g][geneIndex] = log2FoldChange[base + g];
      lanes.meanInGroupByGroup[g][geneIndex] = meanInGroup[base + g];
      lanes.pctInByGroup[g][geneIndex] = percentInGroup[base + g];
      lanes.pctRefByGroup[g][geneIndex] = percentOutGroup[base + g];
    }
  }
}

/**
 * The p-values corrected, each group its own family: its comparison over
 * every gene tested for it. An untested gene (NaN) is not in it: counting it
 * as p = 1 would deflate every adjusted value of the group.
 *
 * @param {Float64Array[]} pValuesByGroup
 * @param {Uint8Array} tested
 * @param {'bh'|'bonferroni'} correction
 * @param {() => Promise<void>} pause - Awaited after each group
 * @returns {Promise<{adjustedPValuesByGroup: Float64Array[], genesTestedByGroup: number[]}>}
 */
export async function correctMarkerLanes(pValuesByGroup, tested, correction, pause) {
  const adjustedPValuesByGroup = [];
  const genesTestedByGroup = [];
  const adjust = correction === 'bh' ? benjaminiHochbergAdjusted : bonferroniAdjusted;
  const untested = new Float64Array(pValuesByGroup[0]?.length ?? 0).fill(NaN);
  for (let g = 0; g < tested.length; g++) {
    if (tested[g] !== 1) {
      adjustedPValuesByGroup.push(untested);
      genesTestedByGroup.push(0);
      continue;
    }
    const { adjustedPValues, testedCount } = adjust(pValuesByGroup[g]);
    adjustedPValuesByGroup.push(adjustedPValues);
    genesTestedByGroup.push(testedCount);
    await pause();
  }
  return { adjustedPValuesByGroup, genesTestedByGroup };
}
