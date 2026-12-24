/**
 * @fileoverview What an analysis worker computes of an enrichment: one group
 * of a result at a time, its genes' values against every set of a library or
 * every source of a network (`numerics/enrichment/`).
 *
 * Genes are places in the result's gene list, sets are held end to end
 * (`setStart`, `setGene`; a gene of a set once). A gene the group did not
 * test, or that is left out, has no value (NaN) and is in no ranking and no
 * background. Which sets are tested depends on that, so each group's answer
 * names them (`set`).
 *
 * The first draws are a task a group, the second stage a task a set size of a
 * group; each is a function of what it is handed alone, so the numbers are the
 * same however many workers there are and whichever ends first.
 *
 * @module analysis/operations/gene-set-tests
 */

import { enrichmentScore, leadingEdge } from '../../../numerics/enrichment/enrichment-score.js';
import { firstStage } from '../../../numerics/enrichment/first-stage.js';
import { multilevelP } from '../../../numerics/enrichment/multilevel.js';
import { overRepresentationP } from '../../../numerics/enrichment/over-representation.js';
import { placesOfSet, rankGenes } from '../../../numerics/enrichment/ranking.js';
import { addUlmEntry, ulmNetwork, ulmPValue, ulmScoresInto } from '../../../numerics/enrichment/ulm.js';

/** The least p-value the second stage states: under it a p is that, with no error. fgsea's own floor (`eps`). */
const LEAST_P = 1e-50;

/**
 * The genes of a group that have a value, in the result's order: `genes` their
 * places in the result's list, `values` what each has, `placeOf` a gene's
 * place among them (−1: none).
 *
 * @param {Float32Array|Float64Array} values - One a gene of the result, NaN where it has none
 */
export function genesWithValue(values) {
  const placeOf = new Int32Array(values.length).fill(-1);
  const genes = new Int32Array(values.length);
  let count = 0;
  for (let gene = 0; gene < values.length; gene++) {
    if (!Number.isFinite(values[gene])) continue;
    placeOf[gene] = count;
    genes[count++] = gene;
  }
  const held = genes.slice(0, count);
  return { genes: held, values: Float64Array.from(held, gene => values[gene]), placeOf };
}

/**
 * The sets of `minSize` to `maxSize` genes among those a group has, and fewer
 * than all of them (a set of every gene has nothing to be compared with), each
 * as places (`placeOf`); `largest` is the most genes a set has here, whatever
 * was asked for.
 */
function setsOfSize({ setStart, setGene, minSize, maxSize }, placeOf, count) {
  const set = [];
  const places = [];
  let largest = 0;
  for (let s = 0; s + 1 < setStart.length; s++) {
    const held = setGene.subarray(setStart[s], setStart[s + 1]).filter(gene => placeOf[gene] >= 0);
    largest = Math.max(largest, held.length);
    if (held.length < minSize || held.length > maxSize || held.length >= count) continue;
    set.push(s);
    places.push(held.map(gene => placeOf[gene]));
  }
  return { set: Int32Array.from(set), places, largest };
}

/**
 * One group's ranking and its first draws, as fgsea's table has them before
 * its second stage.
 *
 * @param {{values: Float32Array|Float64Array, setStart: Int32Array, setGene: Int32Array, minSize: number, maxSize: number,
 *   weight: number, draws: number, sampleSize: number, seed: number}} payload
 * @returns {{genes: number, tied: number, largest: number, weights: Int32Array, set: Int32Array, size: Int32Array,
 *   es: Float64Array, nes: Float64Array, p: Float64Array, log2err: Float64Array, edge: Int32Array,
 *   sideShare: Float64Array, refine: Uint8Array}} `edge`: how many genes the leading edge has
 */
export function rankedFirstDraws(payload) {
  const { weight, draws, sampleSize, seed } = payload;
  const { values, placeOf } = genesWithValue(payload.values);
  const ranked = rankGenes(values, weight);
  const { set, places, largest } = setsOfSize(payload, placeOf, values.length);
  const inRanking = places.map(genes => placesOfSet(genes, ranked.placeOf));
  const size = Int32Array.from(inRanking, genes => genes.length);
  const es = Float64Array.from(inRanking, genes => enrichmentScore(genes, genes.length, ranked.weights));
  const edge = Int32Array.from(inRanking, genes => leadingEdge(genes, ranked.weights).length);
  const found = { genes: values.length, tied: ranked.tied, largest, weights: ranked.weights, set, size, es, edge };
  if (set.length === 0) {
    return { ...found, nes: new Float64Array(0), p: new Float64Array(0), log2err: new Float64Array(0), sideShare: new Float64Array(0), refine: new Uint8Array(0) };
  }
  const { nes, p, log2err, sideShare, refine } = firstStage({ weights: ranked.weights, sizes: size, scores: es, draws, sampleSize, seed });
  return { ...found, nes, p, log2err, sideShare, refine };
}

