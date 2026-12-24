/**
 * The label programs on their own (`numerics/programs/label-purity.js`,
 * `label-spreading.js`, `label-agreement.js`, `label-vote.js`) and the assignment they match
 * categories with (`numerics/linalg/assignment.js`): exact small cases
 * worked by hand; scipy's sparse purity bit for bit, scikit-learn's
 * `LabelSpreading` within 1e-12 relative and to the step it stops at, its
 * adjusted Rand index and its normalised mutual information bit for bit
 * (tables of up to millions of cells), numpy's
 * summation order bit for bit, scipy's `linear_sum_assignment` totals and a
 * search of every assignment (`scripts/generate-labels-reference.py`); the
 * reference neighbours' vote by hand (uniform as scanpy's `mode`, and
 * weighed by membership: ties to the smaller code, neighbours of no
 * category, a cell with no vote) and against the vote written out here on
 * planted lists;
 * blocks of classes, units reversed, gangs and both transports giving one
 * result. The methods that run these on real data are validated in
 * `compute-validation-label-purity`, `-label-propagation` and
 * `-label-agreement`.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { assignmentWorkLength, largestAssignment } from '../assets/js/numerics/linalg/assignment.js';
import { LABEL_AGREEMENT, MATCHINGS, adjustedRandIndex, pairwiseSum } from '../assets/js/numerics/programs/label-agreement.js';
import { LABEL_PURITY, PURITY_TALLY } from '../assets/js/numerics/programs/label-purity.js';
import { LABEL_SPREADING, SNAPSHOTS_BYTES_MOST } from '../assets/js/numerics/programs/label-spreading.js';
import { LABEL_VOTE, VOTE_WEIGHINGS } from '../assets/js/numerics/programs/label-vote.js';
import { exampleQueryLists } from '../assets/js/numerics/programs/query-weights.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { assertSameRun } from './helpers/compare-program.mjs';
import { runOnGang, startNodeGang } from './helpers/node-gang.mjs';
import { assertCostsRise, costOf } from './helpers/numerics-fixtures.mjs';

const REFERENCE = JSON.parse(readFileSync(new URL('./fixtures/numerics/labels-reference.json', import.meta.url), 'utf8'));

/** A fixture's doubles, null as NaN. */
const doubles = values => Float64Array.from(values, value => (value === null ? NaN : value));

/** A fixture graph's inputs. */
const graphOf = g => ({ indptr: Int32Array.from(g.indptr), indices: Int32Array.from(g.indices), data: Float32Array.from(g.data) });

/** A graph of edges `[i, j, weight]`, each both ways, columns ascending. */
function graphOfEdges(n, edges) {
  const rows = Array.from({ length: n }, () => []);
  for (const [i, j, weight] of edges) {
    rows[i].push([j, weight]);
    rows[j].push([i, weight]);
  }
  const indptr = new Int32Array(n + 1);
  rows.forEach((row, i) => {
    row.sort((a, b) => a[0] - b[0]);
    indptr[i + 1] = indptr[i] + row.length;
  });
  return {
    indptr,
    indices: Int32Array.from(rows.flat(), ([j]) => j),
    data: Float32Array.from(rows.flat(), ([, weight]) => weight),
  };
}

/** The cells of a contingency table as two labelings, the cells of (l, r) one after the other. */
function cellsOfTable(counts) {
  const n = counts.flat().reduce((sum, count) => sum + count, 0);
  const labels = new Int32Array(n);
  const reference = new Int32Array(n);
  let at = 0;
  counts.forEach((row, l) => row.forEach((count, r) => {
    labels.fill(l, at, at + count);
    reference.fill(r, at, at + count);
    at += count;
  }));
  return { labels, reference };
}

/** No cell read as no label but by its code: the spreading's `unlabeled` handed empty. */
const NONE_UNLABELED = new Int32Array(0);

const spreadingParams = (classes, { alpha, max_iter: maxIter, tol }, more = {}) => ({ classes, alpha, maxIter, tol, distribution: true, ...more });

