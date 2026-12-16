/**
 * @fileoverview Hierarchical clustering as scanpy's dendrogram computes it:
 * the items' correlations as pandas computes them, their linkage as scipy
 * computes it, and scipy's leaf order and `dendrogram_info`. One module for
 * the dendrogram (`programs/group-means.js`), the dot plot's group order and
 * the Genes panel's heatmap (`app/analysis/`), so a tree, its leaves and its
 * drawing are the same wherever one is made.
 *
 * **How a sum's updates are rounded** (`fused`). pandas' correlation and
 * scipy's average linkage are one loop each, compiled two ways: their wheels
 * for arm64 fuse each update into one rounding (a fused multiply-add: `meanx
 * += 1. / nobs * dx`, `covxy += (vx - meanx) * dy`, `size_x * d_xi + size_y
 * * d_yi`), their wheels for x86-64 round after the product and after the
 * sum. The dendrogram is held to scanpy on arm64 and fuses
 * (`fusedMultiplyAdd`, `fused-multiply-add.js`, about fifteen times the cost
 * of an update rounded twice); the plots, which no reference holds and
 * which the page's thread may wait on (the dot plot's order), round twice.
 * Either way the loop, its order and every other operation are pandas' and
 * scipy's.
 *
 * **Distances** (`pairwiseDistanceRows`, the plots' metrics). Each pair's
 * distance in double precision, the per-item terms taken once per item:
 * - correlation: `1 − r`, r pandas' Pearson (below) rounded twice, clipped
 *   to [−1, 1] as scanpy's `1 - corr.clip(-1, 1)`; 1 where either item is
 *   constant;
 * - euclidean: the square root of the summed squared differences;
 * - cosine: `1 − dot / (|a| |b|)`, 1 where either item is all zero.
 * Every sum runs over the features in order, so a pair's distance is the
 * same double whichever item range (and so whichever worker) computed it.
 * The distances of items `[rowFrom, rowTo)` to every later item are one
 * block of the condensed (upper-triangle, row-major) matrix, computed in
 * disjoint blocks on several workers and linked from those blocks without
 * being copied together.
 *
 * **Correlations** (`correlationsInto`), DataFrame.corr's three methods as
 * pandas 2.3.3 computes them (`_libs/algos.pyx`, BSD-3), each a double:
 * - Pearson, `nancorr`: Welford's running means and sums over the features
 *   in order, the pair's larger item as pandas' `x`, each update fused or
 *   rounded twice (above). An item's running means and its deviations are
 *   its own, so each pair's work is one dot product;
 * - Spearman, `nancorr_spearman`: Pearson's sums of the items' ranks (equal
 *   values the mean of their places, `rank_1d`'s average), centred on
 *   `(N + 1) / 2`: half-integers whose sums are exact;
 * - Kendall: scipy's `kendalltau` (tau-b) as pandas calls it, the
 *   concordant less the discordant pairs over the square roots of the pairs
 *   not tied in each item, counted in integers, clipped to [−1, 1].
 * An item the same at every feature has no correlation (pandas answers NaN,
 * which scipy's linkage refuses): it is 0 against every other item, so its
 * distance is 1, and 1 to itself.
 *
 * **Linkage** (`linkage`, `linkageInto`), scipy 1.16.3's
 * (`cluster/_hierarchy.pyx`, BSD-3): average and complete by the
 * nearest-neighbour chain (`nn_chain`: the chain grows from the first
 * cluster left to each one's nearest, the previous of the chain preferred
 * and otherwise the first of the smallest distance, until two are each
 * other's nearest; they merge into the larger number, and its distances
 * follow the linkage's update, average's `(n_x d_xi + n_y d_yi) / (n_x +
 * n_y)`, its first product fused with the sum or not (above)), single by the minimum
 * spanning tree (`mst_single_linkage`). Then scipy's own last steps: the
 * merges sorted by height, equal heights in the order they were made (a
 * stable sort), and labelled (`label`): merge s makes node n + s, and its
 * two children are the nodes holding its clusters, the smaller first. So
 * where distances tie, the tree is the one scipy makes.
 *
 * **Leaf order and drawing** (`dendrogramLeafOrder`, `dendrogramInto`):
 * scipy's `dendrogram(Z, no_plot=True)` with its defaults: every node's
 * smaller child drawn first, leaves at x = 5, 15, 25, …, each link coloured
 * `C1` … `C9` in turn below 0.7 of the highest merge and `C0` above
 * (`_dendrogram_calculate_info`, `_get_leaves_color_list`), statement for
 * statement.
 *
 * The functions named `…Into` work in arrays their caller hands and make
 * nothing, so a program's unit runs them (`engine/README.md`, the rules a
 * unit obeys); the others make their answer.
 *
 * @module numerics/hierarchy
 */

import { fusedMultiplyAdd, fusedMultiplyAddSplit, splitHigh, SPLIT_MOST } from './fused-multiply-add.js';
import { orderByKey } from './order-stats.js';

/** @typedef {'correlation'|'euclidean'|'cosine'} DistanceMetric */
/** @typedef {'average'|'complete'|'single'} LinkageMethod */
/** @typedef {'pearson'|'spearman'|'kendall'} CorrelationMethod */

/** @type {ReadonlyArray<DistanceMetric>} */
const DISTANCE_METRICS = Object.freeze(['correlation', 'euclidean', 'cosine']);
/** @type {ReadonlyArray<LinkageMethod>} */
export const LINKAGE_METHODS = Object.freeze(['average', 'complete', 'single']);
/** @type {ReadonlyArray<CorrelationMethod>} */
export const CORRELATION_METHODS = Object.freeze(['pearson', 'spearman', 'kendall']);

