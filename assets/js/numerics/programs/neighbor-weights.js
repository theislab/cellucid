/**
 * @fileoverview A neighbour graph's weights from each cell's neighbours, by
 * one of a table of kernels, as one symmetric sparse matrix with ascending
 * columns; and, for UMAP's kernel, the lists themselves as a sparse matrix
 * of distances.
 *
 * Every kernel is the same three steps, and differs only in the first and
 * how the second combines:
 *
 * 1. **A directed strength** for each neighbour entry (i → j), from the
 *    cell's own neighbours (`KERNELS`, its strength phase).
 * 2. **The pair.** The weight of the pair {i, j} combines the two directed
 *    strengths, a direction no cell holds counting as absent. Each kernel's
 *    combination does not depend on the order of its operands, so the two
 *    rows that hold a pair compute the same bits: the matrix is exactly
 *    symmetric. Columns ascend in a row; there is no diagonal.
 * 3. **A pair of weight 0** is no entry, except in a graph of distances,
 *    where a distance of 0 is an edge of length 0.
 *
 * The kernels:
 *
 * - **`umap`**: UMAP's fuzzy simplicial set (McInnes, Healy & Melville
 *   2018, "UMAP: Uniform Manifold Approximation and Projection for
 *   Dimension Reduction"), what scanpy's `pp.neighbors` writes as
 *   `obsp['connectivities']`. The arithmetic follows umap-learn
 *   (`smooth_knn_dist`, `compute_membership_strengths`,
 *   `fuzzy_simplicial_set`; BSD-3-Clause; no code of it is used): `rho` is
 *   the distance to the cell's nearest neighbour that is not at distance 0;
 *   `sigma` is found by bisection so that `Σ exp(−max(0, d − rho) / sigma)`
 *   over its neighbours is `log2(n_neighbors)`, and is never under a
 *   thousandth of the cell's mean distance; an entry's strength is 1 at
 *   `rho` or nearer, else `exp(−(d − rho) / sigma)`, in float32 as
 *   umap-learn computes it; the pair is `w + w′ − w·w′`.
 * - **`adaptive`**: Palantir's adaptive kernel (Setty et al. 2019,
 *   "Characterization of cell fate probabilities in single-cell data with
 *   Palantir"): each cell's scale `σ` is its distance to its `scaleNeighbor`-th
 *   neighbour (or to its farthest, on a list that holds fewer), an entry's
 *   strength is `exp(−d / σ)`, and the pair is `w + w′`, the kernel plus its
 *   transpose. An entry at distance 0 (a copy of the cell) has strength 0,
 *   so a pair of copies is no edge: Palantir 1.4.6's
 *   `palantir.utils.compute_kernel`, read as a reference (GPL; nothing of it
 *   is copied), builds `W` from scipy's `find` of the neighbours' distances,
 *   which drops a distance stored as 0. A copy's scale still counts its
 *   copies (`σ` is 0 where as many copies as the scale counts lie at the
 *   cell), and at a scale of 0 every other entry is `exp(−∞) = 0` as well:
 *   such a cell is weighed only by the cells that list it. A duplicate
 *   cell's twin adds no weight that their shared neighbours do not carry.
 *   Palantir leaves a pair out only where scanpy's distance comes out 0;
 *   scanpy's `‖x‖² + ‖y‖² − 2x·y` can leave copies of a cell of large norm a
 *   distance of rounding size, which Palantir keeps and this kernel, whose
 *   distance of copies is exactly 0, does not. With these rules the kernel
 *   is Palantir's, whose form was identified on its own diffusion
 *   eigenvalues: `σ` the `⌊knn/3⌋`-th distance of the cell's row,
 *   `W = exp(−d/σ)`, `W + Wᵀ` (developer doc 40, the trajectory's
 *   numerics).
 * - **`distance`**: the distance itself, `d`, and the pair is the smaller
 *   of the two directions' distances (the same number, where both lists
 *   hold the pair): a graph whose shortest paths are a cell's distances
 *   along its neighbours.
 * - **`perplexity`**: t-SNE's affinities P (van der Maaten & Hinton 2008,
 *   "Visualizing Data using t-SNE"; van der Maaten 2014, "Accelerating
 *   t-SNE using Tree-Based Algorithms"), as openTSNE computes them
 *   (`joint_probabilities_nn` and its Gaussian perplexity search;
 *   BSD-3-Clause; no code of it is used): a cell's conditional
 *   `p_j|i = exp(−β d²) / Σ exp(−β d²)` over its neighbours, its precision
 *   `β` found so that the entropy of `p_·|i` (natural log) is
 *   `log(perplexity)`, within `PERPLEXITY_BISECTION.tolerance` of it, in at
 *   most `PERPLEXITY_BISECTION.steps` evaluations (openTSNE's
 *   `perplexity_tol` and `max_iter`); `p` is that of the last `β` tried.
 *   From `β = 1` each step takes Newton's step on the entropy, whose slope
 *   in `β` is `−Var(x)/β` (`x = β d²` under `p`), where it lands inside
 *   the bracket the steps so far have made, and else openTSNE's bisection
 *   step (`β` doubled or halved until the target is bracketed, then the
 *   bracket halved). The entropy falls with `β`, so the bracket always
 *   holds the answer, and Newton's steps reach it in a quarter of the
 *   bisection's (developer doc 40). The pair is
 *   `(p_j|i + p_i|j) / 2m`, `m` the cells that have a neighbour, each of
 *   whose conditionals sums to 1, so P sums to 1 (openTSNE divides by P's
 *   sum, the same number up to rounding). The exponent is taken past the
 *   nearest neighbour's squared distance, `exp(−β (d² − d₀²))`, which
 *   divides out of every `p` and keeps the nearest at 1 where `exp(−β d²)`
 *   would underflow to a sum of 0; a cell whose neighbours are all at one
 *   distance has `p = 1 / count` at any `β` and takes no step. A cell
 *   whose entropy cannot reach the target runs its steps out, and the
 *   summary counts it by the side it ended on: below the target at every `β`
 *   (`cellsFewNeighbors`: a perplexity at or above the neighbours its row
 *   holds, `β` going to 0, `p` as near uniform as it makes it), or above it
 *   at every `β` (`cellsTiedNearest`: more neighbours tied at the nearest
 *   distance than the perplexity, or a perplexity under 1, `β` going to ∞,
 *   `p` as concentrated on the nearest as it makes it). The kernel takes the
 *   perplexity it is given: the rule that lowers it, and the neighbours it is
 *   read from, are t-SNE's method's.
 *
 * The kernels read a cell's neighbours in one of two forms, a column of the
 * table (`reads`), each read by a program of its own (the engine hands a
 * program every input it declares):
 *
 * - **The lists** (`NEIGHBOR_WEIGHTS`: `umap`, `adaptive`, `distance`):
 *   `knnIndices` and `knnDistances`, as the neighbour search writes them
 *   (`engine/README.md`, "Between the neighbour search and the neighbour
 *   weights"). `n_neighbors` counts the cell itself, as in scanpy,
 *   umap-learn and Palantir: the lists hold `n_neighbors − 1` others. A
 *   cell's row may hold fewer (its end is the first `−1`): the cell is then
 *   weighed by the neighbours it has. A distance is the list's squared
 *   distance's square root, in float32.
 * - **A graph of distances** (`NEIGHBOR_GRAPH_WEIGHTS`: `perplexity`):
 *   `neighborsIndptr`, `neighborsIndices` and `neighborsDistances`, a row
 *   a cell of its neighbours with their distances (float32, not squared), in
 *   any order (the result is the same in any), no cell twice and not the
 *   cell itself, a distance of 0 an entry: what a neighbor graph's `obsp['distances']` holds, as the weights
 *   of a run write it (`distancesIndptr`, …: below) and as the reader hands
 *   a stored one over, checked (`data/connectivity-edges.js`
 *   `directedCsrFromLines`). As in `graph-input.js`, its entries are those
 *   before its last row pointer, the rest of `neighborsIndices` and
 *   `neighborsDistances` unread. A row may hold any number of entries. The
 *   strength phase puts each row's entries in ascending column order
 *   (`column`) before it computes their strengths in that order, so a
 *   cell's strengths depend on its neighbours and not on how its row is
 *   ordered (a run's rows nearest first, a stored graph's as stored), and
 *   the pair reads them as it reads a sorted list.
 *
 * The distances matrix (`umap` only) is what scanpy writes as
 * `obsp['distances']`: a row holds the cell's neighbours in the order of
 * the list, nearest first, with their distances (not squared), a neighbour
 * at distance 0 as a stored zero.
 *
 * Where `umap` leaves umap-learn (developer doc 40 has each with its
 * reason): a cell all of whose neighbours are at distance 0 needs no
 * `sigma` (each of its strengths is 1), so the floor umap-learn takes from
 * the mean of every distance is not computed; a row with fewer neighbours
 * than the lists are wide is weighed as it stands, where umap-learn's mean
 * over the row's missing entries makes every one of its strengths 1.
 *
 * @module numerics/programs/neighbor-weights
 */