test('numpy\'s pairwise summation, bit for bit at every length its cuts treat apart', () => {
  for (const { values, sum } of REFERENCE.sums) {
    assert.ok(Object.is(pairwiseSum(Float64Array.from(values), 0, values.length), sum), `${values.length} values`);
  }
  // At an offset, the same order.
  const values = Float64Array.from(REFERENCE.sums.at(-1).values);
  const shifted = new Float64Array(values.length + 5);
  shifted.set(values, 5);
  assert.ok(Object.is(pairwiseSum(shifted, 5, values.length), REFERENCE.sums.at(-1).sum));
});

test('the assignment: scipy\'s largest totals, every assignment searched on small matrices, ties to the smaller index, rows past the columns left out', () => {
  for (const { rows, cols, weights, total } of REFERENCE.assignments) {
    const match = new Int32Array(rows);
    const got = largestAssignment(weights, rows, cols, match, new Float64Array(assignmentWorkLength(rows, cols)));
    assert.equal(got, total, `${rows} × ${cols}`);
    const taken = new Set();
    let sum = 0;
    for (let r = 0; r < rows; r++) {
      if (match[r] < 0) continue;
      assert.ok(!taken.has(match[r]), `${rows} × ${cols}: column ${match[r]} taken twice`);
      taken.add(match[r]);
      sum += weights[r * cols + match[r]];
    }
    assert.equal(taken.size, Math.min(rows, cols), `${rows} × ${cols}: every row of the smaller side assigned`);
    assert.equal(sum, total);
  }
  // Every assignment of small matrices, searched.
  let state = 7;
  const below = top => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % top;
  };
  const best = (weights, rows, cols) => {
    let top = -Infinity;
    const used = new Array(cols).fill(false);
    const walk = (r, sum) => {
      if (r === rows) {
        top = Math.max(top, sum);
        return;
      }
      // A row may be left out only where there are more rows than columns.
      if (rows > cols) walk(r + 1, sum);
      for (let c = 0; c < cols; c++) {
        if (used[c]) continue;
        used[c] = true;
        walk(r + 1, sum + weights[r * cols + c]);
        used[c] = false;
      }
    };
    walk(0, 0);
    return top;
  };
  for (let trial = 0; trial < 400; trial++) {
    const rows = 1 + below(6);
    const cols = 1 + below(6);
    const weights = Array.from({ length: rows * cols }, () => below(trial % 2 === 0 ? 3 : 50));
    const match = new Int32Array(rows);
    assert.equal(largestAssignment(weights, rows, cols, match, new Float64Array(assignmentWorkLength(rows, cols))), best(weights, rows, cols), `trial ${trial}`);
  }
  // Ties: equal weights everywhere go row for column in order; a wide row takes the first column, a tall column the first row.
  const match = new Int32Array(4);
  largestAssignment(new Array(9).fill(5), 3, 3, match, new Float64Array(assignmentWorkLength(3, 3)));
  assert.deepEqual(Array.from(match.subarray(0, 3)), [0, 1, 2]);
  largestAssignment([4, 4, 4], 1, 3, match, new Float64Array(assignmentWorkLength(1, 3)));
  assert.equal(match[0], 0);
  largestAssignment([2, 2, 2, 2], 4, 1, match, new Float64Array(assignmentWorkLength(4, 1)));
  assert.deepEqual(Array.from(match), [0, -1, -1, -1]);
  // The largest total, not the largest pair first: 4 + 4 over 5 + 1.
  assert.equal(largestAssignment([5, 4, 4, 1], 2, 2, match, new Float64Array(assignmentWorkLength(2, 2))), 8);
  assert.deepEqual(Array.from(match.subarray(0, 2)), [1, 0]);
  // Nothing to assign.
  assert.equal(largestAssignment([], 0, 4, match, new Float64Array(assignmentWorkLength(0, 4))), 0);
});