/**
 * The second stage of the sets of one size in one group: their p-values and
 * the error of each.
 *
 * @param {{weights: Int32Array, size: number, scores: Float64Array, sideShares: Float64Array, sampleSize: number, seed: number}} payload
 * @returns {{p: Float64Array, log2err: Float64Array}}
 */
export function rankedSecondDraws({ weights, size, scores, sideShares, sampleSize, seed }) {
  return multilevelP({ weights, size, scores, sideShares, sampleSize, seed, eps: LEAST_P });
}

/**
 * One group's gene list against the background, set by set.
 *
 * @param {{state: Uint8Array, setStart: Int32Array, setGene: Int32Array, minSize: number, maxSize: number}} payload -
 *   `state`: a gene a place, 0 outside the background, 1 in it, 2 in the list
 * @returns {{genes: number, list: number, largest: number, set: Int32Array, size: Int32Array, overlap: Int32Array, fold: Float64Array, p: Float64Array}}
 *   `fold`: the share of the list in the set over the share of the background in it, NaN for an empty list
 */
export function listOverRepresentation(payload) {
  const { state } = payload;
  const placeOf = new Int32Array(state.length).fill(-1);
  const isListed = [];
  let list = 0;
  for (let gene = 0; gene < state.length; gene++) {
    if (state[gene] === 0) continue;
    placeOf[gene] = isListed.length;
    isListed.push(state[gene] === 2);
    if (state[gene] === 2) list++;
  }
  const genes = isListed.length;
  const { set, places, largest } = setsOfSize(payload, placeOf, genes);
  const size = Int32Array.from(places, held => held.length);
  const overlap = Int32Array.from(places, held => held.reduce((count, place) => count + (isListed[place] ? 1 : 0), 0));
  return {
    genes, list, largest, set, size, overlap,
    fold: Float64Array.from(overlap, (count, i) => (count / list) / (size[i] / genes)),
    p: Float64Array.from(overlap, (count, i) => (list === 0 ? NaN : overRepresentationP(count, size[i], list, genes))),
  };
}

/**
 * One group's activity of every source of a network.
 *
 * @param {{values: Float32Array|Float64Array, gene: Int32Array, source: Int32Array, weight: Float64Array, sourceCount: number, minTargets: number}} payload -
 *   An edge a place, each pair of a source and a gene once; `gene` a place in the result's list
 * @returns {{genes: number, largest: number, set: Int32Array, size: Int32Array, score: Float64Array, p: Float64Array}}
 *   `set`: the sources scored; `size`: how many of the genes each has a weight of
 */
export function networkActivity(payload) {
  const { source, weight, sourceCount, minTargets } = payload;
  const { values, placeOf } = genesWithValue(payload.values);
  const gene = payload.gene.map(at => placeOf[at]);
  const targets = new Int32Array(sourceCount);
  gene.forEach((at, edge) => { if (at >= 0) targets[source[edge]]++; });
  const largest = targets.reduce((most, count) => Math.max(most, count), 0);
  const network = ulmNetwork({ gene, source, weight, genes: values.length, sourceCount, minTargets });
  const products = new Float64Array(network.sources.length);
  const score = new Float64Array(network.sources.length);
  let sum = 0;
  let squares = 0;
  for (let at = 0; at < values.length; at++) {
    sum += values[at];
    squares += values[at] * values[at];
    addUlmEntry(products, 0, at, values[at], network.geneStart, network.edgeSource, network.edgeWeight);
  }
  ulmScoresInto(values.length, sum, squares, products, 0, network.weightSum, network.weightSpread, score, 0);
  return { genes: values.length, largest, set: network.sources, size: network.targets, score, p: score.map(value => ulmPValue(value, values.length)) };
}