import { formatCountOf } from '../../utils/format-units.js';
import { exp, log } from '../det-math.js';
import { AGAIN, defineProgram } from '../program.js';
import { exampleLatent } from './neighbor-exact.js';

/**
 * Ranges of rows a phase over the rows is cut into: its units. A fixed
 * number, so a call can answer one count a range and the next call can be
 * told where each range's entries begin.
 */
const ROW_RANGES = 256;
/** Ranges of rows the incoming entries are gathered by: each scans every list for the rows of its range. */
const TARGET_RANGES = 16;
/** List entries a unit scans between two checkpoints. */
const SCAN_ENTRIES = 2 ** 22;
/** Steps of the bisection for `sigma` at most (umap-learn's `n_iter`). */
const SIGMA_STEPS = 64;
/** The bisection ends when the strengths sum to the target within this (umap-learn's `SMOOTH_K_TOLERANCE`). */
const SIGMA_TOLERANCE = 1e-5;
/** `sigma` is at least this share of a cell's mean distance (umap-learn's `MIN_K_DIST_SCALE`). */
const SIGMA_MEAN_SHARE = 1e-3;
/** The largest float32: the bisection's upper end until one is found. */
const LARGEST_FLOAT32 = 3.4028234663852886e38;
const LN2 = log(2);

/**
 * The perplexity kernel's search for `β`: at most `steps` evaluations of a
 * cell's entropy, ending at the first within `tolerance` of
 * `log(perplexity)` (openTSNE's `max_iter` and `perplexity_tol`). The
 * method that computes t-SNE's affinities records them in its recipe.
 */
export const PERPLEXITY_BISECTION = Object.freeze({ steps: 200, tolerance: 1e-8 });

/**
 * The kernels, a row each: its code (what a unit is told, `S.kernel`), the
 * form it reads a cell's neighbours in (`lists` or `graph`: the module
 * overview), its parameters beside `kernel`, the phase that makes each
 * entry's directed strength, whether a pair of weight 0 is an edge, and
 * whether the lists are written as scanpy's matrix of distances too. How a
 * kernel combines a pair's two strengths is `pairWeight`'s case of its code,
 * and what it makes of a direction alone `oneWay`'s.
 */
const KERNELS = Object.freeze({
  umap: Object.freeze({ code: 0, reads: 'lists', params: Object.freeze(['nNeighbors']), strengths: 'sigma', zeroIsEdge: false, distances: true }),
  adaptive: Object.freeze({ code: 1, reads: 'lists', params: Object.freeze(['nNeighbors', 'scaleNeighbor']), strengths: 'scale', zeroIsEdge: false, distances: false }),
  distance: Object.freeze({ code: 2, reads: 'lists', params: Object.freeze(['nNeighbors']), strengths: 'length', zeroIsEdge: true, distances: false }),
  perplexity: Object.freeze({ code: 3, reads: 'graph', params: Object.freeze(['perplexity']), strengths: 'perplexity', zeroIsEdge: false, distances: false }),
});
/** The kernels by code. */
const KERNEL_ROWS = Object.freeze(Object.values(KERNELS).sort((left, right) => left.code - right.code));
/** The kernels of each form, for the refusal of another. */
const KERNELS_READING = Object.freeze({
  lists: Object.freeze(Object.keys(KERNELS).filter(name => KERNELS[name].reads === 'lists')),
  graph: Object.freeze(Object.keys(KERNELS).filter(name => KERNELS[name].reads === 'graph')),
});
/** The program that reads each form, by its id. */
const PROGRAM_READING = Object.freeze({ lists: 'neighbor-weights', graph: 'neighbor-graph-weights' });

/** @returns {never} */
function refuse(id, words) {
  throw new RangeError(`Program '${id}': ${words}`);
}

/**
 * The kernel a run of the program that reads `form` names, its parameters
 * checked to be its own: answers the kernel's row.
 *
 * @param {'lists'|'graph'} form
 * @param {Record<string, unknown>} params
 */
function kernelOf(form, params) {
  const id = PROGRAM_READING[form];
  const kernel = String(params.kernel);
  if (typeof params.kernel !== 'string' || !Object.hasOwn(KERNELS, kernel)) refuse(id, `kernel is ${kernel}, not one of ${KERNELS_READING[form].join(', ')}.`);
  const row = KERNELS[kernel];
  if (row.reads !== form) {
    refuse(id, `kernel is ${kernel}, which reads ${row.reads === 'graph' ? 'a graph of distances' : 'the lists'} (program '${PROGRAM_READING[row.reads]}'), not one of ${KERNELS_READING[form].join(', ')}.`);
  }
  for (const [name, value] of Object.entries(params)) {
    if (name === 'kernel' || value === null || value === undefined || row.params.includes(name)) continue;
    const owners = Object.keys(KERNELS).filter(other => KERNELS[other].params.includes(name));
    refuse(id, owners.length === 0
      ? `${name} is no parameter of a kernel.`
      : `${name} is the ${owners.join(', ')} ${owners.length === 1 ? "kernel's" : "kernels'"} own; the ${kernel} kernel takes none.`);
  }
  return row;
}

/** The first row of range `u` of `parts` over `n` rows; range `u + 1`'s is past its last. */
const rangeFirst = (n, parts, u) => Math.floor((u * n) / parts);

/**
 * Where each unit's entries begin, from each unit's count: `units + 1`
 * running sums, the arguments of the call that writes them.
 *
 * @param {ArrayLike<number>} counts
 * @param {number} units
 * @returns {number[]}
 */
