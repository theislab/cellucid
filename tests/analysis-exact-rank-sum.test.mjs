/**
 * The exact Wilcoxon rank-sum test of a gene most cells do not express
 * (`app/analysis/operations/exact-rank-sum.js`), held to:
 *
 * - R 4.6.2's `wilcox.test(exact = TRUE)`, ties and zeros included, within
 *   1e-10 (`scripts/generate-exact-wilcoxon-reference.R`);
 * - SciPy's test over every arrangement of small tied samples, and tails
 *   counted in whole numbers (`scripts/generate-exact-wilcoxon-reference.py`)
 *   for genes 1 to 98 of up to 5,000,000 cells express: within 1e-12, the p
 *   and its score;
 * - the counted tails of genes 99 to 400 cells express, where the ranks are
 *   approximate: within 0.25 in log10 p and 95 % within 0.11, and where a
 *   large share of the cells tie and 50 or more are on either side, within
 *   a fifth of log10 p;
 * - what makes the p a ranking: it never rises as the rank sum moves out,
 *   the two groups give one p and opposite scores, and genes ordered by
 *   score are ordered by p.
 *
 * And Marker genes, Differential expression, the Detailed analysis and
 * Composition give this test's numbers: R's cases through each.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { ExactRankSum } from '../assets/js/app/analysis/operations/exact-rank-sum.js';
import { createGroupingContext, geneSampleOf, groupMarkers, twoSampleDifferential } from '../assets/js/app/analysis/operations/gene-statistics.js';
import { mannWhitneyU } from '../assets/js/app/analysis/operations/math-utils.js';

const read = name => JSON.parse(readFileSync(new URL(`./fixtures/analysis/${name}`, import.meta.url), 'utf8'));
const COUNTED = read('exact-wilcoxon.json');
const R = read('exact-wilcoxon-r.json');

/** One kernel for every case, as the analyses use one for every gene. */
const kernel = new ExactRankSum();

/** Give the kernel a gene: its zeros, then its tie blocks (a number: that many untied cells). */
function gene(zeros, blocks) {
  kernel.begin();
  if (zeros > 0) kernel.addBlock(zeros);
  if (typeof blocks === 'number') for (let cell = 0; cell < blocks; cell++) kernel.addBlock(1);
  else for (const size of blocks) kernel.addBlock(size);
}

/** Two samples of values: the gene, and the first one's cells and rank sum. */
function samples(a, b) {
  const values = [...new Set([...a, ...b])].sort((x, y) => x - y);
  kernel.begin();
  let before = 0;
  let rankSum = 0;
  for (const value of values) {
    const inFirst = a.filter(x => x === value).length;
    const count = inFirst + b.filter(x => x === value).length;
    kernel.addBlock(count);
    rankSum += inFirst * (before + (count + 1) / 2);
    before += count;
  }
  return kernel.test(a.length, rankSum);
}

function close(actual, expected, bar, what) {
  assert.ok(Math.abs(actual - expected) <= bar * Math.abs(expected), `${what}: ${actual}, the reference ${expected}`);
}

/** Scores: relative to 1 where they are under it, since a p a rounding under 1 has one near 0. */
function closeScore(actual, expected, bar, what) {
  assert.ok(Math.abs(actual - expected) <= bar * Math.max(1, Math.abs(expected)), `${what}: ${actual}, the reference ${expected}`);
}

/** The largest rank sum n cells can have: theirs the highest values there are. */
function largestRankSum(n, zeros, blocks) {
  const sizes = [zeros, ...(typeof blocks === 'number' ? Array(blocks).fill(1) : blocks)];
  let above = 0;
  let sum = 0;
  const total = sizes.reduce((all, size) => all + size, 0);
  for (let block = sizes.length - 1; n > above; block--) {
    const taken = Math.min(sizes[block], n - above);
    sum += taken * (total - above - (sizes[block] - 1) / 2);
    above += sizes[block];
  }
  return sum;
}

test('R\'s wilcox.test(exact = TRUE), with ties and zeros, within 1e-10', () => {
  assert.equal(R.versions.R, '4.6.2');
  for (const { zeros, blocks, inGroup, cells, p } of R.cases) {
    gene(zeros, blocks);
    let before = zeros;
    let expressing = 0;
    let rankSum = 0;
    blocks.forEach((size, block) => {
      expressing += inGroup[block];
      rankSum += inGroup[block] * (before + (size + 1) / 2);
      before += size;
    });
    rankSum += (cells - expressing) * (zeros + 1) / 2;
    close(kernel.test(cells, rankSum).pValue, p, 1e-10, `${expressing} of ${cells} cells express, ${zeros} zeros`);
  }
});

test('every arrangement of small tied samples, zeros and values below zero among them, within 1e-12', () => {
  for (const { a, b, p, score } of COUNTED.small) {
    const result = samples(a, b);
    close(result.pValue, p, 1e-12, `p of [${a}] against [${b}]`);
    closeScore(result.score, score, 1e-12, `score of [${a}] against [${b}]`);
  }
});