test('purity by hand: the weight of a cell\'s own category over that of any category, neighbours of none in neither, none without either', () => {
  // 0 —1— 1 —2— 2 —4— 3, and 3 —8— 4; 5 alone.
  const graph = graphOfEdges(6, [[0, 1, 1], [1, 2, 2], [2, 3, 4], [3, 4, 8]]);
  const codes = Int32Array.of(0, 0, 1, -1, 1, 0);
  const { outputs, summary } = runInline(LABEL_PURITY, { params: { classes: 3, boundary: 0.5 }, inputs: { ...graph, codes }, guard: true });
  const want = [1, Math.fround(1 / 3), 0, NaN, NaN, NaN];
  want.forEach((value, i) => assert.ok(Object.is(outputs.purity[i], value), `cell ${i}: ${outputs.purity[i]}, not ${value}`));
  // Category 0: cells 0 and 1 (1 and 1/3), cell 5 alone; category 1: cell 2 (0), cell 4 with only a neighbour of none; 2: none.
  assert.deepEqual(Array.from(outputs.byCategory), [2, 1 + Math.fround(1 / 3), 1, 1, 0, 1, 0, 0, 0]);
  assert.deepEqual(summary, { cells: 3, labelled: 5, alone: 2, sum: 1 + Math.fround(1 / 3) + 0, boundary: 2 });
  assert.throws(
    () => runInline(LABEL_PURITY, { params: { classes: 1, boundary: 0.5 }, inputs: { ...graph, codes } }),
    RangeError,
  );
});

test('purity is scipy\'s sparse arithmetic bit for bit, its tally the cells in order', () => {
  for (const g of REFERENCE.graphs) {
    const { outputs, summary } = runInline(LABEL_PURITY, {
      params: { classes: g.classes, boundary: 0.5 },
      inputs: { ...graphOf(g), codes: Int32Array.from(g.categories) },
      guard: true,
    });
    const want = Float32Array.from(doubles(g.purity));
    for (let i = 0; i < g.n; i++) assert.ok(Object.is(outputs.purity[i], want[i]), `${g.n} cells: cell ${i}`);
    const tally = new Float64Array(g.classes * PURITY_TALLY.length);
    let sum = 0;
    for (let i = 0; i < g.n; i++) {
      if (Number.isNaN(want[i])) continue;
      const at = g.categories[i] * PURITY_TALLY.length;
      tally[at]++;
      tally[at + 1] += want[i];
      tally[at + 2] += want[i] < 0.5 ? 1 : 0;
      sum += want[i];
    }
    assert.deepEqual(Array.from(outputs.byCategory), Array.from(tally));
    assert.equal(summary.sum, sum);
  }
});

test('spreading by hand: one step of a path, the operator\'s normalised weights, the stop, a cell no labelled cell reaches', () => {
  // 0 —1— 1 —3— 2; 3 alone. Cell 0 labelled 0, cell 2 labelled 1.
  const graph = graphOfEdges(4, [[0, 1, 1], [1, 2, 3]]);
  const codes = Int32Array.of(0, -1, 1, -1);
  const alpha = 0.5;
  const { outputs, summary } = runInline(LABEL_SPREADING, {
    // The change before the first step is 2 (the labelled cells), after it under 1.9: one step, then the stop.
    params: { classes: 2, alpha, maxIter: 30, tol: 1.9, distribution: true },
    inputs: { ...graph, codes, unlabeled: NONE_UNLABELED },
    guard: true,
  });
  // Cell 1's row of S, (w / √d₁) / √dⱼ with d = 1, 4, 3.
  const s10 = 1 / Math.sqrt(4) / Math.sqrt(1);
  const s12 = 3 / Math.sqrt(4) / Math.sqrt(3);
  // F¹ = α·S·Y + (1 − α)·Y, then each row over its sum.
  const F = [[1 - alpha, 0], [alpha * s10, alpha * s12], [0, 1 - alpha]];
  F.forEach((row, i) => {
    const sum = row[0] + row[1];
    assert.deepEqual(Array.from(outputs.distribution.subarray(2 * i, 2 * i + 2)), row.map(value => value / sum), `cell ${i}`);
  });
  assert.deepEqual(Array.from(outputs.distribution.subarray(6, 8)), [0, 0]);
  assert.deepEqual(Array.from(outputs.labels), [0, 1, 1, -1]);
  assert.ok(Object.is(outputs.confidence[1], Math.fround(F[1][1] / (F[1][0] + F[1][1]))));
  assert.ok(Number.isNaN(outputs.confidence[3]));
  // The change: each class over the cells in order (|F¹ − F⁰| of cells 0 and 2 is α), then the classes.
  const change = (alpha + alpha * s10) + (alpha * s12 + alpha);
  assert.ok(change < 1.9);
  assert.deepEqual(summary, { cells: 4, labelled: 2, steps: 1, converged: 1, change, filled: 1, unreached: 1, relabelled: 0 });
});