function boundsOf(counts, units) {
  const bounds = [0];
  for (let u = 0; u < units; u++) bounds.push(bounds[u] + counts[u]);
  return bounds;
}

/** A call's answer that keeps each unit's first number apart, then sums the others in unit order. */
function countsThenSums(width) {
  return (parts, units, out) => {
    for (let u = 0; u < units; u++) {
      out[u] = parts[u * width];
      for (let column = 1; column < width; column++) out[units + column - 1] += parts[u * width + column];
    }
  };
}

/**
 * The weight of a pair from its two directed strengths, by the kernel's
 * code: an expression of the two that does not depend on their order, so
 * both rows of the pair compute the same bits. `norm` is the perplexity
 * kernel's `2m` (the module overview).
 */
function pairWeight(kernel, mine, theirs, norm) {
  if (kernel === 0) return Math.fround(Math.fround(mine + theirs) - Math.fround(mine * theirs));
  if (kernel === 1) return Math.fround(mine + theirs);
  if (kernel === 3) return Math.fround((mine + theirs) / norm);
  return mine < theirs ? mine : theirs;
}

/** The weight of a pair only one direction holds, from its strength, by the kernel's code: the strength itself but for the perplexity kernel's `p / 2m`. */
function oneWay(kernel, strength, norm) {
  return kernel === 3 ? Math.fround(strength / norm) : strength;
}

/** The row of entry `entry` of a graph of rows `indptr` over `n` rows, `from` or a later one (`indptr[from] <= entry`): the last row that begins at or before it. */
function rowOfEntry(indptr, n, from, entry) {
  let low = from;
  let high = n - 1;
  while (low < high) {
    const middle = (low + high + 1) >>> 1;
    if (indptr[middle] <= entry) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Entry `out` of the union, column `j`, when its weight is kept: answers where the next one goes. */
function put(v, write, keepsZero, out, j, value) {
  if (value === 0 && keepsZero === 0) return out;
  if (write) {
    v.indices[out] = j;
    v.data[out] = value;
  }
  return out + 1;
}

/**
 * `unionRow` for a graph of distances: cell `i`'s own entries, already in
 * ascending column order (`column`, by the strength phase), and the entries
 * of the cells that list it, which ascend by the row that holds them; each
 * entry's row is found by its place in the row pointers, from the last one
 * found.
 */
function graphUnionRow(i, n, code, keepsZero, norm, v, write, out) {
  const { neighborsIndptr, column, strength, inStart, inEntry } = v;
  let own = neighborsIndptr[i];
  const ownEnd = neighborsIndptr[i + 1];
  let source = 0;
  for (let p = inStart[i], end = inStart[i + 1]; p < end; p++) {
    const entry = inEntry[p];
    source = rowOfEntry(neighborsIndptr, n, source, entry);
    for (; own < ownEnd && column[own] < source; own++) out = put(v, write, keepsZero, out, column[own], oneWay(code, strength[own], norm));
    const value = own < ownEnd && column[own] === source ? pairWeight(code, strength[own++], strength[entry], norm) : oneWay(code, strength[entry], norm);
    out = put(v, write, keepsZero, out, source, value);
  }
  for (; own < ownEnd; own++) out = put(v, write, keepsZero, out, column[own], oneWay(code, strength[own], norm));
  return out;
}

/**
 * The union row of cell `i`: its own neighbours and the cells that list it,
 * merged by ascending column, each pair weighed by the kernel of `code`
 * (a pair of weight 0 kept only where `keepsZero` is 1). Answers where the
 * row ends when it begins at `out`; with `write`, the entries are stored
 * from there.
 *
 * A cell's own neighbours are sorted by column into `ownIndex`, `ownValue`
 * (the lists are in distance order); the entries that list the cell already
 * ascend by their source.
 */
function unionRow(i, k, code, keepsZero, v, write, out) {
  const { knnIndices, strength, inStart, inEntry, ownIndex, ownValue, indices, data } = v;
  const row = i * k;
  let own = 0;
  for (let column = 0; column < k; column++) {
    const j = knnIndices[row + column];
    if (j < 0) break;
    const value = strength[row + column];
    let at = own++;
    for (; at > 0 && ownIndex[at - 1] > j; at--) {
      ownIndex[at] = ownIndex[at - 1];
      ownValue[at] = ownValue[at - 1];
    }
    ownIndex[at] = j;
    ownValue[at] = value;
  }
  let next = 0;
  for (let p = inStart[i], end = inStart[i + 1]; p < end; p++) {
    const entry = inEntry[p];
    const source = (entry / k) | 0;
    for (; next < own && ownIndex[next] < source; next++) {
      if (ownValue[next] === 0 && keepsZero === 0) continue;
      if (write) {
        indices[out] = ownIndex[next];
        data[out] = ownValue[next];
      }
      out++;
    }
    let value = strength[entry];
    if (next < own && ownIndex[next] === source) {
      value = pairWeight(code, ownValue[next++], value);
    }
    if (value === 0 && keepsZero === 0) continue;
    if (write) {
      indices[out] = source;
      data[out] = value;
    }
    out++;
  }
  for (; next < own; next++) {
    if (ownValue[next] === 0 && keepsZero === 0) continue;
    if (write) {
      indices[out] = ownIndex[next];
      data[out] = ownValue[next];
    }
    out++;
  }
  return out;
}

/**
 * What a phase over row ranges that writes row pointers and entries
 * declares: the range's pointers (the last range also the closing one) and
 * its entries of `indices` and `data`, from the call's argument of its unit.
 */
function rowWrites(pointers, indices, data) {
  return (S, a, u, P, into) => {
    into.write(pointers, rangeFirst(S.n, ROW_RANGES, u), u === ROW_RANGES - 1 ? S.n + 1 : rangeFirst(S.n, ROW_RANGES, u + 1));
    into.write(indices, a[u], a[u + 1]);
    into.write(data, a[u], a[u + 1]);
  };
}

/**
 * Neighbour lists for an example: the `k` nearest other cells of each of
 * `n` cells of `d` dimensions, by comparing every pair, in the form the
 * neighbour programs write (`knnIndices`, `knnDistances`). `fewer` cells
 * get a list cut short, `empty` cells none.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{n: number, d: number, k: number, duplicates?: number, fewer?: number, empty?: number}} of
 * @returns {{knnIndices: Int32Array, knnDistances: Float32Array}}
 */
function exampleLists(rng, { n, d, k, duplicates = 0, fewer = 0, empty = 0 }) {
  const latent = exampleLatent(rng, n, d);
  // Copies of the first cell: neighbours at distance 0.
  for (let copy = 1; copy <= duplicates && copy < n; copy++) latent.copyWithin(copy * d, 0, d);
  const knnIndices = new Int32Array(n * k).fill(-1);
  const knnDistances = new Float32Array(n * k).fill(Infinity);
  const distance = new Float32Array(n);
  const order = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let sum = 0;
      for (let t = 0; t < d; t++) {
        const difference = Math.fround(latent[i * d + t] - latent[j * d + t]);
        sum = Math.fround(sum + Math.fround(difference * difference));
      }
      distance[j] = sum;
      order[j] = j;
    }
    const nearest = Array.from(order).filter(j => j !== i).sort((left, right) => distance[left] - distance[right] || left - right);
    for (let column = 0; column < k && column < nearest.length; column++) {
      knnIndices[i * k + column] = nearest[column];
      knnDistances[i * k + column] = distance[nearest[column]];
    }
  }
  // Rows cut short, and rows with no neighbour that no row lists (what a row that is not finite is to the search).
  for (let cut = 0; cut < fewer && n > 0; cut++) {
    const i = rng.below(n);
    const kept = rng.below(k);
    knnIndices.fill(-1, i * k + kept, (i + 1) * k);
    knnDistances.fill(Infinity, i * k + kept, (i + 1) * k);
  }
  for (let gone = 0; gone < empty && n > 0; gone++) {
    const i = rng.below(n);
    knnIndices.fill(-1, i * k, (i + 1) * k);
    knnDistances.fill(Infinity, i * k, (i + 1) * k);
    for (let row = 0; row < n; row++) {
      let kept = 0;
      for (let column = 0; column < k; column++) {
        const j = knnIndices[row * k + column];
        if (j < 0 || j === i) continue;
        knnIndices[row * k + kept] = j;
        knnDistances[row * k + kept++] = knnDistances[row * k + column];
      }
      knnIndices.fill(-1, row * k + kept, (row + 1) * k);
      knnDistances.fill(Infinity, row * k + kept, (row + 1) * k);
    }
  }
  return { knnIndices, knnDistances };
}

