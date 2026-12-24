/**
 * @fileoverview A labeling of reference cells carried to query cells by
 * their reference neighbours' vote, with the winner's share of the vote as
 * the query cell's confidence: scanpy's `tl.ingest` labels a query cell so
 * (`Ingest.map_labels(…, 'knn')`, the mode of its neighbours' labels;
 * BSD-3-Clause; no code of it is used), and the share is what a person reads
 * beside the label.
 *
 * A query cell's row of the lists holds its `k` nearest reference cells
 * (`knnIndices`: reference positions, `−1` past the end of a row that holds
 * fewer), and the labeling a code a reference cell (`codes`: `0 … classes −
 * 1`, `−1` for none). A neighbour of no category does not vote. The vote is
 * weighed by one of `VOTE_WEIGHINGS`:
 *
 * - **`uniform`** (scanpy's): each neighbour of a category one vote. The
 *   winner is the category of the most votes, equal counts going to the
 *   smaller code: pandas' `mode` of a categorical answers its most frequent
 *   categories in their order, and scanpy takes the first. The confidence
 *   is the winner's votes over the votes cast, rounded once to float32.
 * - **`membership`**: each neighbour of a category its weight (`weights`,
 *   aligned with the lists: `query-weights.js`), summed in float64 in the
 *   row's order. The winner is the category of the largest sum, equal sums
 *   going to the smaller code; the confidence its sum over the sum of every
 *   voting neighbour's weight, rounded once to float32.
 *
 * A query cell none of whose neighbours votes (none of a category, a row
 * that holds none, or under `membership` a vote of no weight) has no
 * category (code −1) and no confidence (NaN): scanpy's `mode` of no label
 * has no first value.
 *
 * Inputs: `knnIndices` (i32, a row of `k` a query cell), `codes` (i32, a
 * reference cell each) and, under `membership` only, `weights` (f32, a row
 * of `k` a query cell). Params: `k`, `classes` (the labeling's categories)
 * and `weigh`. Outputs: `code` (i32) and `confidence` (f32), a query cell
 * each. Summary: `cells` (query cells), `voted` (with a category),
 * `unvoted` and `tied` (cells whose winner's count or sum another category
 * equals).
 *
 * @module numerics/programs/label-vote
 */

import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';
import { rowUnitOf, unitRowEnd, unitRowFirst } from './neighbor-exact.js';
import { exampleQueryLists } from './query-weights.js';