test('spreading is scikit-learn\'s LabelSpreading: its step count and stop, its distributions within 1e-12, its labels where a cell is reached', () => {
  for (const g of REFERENCE.graphs) {
    for (const reference of g.spreading) {
      const what = `${g.n} cells, alpha ${reference.alpha}, max_iter ${reference.max_iter}, tol ${reference.tol}`;
      const { outputs, summary } = runInline(LABEL_SPREADING, { params: spreadingParams(g.classes, reference), inputs: { ...graphOf(g), codes: Int32Array.from(g.codes), unlabeled: NONE_UNLABELED } });
      assert.equal(summary.steps, reference.n_iter, `${what}: steps`);
      assert.equal(summary.converged, reference.n_iter < reference.max_iter ? 1 : 0, `${what}: converged`);
      const K = reference.classes.length;
      const want = doubles(reference.label_distributions);
      let worst = 0;
      for (let i = 0; i < g.n; i++) {
        let reached = false;
        for (let c = 0; c < g.classes; c++) {
          const k = reference.classes.indexOf(c);
          const expected = k < 0 ? 0 : want[i * K + k];
          const got = outputs.distribution[i * g.classes + c];
          if (expected === 0) assert.equal(got, 0, `${what}: cell ${i}, class ${c}`);
          else worst = Math.max(worst, Math.abs(got - expected) / expected);
          reached ||= expected > 0;
        }
        if (!reached) {
          assert.equal(outputs.labels[i], -1, `${what}: cell ${i} is reached by no labelled cell`);
          continue;
        }
        assert.equal(outputs.labels[i], reference.transduction[i], `${what}: cell ${i}'s label`);
        let top = 0;
        for (let k = 0; k < K; k++) top = Math.max(top, want[i * K + k]);
        assert.ok(Math.abs(outputs.confidence[i] - top) <= 2 ** -24 * top, `${what}: cell ${i}'s confidence`);
      }
      assert.ok(worst <= 1e-12, `${what}: ${worst} relative`);
    }
  }
});