/**
 * Each strength of the entries `[row, row + count)` from the distance of
 * each to the scale `sigma` (the `adaptive` kernel): `exp(−d / sigma)`; 0 at
 * distance 0, an entry Palantir's kernel leaves out, and 0 at a scale of 0,
 * `exp(−d / 0)` of every other entry (module overview).
 */
function adaptiveStrengths(knnDistances, strength, row, count, sigma) {
  for (let entry = row; entry < row + count; entry++) {
    const d = Math.fround(Math.sqrt(knnDistances[entry]));
    strength[entry] = d === 0 || sigma === 0 ? 0 : Math.fround(exp(-Math.fround(d / sigma)));
  }
}

/** The entries a row of `k` lists holds: up to its first `−1`. */
function listedOf(knnIndices, row, k) {
  let count = 0;
  while (count < k && knnIndices[row + count] >= 0) count++;
  return count;
}

/**
 * The phases of steps 2 and 3 for the program that reads `form`: the
 * entries that list each cell, gathered by their target (`inStart`,
 * `inEntry`), then the union rows counted and written. In the lists the
 * targets are `knnIndices`, an entry's row its place over `k`, and a row's
 * own entries are sorted in the scratch rows; in a graph of distances they
 * are `column`, each row's entries in ascending order already, an entry's
 * row found from the row pointers. The perplexity kernel's `2m` is the last
 * argument of `degree` and `fill`.
 *
 * @param {'lists'|'graph'} form
 */
const unionPhases = form => {
  const graph = form === 'graph';
  const own = graph ? [] : ['ownIndex', 'ownValue'];
  return {
    // How many entries list each cell of a range of cells, left at inStart[cell + 1]; the entries scanned are the call's
    // first argument.
    inCount: {
      units: () => TARGET_RANGES,
      scratch: ['cursor'],
      sends: (S, b) => b.inStart,
      writes: (S, a, u, P, into) => into.write('inStart', rangeFirst(S.n, TARGET_RANGES, u) + 1, rangeFirst(S.n, TARGET_RANGES, u + 1) + 1),
      partial: 1,
      merged: TARGET_RANGES,
      merge: countsThenSums(1),
      // `SCAN_ENTRIES` of the entries a step, and the range's counts after the last.
      run(c, u, a) {
        const { n } = c.S;
        const { inStart, cursor } = c.v;
        const targets = graph ? c.v.column : c.v.knnIndices;
        const from = rangeFirst(n, TARGET_RANGES, u);
        const to = rangeFirst(n, TARGET_RANGES, u + 1);
        if (c.step === 0) cursor.fill(0, 0, to - from);
        const entries = a[0];
        const start = c.step * SCAN_ENTRIES;
        const end = Math.min(entries, start + SCAN_ENTRIES);
        for (let entry = start; entry < end; entry++) {
          const j = targets[entry];
          if (j >= from && j < to) cursor[j - from]++;
        }
        if (end < entries) return AGAIN;
        let total = 0;
        for (let j = from; j < to; j++) {
          inStart[j + 1] = cursor[j - from];
          total += cursor[j - from];
        }
        c.part[0] = total;
        return undefined;
      },
    },

    // The entries themselves, by the cell they list; a range's begin at the call's argument of its unit, the entries
    // scanned the argument after the ranges' last.
    inFill: {
      units: () => TARGET_RANGES,
      scratch: ['cursor'],
      sends: (S, b) => b.inStart + b.inEntry,
      writes: (S, a, u, P, into) => {
        into.write('inStart', rangeFirst(S.n, TARGET_RANGES, u) + 1, rangeFirst(S.n, TARGET_RANGES, u + 1) + 1);
        into.write('inEntry', a[u], a[u + 1]);
      },
      // The range's starts, then `SCAN_ENTRIES` of the entries a step.
      run(c, u, a) {
        const { n } = c.S;
        const { inStart, inEntry, cursor } = c.v;
        const targets = graph ? c.v.column : c.v.knnIndices;
        const from = rangeFirst(n, TARGET_RANGES, u);
        const to = rangeFirst(n, TARGET_RANGES, u + 1);
        if (c.step === 0) {
          let running = a[u];
          for (let j = from; j < to; j++) {
            cursor[j - from] = running;
            running += inStart[j + 1];
            inStart[j + 1] = running;
          }
        }
        const entries = a[TARGET_RANGES + 1];
        const start = c.step * SCAN_ENTRIES;
        const end = Math.min(entries, start + SCAN_ENTRIES);
        for (let entry = start; entry < end; entry++) {
          const j = targets[entry];
          if (j >= from && j < to) inEntry[cursor[j - from]++] = entry;
        }
        return end < entries ? AGAIN : undefined;
      },
    },

    // How many entries the union rows of a range of rows hold.
    degree: {
      units: () => ROW_RANGES,
      scratch: own,
      sends: () => 0,
      writes: () => {},
      partial: 1,
      merged: ROW_RANGES,
      merge: countsThenSums(1),
      run(c, u, a) {
        const { n, k, kernel, zeroIsEdge } = c.S;
        const from = rangeFirst(n, ROW_RANGES, u);
        const to = rangeFirst(n, ROW_RANGES, u + 1);
        let entries = 0;
        if (graph) for (let i = from; i < to; i++) entries = graphUnionRow(i, n, kernel, zeroIsEdge, a[0], c.v, false, entries);
        else for (let i = from; i < to; i++) entries = unionRow(i, k, kernel, zeroIsEdge, c.v, false, entries);
        c.part[0] = entries;
      },
    },

    // The union rows, each range from the call's argument of its unit.
    fill: {
      units: () => ROW_RANGES,
      scratch: own,
      sends: (S, b) => b.indptr + b.indices + b.data,
      writes: rowWrites('indptr', 'indices', 'data'),
      run(c, u, a) {
        const { n, k, kernel, zeroIsEdge } = c.S;
        const { indptr } = c.v;
        const from = rangeFirst(n, ROW_RANGES, u);
        const to = rangeFirst(n, ROW_RANGES, u + 1);
        const norm = a[ROW_RANGES + 1];
        let out = a[u];
        for (let i = from; i < to; i++) {
          indptr[i] = out;
          out = graph ? graphUnionRow(i, n, kernel, zeroIsEdge, norm, c.v, true, out) : unionRow(i, k, kernel, zeroIsEdge, c.v, true, out);
        }
        if (u === ROW_RANGES - 1) indptr[n] = out;
      },
    },
  };
};