/** The colours of scipy's dendrogram by number: 0 the colour above the threshold, then its palette in turn. */
export const DENDROGRAM_COLORS = Object.freeze(['C0', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9']);
/** How many colours the palette below the threshold cycles through (`C1` … `C9`). */
const PALETTE = DENDROGRAM_COLORS.length - 1;
/** scipy's default colour threshold: this share of the highest merge. */
const COLOR_THRESHOLD_SHARE = 0.7;

/**
 * Bytes clustering `itemCount` items holds at its peak: the condensed
 * distance matrix, one double per pair. Everything else (the items' terms,
 * per-item bookkeeping, the merge table) is linear in the item count.
 *
 * @param {number} itemCount
 * @returns {number}
 */
export function clusteringWorkingSetBytes(itemCount) {
  return 8 * ((itemCount * (itemCount - 1)) / 2);
}

/**
 * Number of condensed-matrix pairs owned by the items before `row`.
 * @param {number} n
 * @param {number} row
 * @returns {number}
 */
function pairsBefore(n, row) {
  return row * n - (row * (row + 1)) / 2;
}

/**
 * Split the items `[0, n - 1)` that own pairs into at most `parts` contiguous
 * ranges with about equal pair counts (row i owns n - 1 - i pairs).
 *
 * @param {number} n - Item count (≥ 2)
 * @param {number} parts - Wanted range count (≥ 1)
 * @returns {Array<[number, number]>} `[rowFrom, rowTo)` ranges covering 0 .. n - 1
 */
export function condensedRowRanges(n, parts) {
  if (!Number.isSafeInteger(n) || n < 2) {
    throw new RangeError('Condensed row ranges need at least two items');
  }
  if (!Number.isSafeInteger(parts) || parts < 1) {
    throw new RangeError('Condensed row range count must be a positive integer');
  }
  const total = pairsBefore(n, n - 1);
  /** @type {Array<[number, number]>} */
  const ranges = [];
  let from = 0;
  for (let part = 1; part <= parts && from < n - 1; part++) {
    let to = n - 1;
    if (part < parts) {
      const target = (total * part) / parts;
      to = from + 1;
      while (to < n - 1 && pairsBefore(n, to) < target) to++;
    }
    ranges.push([from, to]);
    from = to;
  }
  return ranges;
}

// ---------------------------------------------------------------------------
// Pearson, as pandas' nancorr
// ---------------------------------------------------------------------------

/**
 * Doubles of one item's Pearson terms a feature (`pearsonTermsInto`): its
 * deviation from its running mean after each update and before it (rounded
 * twice: every feature's after, then every feature's before); fused, each
 * feature's six together, the two deviations each with the two halves of its
 * split.
 *
 * @param {boolean} fused
 */
const termsAFeature = fused => (fused ? 6 : 2);

/**
 * Doubles of one item's Pearson terms over `m` features (`pearsonTermsInto`).
 *
 * @param {number} m
 * @param {boolean} fused
 */
const pearsonTermsLength = (m, fused) => termsAFeature(fused) * m;

/**
 * One item's Pearson terms over its `m` features, as pandas' Welford loop
 * makes them, into `terms` from `at` (`pearsonTermsLength`): for each
 * feature its deviation from the running mean after the update (`vx −
 * meanx`, which pandas multiplies by), then before it (`dx`, `dy`); fused,
 * each followed by its split's high and low halves
 * (`fusedMultiplyAddSplit`). Answers the item's sum of squared deviations
 * (`ssqdmx`), or, fused, −1 where a deviation is too large to split (beyond
 * `SPLIT_MOST`): its pairs are then fused without the split.
 *
 * @param {ArrayLike<number>} values - Row-major items × features
 * @param {number} item
 * @param {number} m - Features an item
 * @param {Float64Array} terms
 * @param {number} at
 * @param {boolean} fused - Each update rounded once, else twice (module overview)
 * @returns {number}
 */
function pearsonTermsInto(values, item, m, terms, at, fused) {
  const source = item * m;
  let mean = 0;
  let squares = 0;
  if (!fused) {
    for (let k = 0; k < m; k++) {
      const v = values[source + k];
      const before = v - mean;
      mean += (1 / (k + 1)) * before;
      const after = v - mean;
      squares += after * before;
      terms[at + k] = after;
      terms[at + m + k] = before;
    }
    return squares;
  }
  let splittable = true;
  for (let k = 0; k < m; k++) {
    const v = values[source + k];
    const before = v - mean;
    mean = fusedMultiplyAdd(1 / (k + 1), before, mean);
    const after = v - mean;
    squares = fusedMultiplyAdd(after, before, squares);
    if (!(Math.abs(after) < SPLIT_MOST && Math.abs(before) < SPLIT_MOST)) splittable = false;
    const o = at + 6 * k;
    terms[o] = after;
    terms[o + 1] = splitHigh(after);
    terms[o + 2] = after - terms[o + 1];
    terms[o + 3] = before;
    terms[o + 4] = splitHigh(before);
    terms[o + 5] = before - terms[o + 4];
  }
  return splittable ? squares : -1;
}

/**
 * pandas' Pearson of two items from their terms (`pearsonTermsInto`, of
 * the same rounding): `x` is the larger item, as pandas' outer loop has it.
 * Clipped to [−1, 1]; 0 where either item is constant.
 *
 * @param {Float64Array} terms
 * @param {number} xAt - Where item x's terms start
 * @param {number} xSquares - Its answer of `pearsonTermsInto`
 * @param {number} yAt
 * @param {number} ySquares
 * @param {number} m
 * @param {boolean} fused
 * @returns {number}
 */
function pearsonOfTerms(terms, xAt, xSquares, yAt, ySquares, m, fused) {
  let covariance = 0;
  if (!fused) {
    for (let k = 0; k < m; k++) covariance += terms[xAt + k] * terms[yAt + m + k];
  } else if (xSquares >= 0 && ySquares >= 0) {
    for (let k = 0; k < m; k++) {
      const x = xAt + 6 * k;
      const y = yAt + 6 * k + 3;
      covariance = fusedMultiplyAddSplit(terms[x], terms[x + 1], terms[x + 2], terms[y], terms[y + 1], terms[y + 2], covariance);
    }
  } else {
    for (let k = 0; k < m; k++) covariance = fusedMultiplyAdd(terms[xAt + 6 * k], terms[yAt + 6 * k + 3], covariance);
  }
  // Fused, a sum of squares answered −1 is the item's flag (`pearsonTermsInto`): its squares are of its own pass.
  const sx = xSquares >= 0 ? xSquares : pearsonSquaresOfTerms(terms, xAt, m);
  const sy = ySquares >= 0 ? ySquares : pearsonSquaresOfTerms(terms, yAt, m);
  return pearsonOfSums(covariance, sx, sy);
}

/** pandas' last step: the covariance over the square root of the product of the sums of squares, clipped; 0 where it is 0. */
function pearsonOfSums(covariance, xSquares, ySquares) {
  const divisor = Math.sqrt(xSquares * ySquares);
  if (!(divisor !== 0)) return 0;
  const r = covariance / divisor;
  return r > 1 ? 1 : r < -1 ? -1 : r;
}

/** A fused item's sum of squared deviations from its terms, as `pearsonTermsInto` sums it. */
function pearsonSquaresOfTerms(terms, at, m) {
  let squares = 0;
  for (let k = 0; k < m; k++) squares = fusedMultiplyAdd(terms[at + 6 * k], terms[at + 6 * k + 3], squares);
  return squares;
}

// ---------------------------------------------------------------------------
// The plots' distances
// ---------------------------------------------------------------------------

/**
 * The per-item terms of a metric for items `[fromItem, nItems)`: Pearson's
 * terms for correlation; for euclidean and cosine the values and each
 * item's sum of squares.
 */
function itemTerms(values, nItems, nFeatures, metric, fromItem) {
  const count = nItems - fromItem;
  if (metric === 'correlation') {
    const stride = pearsonTermsLength(nFeatures, false);
    const terms = new Float64Array(count * stride);
    const squares = new Float64Array(count);
    for (let item = fromItem; item < nItems; item++) squares[item - fromItem] = pearsonTermsInto(values, item, nFeatures, terms, (item - fromItem) * stride, false);
    return { terms, squares };
  }
  const terms = new Float64Array(count * nFeatures);
  const squares = new Float64Array(count);
  for (let item = fromItem; item < nItems; item++) {
    const source = item * nFeatures;
    const target = (item - fromItem) * nFeatures;
    let sxx = 0;
    for (let k = 0; k < nFeatures; k++) {
      const x = values[source + k];
      terms[target + k] = x;
      sxx += x * x;
    }
    squares[item - fromItem] = sxx;
  }
  return { terms, squares };
}

/**
 * Validate the shared inputs of the distance kernel.
 *
 * @param {ArrayLike<number>} values
 * @param {number} nItems
 * @param {number} nFeatures
 * @param {string} metric
 */
function requireDistanceInputs(values, nItems, nFeatures, metric) {
  if (!ArrayBuffer.isView(values) || values instanceof DataView) {
    throw new TypeError('Clustering values must be a typed array');
  }
  if (!Number.isSafeInteger(nItems) || nItems < 2) {
    throw new RangeError('Clustering needs at least two items');
  }
  if (!Number.isSafeInteger(nFeatures) || nFeatures < 1) {
    throw new RangeError('Clustering items need at least one feature');
  }
  if (values.length !== nItems * nFeatures) {
    throw new RangeError('Clustering value count must equal items × features');
  }
  if (!DISTANCE_METRICS.includes(/** @type {DistanceMetric} */ (metric))) {
    throw new RangeError(`Unknown distance metric: ${String(metric)}`);
  }
}

/**
 * The items of a matrix as `pairwiseDistanceRows` reads them (row-major
 * items × features), from the matrix a plot holds: its rows or its columns
 * the items, its entries the values or, with `counts`, their means (each
 * value over its count, 0 where the count is 0). A worker makes them, so
 * the page's thread neither transposes nor divides a matrix it clusters.
 * Every value is checked finite here, the one pass over all of them; the
 * rows themselves, finite and without counts, are answered as they are.
 *
 * @param {Float32Array|Float64Array} values - Row-major `nRows × nCols`
 * @param {ArrayLike<number>|null} counts - Each value's count, or null
 * @param {number} nRows
 * @param {number} nCols
 * @param {'rows'|'columns'} itemsAre - Which of the matrix's axes are the items
 * @returns {Float32Array|Float64Array} Items × features, all finite
 */
export function clusteringItems(values, counts, nRows, nCols, itemsAre) {
  if (!ArrayBuffer.isView(values) || values instanceof DataView) {
    throw new TypeError('Clustering values must be a typed array');
  }
  if (values.length !== nRows * nCols) {
    throw new RangeError('Clustering value count must equal rows × columns');
  }
  if (counts !== null && (!ArrayBuffer.isView(counts) || counts instanceof DataView || counts.length !== values.length)) {
    throw new TypeError('Clustering counts must be a typed array of one count per value');
  }
  if (itemsAre !== 'rows' && itemsAre !== 'columns') {
    throw new RangeError(`Clustering items are rows or columns, not ${String(itemsAre)}`);
  }
  const notFinite = at => new TypeError(`Clustering value ${at} (row ${Math.floor(at / nCols)}, column ${at % nCols}) must be finite`);
  if (itemsAre === 'rows' && counts === null) {
    for (let at = 0; at < values.length; at++) if (!Number.isFinite(values[at])) throw notFinite(at);
    return values;
  }
  const items = new Float64Array(values.length);
  const byRow = itemsAre === 'rows';
  for (let row = 0, at = 0; row < nRows; row++) {
    for (let col = 0; col < nCols; col++, at++) {
      const value = counts === null ? values[at] : (counts[at] > 0 ? values[at] / counts[at] : 0);
      if (!Number.isFinite(value)) throw notFinite(at);
      items[byRow ? at : col * nRows + row] = value;
    }
  }
  return items;
}

/**
 * The condensed distances of items `[rowFrom, rowTo)` to every later item:
 * `(i, j)` for i in the range and j > i, row by row.
 *
 * @param {ArrayLike<number>} values - Row-major items × features, all finite
 * @param {number} nItems
 * @param {number} nFeatures
 * @param {DistanceMetric} metric
 * @param {number} rowFrom
 * @param {number} rowTo
 * @returns {Float64Array}
 */
export function pairwiseDistanceRows(values, nItems, nFeatures, metric, rowFrom, rowTo) {
  requireDistanceInputs(values, nItems, nFeatures, metric);
  if (
    !Number.isSafeInteger(rowFrom) || !Number.isSafeInteger(rowTo) ||
    rowFrom < 0 || rowFrom >= rowTo || rowTo > nItems - 1
  ) {
    throw new RangeError('Distance rows must be a non-empty range of the items that own pairs');
  }
  const m = nFeatures;
  const { terms: c, squares } = itemTerms(values, nItems, nFeatures, metric, rowFrom);
  const out = new Float64Array(pairsBefore(nItems, rowTo) - pairsBefore(nItems, rowFrom));
  let p = 0;
  if (metric === 'correlation') {
    const stride = pearsonTermsLength(m, false);
    // The pair's later item is pandas' x: its deviations after each update times item i's before it. Four pairs at
    // a time share each read of item i; each pair's sum still runs over the features in order.
    for (let i = rowFrom; i < rowTo; i++) {
      const yAt = (i - rowFrom) * stride + m;
      const ySquares = squares[i - rowFrom];
      let j = i + 1;
      for (; j + 3 < nItems; j += 4) {
        const x0 = (j - rowFrom) * stride;
        const x1 = x0 + stride;
        const x2 = x1 + stride;
        const x3 = x2 + stride;
        let s0 = 0;
        let s1 = 0;
        let s2 = 0;
        let s3 = 0;
        for (let k = 0; k < m; k++) {
          const y = c[yAt + k];
          s0 += c[x0 + k] * y;
          s1 += c[x1 + k] * y;
          s2 += c[x2 + k] * y;
          s3 += c[x3 + k] * y;
        }
        const base = j - rowFrom;
        out[p++] = 1 - pearsonOfSums(s0, squares[base], ySquares);
        out[p++] = 1 - pearsonOfSums(s1, squares[base + 1], ySquares);
        out[p++] = 1 - pearsonOfSums(s2, squares[base + 2], ySquares);
        out[p++] = 1 - pearsonOfSums(s3, squares[base + 3], ySquares);
      }
      for (; j < nItems; j++) out[p++] = 1 - pearsonOfTerms(c, (j - rowFrom) * stride, squares[j - rowFrom], yAt - m, ySquares, m, false);
    }
    return out;
  }
  const euclidean = metric === 'euclidean';
  for (let i = rowFrom; i < rowTo; i++) {
    const oi = (i - rowFrom) * m;
    const si = squares[i - rowFrom];
    let j = i + 1;
    // Four pairs at a time share each read of item i; each pair's sum still
    // runs over the features in order.
    for (; j + 3 < nItems; j += 4) {
      const o0 = (j - rowFrom) * m;
      const o1 = o0 + m;
      const o2 = o1 + m;
      const o3 = o2 + m;
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      let s3 = 0;
      if (euclidean) {
        for (let k = 0; k < m; k++) {
          const x = c[oi + k];
          let d = x - c[o0 + k];
          s0 += d * d;
          d = x - c[o1 + k];
          s1 += d * d;
          d = x - c[o2 + k];
          s2 += d * d;
          d = x - c[o3 + k];
          s3 += d * d;
        }
        out[p++] = Math.sqrt(s0);
        out[p++] = Math.sqrt(s1);
        out[p++] = Math.sqrt(s2);
        out[p++] = Math.sqrt(s3);
      } else {
        for (let k = 0; k < m; k++) {
          const x = c[oi + k];
          s0 += x * c[o0 + k];
          s1 += x * c[o1 + k];
          s2 += x * c[o2 + k];
          s3 += x * c[o3 + k];
        }
        const base = j - rowFrom;
        out[p++] = cosineDistance(s0, si, squares[base]);
        out[p++] = cosineDistance(s1, si, squares[base + 1]);
        out[p++] = cosineDistance(s2, si, squares[base + 2]);
        out[p++] = cosineDistance(s3, si, squares[base + 3]);
      }
    }
    for (; j < nItems; j++) {
      const oj = (j - rowFrom) * m;
      let s = 0;
      if (euclidean) {
        for (let k = 0; k < m; k++) {
          const d = c[oi + k] - c[oj + k];
          s += d * d;
        }
        out[p++] = Math.sqrt(s);
      } else {
        for (let k = 0; k < m; k++) s += c[oi + k] * c[oj + k];
        out[p++] = cosineDistance(s, si, squares[j - rowFrom]);
      }
    }
  }
  return out;
}

/** The cosine distance of a pair from its dot product and the items' sums of squares; 1 where either is all zero. */
function cosineDistance(dot, squaresA, squaresB) {
  const denominator = Math.sqrt(squaresA) * Math.sqrt(squaresB);
  if (denominator === 0) return 1;
  return 1 - dot / denominator;
}

// ---------------------------------------------------------------------------
// The dendrogram's correlations
// ---------------------------------------------------------------------------

/**
 * Doubles `correlationsInto` works in for `k` items of `m` features.
 *
 * @param {number} k
 * @param {number} m
 */
export function correlationWorkLength(k, m) {
  return k * pearsonTermsLength(m, true) + k;
}

/**
 * The correlation matrix of `k` items over `m` features (row-major, the
 * items' values as doubles), DataFrame.corr's `method` as pandas computes
 * it (module overview), clipped to [−1, 1] as scanpy clips it: an item
 * constant over the features 0 against the others, every item 1 against
 * itself. Into `out` (k × k), working in `work` (`correlationWorkLength`)
 * and `order` (`m` positions). Pearson's updates are fused or rounded twice
 * (module overview); Spearman's and Kendall's are exact either way.
 *
 * @param {ArrayLike<number>} values
 * @param {number} k
 * @param {number} m
 * @param {CorrelationMethod} method
 * @param {Float64Array} out
 * @param {Float64Array} work
 * @param {Int32Array} order
 * @param {boolean} fused
 */
export function correlationsInto(values, k, m, method, out, work, order, fused) {
  if (method === 'kendall') {
    for (let x = 0; x < k; x++) {
      out[x * k + x] = 1;
      // scipy is handed the pair's smaller item first (pandas' `corrf(ac, bc)`, i ≤ j), whose ties it divides by first.
      for (let y = 0; y < x; y++) out[x * k + y] = out[y * k + x] = kendallTau(values, y * m, x * m, m);
    }
    return;
  }
  if (method === 'pearson') {
    const stride = pearsonTermsLength(m, fused);
    const squaresAt = k * stride;
    for (let item = 0; item < k; item++) work[squaresAt + item] = pearsonTermsInto(values, item, m, work, item * stride, fused);
    for (let x = 0; x < k; x++) {
      out[x * k + x] = 1;
      for (let y = 0; y < x; y++) {
        out[x * k + y] = out[y * k + x] = pearsonOfTerms(work, x * stride, work[squaresAt + x], y * stride, work[squaresAt + y], m, fused);
      }
    }
    return;
  }
  // Spearman: each item's average ranks, centred on (m + 1) / 2, in `work`; their sums are exact.
  const centre = (m + 1) / 2;
  for (let item = 0; item < k; item++) {
    averageRanksInto(values, item * m, m, work, item * m, order);
    for (let f = 0; f < m; f++) work[item * m + f] -= centre;
  }
  for (let x = 0; x < k; x++) {
    out[x * k + x] = 1;
    for (let y = 0; y < x; y++) {
      let sum = 0;
      let xx = 0;
      let yy = 0;
      for (let f = 0; f < m; f++) {
        const vx = work[x * m + f];
        const vy = work[y * m + f];
        sum += vx * vy;
        xx += vx * vx;
        yy += vy * vy;
      }
      const divisor = Math.sqrt(xx * yy);
      const r = divisor !== 0 ? sum / divisor : 0;
      out[x * k + y] = out[y * k + x] = r > 1 ? 1 : r < -1 ? -1 : r;
    }
  }
}

/**
 * The ranks of `m` values from `from` (1 for the smallest; equal values
 * the mean of their places, pandas' `rank_1d` average), into `ranks` from
 * `at`, ordering positions in `order`.
 */
function averageRanksInto(values, from, m, ranks, at, order) {
  for (let f = 0; f < m; f++) order[f] = from + f;
  orderByKey(order, 0, m, values);
  for (let start = 0; start < m;) {
    let end = start + 1;
    while (end < m && values[order[end]] === values[order[start]]) end++;
    // Places start + 1 … end: their mean, a half-integer, exact.
    let sum = 0;
    for (let place = start + 1; place <= end; place++) sum += place;
    const rank = sum / (end - start);
    for (let place = start; place < end; place++) ranks[at + order[place] - from] = rank;
    start = end;
  }
}

/**
 * scipy's Kendall tau-b of two items' `m` values: the concordant less the
 * discordant pairs over the square roots of the pairs not tied in each,
 * clipped to [−1, 1]; 0 where every pair ties in either item.
 */
function kendallTau(values, xFrom, yFrom, m) {
  let difference = 0;
  let xTies = 0;
  let yTies = 0;
  for (let a = 0; a < m; a++) {
    const xa = values[xFrom + a];
    const ya = values[yFrom + a];
    for (let b = a + 1; b < m; b++) {
      const dx = xa < values[xFrom + b] ? 1 : xa > values[xFrom + b] ? -1 : 0;
      const dy = ya < values[yFrom + b] ? 1 : ya > values[yFrom + b] ? -1 : 0;
      if (dx === 0) xTies++;
      if (dy === 0) yTies++;
      difference += dx * dy;
    }
  }
  const total = (m * (m - 1)) / 2;
  if (xTies === total || yTies === total) return 0;
  const tau = difference / Math.sqrt(total - xTies) / Math.sqrt(total - yTies);
  return tau > 1 ? 1 : tau < -1 ? -1 : tau;
}

/**
 * The condensed distances `1 − r` of a correlation matrix (k × k): scanpy's
 * `squareform(1 - corr)`, pairs (i, j), i < j, row by row, into `out`.
 *
 * @param {Float64Array} correlations
 * @param {number} k
 * @param {Float64Array} out - `k (k − 1) / 2` long
 */
export function correlationDistancesInto(correlations, k, out) {
  let p = 0;
  for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) out[p++] = 1 - correlations[i * k + j];
}

// ---------------------------------------------------------------------------
// Linkage, as scipy's
// ---------------------------------------------------------------------------

/** Integers `linkageInto` works in for `n` items. */
export const linkageWorkLength = n => 4 * n;
/** Doubles `linkageInto` works in for `n` items. */
export const linkageDoublesLength = n => n;

/**
 * The distance of clusters i and j (i ≠ j) in the condensed matrix: one
 * array (`rows` null), or blocks of rows (`rows[i]` holds row i's pairs
 * from `base[i] + i + 1`).
 */
function distanceAt(rows, base, flat, n, i, j) {
  const low = i < j ? i : j;
  const high = i < j ? j : i;
  if (rows === null) return flat[low * n - (low * (low + 1)) / 2 + high - low - 1];
  return rows[low][base[low] + high];
}

/**
 * The array that holds row i's pairs (the condensed matrix, or its block),
 * and the offset of its pair with a later item j in it:
 * `rowArray(…, i)[rowOffset(…, i) + j]` is the distance of i and j.
 */
function rowArray(rows, flat, i) {
  return rows === null ? flat : rows[i];
}

/** Where row i's pairs start in `rowArray`, less i + 1 (`rowArray`). */
function rowOffset(rows, base, n, i) {
  return rows === null ? i * n - (i * (i + 1)) / 2 - i - 1 : base[i];
}

/**
 * scipy's average linkage update, `(size_x * d_xi + size_y * d_yi) /
 * (size_x + size_y)`: fused as its arm64 build computes it, the second
 * product rounded and the first fused with the sum; else each rounded.
 */
function averageOf(dx, dy, sizeX, sizeY, fused) {
  return (fused ? fusedMultiplyAdd(sizeX, dx, sizeY * dy) : sizeX * dx + sizeY * dy) / (sizeX + sizeY);
}

/**
 * scipy's linkage of `n` items from their condensed distances, into `Z`
 * ((n − 1) × 4: the two children, the height, the size of each merge, as
 * scipy's linkage matrix), the distances overwritten (they hold the running
 * cluster distances). Works in `work` (`linkageWorkLength(n)` integers) and
 * `doubles` (`linkageDoublesLength(n)`).
 *
 * @param {Float64Array[]|null} rows - Blocks of rows (`distanceAt`), or null for `flat`
 * @param {Float64Array|null} base
 * @param {Float64Array|null} flat - The whole condensed matrix where `rows` is null
 * @param {number} n
 * @param {LinkageMethod} method
 * @param {boolean} fused - Average's update fused, else rounded twice (module overview)
 * @param {Float64Array} Z
 * @param {Int32Array} work
 * @param {Float64Array} doubles
 */
export function linkageInto(rows, base, flat, n, method, fused, Z, work, doubles) {
  if (method === 'single') minimumSpanningTreeInto(rows, base, flat, n, Z, work, doubles);
  else nearestNeighborChainInto(rows, base, flat, n, method === 'average', fused, Z, work);
  // scipy's last steps: the merges sorted by height, equal ones in the order they were made, then labelled. The
  // order is `work[0, n − 1)`, each merge's place taken `work[n + place]`.
  for (let s = 0; s < n - 1; s++) {
    work[s] = s;
    doubles[s] = Z[4 * s + 2];
  }
  orderByKey(work, 0, n - 1, doubles);
  // Each merge's row moved to its place in turn, by following the permutation's cycles.
  work.fill(0, n, 2 * n);
  for (let start = 0; start < n - 1; start++) {
    if (work[n + start] === 1) continue;
    const a = Z[4 * start];
    const b = Z[4 * start + 1];
    const h = Z[4 * start + 2];
    const size = Z[4 * start + 3];
    let at = start;
    for (;;) {
      work[n + at] = 1;
      const from = work[at];
      if (from === start) {
        Z[4 * at] = a;
        Z[4 * at + 1] = b;
        Z[4 * at + 2] = h;
        Z[4 * at + 3] = size;
        break;
      }
      Z[4 * at] = Z[4 * from];
      Z[4 * at + 1] = Z[4 * from + 1];
      Z[4 * at + 2] = Z[4 * from + 2];
      Z[4 * at + 3] = Z[4 * from + 3];
      at = from;
    }
  }
  labelInto(Z, n, work);
}

/**
 * scipy's `nn_chain` (complete, or average where `average`): the merges in
 * the order the chain finds them, each `[x, y, height, size]` with x < y the
 * clusters' numbers before labelling.
 */
function nearestNeighborChainInto(rows, base, flat, n, average, fused, Z, work) {
  // Each cluster's size (0: merged away) is `work[0, n)`, the chain `work[n, 2n)`.
  const chain = n;
  work.fill(1, 0, n);
  let length = 0;
  for (let k = 0; k < n - 1; k++) {
    if (length === 0) {
      length = 1;
      for (let i = 0; i < n; i++) {
        if (work[i] > 0) {
          work[chain] = i;
          break;
        }
      }
    }
    let x = 0;
    let y = 0;
    let current = 0;
    for (;;) {
      x = work[chain + length - 1];
      // The previous of the chain is preferred among equal distances, so the chain never cycles.
      if (length > 1) {
        y = work[chain + length - 2];
        current = distanceAt(rows, base, flat, n, x, y);
      } else {
        current = Infinity;
      }
      // Every cluster left in ascending order, the first of the smallest distance taken: those before x hold their
      // pair with x in their own rows, those after it in x's.
      for (let i = 0; i < x; i++) {
        if (work[i] === 0) continue;
        const distance = rowArray(rows, flat, i)[rowOffset(rows, base, n, i) + x];
        if (distance < current) {
          current = distance;
          y = i;
        }
      }
      const own = rowArray(rows, flat, x);
      const ownAt = rowOffset(rows, base, n, x);
      for (let i = x + 1; i < n; i++) {
        if (work[i] === 0) continue;
        const distance = own[ownAt + i];
        if (distance < current) {
          current = distance;
          y = i;
        }
      }
      if (length > 1 && y === work[chain + length - 2]) break;
      work[chain + length++] = y;
    }
    length -= 2;
    if (x > y) {
      const swap = x;
      x = y;
      y = swap;
    }
    const nx = work[x];
    const ny = work[y];
    Z[4 * k] = x;
    Z[4 * k + 1] = y;
    Z[4 * k + 2] = current;
    Z[4 * k + 3] = nx + ny;
    work[x] = 0;
    work[y] = nx + ny;
    // Each cluster left's distance to the merged one, in y's place; x (merged away) is passed over. Before x a
    // cluster's row holds both pairs; between x and y, x's row and its own; after y, the rows of x and y.
    const xRow = rowArray(rows, flat, x);
    const xAt = rowOffset(rows, base, n, x);
    for (let i = 0; i < y; i++) {
      if (work[i] === 0) continue;
      const row = rowArray(rows, flat, i);
      const at = rowOffset(rows, base, n, i);
      const dx = i < x ? row[at + x] : xRow[xAt + i];
      const dy = row[at + y];
      row[at + y] = average ? averageOf(dx, dy, nx, ny, fused) : (dx > dy ? dx : dy);
    }
    if (y < n - 1) {
      const yRow = rowArray(rows, flat, y);
      const yAt = rowOffset(rows, base, n, y);
      for (let i = y + 1; i < n; i++) {
        if (work[i] === 0) continue;
        const dx = xRow[xAt + i];
        const dy = yRow[yAt + i];
        yRow[yAt + i] = average ? averageOf(dx, dy, nx, ny, fused) : (dx > dy ? dx : dy);
      }
    }
  }
}

/**
 * scipy's `mst_single_linkage`: Prim's spanning tree from item 0, each step
 * the nearest item not yet reached (the first of the smallest distance),
 * recorded as `[from, to, height]`; sizes come with the labels.
 */
function minimumSpanningTreeInto(rows, base, flat, n, Z, work, nearest) {
  // Whether each item is reached is `work[0, n)`.
  work.fill(0, 0, n);
  nearest.fill(Infinity, 0, n);
  let x = 0;
  let y = 0;
  for (let k = 0; k < n - 1; k++) {
    let current = Infinity;
    work[x] = 1;
    for (let i = 0; i < n; i++) {
      if (work[i] === 1) continue;
      const distance = distanceAt(rows, base, flat, n, x, i);
      if (nearest[i] > distance) nearest[i] = distance;
      if (nearest[i] < current) {
        y = i;
        current = nearest[i];
      }
    }
    Z[4 * k] = x;
    Z[4 * k + 1] = y;
    Z[4 * k + 2] = current;
    x = y;
  }
}

/**
 * scipy's `label`: each sorted merge's two items replaced by the nodes that
 * hold them by then (merge s makes node n + s), the smaller first, and its
 * size set. A node's root is the newest node above it, found by walking up
 * and pointing the walk at it (`LinkageUnionFind`).
 */
function labelInto(Z, n, work) {
  // Each node's parent is `work[0, 2n − 1)`, its size `work[2n − 1, 4n − 2)`.
  const size = 2 * n - 1;
  for (let i = 0; i < 2 * n - 1; i++) {
    work[i] = i;
    work[size + i] = 1;
  }
  let next = n;
  for (let s = 0; s < n - 1; s++) {
    const x = rootOf(work, Z[4 * s]);
    const y = rootOf(work, Z[4 * s + 1]);
    Z[4 * s] = x < y ? x : y;
    Z[4 * s + 1] = x < y ? y : x;
    work[x] = next;
    work[y] = next;
    work[size + next] = work[size + x] + work[size + y];
    Z[4 * s + 3] = work[size + next];
    next++;
  }
}

/** The root of `x`, the walk from it pointed at the root. */
function rootOf(parent, x) {
  let root = x;
  while (parent[root] !== root) root = parent[root];
  while (parent[x] !== root) {
    const up = parent[x];
    parent[x] = root;
    x = up;
  }
  return root;
}

/**
 * Validate condensed distance blocks and map row k to its block and offset
 * (`distanceAt`): `rows[k]` and `base[k]`.
 */
function blockRows(blocks, ranges, n) {
  if (!Array.isArray(blocks) || !Array.isArray(ranges) || blocks.length !== ranges.length) {
    throw new TypeError('Linkage needs one distance block per row range');
  }
  const rows = new Array(n);
  const base = new Float64Array(n);
  let expectedFrom = 0;
  for (let b = 0; b < blocks.length; b++) {
    const block = blocks[b];
    const range = ranges[b];
    if (!(block instanceof Float64Array) || !Array.isArray(range) || range.length !== 2) {
      throw new TypeError('Linkage blocks must be Float64Array with [rowFrom, rowTo) ranges');
    }
    const [from, to] = range;
    if (from !== expectedFrom || !(to > from) || to > n - 1) {
      throw new RangeError('Linkage row ranges must be contiguous from the first item');
    }
    if (block.length !== pairsBefore(n, to) - pairsBefore(n, from)) {
      throw new RangeError('Linkage block length does not match its row range');
    }
    const offset = pairsBefore(n, from);
    for (let k = from; k < to; k++) {
      rows[k] = block;
      base[k] = pairsBefore(n, k) - offset - k - 1;
    }
    expectedFrom = to;
  }
  if (expectedFrom !== n - 1) {
    throw new RangeError('Linkage row ranges must cover every item that owns pairs');
  }
  for (const block of blocks) {
    for (let index = 0; index < block.length; index++) {
      if (!Number.isFinite(block[index])) {
        throw new TypeError('Linkage distances must be finite');
      }
    }
  }
  // The last row owns no pair; its block is never read.
  rows[n - 1] = null;
  return { rows, base };
}

/**
 * scipy's linkage of `n` items from their condensed distance blocks: merge
 * `s` (0-based) joins nodes `left[s]` < `right[s]` at `height[s]` into node
 * `n + s` of `size[s]` items; leaves are nodes 0 … n − 1; heights do not
 * fall. The blocks are overwritten (they hold the running distances).
 *
 * @param {Float64Array[]} blocks - `pairwiseDistanceRows` of `ranges`, in order
 * @param {Array<[number, number]>} ranges - `[rowFrom, rowTo)` of each block, contiguous from 0 to n - 1
 * @param {number} n - Item count
 * @param {LinkageMethod} method
 * @param {boolean} fused - Average's update fused, else rounded twice (module overview)
 * @returns {{left: Int32Array, right: Int32Array, height: Float64Array, size: Int32Array}}
 */
export function linkage(blocks, ranges, n, method, fused) {
  if (!Number.isSafeInteger(n) || n < 2) {
    throw new RangeError('Linkage needs at least two items');
  }
  if (!LINKAGE_METHODS.includes(method)) {
    throw new RangeError(`Unknown linkage method: ${String(method)}`);
  }
  const { rows, base } = blockRows(blocks, ranges, n);
  const Z = new Float64Array(4 * (n - 1));
  linkageInto(rows, base, null, n, method, fused, Z, new Int32Array(linkageWorkLength(n)), new Float64Array(linkageDoublesLength(n)));
  return mergesOf(Z, n);
}

/**
 * A linkage matrix as its four columns.
 *
 * @param {Float64Array} Z - (n − 1) × 4
 * @param {number} n
 */
export function mergesOf(Z, n) {
  const left = new Int32Array(n - 1);
  const right = new Int32Array(n - 1);
  const height = new Float64Array(n - 1);
  const size = new Int32Array(n - 1);
  for (let s = 0; s < n - 1; s++) {
    left[s] = Z[4 * s];
    right[s] = Z[4 * s + 1];
    height[s] = Z[4 * s + 2];
    size[s] = Z[4 * s + 3];
  }
  return { left, right, height, size };
}

// ---------------------------------------------------------------------------
// Leaves and drawing, as scipy's dendrogram
// ---------------------------------------------------------------------------

/**
 * Leaves of a linkage in scipy's dendrogram order: each node's smaller
 * child (`left`, scipy's `Z[:, 0]`) first.
 *
 * @param {Int32Array} left
 * @param {Int32Array} right
 * @param {number} n - Leaf count
 * @returns {Int32Array}
 */
export function dendrogramLeafOrder(left, right, n) {
  const order = new Int32Array(n);
  if (n === 1) return order;
  let position = 0;
  const stack = [2 * n - 2];
  while (stack.length > 0) {
    const id = stack.pop();
    if (id < n) {
      order[position++] = id;
    } else {
      stack.push(right[id - n], left[id - n]);
    }
  }
  if (position !== n) {
    throw new Error('Dendrogram leaf order is not a permutation of the leaves');
  }
  return order;
}

/**
 * The nodes of a linkage as the heatmap draws them (`gene-heatmap.js`):
 * leaves `{id, isLeaf: true, height: 0}` for ids 0 … n − 1, then merge s as
 * node n + s with its two children, its smaller first.
 *
 * @param {Int32Array} left
 * @param {Int32Array} right
 * @param {Float64Array} height
 * @param {number} n
 * @returns {Object} The root node
 */
export function dendrogramNodes(left, right, height, n) {
  const nodes = new Array(2 * n - 1);
  for (let id = 0; id < n; id++) {
    nodes[id] = { id, isLeaf: true, height: 0, left: null, right: null };
  }
  for (let step = 0; step < n - 1; step++) {
    nodes[n + step] = { id: n + step, isLeaf: false, height: height[step], left: nodes[left[step]], right: nodes[right[step]] };
  }
  return nodes[2 * n - 2];
}

/** Integers `dendrogramInto` works in for `n` leaves. */
export const dendrogramWorkLength = n => 3 * n;
/** Doubles `dendrogramInto` works in for `n` leaves. */
export const dendrogramDoublesLength = n => 4 * n;

/**
 * scipy's `dendrogram(Z, no_plot=True)` with its defaults, of a linkage
 * matrix of `n` leaves (`linkageInto`), into:
 * - `icoord`, `dcoord` ((n − 1) × 4): each link's four x and four y, in the
 *   order scipy appends them (a node after both its children);
 * - `leaves` (n): the leaves left to right;
 * - `colors` (n − 1): each link's colour by its number in
 *   `DENDROGRAM_COLORS`; `leafColors` (n): each leaf's, as scipy's
 *   `_get_leaves_color_list` finds it, the last link with a foot on it (a
 *   point at height 0 on an odd multiple of 5), −1 where none has.
 *
 * Its recursion runs on a stack in `work` (`dendrogramWorkLength(n)`) and
 * `doubles` (`dendrogramDoublesLength(n)`); nothing it writes is read back.
 *
 * @param {Float64Array} Z
 * @param {number} n
 * @param {Float64Array} icoord
 * @param {Float64Array} dcoord
 * @param {Int32Array} leaves
 * @param {Int32Array} colors
 * @param {Int32Array} leafColors
 * @param {Int32Array} work
 * @param {Float64Array} doubles
 */
export function dendrogramInto(Z, n, icoord, dcoord, leaves, colors, leafColors, work, doubles) {
  let highest = -Infinity;
  for (let s = 0; s < n - 1; s++) if (Z[4 * s + 2] > highest) highest = Z[4 * s + 2];
  const threshold = highest * COLOR_THRESHOLD_SHARE;
  // A frame a node on the stack, at depth f: `work[f]` its node, `work[n + f]` its stage (0: its first child next,
  // 1: its second, 2: both done), `work[2n + f]` its link's colour; `doubles[f]` its x origin, then the first child's
  // x, width and height at `doubles[n + f]`, `doubles[2n + f]`, `doubles[3n + f]`.
  const STAGE = n;
  const COLOR = 2 * n;
  const X = n;
  const WIDTH = 2 * n;
  const HEIGHT = 3 * n;
  leafColors.fill(-1, 0, n);
  let leafCount = 0;
  let linkCount = 0;
  let current = 0;
  let below = false;
  // What the last finished subtree answered: its x, width and height.
  let doneX = 0;
  let doneWidth = 0;
  let doneHeight = 0;
  let depth = 0;
  work[0] = 2 * n - 2;
  work[STAGE] = 0;
  doubles[0] = 0;
  while (depth >= 0) {
    const f = depth;
    const id = work[f];
    if (id < n) {
      leaves[leafCount++] = id;
      doneX = doubles[f] + 5;
      doneWidth = 10;
      doneHeight = 0;
      depth--;
      continue;
    }
    const merge = 4 * (id - n);
    if (work[STAGE + f] === 0) {
      work[STAGE + f] = 1;
      depth++;
      work[depth] = Z[merge];
      work[STAGE + depth] = 0;
      doubles[depth] = doubles[f];
      continue;
    }
    if (work[STAGE + f] === 1) {
      doubles[X + f] = doneX;
      doubles[WIDTH + f] = doneWidth;
      doubles[HEIGHT + f] = doneHeight;
      // The colour is chosen between the two children, as scipy chooses it.
      const h = Z[merge + 2];
      if (h >= threshold || threshold <= 0) {
        work[COLOR + f] = 0;
        if (below) current = (current + 1) % PALETTE;
        below = false;
      } else {
        below = true;
        work[COLOR + f] = current + 1;
      }
      work[STAGE + f] = 2;
      depth++;
      work[depth] = Z[merge + 1];
      work[STAGE + depth] = 0;
      doubles[depth] = doubles[f] + doneWidth;
      continue;
    }
    const h = Z[merge + 2];
    const firstX = doubles[X + f];
    const firstHeight = doubles[HEIGHT + f];
    const color = work[COLOR + f];
    const link = 4 * linkCount;
    icoord[link] = firstX;
    icoord[link + 1] = firstX;
    icoord[link + 2] = doneX;
    icoord[link + 3] = doneX;
    dcoord[link] = firstHeight;
    dcoord[link + 1] = h;
    dcoord[link + 2] = h;
    dcoord[link + 3] = doneHeight;
    colors[linkCount++] = color;
    footColor(leafColors, firstX, firstHeight, color);
    footColor(leafColors, firstX, h, color);
    footColor(leafColors, doneX, h, color);
    footColor(leafColors, doneX, doneHeight, color);
    doneX = (firstX + doneX) / 2;
    doneWidth = doubles[WIDTH + f] + doneWidth;
    doneHeight = h;
    depth--;
  }
}

/** A link's point (x, y): where it stands on a leaf (height 0, x an odd multiple of 5), the leaf takes its colour. */
function footColor(leafColors, x, y, color) {
  if (y === 0 && x % 5 === 0 && x % 2 === 1) leafColors[Math.floor((Math.trunc(x) - 5) / 10)] = color;
}
