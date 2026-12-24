/**
 * @fileoverview Pathway and factor activity by a univariate linear model
 * (Badia-i-Mompel et al. 2022, decoupler's `mt.ulm`): for the values y of a
 * row (a cell, or a contrast's genes) and the weights w of a source (a
 * pathway's or a factor's; 0 for a gene that is not its target), the t
 * statistic of w's slope when y is regressed on it, over every gene.
 *
 * It is a function of the correlation of w and y, and so of three sums over
 * the genes: Σy, Σy² and Σw·y. A gene whose value is 0 adds nothing to any,
 * so a row is read from its stored entries alone, and a matrix read by genes
 * keeps one Σw·y a row and source. **Entries are added in ascending gene
 * order**, whichever way a matrix is read: then the sums, and the score, are
 * the same bits.
 *
 * The functions a program's unit calls (`addUlmEntry`, `ulmWeightsInto`,
 * `ulmScoresInto`) make nothing.
 *
 * @module numerics/enrichment/ulm
 */

import { tTwoSidedP } from '../special.js';

/** What decoupler adds to 1 − r and 1 + r, so that a perfect correlation has a score. */
const PERFECT = 2.2e-16;

/** The share of Σy² that is rounding: a row whose spread is under it holds one value. */
const ONE_VALUE = 1e-14;

/**
 * A network laid out for scoring: its sources of enough targets, in the
 * order given, each edge under its gene, and what the scores need of each
 * source's weights.
 *
 * @typedef {{
 *   genes: number,
 *   sources: Int32Array,
 *   targets: Int32Array,
 *   geneStart: Int32Array,
 *   edgeSource: Int32Array,
 *   edgeWeight: Float64Array,
 *   weightSum: Float64Array,
 *   weightSpread: Float64Array,
 * }} UlmNetwork
 *   `genes`: n, the genes a row has a value of, 0 included; `sources`: the
 *   sources kept, as numbered in the edges; `targets`: how many of the genes
 *   each has a weight of; the edges of gene g are `geneStart[g]` to
 *   `geneStart[g + 1]`, `edgeSource` the place of the source among those
 *   kept; `weightSum`: Σw; `weightSpread`: √Σ(w − w̄)²
 */

/**
 * @param {{
 *   gene: ArrayLike<number>,
 *   source: ArrayLike<number>,
 *   weight: ArrayLike<number>,
 *   genes: number,
 *   sourceCount: number,
 *   minTargets: number,
 * }} network - An edge a place, each pair of a source and a gene once:
 *   `gene` in [0, `genes`) (−1: not in the data, left out), `source` in
 *   [0, `sourceCount`)
 * @returns {UlmNetwork}
 */
export function ulmNetwork({ gene, source, weight, genes, sourceCount, minTargets }) {
  const count = new Int32Array(sourceCount);
  for (let edge = 0; edge < gene.length; edge++) if (gene[edge] >= 0) count[source[edge]]++;
  const place = new Int32Array(sourceCount).fill(-1);
  const kept = [];
  for (let s = 0; s < sourceCount; s++) {
    if (count[s] < Math.max(1, minTargets)) continue;
    place[s] = kept.length;
    kept.push(s);
  }

  const geneStart = new Int32Array(genes + 1);
  const isRead = edge => gene[edge] >= 0 && place[source[edge]] >= 0;
  for (let edge = 0; edge < gene.length; edge++) if (isRead(edge)) geneStart[gene[edge] + 1]++;
  for (let g = 0; g < genes; g++) geneStart[g + 1] += geneStart[g];
  const edgeSource = new Int32Array(geneStart[genes]);
  const edgeWeight = new Float64Array(geneStart[genes]);
  const fill = geneStart.slice(0, genes);
  for (let edge = 0; edge < gene.length; edge++) {
    if (!isRead(edge)) continue;
    const at = fill[gene[edge]]++;
    edgeSource[at] = place[source[edge]];
    edgeWeight[at] = weight[edge];
  }

  const laid = { geneStart, edgeSource, edgeWeight };
  const [targets, weightSum, weightSpread] = [new Int32Array(kept.length), new Float64Array(kept.length), new Float64Array(kept.length)];
  ulmWeightsInto(laid, null, genes, targets, weightSum, weightSpread);
  return { genes, sources: Int32Array.from(kept), targets, ...laid, weightSum, weightSpread };
}

