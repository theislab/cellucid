/**
 * @fileoverview The control genes of scanpy's module score
 * (`scanpy.tl.score_genes`).
 *
 * Every gene with a finite mean over the cells scored is binned by the rank
 * of its mean: `n_items = round(genes / (bins − 1))` (half to even, as
 * numpy), bin = `rank_min // n_items`. For each bin a set gene falls in,
 * ascending, `controlSize` genes are drawn from the bin (all of them when
 * the bin holds no more), and the set's own genes are removed from what was
 * drawn (scanpy 1.10's `ctrl_as_ref=True`). The union over bins, in var
 * order, is the control set.
 *
 * The draw is a partial Fisher–Yates shuffle of the bin's genes in var
 * order, from one mulberry32 stream seeded once with `seed` and read bin
 * after bin: not numpy's generator, so a draw from a bin larger than
 * `controlSize` is not bit-identical to scanpy's; with `controlSize` at
 * least every bin's population the control set is scanpy's. The stream is
 * sequential by design (one unit draws every bin, in order), so the control
 * set of a recipe is the same on any gang.
 *
 * `controlsInto` works by var position in arrays its caller holds and makes
 * nothing (a program's unit calls it, `../programs/gene-score.js`).
 *
 * @module numerics/scores/controls
 */

/** mulberry32's increment: the state after `state` is `(state + MULBERRY_STEP) | 0`. */
const MULBERRY_STEP = 0x6D2B79F5;

/**
 * The float in [0, 1) mulberry32 gives for a state already advanced
 * (`mulberryNext`).
 *
 * @param {number} state
 * @returns {number}
 */
export function mulberryValue(state) {
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/**
 * mulberry32's next state.
 *
 * @param {number} state
 * @returns {number}
 */
export const mulberryNext = state => (state + MULBERRY_STEP) | 0;

/** Round half to even, as numpy's `round`. */
export function roundHalfEven(value) {
  const floor = Math.floor(value);
  const difference = value - floor;
  if (difference > 0.5) return floor + 1;
  if (difference < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** How many of the `count` ascending `sorted` values are below `value`. */
function lowerBound(sorted, count, value) {
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Each gene's expression bin into `bins` (−1 for a gene without a finite
 * mean): `rank_min // n_items`.
 *
 * @param {ArrayLike<number>} means - Every gene's mean, `genes` of them
 * @param {number} genes
 * @param {number} binCount - The bins asked for (`n_bins`)
 * @param {Int32Array} binOf - At least `genes` long; receives each gene's bin
 * @param {Float64Array} sorted - At least `genes` long; scratch (the finite means, ascending)
 */
export function expressionBinsInto(means, genes, binCount, binOf, sorted) {
  let finite = 0;
  for (let g = 0; g < genes; g++) if (Number.isFinite(means[g])) sorted[finite++] = means[g];
  sortAscending(sorted, finite);
  const nItems = Math.max(1, roundHalfEven(finite / (binCount - 1)));
  // rank 'min': one more than the count of strictly smaller means.
  for (let g = 0; g < genes; g++) {
    binOf[g] = Number.isFinite(means[g]) ? Math.floor((lowerBound(sorted, finite, means[g]) + 1) / nItems) : -1;
  }
}

/** The first `count` values ascending, in place (numbers that are not NaN: equal values are alike whatever their order). */
function sortAscending(values, count) {
  // Heapsort: in place and with nothing made, O(n log n).
  for (let root = (count >>> 1) - 1; root >= 0; root--) siftDown(values, root, count);
  for (let end = count - 1; end > 0; end--) {
    const top = values[0];
    values[0] = values[end];
    values[end] = top;
    siftDown(values, 0, end);
  }
}

function siftDown(values, root, count) {
  for (;;) {
    let child = 2 * root + 1;
    if (child >= count) return;
    if (child + 1 < count && values[child + 1] > values[child]) child++;
    if (!(values[child] > values[root])) return;
    const swap = values[root];
    values[root] = values[child];
    values[child] = swap;
    root = child;
  }
}

/**
 * The control genes of one set, by var position, marked in `isControl`
 * (1 a control, else 0) and listed ascending in `controls`. It works in the
 * scratch it is handed and makes nothing (its arguments are positional, so
 * a call makes no record either).
 *
 * @param {ArrayLike<number>} means - Every gene's mean, `genes` of them
 * @param {number} genes
 * @param {ArrayLike<number>} setGenes - The set's var positions, distinct
 * @param {number} setSize - How many of `setGenes` are the set
 * @param {number} controlSize
 * @param {number} bins
 * @param {number} seed
 * @param {Uint8Array} isControl - At least `genes` long, zero; receives 1 at each control
 * @param {Int32Array} controls - At least `genes` long; receives the controls ascending
 * @param {Int32Array} binOf - Scratch, `genes` long
 * @param {Float64Array} sorted - Scratch, `genes` long
 * @param {Int32Array} members - Scratch, `genes` long
 * @param {Int32Array} setBins - Scratch, `setSize` long
 * @returns {number} How many controls `controls` holds
 */
export function controlsInto(means, genes, setGenes, setSize, controlSize, bins, seed, isControl, controls, binOf, sorted, members, setBins) {
  expressionBinsInto(means, genes, bins, binOf, sorted);
  // The bins the set's genes fall in, ascending, each drawn from once.
  let binCount = 0;
  for (let k = 0; k < setSize; k++) {
    const bin = binOf[setGenes[k]];
    if (bin >= 0) setBins[binCount++] = bin;
  }
  sortAscending(setBins, binCount);
  let state = seed >>> 0;
  for (let b = 0; b < binCount; b++) {
    if (b > 0 && setBins[b] === setBins[b - 1]) continue;
    const bin = setBins[b];
    let count = 0;
    for (let g = 0; g < genes; g++) if (binOf[g] === bin) members[count++] = g;
    let drawn = count;
    if (controlSize < count) {
      // A partial Fisher–Yates shuffle: the first controlSize of a seeded permutation.
      for (let k = 0; k < controlSize; k++) {
        state = mulberryNext(state);
        const j = k + Math.floor(mulberryValue(state) * (count - k));
        const swap = members[k];
        members[k] = members[j];
        members[j] = swap;
      }
      drawn = controlSize;
    }
    for (let k = 0; k < drawn; k++) isControl[members[k]] = 1;
  }
  // The set's own genes are no controls (`ctrl_as_ref`).
  for (let k = 0; k < setSize; k++) isControl[setGenes[k]] = 0;
  let count = 0;
  for (let g = 0; g < genes; g++) if (isControl[g] === 1) controls[count++] = g;
  return count;
}