test('spreading reads the cells it is told have no label as cells of none, and keeps a labelled cell\'s own class with its own share where asked', () => {
  for (const g of REFERENCE.graphs) {
    const reference = g.spreading[0];
    const codes = Int32Array.from(g.codes);
    // The cells of two categories, as codes-subset finds them: ascending.
    const dropped = [0, g.classes - 1];
    const unlabeled = Int32Array.from(Array.from(codes).flatMap((code, cell) => (dropped.includes(code) ? [cell] : [])));
    const asNone = codes.map(code => (dropped.includes(code) ? -1 : code));
    const params = { ...spreadingParams(g.classes, reference), distribution: true };
    const what = `${g.n} cells`;
    // Told, the run is the run of those cells with no category: every value, step and count alike.
    const tell = () => runInline(LABEL_SPREADING, { params, inputs: { ...graphOf(g), codes, unlabeled } });
    if (new Set(asNone).size < 3) {
      assert.throws(tell, { code: 'one-group' }, `${what}: one category left`);
      continue;
    }
    const told = tell();
    const none = runInline(LABEL_SPREADING, { params, inputs: { ...graphOf(g), codes: asNone, unlabeled: NONE_UNLABELED } });
    assertSameRun(told, none, `${what}: cells read as no label`);
    // Kept: a labelled cell answers its own class at its own share of its row; every other cell as before.
    const kept = runInline(LABEL_SPREADING, { params: { ...params, keep: true }, inputs: { ...graphOf(g), codes, unlabeled } });
    assert.deepEqual(kept.summary, told.summary, `${what}: the summary`);
    assert.deepEqual(Array.from(kept.outputs.distribution), Array.from(told.outputs.distribution));
    let labelled = 0;
    for (let i = 0; i < g.n; i++) {
      const own = asNone[i];
      if (own < 0) {
        assert.equal(kept.outputs.labels[i], told.outputs.labels[i], `${what}: cell ${i}`);
        assert.ok(Object.is(kept.outputs.confidence[i], told.outputs.confidence[i]), `${what}: cell ${i}'s confidence`);
        continue;
      }
      labelled++;
      assert.equal(kept.outputs.labels[i], own, `${what}: labelled cell ${i} keeps its class`);
      assert.ok(Object.is(kept.outputs.confidence[i], Math.fround(told.outputs.distribution[i * g.classes + own])), `${what}: labelled cell ${i}'s share`);
    }
    assert.equal(labelled, told.summary.labelled);
  }
  const empty = { indptr: new Int32Array(2), indices: new Int32Array(0), data: new Float32Array(0), codes: new Int32Array(1) };
  assert.throws(() => runInline(LABEL_SPREADING, { params: { classes: 3, alpha: 0.2, maxIter: 3, tol: 0, distribution: false }, inputs: { ...empty, unlabeled: new Int32Array(2) } }), RangeError, 'more cells read as no label than there are');
  assert.throws(() => runInline(LABEL_SPREADING, { params: { classes: 3, alpha: 0.2, maxIter: 3, tol: 0, distribution: false, keep: 1 }, inputs: { ...empty, unlabeled: NONE_UNLABELED } }), RangeError);
});

test('spreading gives one result in any blocks of classes, units reversed, on gangs of shared and handed-over buffers', async t => {
  const gang = startNodeGang(3);
  t.after(() => gang.close());
  for (const g of REFERENCE.graphs) {
    const inputs = { ...graphOf(g), codes: Int32Array.from(g.codes), unlabeled: NONE_UNLABELED };
    for (const reference of [g.spreading[0], g.spreading.at(-1)]) {
      const params = spreadingParams(g.classes, reference);
      const what = `${g.n} cells, alpha ${reference.alpha}`;
      const whole = runInline(LABEL_SPREADING, { params, inputs });
      for (const blockClasses of [1, 2, g.classes - 1]) {
        assertSameRun(whole, runInline(LABEL_SPREADING, { params: { ...params, blockClasses }, inputs, order: 'reverse' }), `${what}, blocks of ${blockClasses}`);
      }
      for (const [members, transport] of [[1, 'shared'], [3, 'shared'], [3, 'handed']]) {
        assertSameRun(whole, await runOnGang(gang, LABEL_SPREADING, { params: { ...params, blockClasses: 2 }, inputs, members, transport }), `${what}, ${members} ${transport}, blocks of 2`);
      }
    }
  }
  // Every class of Suo fits one block: 69 classes of 561,947 cells hold 620 MB of snapshots.
  assert.ok(2 * 8 * 561_947 * 69 <= SNAPSHOTS_BYTES_MOST);
});

