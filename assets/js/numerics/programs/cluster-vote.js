/**
 * @fileoverview One label for every cell of a cluster: the one most of its
 * cells were given, as CellTypist's majority voting takes it
 * (`Classifier.majority_vote`; MIT; no code of it is used).
 *
 * A cluster's winner is the label of the most of its cells, equal counts
 * going to the first by `placeOf` (CellTypist's: in alphabetical order); its
 * runner-up the next by the same rule. Where the winner has less than
 * `leastShare` of the cells that voted, the cluster is of no one label, and
 * its cells take the code past the labels, `labels`.
 *
 * Inputs: `label` (i32, a cell each: `0 … labels − 1`, else no vote),
 * `clusterOf` (i32, a cell each: `0 … clusters − 1`, else no cluster) and
 * `placeOf` (i32, a label each: its place in the order of the names).
 * Params: `labels`, `clusters`, `leastShare`. Outputs: `code` (i32, a cell
 * each: its cluster's label, `labels` for a cluster of no one label, −1 for
 * a cell of no cluster or of one where no cell voted), and a cluster each,
 * i32: `winner`, `winnerVotes`, `runnerUp` (−1 for none), `runnerUpVotes`
 * and `votes`. Summary: `cells`, `voted` (clusters with a winner), `mixed`
 * (of no one label), `tied` (whose winner's count another label has).
 *
 * @module numerics/programs/cluster-vote
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'cluster-vote': ${words}`);
}

export const CLUSTER_VOTE = defineProgram({
  id: 'cluster-vote',
  wasm: false,

  shape({ labels, clusters, leastShare }, lengths) {
    if (!Number.isSafeInteger(labels) || labels < 1) refuse('cluster-vote-labels', `labels is how many labels a cell may have, 1 or more, not ${String(labels)}.`);
    if (!Number.isSafeInteger(clusters) || clusters < 0) refuse('cluster-vote-clusters', `clusters is how many clusters there are, 0 or more, not ${String(clusters)}.`);
    if (!(leastShare >= 0 && leastShare <= 1)) refuse('cluster-vote-least-share', `leastShare is a share from 0 to 1, not ${String(leastShare)}.`);
    if (lengths.clusterOf !== lengths.label) refuse('cluster-vote-cells', `label and clusterOf hold a value a cell, not ${lengths.label} and ${lengths.clusterOf}.`);
    if (lengths.placeOf !== labels) refuse('cluster-vote-place-of-length', `placeOf holds ${formatCountOf(lengths.placeOf, 'value')}: one a label (${labels}).`);
    return { n: lengths.label, labels, clusters };
  },

  buffers: S => ({
    label: { type: 'i32', length: S.n, role: 'input' },
    clusterOf: { type: 'i32', length: S.n, role: 'input' },
    placeOf: { type: 'i32', length: S.labels, role: 'input' },
    // Each cluster's voting cells from its start, and how many of the cluster in hand have each label.
    start: { type: 'i32', length: S.clusters + 1, role: 'scratch' },
    voter: { type: 'i32', length: S.n, role: 'scratch' },
    count: { type: 'i32', length: S.labels, role: 'scratch' },
    code: { type: 'i32', length: S.n, role: 'output' },
    winner: { type: 'i32', length: S.clusters, role: 'output' },
    winnerVotes: { type: 'i32', length: S.clusters, role: 'output' },
    runnerUp: { type: 'i32', length: S.clusters, role: 'output' },
    runnerUpVotes: { type: 'i32', length: S.clusters, role: 'output' },
    votes: { type: 'i32', length: S.clusters, role: 'output' },
  }),

  phases: {
    // One unit: a few walks of the cells, milliseconds of a million of them. Answers the summary's counts.
    vote: {
      units: () => 1,
      scratch: ['start', 'voter', 'count'],
      partial: 3,
      sends: (S, b) => b.code + 5 * b.votes,
      writes: (S, a, u, P, into) => {
        into.write('code', 0, S.n);
        into.write('winner', 0, S.clusters);
        into.write('winnerVotes', 0, S.clusters);
        into.write('runnerUp', 0, S.clusters);
        into.write('runnerUpVotes', 0, S.clusters);
        into.write('votes', 0, S.clusters);
      },
      run(c) {
        const { S, v, params } = c;
        const { labels, clusters } = S;
        const { label, clusterOf, placeOf, start, voter, count, code, winner, winnerVotes, runnerUp, runnerUpVotes, votes } = v;
        /** The cluster cell `cell` votes in, or −1 where it has no vote. */
        const votesIn = cell => (clusterOf[cell] >= 0 && clusterOf[cell] < clusters && label[cell] >= 0 && label[cell] < labels ? clusterOf[cell] : -1);
        start.fill(0, 0, clusters + 1);
        count.fill(0, 0, labels);
        for (let cell = 0; cell < S.n; cell++) if (votesIn(cell) >= 0) start[votesIn(cell) + 1]++;
        for (let cluster = 0; cluster < clusters; cluster++) start[cluster + 1] += start[cluster];
        // Each cluster's start is its cursor while its cells are laid, then stands at the next one's: moved back.
        for (let cell = 0; cell < S.n; cell++) if (votesIn(cell) >= 0) voter[start[votesIn(cell)]++] = cell;
        for (let cluster = clusters; cluster > 0; cluster--) start[cluster] = start[cluster - 1];
        start[0] = 0;
        for (let cluster = 0; cluster < clusters; cluster++) {
          for (let at = start[cluster]; at < start[cluster + 1]; at++) count[label[voter[at]]]++;
          let first = -1;
          let firstVotes = 0;
          let second = -1;
          let secondVotes = 0;
          // Each label of the cluster at its first cell, which clears its count for the next cluster.
          for (let at = start[cluster]; at < start[cluster + 1]; at++) {
            const l = label[voter[at]];
            const cast = count[l];
            if (cast === 0) continue;
            count[l] = 0;
            if (first < 0 || cast > firstVotes || (cast === firstVotes && placeOf[l] < placeOf[first])) {
              second = first;
              secondVotes = firstVotes;
              first = l;
              firstVotes = cast;
            } else if (second < 0 || cast > secondVotes || (cast === secondVotes && placeOf[l] < placeOf[second])) {
              second = l;
              secondVotes = cast;
            }
          }
          winner[cluster] = first;
          winnerVotes[cluster] = firstVotes;
          runnerUp[cluster] = second;
          runnerUpVotes[cluster] = secondVotes;
          votes[cluster] = start[cluster + 1] - start[cluster];
          if (first < 0) continue;
          c.part[0]++;
          if (firstVotes / votes[cluster] < params.leastShare) c.part[1]++;
          if (second >= 0 && secondVotes === firstVotes) c.part[2]++;
        }
        for (let cell = 0; cell < S.n; cell++) {
          const cluster = clusterOf[cell];
          if (!(cluster >= 0 && cluster < clusters) || winner[cluster] < 0) code[cell] = -1;
          else code[cell] = winnerVotes[cluster] / votes[cluster] < params.leastShare ? labels : winner[cluster];
        }
      },
    },
  },

  *plan(S) {
    const [voted, mixed, tied] = yield ['vote'];
    if (voted === 0) throw new KernelRefusal('vote-no-cluster', { cells: S.n });
    return { summary: { cells: S.n, voted, mixed, tied } };
  },

  work: S => [{ phase: 'vote', count: 5 * S.n + S.clusters + S.labels, calls: 1 }],
  rates: {
    shared: { vote: 8.5 },
    handed: { vote: 20 },
  },

  examples: [
    {
      name: 'cells of no label and of no cluster, a cluster of none, ties, clusters of no one label',
      params: { labels: 5, clusters: 40, leastShare: 0.4 },
      inputs: rng => ({
        label: Int32Array.from({ length: 700 }, () => rng.below(6) - 1),
        clusterOf: Int32Array.from({ length: 700 }, () => rng.below(40) - 1),
        placeOf: Int32Array.of(3, 1, 4, 0, 2),
      }),
    },
  ],
});