test('a gene 1 to 98 cells express, at any number of cells: the counted p and its score within 1e-12', () => {
  for (const { zeros, blocks, cells, rankSum, p, score } of COUNTED.counted) {
    gene(zeros, blocks);
    const result = kernel.test(cells, rankSum / 2);
    const what = `${cells} of ${zeros} + ${typeof blocks === 'number' ? blocks : `[${blocks}]`} cells, rank sum ${rankSum / 2}`;
    close(result.pValue, p, 1e-12, `p of ${what}`);
    closeScore(result.score, score, 1e-12, `score of ${what}`);
  }
  // One of a group of 40 expresses a gene that one other cell of 10,012 does: 2 · 40 / 10,012.
  gene(10010, 2);
  close(kernel.test(40, 39 * (10011 / 2) + 10012).pValue, 80 / 10012, 1e-14, 'the top cell of 10,012');
});

test('a gene 99 to 400 cells express: within 0.25 of the counted log10 p, 95 % within 0.11', () => {
  const errors = [];
  for (const { kind, tied, zeros, blocks, cells, rankSum, logTail } of COUNTED.ranks) {
    gene(zeros, blocks);
    const { pValue } = kernel.test(cells, rankSum / 2);
    const expected = logTail === null ? 0 : (logTail + Math.LN2) / Math.LN10;
    const error = Math.abs(Math.log10(pValue) - expected);
    if (kind === 'split' && tied === 'one value') {
      assert.ok(error <= Math.max(0.25, 0.2 * -expected), `split, many ties: ${error} off 1e${expected}`);
    } else {
      errors.push(error);
      assert.ok(error <= 0.25, `${kind}, tied ${tied}, ${cells} of ${zeros} zeros and more: ${error} off 1e${expected}`);
    }
  }
  const most = errors.sort((x, y) => x - y)[Math.floor(errors.length * 0.95)];
  assert.ok(most <= 0.11, `95 % are within ${most}`);
});

test('p never rises as the rank sum moves out, and the score orders genes as p does', () => {
  const genes = [
    [0, [3, 1, 1, 4, 2]], [30, [1, 1, 2, 5, 1]], [10010, 1], [500, 60], [2000, 98], [2000, 99],
    [900, [40, 1, 1, 1, 2, 3, 30, 25, 9, 1, 1]], [100000, 150], [5000, 3000], [40, [200, 100, 1, 1, 1, 7]],
  ];
  for (const [zeros, blocks] of genes) {
    gene(zeros, blocks);
    const total = zeros + (typeof blocks === 'number' ? blocks : blocks.reduce((sum, size) => sum + size, 0));
    for (const n of new Set([1, 3, 12, Math.floor(total / 3), total - 2])) {
      if (n < 1 || n >= total) continue;
      const middle = (n * (total + 1)) / 2;
      const all = (total * (total + 1)) / 2;
      for (const side of [1, -1]) {
        // The lowest sum of n cells is what the highest of the others leave.
        const reach = side === 1 ? largestRankSum(n, zeros, blocks) - middle : middle - (all - largestRankSum(total - n, zeros, blocks));
        let last = { pValue: 1, score: 0 };
        for (let step = 0; step <= 200; step++) {
          // Half a rank at a time near the middle, then out to the last rank sum there is.
          const out = Math.min(reach, Math.floor(2 * reach * (step / 200) ** 3) / 2);
          const here = kernel.test(n, middle + side * out);
          const what = `${zeros} zeros, ${blocks}: ${n} cells, ${side * out} from the mean`;
          assert.ok(here.pValue >= 0 && here.pValue <= 1 && Number.isFinite(here.score), `${what}: ${here.pValue}, ${here.score}`);
          // On its own side of the null's median p falls and the score grows, together.
          if (Math.sign(here.score) !== side && here.pValue < 1) continue;
          assert.ok(here.pValue <= last.pValue * (1 + 1e-12), `${what}: p rose from ${last.pValue} to ${here.pValue}`);
          assert.ok(side * here.score >= side * last.score - 1e-9, `${what}: the score fell from ${last.score} to ${here.score}`);
          last = here;
          // The rest of the cells, whose ranks are what is left: the same test from the other side.
          const rest = kernel.test(total - n, all - (middle + side * out));
          if (here.pValue > 0) close(rest.pValue, here.pValue, 1e-9, `${what}, from the rest`);
          assert.ok(Math.abs(rest.score + here.score) <= 1e-8 * Math.max(1, Math.abs(here.score)), `${what}: ${rest.score} and ${here.score}`);
        }
      }
    }
  }
});