test('agreement by hand: scikit-learn\'s documented scores, the one-to-one and majority matches, a cell masked where it lacks a label', () => {
  const run = (labels, reference, matching = 0, classes = 3, referenceClasses = 3) => runInline(LABEL_AGREEMENT, {
    params: { classes, referenceClasses, matching },
    inputs: { labels: Int32Array.from(labels), reference: Int32Array.from(reference) },
    guard: true,
  });
  // adjusted_rand_score([0, 0, 1, 1], [0, 0, 1, 2]) = 0.5714285714285714; a relabelled labeling scores 1.
  assert.ok(Object.is(run([0, 0, 1, 2], [0, 0, 1, 1]).summary.ari, 0.5714285714285714));
  const same = run([1, 1, 0, 0, 2], [0, 0, 2, 2, 1]);
  assert.equal(same.summary.ari, 1);
  assert.equal(same.summary.nmi, 1);
  assert.deepEqual(Array.from(same.outputs.matched), [2, 0, 1]);
  // Each cluster in a different class: adjusted_rand_score([0, 0, 0, 0], [0, 1, 2, 3]) = 0, the NMI 0.
  const apart = run([0, 1, 2, 0], [0, 0, 0, 0], 0, 3, 1);
  assert.equal(apart.summary.ari, 0);
  assert.equal(apart.summary.nmi, 0);
  // Category 0 holds three cells of reference 1 and two of 0; category 1 two of 0. One-to-one: 0→1, 1→0 (5 cells).
  const labels = [0, 0, 0, 0, 0, 1, 1, -1, 2];
  const reference = [1, 1, 1, 0, 0, 0, 0, 2, -1];
  const oneToOne = run(labels, reference, 0);
  assert.deepEqual(Array.from(oneToOne.outputs.matched), [1, 0, -1]);
  assert.equal(oneToOne.summary.matchedCells, 5);
  assert.deepEqual(Array.from(oneToOne.outputs.agree), [1, 1, 1, 0, 0, 1, 1, 0, 0]);
  assert.deepEqual(Array.from(oneToOne.outputs.agreeMask), [0, 0, 0, 0, 0, 0, 0, 1, 1]);
  assert.deepEqual(Array.from(oneToOne.outputs.contingency), [2, 3, 0, 2, 0, 0, 0, 0, 0]);
  assert.equal(oneToOne.summary.labelsAlone, 1);
  assert.equal(oneToOne.summary.referenceAlone, 1);
  // Category 1 holding three of reference 1 and one of 2: the majority maps both to 1, one-to-one 0 to 0 and 1 to 1.
  const crowded = [1, 1, 1, 0, 0, 1, 1, 1, 2, -1];
  const crowdedLabels = [0, 0, 0, 0, 0, 1, 1, 1, 1, 2];
  assert.deepEqual(Array.from(run(crowdedLabels, crowded, 1).outputs.matched), [1, 1, -1]);
  assert.deepEqual(Array.from(run(crowdedLabels, crowded, 0).outputs.matched), [0, 1, -1]);
  assert.equal(MATCHINGS[1], 'majority');
  assert.equal(adjustedRandIndex(4, 4n, 4n, 4n), 1);
  assert.throws(() => run([0, 3], [0, 0]), RangeError);
});

test('agreement is scikit-learn\'s: the adjusted Rand index and the normalised mutual information bit for bit, scipy\'s matched cells, on tables of up to three million cells', () => {
  for (const table of REFERENCE.tables) {
    const { labels, reference } = cellsOfTable(table.counts);
    const held = counts => counts.filter(count => count > 0).length;
    // Of one category each, two labelings agree whatever the cells are: scikit-learn's scores of 1 say nothing of them.
    const alike = held(table.counts.map(row => Math.max(...row))) === 1 && held(table.counts[0].map((_, column) => Math.max(...table.counts.map(row => row[column])))) === 1;
    const what = `${table.counts.length} × ${table.counts[0].length}, ${labels.length} cells, ${table.how}`;
    for (const matching of [0, 1]) {
      const run = () => runInline(LABEL_AGREEMENT, {
        params: { classes: table.counts.length, referenceClasses: table.counts[0].length, matching },
        inputs: { labels, reference },
      });
      if (alike) {
        assert.throws(run, { code: 'one-group' }, what);
        continue;
      }
      const { summary, outputs } = run();
      assert.ok(Object.is(summary.ari, table.ari), `${what}: ARI ${summary.ari}, scikit-learn's ${table.ari}`);
      // Where the labelings hardly agree too: their terms cancel to a score far below each, so a logarithm's last bit
      // would show.
      assert.ok(Object.is(summary.nmi, table.nmi), `${what}: NMI ${summary.nmi}, scikit-learn's ${table.nmi}`);
      assert.equal(summary.matchedCells, matching === 0 ? table.one_to_one : table.majority, `${what}: ${MATCHINGS[matching]}`);
      assert.deepEqual(Array.from(outputs.contingency), table.counts.flat(), `${what}: the table`);
      let agree = 0;
      for (let i = 0; i < labels.length; i++) agree += outputs.agree[i];
      assert.equal(agree, summary.matchedCells, `${what}: the cells flagged`);
    }
  }
});