/**
 * What the scores need of each source's weights over the genes a row has a
 * value of: its targets among them, Σw and √Σ(w − w̄)². A matrix read as it
 * goes by knows those genes only then, and they are fewer than the network
 * was laid out over.
 *
 * @param {{geneStart: Int32Array, edgeSource: Int32Array, edgeWeight: Float64Array}} network - Laid out (`ulmNetwork`)
 * @param {Uint8Array|null} held - By gene laid out: 1 where a row has a value of it; null: of every one
 * @param {number} genes - n, how many those are
 * @param {Int32Array} targets - Receives, by source, its targets
 * @param {Float64Array} weightSum
 * @param {Float64Array} weightSpread
 */
export function ulmWeightsInto({ geneStart, edgeSource, edgeWeight }, held, genes, targets, weightSum, weightSpread) {
  const sources = weightSum.length;
  for (let s = 0; s < sources; s++) targets[s] = weightSum[s] = weightSpread[s] = 0;
  for (let gene = 0; gene < geneStart.length - 1; gene++) {
    if (held !== null && held[gene] !== 1) continue;
    for (let edge = geneStart[gene]; edge < geneStart[gene + 1]; edge++) {
      const s = edgeSource[edge];
      targets[s]++;
      weightSum[s] += edgeWeight[edge];
      weightSpread[s] += edgeWeight[edge] * edgeWeight[edge];
    }
  }
  for (let s = 0; s < sources; s++) weightSpread[s] = spreadOf(genes, weightSum[s], weightSpread[s]);
}

/** √Σ(v − v̄)² of n values from their sum and their sum of squares; 0 where they are one value. */
function spreadOf(n, sum, squares) {
  const spread = squares - (sum * sum) / n;
  return spread > squares * ONE_VALUE ? Math.sqrt(spread) : 0;
}

/**
 * Adds one stored entry of a row to its Σw·y, a source a place.
 *
 * @param {Float64Array} products - The rows' Σw·y
 * @param {number} at - Where the row's first source lies
 * @param {number} gene
 * @param {number} value
 * @param {Int32Array} geneStart @param {Int32Array} edgeSource @param {Float64Array} edgeWeight - `UlmNetwork`'s
 */
export function addUlmEntry(products, at, gene, value, geneStart, edgeSource, edgeWeight) {
  for (let edge = geneStart[gene], end = geneStart[gene + 1]; edge < end; edge++) {
    products[at + edgeSource[edge]] += edgeWeight[edge] * value;
  }
}

/**
 * One row's scores, a source a place: NaN for every source where the row
 * holds one value at every gene (a cell with nothing expressed), and for a
 * source that weighs every gene the same.
 *
 * @param {number} genes - n
 * @param {number} sum - Σy
 * @param {number} squares - Σy²
 * @param {Float64Array} products - Σw·y (`addUlmEntry`)
 * @param {number} at - Where the row's first lies
 * @param {Float64Array} weightSum @param {Float64Array} weightSpread - `UlmNetwork`'s
 * @param {Float64Array|Float32Array} scores - Receives them
 * @param {number} scoresAt
 */
export function ulmScoresInto(genes, sum, squares, products, at, weightSum, weightSpread, scores, scoresAt) {
  const spread = spreadOf(genes, sum, squares);
  const mean = sum / genes;
  for (let s = 0; s < weightSum.length; s++) {
    const spreads = spread * weightSpread[s];
    // Rounding can take a perfect correlation past 1, where it has no root.
    const r = spreads > 0 ? Math.max(-1, Math.min(1, (products[at + s] - mean * weightSum[s]) / spreads)) : NaN;
    scores[scoresAt + s] = r * Math.sqrt((genes - 2) / ((1 - r + PERFECT) * (1 + r + PERFECT)));
  }
}

/**
 * The two-sided p-value of a score over `genes` genes: Student's t with
 * `genes − 2` degrees of freedom.
 *
 * @param {number} score
 * @param {number} genes
 * @returns {number} NaN for a NaN score
 */
export function ulmPValue(score, genes) {
  return tTwoSidedP(score, genes - 2);
}
