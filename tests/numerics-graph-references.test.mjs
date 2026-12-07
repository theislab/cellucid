/**
 * The graph kernels against their references' own arithmetic;
 * `numerics-graph.test.mjs` holds the same kernels by hand.
 *
 * - t-SNE's perplexity kernel: openTSNE's P from the same distances, on
 *   Pancreas and on the planted sets of the embedding references (a pair
 *   at distance 0, a group smaller than the neighbours, fewer cells than
 *   them, a perplexity lowered on 25 cells).
 * - The LISI: scib's `compute_simpson` on the same neighbours, cell for
 *   cell, over one labeling and two, cells of no category among the
 *   neighbours included; each search steps as scib's.
 *
 * References: `fixtures/compute/embedding-reference/`
 * (`scripts/generate-embedding-reference.py`) and scib's arithmetic as it
 * states it (`helpers/graph-references.mjs`).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { NEIGHBOR_GRAPH_WEIGHTS, exampleGraph } from '../assets/js/numerics/programs/neighbor-weights.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { EMBEDDING_REFERENCE } from './helpers/embedding-reference.mjs';
import { entriesOf, lisiOf, plantedCodes, referenceAffinities, scibLisi, scibSearch } from './helpers/graph-references.mjs';
import { assertSymmetricGraph } from './helpers/numerics-fixtures.mjs';

test('the perplexity kernel gives openTSNE\'s P on the same distances', () => {
  for (const name of Object.keys(EMBEDDING_REFERENCE.datasets)) {
    const { tsne, inputs, P } = referenceAffinities(name);
    const { outputs, summary } = runInline(NEIGHBOR_GRAPH_WEIGHTS, { params: { kernel: 'perplexity', perplexity: tsne.effectivePerplexity }, inputs });
    assertSymmetricGraph(outputs, name);
    assert.deepEqual([summary.cellsFewNeighbors, summary.cellsTiedNearest], [0, 0], `${name}: every cell reaches the perplexity`);
    const mine = entriesOf(outputs);
    const theirs = entriesOf(P);
    // openTSNE stores the pairs that underflow float32 as zeros (the planted set's small group); neither holds a weight
    // the other does not.
    assert.deepEqual([...mine.keys()].sort(), [...theirs.keys()].sort(), `${name}: the same pairs`);
    let total = 0;
    let largest = 0;
    let most = 0;
    let apart = 0;
    let moved = 0;
    for (const [key, value] of theirs) {
      total += mine.get(key);
      largest = Math.max(largest, value);
      most = Math.max(most, Math.abs(mine.get(key) - value));
      moved += Math.abs(mine.get(key) - value);
      // Two precisions whose entropies are each within the tolerance of the target weigh an entry alike to about a
      // millionth of it.
      if (Math.abs(mine.get(key) - value) > 1e-6 * value) apart++;
    }
    assert.ok(Math.abs(total - 1) < 1e-6, `${name}: P sums to ${total}`);
    if (name !== 'pancreas') {
      assert.equal(apart, 0, `${name}: every entry within a millionth of openTSNE's`);
      continue;
    }
    // On Pancreas openTSNE leaves three cells' conditionals 4e-6 to 2e-4 off the entropy it bisects for, where this
    // kernel holds every cell within the tolerance (the test after this one): their pairs move, by a share of P too
    // small to move a layout.
    assert.ok(apart <= theirs.size / 500, `${name}: ${apart} entries are more than a millionth from openTSNE's`);
    assert.ok(most <= 5e-5 * largest, `${name}: an entry moved ${most}, ${most / largest} of the largest`);
    assert.ok(moved <= 1e-7, `${name}: P moved ${moved} in all`);
  }
});

test('the LISI is scib\'s arithmetic on the same neighbours, cell for cell', () => {
  const rng = makeStream(29);
  let compared = 0;
  let apart = 0;
  for (const { n, d, k, perplexity, classes, none = 0 } of [
    { n: 700, d: 5, k: 45, perplexity: 15, classes: [2, 7] },
    { n: 500, d: 8, k: 90, perplexity: 30, classes: [4, 25] },
    { n: 300, d: 3, k: 16, perplexity: 5, classes: [3] },
    // Cells of no category among the neighbours: the masses renormalised over those that have one.
    { n: 400, d: 4, k: 30, perplexity: 10, classes: [3, 6], none: 7 },
  ]) {
    const graph = exampleGraph(rng, { n, d, k, duplicates: 4 });
    const codes = new Int32Array(classes.length * n);
    classes.forEach((count, l) => codes.set(plantedCodes(rng, n, count, none), l * n));
    const { lisi, summary } = lisiOf(graph, perplexity, classes, codes);
    let evaluations = 0;
    for (let i = 0; i < n; i++) {
      const first = graph.neighborsIndptr[i];
      const end = graph.neighborsIndptr[i + 1];
      const distances = Array.from(graph.neighborsDistances.subarray(first, end));
      const columns = Array.from(graph.neighborsIndices.subarray(first, end));
      const target = Math.log(perplexity);
      const theirs = scibSearch(distances, target);
      evaluations += theirs.evaluations;
      // The LISI scib's tolerance lets the cell have: at the precisions where the entropy is the target ∓ 1e-5.
      const ends = [target - 1e-5, target + 1e-5].map(edge => {
        let low = 0;
        let high = 1;
        while (scibSearch(distances, 0, high).H > edge) [low, high] = [high, 2 * high];
        for (let step = 0; step < 100; step++) {
          const middle = (low + high) / 2;
          if (scibSearch(distances, 0, middle).H > edge) low = middle;
          else high = middle;
        }
        return scibSearch(distances, 0, (low + high) / 2).P;
      });
      classes.forEach((count, l) => {
        const neighbourCodes = columns.map(j => codes[l * n + j]);
        const expected = scibLisi(theirs.H, theirs.P, neighbourCodes, count);
        const mine = lisi[l * n + i];
        // The result is float32: half a float32 step of the expected, and the arithmetic's own last bits beside it.
        const rounding = Math.abs(expected) * 2 ** -24 * (1 + 1e-9);
        compared++;
        if (Math.abs(mine - expected) <= rounding) return;
        apart++;
        const window = ends.map(P => scibLisi(1, P, neighbourCodes, count));
        const [least, most] = [Math.min(...window), Math.max(...window)];
        assert.ok(mine >= least - rounding && mine <= most + rounding, `cell ${i}, labeling ${l}: ${mine} is ${expected}'s, out of ${least} … ${most}`);
      });
    }
    // Each search steps as scib's: the same evaluations, but where a cell's entropy lies within the arithmetic's last
    // bits of the tolerance.
    assert.ok(Math.abs(summary.perplexitySteps - evaluations) <= n / 100, `${summary.perplexitySteps} evaluations, scib ${evaluations}`);
  }
  assert.ok(apart <= compared / 50, `${apart} of ${compared} cells stop a step apart from scib's search`);
});