const NO_WEIGHT = new Float32Array(0);

const vote = (knnIndices, codes, { k, classes, weigh = 'uniform', weights = NO_WEIGHT }) => runInline(LABEL_VOTE, {
  params: { k, classes, weigh },
  inputs: { knnIndices: Int32Array.from(knnIndices), codes: Int32Array.from(codes), weights: Float32Array.from(weights) },
  guard: true,
});

test('the vote by hand: the most votes, ties to the smaller code, neighbours of no category, a cell with no vote', () => {
  // Reference cells' codes: 0 1 1 2 -1 0 2.
  const codes = [0, 1, 1, 2, -1, 0, 2];
  const lists = [
    1, 2, 0, 3, // 1, 1, 0, 2: category 1 by 2 of 4
    0, 1, 5, 2, // 0, 1, 0, 1: 0 and 1 tie, 0 the smaller
    3, 6, 1, 2, // 2, 2, 1, 1: 1 and 2 tie, 1 the smaller, wherever it stands in the row
    4, 4, 0, -1, // none, none, 0: the vote cast is 1 of 1 (a row cut short)
    4, 4, 4, 4, // no neighbour of a category
    -1, -1, -1, -1, // no neighbour
  ];
  const { outputs, summary } = vote(lists, codes, { k: 4, classes: 4 });
  assert.deepEqual(Array.from(outputs.code), [1, 0, 1, 0, -1, -1]);
  const shares = [0.5, 0.5, 0.5, 1, NaN, NaN];
  shares.forEach((share, i) => assert.ok(Object.is(outputs.confidence[i], Math.fround(share)), `cell ${i}: ${outputs.confidence[i]}`));
  assert.deepEqual(summary, { cells: 6, voted: 4, unvoted: 2, tied: 2 });
});

test('the vote weighed by membership: the largest weight, ties to the smaller code, a vote of no weight is none', () => {
  const codes = [0, 1, 1, 2];
  const lists = [0, 1, 2, 0, 1, 3, 3, 0, 1, 0, 1, 2];
  // Row 0: 0 holds 0.9, 1 holds 0.4 + 0.3: 0 wins by weight where 1 wins by count. Row 1: 0.25 each to 0, 1 and 2, all
  // tied. Row 2: no weight.
  const weights = [0.9, 0.4, 0.3, 0.25, 0.25, 0.25, 0, 0, 0, 0.5, 0.25, 0.25];
  const weighed = vote(lists, codes, { k: 3, classes: 3, weigh: 'membership', weights });
  assert.deepEqual(Array.from(weighed.outputs.code), [0, 0, -1, 0]);
  const [w0, w1, w2] = [Math.fround(0.9), Math.fround(0.4), Math.fround(0.3)];
  assert.equal(weighed.outputs.confidence[0], Math.fround(w0 / (w0 + w1 + w2)));
  assert.equal(weighed.outputs.confidence[1], Math.fround(1 / 3));
  assert.ok(Number.isNaN(weighed.outputs.confidence[2]));
  // Row 3: 0 holds 0.5, 1 holds 0.25 + 0.25: an exact tie, to the smaller code, at half the weight.
  assert.equal(weighed.outputs.confidence[3], 0.5);
  assert.deepEqual(weighed.summary, { cells: 4, voted: 3, unvoted: 1, tied: 2 });
  // The same rows voted uniformly: rows 0 and 3 go to category 1 by count, and a vote of no weight still counts.
  const uniform = vote(lists, codes, { k: 3, classes: 3 });
  assert.deepEqual(Array.from(uniform.outputs.code), [1, 0, 0, 1]);
});

/**
 * The vote written out here: each row's counts (or weights) by code in a
 * map, the winner the largest, then the smaller code (pandas' `mode()[0]`
 * of a categorical, as scanpy's `_knn_classify` takes it), its share of
 * what was cast.
 */