test('a p of 0 as a double still has its place, and one value or none is no evidence', () => {
  // All 5,000 expressing cells in a group of 5,000, and all but the lowest of them.
  gene(1_000_000, 5000);
  const far = kernel.test(5000, 5000 * 1_002_500.5);
  const near = kernel.test(5000, 5000 * 1_002_500.5 - 1_000_001 + 500_000.5);
  assert.deepEqual([near.pValue, far.pValue], [0, 0]);
  assert.ok(far.score > near.score && near.score > 38, `${near.score}, ${far.score}`);
  // All zeros, and all one value.
  gene(50, []);
  assert.deepEqual(kernel.test(20, 20 * 25.5), { pValue: 1, score: 0 });
  gene(0, [50]);
  assert.deepEqual(kernel.test(20, 20 * 25.5), { pValue: 1, score: 0 });
});

/** Marker genes' exact statistics of one gene: `groupOf[cell]` is a cell's group, `reference` the group compared against (-1: the rest). */
function markersOf(values, groupOf, groupCount, reference = -1) {
  return groupMarkers(geneSampleOf(values, 0), createGroupingContext(Int32Array.from(groupOf), groupCount, { reference }), {
    method: 'wilcox', minCells: 2, pConvention: 'exact', foldChange: { mode: 'stored' },
  });
}

test('every analysis with a rank test gives R\'s exact p, ties and zeros included', () => {
  let small = 0;
  for (const { zeros, blocks, inGroup, cells, p } of R.cases) {
    const group = [];
    const rest = [];
    blocks.forEach((size, block) => {
      for (let cell = 0; cell < size; cell++) (cell < inGroup[block] ? group : rest).push(block + 1);
    });
    while (group.length < cells) group.push(0);
    for (let cell = zeros - group.filter(value => value === 0).length; cell > 0; cell--) rest.push(0);
    const what = `${group.length} cells against ${rest.length}`;

    const { pValue, score } = twoSampleDifferential(geneSampleOf(Float32Array.from(group), 0), geneSampleOf(Float32Array.from(rest), 1), 'wilcox', { pConvention: 'exact' });
    close(pValue, p, 1e-10, `Differential expression, ${what}`);

    // Beside a third group of other values: in none of the ranks against one group, in all of those against the rest.
    const other = Array.from({ length: 30 }, (_, cell) => cell % 7);
    const values = Float32Array.from([...group, ...rest, ...other]);
    const groupOf = [...group.map(() => 0), ...rest.map(() => 1), ...other.map(() => 2)];
    const against = markersOf(values, groupOf, 3, 1);
    assert.equal(against.pValues[0], pValue, `Marker genes against one group, ${what}`);
    assert.equal(against.scores[0], Math.fround(score), `its score, ${what}`);
    const alone = markersOf(values.subarray(0, group.length + rest.length), groupOf.slice(0, group.length + rest.length), 2);
    assert.equal(alone.pValues[0], pValue, `Marker genes against the rest, ${what}`);
    close(alone.pValues[1], pValue, 1e-12, `the rest against the group, ${what}`);

    if (group.length < 50 && rest.length < 50) {
      small++;
      const two = mannWhitneyU(group, rest);
      assert.equal(two.pValueMethod, 'exact');
      assert.equal(two.pValue, pValue, `the Detailed analysis and Composition, ${what}`);
    }
  }
  assert.ok(small > 0, 'a case of two small samples');
});

test('a gene one cell of a small cluster expresses is no marker: its p counts the cells, stored or scaled, and the ranking follows', () => {
  const cells = 10012;
  const cluster = 40;
  const groupOf = Uint8Array.from({ length: cells }, (_, cell) => (cell < cluster ? 0 : 1));
  // A gene as the cells that express it: `inside` of the cluster, `outside` of the others.
  const geneOf = (inside, outside) => {
    const values = new Float32Array(cells);
    for (let cell = 0; cell < inside; cell++) values[cell] = 2 + cell / 8;
    for (let cell = 0; cell < outside; cell++) values[cluster + cell] = 1 + (cell % 40) / 8;
    return values;
  };
  const one = markersOf(geneOf(1, 0), groupOf, 2);
  close(one.pValues[0], 80 / cells, 1e-14, 'one cell of the cluster and no other');
  closeScore(one.scores[0], 2.6525, 1e-3, 'its score');

  const genes = [geneOf(1, 0), geneOf(2, 0), geneOf(3, 1), geneOf(20, 300), geneOf(5, 1200), geneOf(0, 4000), geneOf(12, 0), geneOf(39, 9000)];
  const results = genes.map(values => markersOf(values, groupOf, 2));
  genes.forEach((values, gene) => {
    // As a matrix scaled gene by gene holds it: another place and unit, the same order.
    const scaled = markersOf(values.map(value => (value - 0.75) * 0.5), groupOf, 2);
    assert.deepEqual(scaled.pValues, results[gene].pValues, `gene ${gene} scaled`);
    assert.deepEqual(scaled.scores, results[gene].scores, `gene ${gene} scaled, its score`);
  });
  const enriched = [...results.keys()].filter(gene => results[gene].scores[0] > 0);
  const by = key => [...enriched].sort((a, b) => key(results[a]) - key(results[b]));
  assert.ok(enriched.length >= 6);
  assert.deepEqual(by(result => -result.scores[0]), by(result => result.pValues[0]), 'by score is by p');
});