/** How a neighbour's vote is weighed (the module overview); a run's `weigh`. */
export const VOTE_WEIGHINGS = Object.freeze(['uniform', 'membership']);

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'label-vote': ${words}`), { code });
}

export const LABEL_VOTE = defineProgram({
  id: 'label-vote',
  wasm: false,

  shape(params, lengths) {
    const { k, classes, weigh } = params;
    if (!Number.isSafeInteger(k) || k < 1) refuse('label-vote-k', `k is ${String(k)}, not a whole number of 1 or more (the reference cells a query cell's row holds).`);
    if (!Number.isSafeInteger(classes) || classes < 0) refuse('label-vote-classes', `classes is how many categories the labeling has, a whole number of 0 or more, not ${String(classes)}.`);
    if (!VOTE_WEIGHINGS.includes(weigh)) refuse('label-vote-weigh', `weigh is ${String(weigh)}, not one of ${VOTE_WEIGHINGS.join(', ')}.`);
    if (lengths.knnIndices % k !== 0) refuse('label-vote-lists-length', `the lists hold ${formatCountOf(lengths.knnIndices ?? 0, 'index', 'indices')}, which are not rows of ${k}.`);
    const n = lengths.knnIndices / k;
    const weighed = weigh === 'membership' ? 1 : 0;
    const weights = lengths.weights ?? 0;
    if (weights !== weighed * n * k) {
      refuse('label-vote-weighed', weighed
        ? `a vote weighed by membership reads a weight an entry: the weights hold ${formatCountOf(weights, 'value')}, not the lists' ${formatCountOf(n * k, 'entry', 'entries')}.`
        : `a uniform vote reads no weight, and is handed ${formatCountOf(weights, 'value')}.`);
    }
    return { n, k, classes, weighed, references: lengths.codes ?? 0, rowUnit: rowUnitOf(n), rowUnits: Math.ceil(n / rowUnitOf(n)) };
  },

  buffers: S => ({
    knnIndices: { type: 'i32', length: S.n * S.k, role: 'input', row: S.k },
    weights: { type: 'f32', length: S.weighed * S.n * S.k, role: 'input', row: S.k },
    codes: { type: 'i32', length: S.references, role: 'input' },
    code: { type: 'i32', length: S.n, role: 'output' },
    confidence: { type: 'f32', length: S.n, role: 'output' },
    // A row's votes by category (counts, and under `membership` their weight), and the categories it touched.
    votes: { type: 'i32', length: S.classes, role: 'scratch' },
    mass: { type: 'f64', length: S.weighed * S.classes, role: 'scratch' },
    touched: { type: 'i32', length: S.k, role: 'scratch' },
  }),

  phases: {
    // A range of query rows: each row's vote. Answers the rows with no vote and those whose winner tied, then the
    // entries that name no reference cell and the reference cells whose code names no category.
    vote: {
      units: S => S.rowUnits,
      scratch: ['votes', 'mass', 'touched'],
      sends: (S, b) => b.code + b.confidence,
      writes: (S, a, u, P, into) => {
        into.write('code', unitRowFirst(S, u), unitRowEnd(S, u));
        into.write('confidence', unitRowFirst(S, u), unitRowEnd(S, u));
      },
      partial: 4,
      run(c, u) {
        const { k, classes, weighed, references } = c.S;
        const { knnIndices, weights, codes, code, confidence, votes, mass, touched } = c.v;
        votes.fill(0, 0, classes);
        if (weighed) mass.fill(0, 0, classes);
        let unvoted = 0;
        let tied = 0;
        let outside = 0;
        let outsideCode = 0;
        for (let i = unitRowFirst(c.S, u), end = unitRowEnd(c.S, u); i < end; i++) {
          const row = i * k;
          let held = 0;
          let cast = 0;
          let total = 0;
          for (let e = row; e < row + k; e++) {
            const j = knnIndices[e];
            if (j < 0) break;
            if (j >= references) {
              outside++;
              continue;
            }
            const category = codes[j];
            if (category < 0) continue;
            if (category >= classes) {
              outsideCode++;
              continue;
            }
            if (votes[category] === 0) touched[held++] = category;
            votes[category]++;
            cast++;
            if (weighed) {
              mass[category] += weights[e];
              total += weights[e];
            }
          }
          // The winner among the categories voted for: the most votes (or weight), equal ones to the smaller code.
          let best = -1;
          let bestValue = 0;
          let even = false;
          for (let t = 0; t < held; t++) {
            const category = touched[t];
            const value = weighed ? mass[category] : votes[category];
            if (best < 0 || value > bestValue) {
              best = category;
              bestValue = value;
              even = false;
            } else if (value === bestValue) {
              even = true;
              if (category < best) best = category;
            }
          }
          for (let t = 0; t < held; t++) {
            votes[touched[t]] = 0;
            if (weighed) mass[touched[t]] = 0;
          }
          const share = weighed ? (total > 0 ? bestValue / total : NaN) : cast > 0 ? bestValue / cast : NaN;
          if (share !== share) {
            code[i] = -1;
            confidence[i] = NaN;
            unvoted++;
            continue;
          }
          code[i] = best;
          confidence[i] = Math.fround(share);
          if (even) tied++;
        }
        c.part[0] = unvoted;
        c.part[1] = tied;
        c.part[2] = outside;
        c.part[3] = outsideCode;
      },
    },
  },

  *plan(S) {
    if (S.n === 0) return { summary: { cells: 0, voted: 0, unvoted: 0, tied: 0 } };
    const [unvoted, tied, outside, outsideCode] = yield ['vote'];
    if (outside > 0) refuse('label-vote-index-outside', `${formatCountOf(outside, 'entry', 'entries')} of the lists name a cell past the labeling's ${formatCountOf(S.references, 'reference cell')}.`);
    if (outsideCode > 0) refuse('label-vote-code-outside', `${formatCountOf(outsideCode, 'vote')} came from a reference cell whose code is past the labeling's ${formatCountOf(S.classes, 'category', 'categories')}.`);
    return { summary: { cells: S.n, voted: S.n - unvoted, unvoted, tied } };
  },

  work: S => [{ phase: 'vote', count: S.n * S.k, calls: S.n === 0 ? 0 : 1 }],

  // One worker's nanoseconds for one list entry of the vote, as one of a gang of every worker the pool runs takes it
  // (the gang's time a count, times its workers), for a price before this machine has run the program: its own run at
  // Suo's size (developer doc 40, reference mapping). The first run's own rates take their place.
  rates: {
    shared: { vote: 16 },
    handed: { vote: 21 },
  },

  examples: [
    {
      name: 'a uniform vote: reference cells of no category, a category no cell holds, ties, rows cut short and rows with none',
      params: { k: 6, classes: 5, weigh: 'uniform' },
      inputs: rng => exampleVote(rng, { references: 500, queries: 700, d: 5, k: 6, classes: 5, weighed: false }),
    },
    {
      name: 'a vote weighed by membership, a row of weight 0',
      params: { k: 9, classes: 4, weigh: 'membership' },
      inputs: rng => exampleVote(rng, { references: 300, queries: 260, d: 4, k: 9, classes: 4, weighed: true }),
    },
    {
      name: 'one category, fewer query cells than a unit, every reference cell of none but one',
      params: { k: 4, classes: 1, weigh: 'uniform' },
      inputs: rng => {
        const made = exampleVote(rng, { references: 40, queries: 23, d: 2, k: 4, classes: 1, weighed: false });
        made.codes.fill(-1);
        made.codes[7] = 0;
        return made;
      },
    },
    {
      name: 'no query cell',
      params: { k: 15, classes: 3, weigh: 'membership' },
      inputs: () => ({ knnIndices: new Int32Array(0), weights: new Float32Array(0), codes: Int32Array.of(0, 1, 2, -1) }),
    },
  ],
});