export const NEIGHBOR_WEIGHTS = defineProgram({
  id: 'neighbor-weights',
  wasm: false,

  shape(params, lengths) {
    const id = PROGRAM_READING.lists;
    const row = kernelOf('lists', params);
    const { nNeighbors, scaleNeighbor = null } = params;
    if (!Number.isSafeInteger(nNeighbors) || nNeighbors < 2) refuse(id, `nNeighbors is ${String(nNeighbors)}, not a whole number of 2 or more (it counts the cell itself).`);
    const k = nNeighbors - 1;
    if (row.params.includes('scaleNeighbor') && (!Number.isSafeInteger(scaleNeighbor) || scaleNeighbor < 1 || scaleNeighbor > k)) {
      refuse(id, `scaleNeighbor is ${String(scaleNeighbor)}, not a whole number from 1 to ${k} (the neighbour whose distance is a cell's scale).`);
    }
    if (lengths.knnIndices % k !== 0 || lengths.knnDistances !== lengths.knnIndices) {
      refuse(id, `the lists hold ${formatCountOf(lengths.knnIndices, 'index', 'indices')} and ${formatCountOf(lengths.knnDistances, 'distance')}, which are not rows of ${k} of each.`);
    }
    const n = lengths.knnIndices / k;
    // A row pointer is a 32-bit integer: it counts every entry before its row.
    if (2 * n * k > 2 ** 31 - 1) refuse(id, `${formatCountOf(n, 'cell')} with ${formatCountOf(k, 'neighbour')} each can make more entries than a 32-bit row pointer counts.`);
    return {
      n, k, targets: Math.ceil(n / TARGET_RANGES),
      kernel: row.code,
      zeroIsEdge: row.zeroIsEdge ? 1 : 0,
      lists: row.distances ? 1 : 0,
      scale: scaleNeighbor ?? 0,
    };
  },

  buffers: S => ({
    knnIndices: { type: 'i32', length: S.n * S.k, role: 'input', row: S.k },
    knnDistances: { type: 'f32', length: S.n * S.k, role: 'input', row: S.k },
    // Each list entry's directed strength.
    strength: { type: 'f32', length: S.n * S.k, role: 'state' },
    // The entries that list each cell: cell j's are inEntry[inStart[j] … inStart[j + 1]), ascending.
    inStart: { type: 'i32', length: S.n + 1, role: 'state' },
    inEntry: { type: 'i32', length: S.n * S.k, role: 'state' },
    indptr: { type: 'i32', length: S.n + 1, role: 'output' },
    indices: { type: 'i32', length: 2 * S.n * S.k, role: 'output' },
    data: { type: 'f32', length: 2 * S.n * S.k, role: 'output' },
    // The kernel that writes the lists as distances (`lists` 1) writes them last, where the strengths and the incoming
    // entries were: both are dead by then.
    distancesIndptr: { type: 'i32', length: S.lists * (S.n + 1), role: 'output' },
    distancesIndices: { type: 'i32', length: S.lists * S.n * S.k, role: 'output', over: 'inEntry' },
    distancesData: { type: 'f32', length: S.lists * S.n * S.k, role: 'output', over: 'strength' },
    distance: { type: 'f32', length: S.k, role: 'scratch' },
    cursor: { type: 'i32', length: S.targets, role: 'scratch' },
    ownIndex: { type: 'i32', length: S.k, role: 'scratch' },
    ownValue: { type: 'f32', length: S.k, role: 'scratch' },
  }),

  phases: {
    // UMAP's kernel: each row's rho and sigma, and from them the strength of each of its entries.
    sigma: {
      units: () => ROW_RANGES,
      scratch: ['distance'],
      sends: (S, b) => b.strength,
      writes: (S, a, u, P, into) => into.write('strength', rangeFirst(S.n, ROW_RANGES, u) * S.k, rangeFirst(S.n, ROW_RANGES, u + 1) * S.k),
      partial: 3,
      merged: ROW_RANGES + 2,
      merge: countsThenSums(3),
      run(c, u) {
        const { n, k } = c.S;
        const { knnIndices, knnDistances, strength, distance } = c.v;
        const from = rangeFirst(n, ROW_RANGES, u);
        const to = rangeFirst(n, ROW_RANGES, u + 1);
        const target = log(k + 1) / LN2;
        let entries = 0;
        let steps = 0;
        let atLimit = 0;
        for (let i = from; i < to; i++) {
          const row = i * k;
          let count = 0;
          let sum = 0;
          let rho = 0;
          for (; count < k && knnIndices[row + count] >= 0; count++) {
            const d = Math.fround(Math.sqrt(knnDistances[row + count]));
            distance[count] = d;
            sum += d;
            if (rho === 0 && d > 0) rho = d;
          }
          entries += count;
          if (rho === 0) {
            // Every neighbour is at distance 0: each strength is 1, whatever sigma would be.
            strength.fill(1, row, row + count);
            continue;
          }
          let low = 0;
          let high = LARGEST_FLOAT32;
          let middle = 1;
          let step = 0;
          for (; step < SIGMA_STEPS; step++) {
            let total = 0;
            for (let column = 0; column < count; column++) {
              const beyond = Math.fround(distance[column] - rho);
              total += beyond > 0 ? exp(-(beyond / middle)) : 1;
            }
            if (Math.abs(total - target) < SIGMA_TOLERANCE) break;
            if (total > target) {
              high = middle;
              middle = (low + high) / 2;
            } else {
              low = middle;
              if (high >= LARGEST_FLOAT32) middle *= 2;
              else middle = (low + high) / 2;
            }
          }
          steps += step;
          if (step === SIGMA_STEPS) atLimit++;
          let sigma = Math.fround(middle);
          // The mean counts the cell itself, at distance 0, as the lists of umap-learn do.
          const floor = SIGMA_MEAN_SHARE * Math.fround(sum / (count + 1));
          if (sigma < floor) sigma = Math.fround(floor);
          for (let column = 0; column < count; column++) {
            const beyond = Math.fround(distance[column] - rho);
            strength[row + column] = beyond > 0 ? Math.fround(exp(-Math.fround(beyond / sigma))) : 1;
          }
        }
        c.part[0] = entries;
        c.part[1] = steps;
        c.part[2] = atLimit;
      },
    },

    // The adaptive kernel: each row's scale, its distance to its `scaleNeighbor`-th neighbour, and from it the strength
    // of each of its entries.
    scale: {
      units: () => ROW_RANGES,
      scratch: [],
      sends: (S, b) => b.strength,
      writes: (S, a, u, P, into) => into.write('strength', rangeFirst(S.n, ROW_RANGES, u) * S.k, rangeFirst(S.n, ROW_RANGES, u + 1) * S.k),
      partial: 1,
      merged: ROW_RANGES,
      merge: countsThenSums(1),
      run(c, u) {
        const { n, k, scale } = c.S;
        const { knnIndices, knnDistances, strength } = c.v;
        let entries = 0;
        for (let i = rangeFirst(n, ROW_RANGES, u), to = rangeFirst(n, ROW_RANGES, u + 1); i < to; i++) {
          const row = i * k;
          const count = listedOf(knnIndices, row, k);
          entries += count;
          if (count === 0) continue;
          // A list that holds fewer than the scale's neighbour: its farthest.
          const sigma = Math.fround(Math.sqrt(knnDistances[row + (count < scale ? count : scale) - 1]));
          adaptiveStrengths(knnDistances, strength, row, count, sigma);
        }
        c.part[0] = entries;
      },
    },

    // The distance kernel: each entry's strength is its distance.
    length: {
      units: () => ROW_RANGES,
      scratch: [],
      sends: (S, b) => b.strength,
      writes: (S, a, u, P, into) => into.write('strength', rangeFirst(S.n, ROW_RANGES, u) * S.k, rangeFirst(S.n, ROW_RANGES, u + 1) * S.k),
      partial: 1,
      merged: ROW_RANGES,
      merge: countsThenSums(1),
      run(c, u) {
        const { n, k } = c.S;
        const { knnIndices, knnDistances, strength } = c.v;
        let entries = 0;
        for (let i = rangeFirst(n, ROW_RANGES, u), to = rangeFirst(n, ROW_RANGES, u + 1); i < to; i++) {
          const row = i * k;
          const count = listedOf(knnIndices, row, k);
          entries += count;
          for (let entry = row; entry < row + count; entry++) strength[entry] = Math.fround(Math.sqrt(knnDistances[entry]));
        }
        c.part[0] = entries;
      },
    },

    ...unionPhases('lists'),

    // The lists as a matrix of distances (UMAP's kernel), each range from the call's argument of its unit.
    distances: {
      units: () => ROW_RANGES,
      scratch: [],
      sends: (S, b) => b.distancesIndptr + b.distancesIndices + b.distancesData,
      writes: rowWrites('distancesIndptr', 'distancesIndices', 'distancesData'),
      run(c, u, a) {
        const { n, k } = c.S;
        const { knnIndices, knnDistances, distancesIndptr, distancesIndices, distancesData } = c.v;
        const from = rangeFirst(n, ROW_RANGES, u);
        const to = rangeFirst(n, ROW_RANGES, u + 1);
        let out = a[u];
        for (let i = from; i < to; i++) {
          distancesIndptr[i] = out;
          for (let entry = i * k, end = entry + k; entry < end && knnIndices[entry] >= 0; entry++) {
            distancesIndices[out] = knnIndices[entry];
            distancesData[out++] = Math.fround(Math.sqrt(knnDistances[entry]));
          }
        }
        if (u === ROW_RANGES - 1) distancesIndptr[n] = out;
      },
    },
  },

  *plan(S) {
    const kernel = KERNEL_ROWS[S.kernel];
    const strengths = yield [kernel.strengths];
    const listed = boundsOf(strengths, ROW_RANGES);
    // A call's answer is the plan's until its next call: what the summary keeps of it is read now.
    const bisection = kernel.strengths === 'sigma' ? { sigmaSteps: strengths[ROW_RANGES], cellsAtStepLimit: strengths[ROW_RANGES + 1] } : {};
    const scanned = S.n * S.k;
    yield ['inFill', ...boundsOf(yield ['inCount', scanned], TARGET_RANGES), scanned];
    const union = boundsOf(yield ['degree'], ROW_RANGES);
    yield ['fill', ...union];
    // Last: the distances lie where the strengths and the incoming entries were.
    if (kernel.distances) yield ['distances', ...listed];
    const entries = union[ROW_RANGES];
    const distances = S.lists * listed[ROW_RANGES];
    return {
      summary: { cells: S.n, entries, listed: listed[ROW_RANGES], ...bisection },
      lengths: { indices: entries, data: entries, distancesIndices: distances, distancesData: distances },
    };
  },

  // Each in list entries: the kernel's strengths (UMAP's bisection's exponentials, the adaptive kernel's one, the
  // distance's square root), the two scans of every list a range, the two walks of the union, the distances matrix.
  work: S => {
    const entries = S.n * S.k;
    const kernel = KERNEL_ROWS[S.kernel];
    return [
      { phase: kernel.strengths, count: entries, calls: 1 },
      { phase: 'inCount', count: entries * TARGET_RANGES, calls: 1 },
      { phase: 'inFill', count: entries * TARGET_RANGES, calls: 1 },
      { phase: 'degree', count: entries, calls: 1 },
      { phase: 'fill', count: entries, calls: 1 },
      ...(kernel.distances ? [{ phase: 'distances', count: entries, calls: 1 }] : []),
    ];
  },

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
  // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
  // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
  // own (developer doc 40); the adaptive and the distance kernels' strengths, Suo's alone, on handed-over buffers in
  // the proportion UMAP's strengths take there. The first run's own rates take their place.
  rates: {
    shared: { sigma: 810, scale: 37, length: 7, inCount: 6.5, inFill: 4.2, degree: 95, fill: 100, distances: 23 },
    handed: { sigma: 920, scale: 42, length: 8, inCount: 7.9, inFill: 7.7, degree: 100, fill: 200, distances: 30 },
  },

  examples: [
    {
      name: 'clusters with copies of a cell, short rows and cells no row lists',
      params: { nNeighbors: 9, kernel: 'umap' },
      inputs: rng => exampleLists(rng, { n: 330, d: 6, k: 8, duplicates: 12, fewer: 9, empty: 3 }),
    },
    {
      name: 'fewer cells than row ranges',
      params: { nNeighbors: 5, kernel: 'umap' },
      inputs: rng => exampleLists(rng, { n: 41, d: 3, k: 4, fewer: 2 }),
    },
    {
      name: 'every cell a copy of one',
      params: { nNeighbors: 4, kernel: 'umap' },
      inputs: rng => exampleLists(rng, { n: 9, d: 2, k: 3, duplicates: 8 }),
    },
    {
      name: 'fewer cells than neighbours',
      params: { nNeighbors: 8, kernel: 'umap' },
      inputs: rng => exampleLists(rng, { n: 4, d: 2, k: 7 }),
    },
    {
      name: 'one cell',
      params: { nNeighbors: 3, kernel: 'umap' },
      inputs: rng => exampleLists(rng, { n: 1, d: 2, k: 2 }),
    },
    {
      name: 'no cell',
      params: { nNeighbors: 3, kernel: 'umap' },
      inputs: () => ({ knnIndices: new Int32Array(0), knnDistances: new Float32Array(0) }),
    },
    {
      name: 'the adaptive kernel: copies of a cell past its scale, short rows and cells no row lists',
      params: { nNeighbors: 10, kernel: 'adaptive', scaleNeighbor: 3 },
      inputs: rng => exampleLists(rng, { n: 300, d: 5, k: 9, duplicates: 6, fewer: 11, empty: 2 }),
    },
    {
      name: 'the adaptive kernel: every cell a copy of one',
      params: { nNeighbors: 4, kernel: 'adaptive', scaleNeighbor: 2 },
      inputs: rng => exampleLists(rng, { n: 9, d: 2, k: 3, duplicates: 8 }),
    },
    {
      name: 'the distance kernel: distances of 0 kept, short rows and cells no row lists',
      params: { nNeighbors: 7, kernel: 'distance' },
      inputs: rng => exampleLists(rng, { n: 280, d: 4, k: 6, duplicates: 9, fewer: 7, empty: 3 }),
    },
    {
      name: 'the distance kernel: one cell',
      params: { nNeighbors: 3, kernel: 'distance' },
      inputs: rng => exampleLists(rng, { n: 1, d: 2, k: 2 }),
    },
  ],
});