function voteOf(knnIndices, codes, k, weights = null) {
  const out = [];
  for (let row = 0; row < knnIndices.length; row += k) {
    const held = new Map();
    let cast = 0;
    for (let e = row; e < row + k && knnIndices[e] >= 0; e++) {
      const code = codes[knnIndices[e]];
      if (code < 0) continue;
      const value = weights === null ? 1 : weights[e];
      held.set(code, (held.get(code) ?? 0) + value);
      cast += value;
    }
    const ranked = [...held].sort(([a, x], [b, y]) => y - x || a - b);
    out.push(ranked.length === 0 || !(cast > 0) ? [-1, NaN] : [ranked[0][0], Math.fround(ranked[0][1] / cast)]);
  }
  return out;
}

test('the vote is the vote written out, uniform and weighed, on planted lists of several widths', () => {
  const rng = makeStream(11);
  for (const [k, classes, references, queries] of [[1, 3, 40, 60], [5, 4, 300, 500], [15, 69, 3000, 2000], [30, 2, 500, 300]]) {
    const { knnIndices } = exampleQueryLists(rng, { references, queries, d: 4, k, copies: 5, fewer: 8, empty: 3 });
    const codes = Int32Array.from({ length: references }, (_, j) => (j % 9 === 0 ? -1 : rng.below(classes)));
    const weights = Float32Array.from(knnIndices, (j, e) => (j < 0 ? 0 : Math.fround((k - (e % k)) / k)));
    for (const weigh of VOTE_WEIGHINGS) {
      const what = `k ${k}, ${classes} categories, ${weigh}`;
      const weighed = weigh === 'membership';
      const { outputs } = vote(knnIndices, codes, { k, classes, weigh, weights: weighed ? weights : NO_WEIGHT });
      voteOf(knnIndices, codes, k, weighed ? weights : null).forEach(([code, share], q) => {
        assert.equal(outputs.code[q], code, `${what}: cell ${q}'s category`);
        assert.ok(Object.is(outputs.confidence[q], share), `${what}: cell ${q}'s share is ${outputs.confidence[q]}, not ${share}`);
      });
    }
  }
});

test('the vote refuses what is no labeling of the reference, and weights its weighing does not read', () => {
  assert.throws(() => vote([0, 5], [0, 1], { k: 2, classes: 2 }), { code: 'label-vote-index-outside' });
  assert.throws(() => vote([0, 1], [0, 3], { k: 2, classes: 2 }), { code: 'label-vote-code-outside' });
  assert.throws(() => vote([0, 1], [0, 1], { k: 2, classes: 2, weights: [1, 1] }), { code: 'label-vote-weighed' });
  assert.throws(() => vote([0, 1], [0, 1], { k: 2, classes: 2, weigh: 'membership' }), { code: 'label-vote-weighed' });
  assert.throws(() => vote([0, 1], [0, 1], { k: 2, classes: 2, weigh: 'distance' }), { code: 'label-vote-weigh' });
  assert.throws(() => vote([0, 1, 2], [0, 1, 1], { k: 2, classes: 2 }), { code: 'label-vote-lists-length' });
});

test('the vote: a share of the query cells or of the reference never costs more than a larger share', () => {
  // Reference mapping at a split of Suo's size: 280,848 query cells of 15 reference neighbours among 281,099 reference cells.
  for (const weigh of VOTE_WEIGHINGS) {
    const lengths = (queries, references) => ({ knnIndices: queries * 15, codes: references, weights: weigh === 'membership' ? queries * 15 : 0 });
    const params = { k: 15, classes: 69, weigh };
    assertCostsRise([0.1, 0.25, 0.5, 1].map(share => costOf(LABEL_VOTE, params, lengths(Math.round(280_848 * share), 281_099))), `label-vote ${weigh}, a share of the query`);
    const ofReference = [0.1, 0.25, 0.5, 1].map(share => costOf(LABEL_VOTE, params, lengths(280_848, Math.round(281_099 * share))));
    for (let at = 1; at < ofReference.length; at++) {
      assert.ok(ofReference[at].work >= ofReference[at - 1].work && ofReference[at].bytes > ofReference[at - 1].bytes, `label-vote ${weigh}, a share of the reference`);
    }
  }
});