/**
 * An example's inputs: `exampleQueryLists`' lists of `queries` cells on
 * `references` reference cells, and a labeling of the reference that
 * mostly follows its order in stretches (every 13th cell of none, the last
 * category held by no cell where there are several); under `weighed`,
 * weights of (0, 1] a neighbour, falling with its rank, and one row of
 * weight 0, else no weight.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{references: number, queries: number, d: number, k: number, classes: number, weighed: boolean}} of
 */
function exampleVote(rng, { references, queries, d, k, classes, weighed }) {
  const lists = exampleQueryLists(rng, { references, queries, d, k, copies: 3, fewer: 5, empty: 2 });
  const used = Math.max(1, classes - 1);
  const codes = Int32Array.from({ length: references }, (_, j) => (j % 13 === 0 ? -1 : rng.below(4) === 0 ? rng.below(used) : Math.floor((j * used) / references)));
  if (!weighed) return { knnIndices: lists.knnIndices, weights: new Float32Array(0), codes };
  const weights = Float32Array.from({ length: queries * k }, (_, e) => (lists.knnIndices[e] < 0 ? 0 : Math.fround((1 - (e % k) / (k + 1)) * (0.5 + rng.unit() / 2))));
  weights.fill(0, 0, k);
  return { knnIndices: lists.knnIndices, weights, codes };
}