/**
 * The neighbours of a graph of distances for an example: `exampleLists`'
 * lists, each row in an order drawn for it (the weights of a run write a
 * row nearest first, the reader in ascending columns, a file in any), the
 * distances not squared; `spare` more elements past the graph hold values no
 * graph has, so a program that read them would show it.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{n: number, d: number, k: number, duplicates?: number, fewer?: number, empty?: number, spare?: number}} of
 * @returns {{neighborsIndptr: Int32Array, neighborsIndices: Int32Array, neighborsDistances: Float32Array}}
 */
function exampleGraph(rng, of) {
  const { n, k, spare = 0 } = of;
  const { knnIndices, knnDistances } = exampleLists(rng, of);
  const neighborsIndptr = new Int32Array(n + 1);
  const indices = [];
  const distances = [];
  for (let i = 0; i < n; i++) {
    const row = [];
    for (let column = 0; column < k && knnIndices[i * k + column] >= 0; column++) row.push(i * k + column);
    for (let at = row.length - 1; at > 0; at--) {
      const other = rng.below(at + 1);
      [row[at], row[other]] = [row[other], row[at]];
    }
    for (const entry of row) {
      indices.push(knnIndices[entry]);
      distances.push(Math.fround(Math.sqrt(knnDistances[entry])));
    }
    neighborsIndptr[i + 1] = indices.length;
  }
  for (let extra = 0; extra < spare; extra++) {
    indices.push(-7);
    distances.push(NaN);
  }
  return { neighborsIndptr, neighborsIndices: Int32Array.from(indices), neighborsDistances: Float32Array.from(distances) };
}

