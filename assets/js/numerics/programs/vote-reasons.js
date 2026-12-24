/**
 * @fileoverview Why the cells of a cluster got its label over the next one:
 * the genes that add most to the difference of the two types' scores, and
 * how sure the model is of its cells.
 *
 * A type's score is a sum over genes, so the scores a cluster's cells have
 * on average (`linear-model.js` `clusterScores`, `clusterValues`) lie apart
 * by exactly `intercept difference + Σ (weight of one − weight of the
 * other) · mean z`: a number a gene, nothing estimated. A gene adds where
 * both factors have one sign, so one the cluster has less of than the
 * model's cells (a mean z below 0) speaks for a type by its absence:
 * the mean z is given beside what it adds.
 *
 * The two types are the vote's winner and runner-up (`cluster-vote.js`);
 * one that is no type of the model (a name of several types, of none), or a
 * runner-up nobody voted for, is the type of the highest mean score that is
 * not the other. The genes are those that add to the first over the second,
 * the most first, equal ones in the stream's order.
 *
 * Inputs: `clusterOf` (i32, a cell each: `0 … clusters − 1`, else none),
 * `confidence` (f32, a cell each), `winner` and `runnerUp` (i32, a cluster
 * each, −1 for none), `clusterScores` (f64, a row of `types` a cluster),
 * `clusterValues` (f64, a row of the genes a cluster) and `weights` (f64, a
 * row of `types` a gene). Params: `types`, `clusters`, `most` (the genes a
 * cluster). Outputs, a cluster each: `cells` (i32), `confidenceMedian`
 * (f64, numpy's median; NaN for no cell), `over` and `under` (i32: the two
 * types, −1 for no cell), `genes` (i32, `most` a cluster: places among the
 * stream's genes, −1 past the last), `adds` (f64, what each adds) and
 * `level` (f64, the gene's mean z in the cluster).
 *
 * @module numerics/programs/vote-reasons
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { medianInPlace } from '../order-stats.js';
import { defineProgram } from '../program.js';

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'vote-reasons': ${words}`);
}

/** The type of the highest score at `scores[at]` that is not `besides`, the first of equal ones. */
function highest(scores, at, types, besides) {
  let best = besides === 0 ? 1 : 0;
  for (let t = best + 1; t < types; t++) if (t !== besides && scores[at + t] > scores[at + best]) best = t;
  return best;
}

export const VOTE_REASONS = defineProgram({
  id: 'vote-reasons',
  wasm: false,

  shape({ types, clusters, most }, lengths) {
    if (!Number.isSafeInteger(types) || types < 2) refuse('vote-reasons-types', `types is how many types the model tells apart, 2 or more, not ${String(types)}.`);
    if (!Number.isSafeInteger(clusters) || clusters < 0) refuse('vote-reasons-clusters', `clusters is how many clusters there are, 0 or more, not ${String(clusters)}.`);
    if (!Number.isSafeInteger(most) || most < 1) refuse('vote-reasons-most', `most is how many genes a cluster names, 1 or more, not ${String(most)}.`);
    if (lengths.weights % types !== 0) refuse('vote-reasons-weights-length', `weights holds ${formatCountOf(lengths.weights, 'value')}, no whole number of genes of ${types}.`);
    const G = lengths.weights / types;
    const n = lengths.clusterOf;
    for (const [name, length] of [['confidence', n], ['winner', clusters], ['runnerUp', clusters], ['clusterScores', clusters * types], ['clusterValues', clusters * G]]) {
      if (lengths[name] !== length) refuse('vote-reasons-lengths', `${name} holds ${formatCountOf(lengths[name], 'value')}, not ${length}.`);
    }
    return { n, G, types, clusters, most };
  },

  buffers: S => ({
    clusterOf: { type: 'i32', length: S.n, role: 'input' },
    confidence: { type: 'f32', length: S.n, role: 'input' },
    winner: { type: 'i32', length: S.clusters, role: 'input' },
    runnerUp: { type: 'i32', length: S.clusters, role: 'input' },
    clusterScores: { type: 'f64', length: S.clusters * S.types, role: 'input' },
    clusterValues: { type: 'f64', length: S.clusters * S.G, role: 'input' },
    weights: { type: 'f64', length: S.G * S.types, role: 'input' },
    // Each cluster's cells from its start, and the confidences of the one in hand.
    start: { type: 'i32', length: S.clusters + 1, role: 'state' },
    member: { type: 'i32', length: S.n, role: 'state' },
    own: { type: 'f64', length: S.n, role: 'scratch' },
    cells: { type: 'i32', length: S.clusters, role: 'output' },
    confidenceMedian: { type: 'f64', length: S.clusters, role: 'output' },
    over: { type: 'i32', length: S.clusters, role: 'output' },
    under: { type: 'i32', length: S.clusters, role: 'output' },
    genes: { type: 'i32', length: S.clusters * S.most, role: 'output' },
    adds: { type: 'f64', length: S.clusters * S.most, role: 'output' },
    level: { type: 'f64', length: S.clusters * S.most, role: 'output' },
  }),

  phases: {
    members: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.start + b.member,
      writes: (S, a, u, P, into) => {
        into.write('start', 0, S.clusters + 1);
        into.write('member', 0, S.n);
      },
      run(c) {
        const { S, v } = c;
        const { clusterOf, start, member } = v;
        const held = cell => clusterOf[cell] >= 0 && clusterOf[cell] < S.clusters;
        for (let cell = 0; cell < S.n; cell++) if (held(cell)) start[clusterOf[cell] + 1]++;
        for (let cluster = 0; cluster < S.clusters; cluster++) start[cluster + 1] += start[cluster];
        // Each cluster's start is its cursor while its cells are laid, then stands at the next one's: moved back.
        for (let cell = 0; cell < S.n; cell++) if (held(cell)) member[start[clusterOf[cell]]++] = cell;
        for (let cluster = S.clusters; cluster > 0; cluster--) start[cluster] = start[cluster - 1];
        start[0] = 0;
      },
    },
    // Unit u: its cluster.
    reasons: {
      units: S => S.clusters,
      scratch: ['own'],
      sends: (S, b) => b.cells + b.confidenceMedian + b.over + b.under + b.genes + b.adds + b.level,
      writes: (S, a, u, P, into) => {
        into.write('cells', u, u + 1);
        into.write('confidenceMedian', u, u + 1);
        into.write('over', u, u + 1);
        into.write('under', u, u + 1);
        into.write('genes', u * S.most, (u + 1) * S.most);
        into.write('adds', u * S.most, (u + 1) * S.most);
        into.write('level', u * S.most, (u + 1) * S.most);
      },
      run(c, u) {
        const { S, v } = c;
        const { types, most } = S;
        const { confidence, winner, runnerUp, clusterScores, clusterValues, weights, start, member, own, genes, adds, level } = v;
        const count = start[u + 1] - start[u];
        for (let k = 0; k < count; k++) own[k] = confidence[member[start[u] + k]];
        v.cells[u] = count;
        v.confidenceMedian[u] = medianInPlace(own, count);
        const first = u * most;
        for (let k = 0; k < most; k++) genes[first + k] = -1;
        v.over[u] = -1;
        v.under[u] = -1;
        if (count === 0) return;
        const isType = label => label >= 0 && label < types;
        const over = isType(winner[u]) ? winner[u] : highest(clusterScores, u * types, types, -1);
        const under = isType(runnerUp[u]) && runnerUp[u] !== over ? runnerUp[u] : highest(clusterScores, u * types, types, over);
        v.over[u] = over;
        v.under[u] = under;
        let held = 0;
        for (let gene = 0; gene < S.G; gene++) {
          const add = (weights[gene * types + over] - weights[gene * types + under]) * clusterValues[u * S.G + gene];
          if (!(add > 0) || (held === most && !(add > adds[first + most - 1]))) continue;
          let at = held < most ? held++ : most - 1;
          for (; at > 0 && add > adds[first + at - 1]; at--) {
            genes[first + at] = genes[first + at - 1];
            adds[first + at] = adds[first + at - 1];
          }
          genes[first + at] = gene;
          adds[first + at] = add;
        }
        for (let k = 0; k < held; k++) level[first + k] = clusterValues[u * S.G + genes[first + k]];
      },
    },
  },

  *plan(S) {
    if (S.clusters > 0) {
      yield ['members'];
      yield ['reasons'];
    }
    return { summary: { cells: S.n, clusters: S.clusters } };
  },

  work: S => [
    { phase: 'members', count: S.n + S.clusters, calls: S.clusters > 0 ? 1 : 0 },
    { phase: 'reasons', count: S.n + S.clusters * (S.types + S.G), calls: S.clusters > 0 ? 1 : 0 },
  ],
  rates: {
    shared: { members: 10, reasons: 100 },
    handed: { members: 18, reasons: 120 },
  },

  examples: [
    {
      name: 'clusters of cells and one of none, labels that are no type, a runner-up nobody voted for, more genes than add',
      params: { types: 5, clusters: 9, most: 4 },
      inputs: rng => exampleVote(rng, { n: 400, types: 5, clusters: 9, G: 30 }),
    },
    {
      name: 'two types, fewer genes than are named',
      params: { types: 2, clusters: 3, most: 10 },
      inputs: rng => exampleVote(rng, { n: 60, types: 2, clusters: 3, G: 6 }),
    },
    {
      name: 'no cluster',
      params: { types: 2, clusters: 0, most: 1 },
      inputs: rng => exampleVote(rng, { n: 5, types: 2, clusters: 0, G: 2 }),
    },
  ],
});

/** Example inputs: cells of random clusters (the last of none) and confidences, and what a model says of them. */
function exampleVote(rng, { n, types, clusters, G }) {
  const drawn = length => Float64Array.from({ length }, () => rng.unit() * 2 - 1);
  return {
    clusterOf: Int32Array.from({ length: n }, () => (clusters < 2 ? -1 : rng.below(clusters) - 1)),
    confidence: Float32Array.from({ length: n }, () => rng.unit()),
    winner: Int32Array.from({ length: clusters }, (_, cluster) => (cluster === clusters - 1 ? -1 : rng.below(types + 2))),
    runnerUp: Int32Array.from({ length: clusters }, () => rng.below(types + 2) - 1),
    clusterScores: drawn(clusters * types),
    clusterValues: drawn(clusters * G),
    weights: drawn(G * types),
  };
}