/** Swap entries `left` and `right` of a row's columns and strengths. */
function swapEntries(column, strength, left, right) {
  const j = column[left];
  column[left] = column[right];
  column[right] = j;
  const value = strength[left];
  strength[left] = strength[right];
  strength[right] = value;
}

/**
 * The entries `[first, first + count)` of `column`, with their strengths,
 * put in ascending column order: a heap sort, in place, so a row of any
 * length needs nothing beside it. A row that ascends already is left as
 * it is. The columns of a row are distinct.
 */
function sortByColumn(column, strength, first, count) {
  let ascends = true;
  for (let at = first + 1; ascends && at < first + count; at++) ascends = column[at - 1] < column[at];
  if (ascends) return;
  const siftDown = (root, size) => {
    for (;;) {
      let child = 2 * root + 1;
      if (child >= size) return;
      if (child + 1 < size && column[first + child + 1] > column[first + child]) child++;
      if (column[first + root] > column[first + child]) return;
      swapEntries(column, strength, first + root, first + child);
      root = child;
    }
  };
  for (let root = (count >> 1) - 1; root >= 0; root--) siftDown(root, count);
  for (let last = count - 1; last > 0; last--) {
    swapEntries(column, strength, first, first + last);
    siftDown(0, last);
  }
}

/**
 * Evaluations of a cell's entropy it is priced at before the program has
 * run: what Pancreas and Suo take at a perplexity of 30, about (developer
 * doc 40).
 */
const PERPLEXITY_STEPS_EXPECTED = 8;

export const NEIGHBOR_GRAPH_WEIGHTS = defineProgram({
  id: PROGRAM_READING.graph,
  wasm: false,

  shape(params, lengths) {
    const id = PROGRAM_READING.graph;
    const row = kernelOf('graph', params);
    const { perplexity } = params;
    if (!(Number.isFinite(perplexity) && perplexity > 0)) refuse(id, `perplexity is ${String(perplexity)}, not a number over 0.`);
    if (!(lengths.neighborsIndptr >= 1)) refuse(id, `the graph has ${formatCountOf(lengths.neighborsIndptr ?? 0, 'row pointer')}; a graph of n cells has n + 1.`);
    if (lengths.neighborsIndices !== lengths.neighborsDistances) {
      refuse(id, `the graph holds ${formatCountOf(lengths.neighborsIndices ?? 0, 'column')} and ${formatCountOf(lengths.neighborsDistances ?? 0, 'distance')}, not one of each an entry.`);
    }
    const n = lengths.neighborsIndptr - 1;
    const entries = lengths.neighborsIndices;
    // A row pointer is a 32-bit integer: it counts every entry before its row.
    if (2 * entries > 2 ** 31 - 1) refuse(id, `a graph of ${formatCountOf(entries, 'entry', 'entries')} can make more entries than a 32-bit row pointer counts.`);
    return {
      n, entries, targets: Math.ceil(n / TARGET_RANGES),
      kernel: row.code,
      zeroIsEdge: row.zeroIsEdge ? 1 : 0,
    };
  },

  buffers: S => ({
    neighborsIndptr: { type: 'i32', length: S.n + 1, role: 'input' },
    neighborsIndices: { type: 'i32', length: S.entries, role: 'input' },
    neighborsDistances: { type: 'f32', length: S.entries, role: 'input' },
    // Each entry's directed strength and column, a row's in ascending column order.
    strength: { type: 'f32', length: S.entries, role: 'state' },
    column: { type: 'i32', length: S.entries, role: 'state' },
    // The entries that list each cell: cell j's are inEntry[inStart[j] … inStart[j + 1]), ascending.
    inStart: { type: 'i32', length: S.n + 1, role: 'state' },
    inEntry: { type: 'i32', length: S.entries, role: 'state' },
    indptr: { type: 'i32', length: S.n + 1, role: 'output' },
    indices: { type: 'i32', length: 2 * S.entries, role: 'output' },
    data: { type: 'f32', length: 2 * S.entries, role: 'output' },
    cursor: { type: 'i32', length: S.targets, role: 'scratch' },
  }),

  phases: {
    // How many entries each range of rows holds: where each range's entries begin, for the calls after.
    rows: {
      units: () => ROW_RANGES,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 1,
      merged: ROW_RANGES,
      merge: countsThenSums(1),
      run(c, u) {
        const { n } = c.S;
        const { neighborsIndptr } = c.v;
        c.part[0] = neighborsIndptr[rangeFirst(n, ROW_RANGES, u + 1)] - neighborsIndptr[rangeFirst(n, ROW_RANGES, u)];
      },
    },

    // The perplexity kernel: each row put in ascending column order, then its precision (the module overview) and from
    // it each entry's conditional; a range's entries begin at the call's argument of its unit.
    perplexity: {
      units: () => ROW_RANGES,
      scratch: [],
      sends: (S, b) => b.strength + b.column,
      writes: (S, a, u, P, into) => {
        into.write('strength', a[u], a[u + 1]);
        into.write('column', a[u], a[u + 1]);
      },
      partial: 5,
      merged: ROW_RANGES + 4,
      merge: countsThenSums(5),
      run(c, u) {
        const { n } = c.S;
        const { perplexity } = c.params;
        const { neighborsIndptr, neighborsIndices, neighborsDistances, strength, column } = c.v;
        const { steps: most, tolerance } = PERPLEXITY_BISECTION;
        const target = log(perplexity);
        let entries = 0;
        let steps = 0;
        // The cells whose steps ran out under the target's entropy, and over it (the module overview).
        let fewNeighbors = 0;
        let tiedNearest = 0;
        let weighed = 0;
        for (let i = rangeFirst(n, ROW_RANGES, u), to = rangeFirst(n, ROW_RANGES, u + 1); i < to; i++) {
          const first = neighborsIndptr[i];
          const end = neighborsIndptr[i + 1];
          if (end === first) continue;
          entries += end - first;
          weighed++;
          // The row in ascending column order first, its distances held where its strengths go: what a cell's
          // conditionals are computed from, in that order, is the set of its neighbours, however a row is ordered.
          for (let e = first; e < end; e++) {
            column[e] = neighborsIndices[e];
            strength[e] = neighborsDistances[e];
          }
          sortByColumn(column, strength, first, end - first);
          // The exponent is taken past the nearest's squared distance (the module overview).
          let nearest = Infinity;
          let farthest = 0;
          for (let e = first; e < end; e++) {
            const squared = strength[e] * strength[e];
            if (squared < nearest) nearest = squared;
            if (squared > farthest) farthest = squared;
          }
          let beta = 1;
          // Neighbours all at one distance are weighed alike at any precision.
          if (farthest > nearest) {
            let low = 0;
            let high = Infinity;
            for (let step = 1; ; step++) {
              let sum = 0;
              let spread = 0;
              let square = 0;
              for (let e = first; e < end; e++) {
                const x = beta * (strength[e] * strength[e] - nearest);
                const w = exp(-x);
                sum += w;
                spread += x * w;
                square += x * x * w;
              }
              const mean = spread / sum;
              const gap = log(sum) + mean - target;
              if (Math.abs(gap) <= tolerance) {
                steps += step;
                break;
              }
              if (step === most) {
                steps += step;
                if (gap < 0) fewNeighbors++;
                else tiedNearest++;
                break;
              }
              if (gap > 0) low = beta;
              else high = beta;
              // Newton's step on the entropy, whose slope in β is −Var(x)/β (x = β(d² − d₀²) under p), where it lands
              // inside the bracket; else the bracket's own step.
              const newton = beta + (gap * beta) / (square / sum - mean * mean);
              if (newton > low && newton < high) beta = newton;
              else if (gap > 0) beta = high === Infinity ? 2 * beta : (beta + high) / 2;
              else beta = (beta + low) / 2;
            }
          }
          let sum = 0;
          for (let e = first; e < end; e++) sum += exp(-(beta * (strength[e] * strength[e] - nearest)));
          for (let e = first; e < end; e++) strength[e] = Math.fround(exp(-(beta * (strength[e] * strength[e] - nearest))) / sum);
        }
        c.part[0] = entries;
        c.part[1] = steps;
        c.part[2] = fewNeighbors;
        c.part[3] = tiedNearest;
        c.part[4] = weighed;
      },
    },

    ...unionPhases('graph'),
  },

  *plan(S) {
    const listed = boundsOf(yield ['rows'], ROW_RANGES);
    const strengths = yield [KERNEL_ROWS[S.kernel].strengths, ...listed];
    // A call's answer is the plan's until its next call: what the summary keeps of it is read now.
    const [steps, fewNeighbors, tiedNearest, weighed] = [strengths[ROW_RANGES], strengths[ROW_RANGES + 1], strengths[ROW_RANGES + 2], strengths[ROW_RANGES + 3]];
    const scanned = listed[ROW_RANGES];
    yield ['inFill', ...boundsOf(yield ['inCount', scanned], TARGET_RANGES), scanned];
    // Each cell with a neighbour holds conditionals that sum to 1: P sums to 1 over them.
    const norm = 2 * weighed;
    const union = boundsOf(yield ['degree', norm], ROW_RANGES);
    yield ['fill', ...union, norm];
    const entries = union[ROW_RANGES];
    return {
      summary: { cells: S.n, entries, listed: scanned, perplexitySteps: steps, cellsFewNeighbors: fewNeighbors, cellsTiedNearest: tiedNearest },
      lengths: { indices: entries, data: entries },
    };
  },

  // Each in the graph's entries: the perplexity's search's exponentials, the two scans of every entry a range, the two
  // walks of the union (an entry's row found among the row pointers); and the rows' pointers.
  work: S => [
    { phase: 'rows', count: S.n, calls: 1 },
    { phase: KERNEL_ROWS[S.kernel].strengths, count: S.entries * PERPLEXITY_STEPS_EXPECTED, calls: 1 },
    { phase: 'inCount', count: S.entries * TARGET_RANGES, calls: 1 },
    { phase: 'inFill', count: S.entries * TARGET_RANGES, calls: 1 },
    { phase: 'degree', count: S.entries, calls: 1 },
    { phase: 'fill', count: S.entries, calls: 1 },

  ],

  // One worker's nanoseconds for one count of each phase's work, as `NEIGHBOR_WEIGHTS`' rates say them: what Suo's 91
  // neighbours took in the page (shared on 8 workers, handed over on 2), the engine's parts a run and a call taken out
  // (developer doc 40, t-SNE). The first run's own rates take their place.
  rates: {
    shared: { rows: 2, perplexity: 34, inCount: 1.6, inFill: 1.7, degree: 100, fill: 106 },
    handed: { rows: 14, perplexity: 31, inCount: 1.4, inFill: 1.7, degree: 91, fill: 102 },
  },

  // What a run of the perplexity's bisection takes for its code to come up to speed on a fresh gang: what Pancreas's
  // runs took in the page beside their count (developer doc 40, t-SNE).
  warmup: { perplexity: 8_000_000 },

  examples: [
    {
      name: 'the perplexity kernel: rows in any order, copies of a cell, short rows, cells with no neighbour, room past the graph',
      params: { kernel: 'perplexity', perplexity: 5 },
      inputs: rng => exampleGraph(rng, { n: 330, d: 6, k: 16, duplicates: 12, fewer: 9, empty: 3, spare: 11 }),
    },
    {
      name: 'the perplexity kernel: a perplexity over what a row holds',
      params: { kernel: 'perplexity', perplexity: 9 },
      inputs: rng => exampleGraph(rng, { n: 60, d: 3, k: 8, fewer: 4 }),
    },
    {
      name: 'the perplexity kernel: fewer cells than row ranges, every cell a copy of one',
      params: { kernel: 'perplexity', perplexity: 2 },
      inputs: rng => exampleGraph(rng, { n: 9, d: 2, k: 3, duplicates: 8 }),
    },
    {
      name: 'the perplexity kernel: one cell',
      params: { kernel: 'perplexity', perplexity: 1 },
      inputs: rng => exampleGraph(rng, { n: 1, d: 2, k: 2 }),
    },
    {
      name: 'the perplexity kernel: no cell',
      params: { kernel: 'perplexity', perplexity: 30 },
      inputs: () => ({ neighborsIndptr: new Int32Array(1), neighborsIndices: new Int32Array(0), neighborsDistances: new Float32Array(0) }),
    },
  ],
});
