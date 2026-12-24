/**
 * The linear models in their works (`numerics/linear-models/`): limma's
 * `lmFit` and `eBayes`, edgeR's TMM and log-CPM, limma-trend's two steps
 * (`tmmLogCpm`, `limmaTrend`), and the ranks TMM takes (`numeric-order.js`
 * `ranksWithTies`). Their numbers are held to edgeR and limma by
 * `analysis-pseudobulk-limma.test.mjs`; here, what makes them usable by a
 * kernel's unit and by pseudobulk alike: limma-trend's two steps are
 * pseudobulk's fit wherever pseudobulk fits every gene on every sample; a
 * work longer than its length and holding another fit's leftovers gives the
 * same bits; nothing is made (no array, view or iterator); a gene missing
 * samples has the bits of a fit made for it alone; ranks by their
 * definition and the tie term in the order of the values' first occurrence.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  LIMMA_REFUSALS, LIMMA_ROW, LIMMA_VALUE, designRank, designRankLength, designRankMatrixAt, eBayes, limmaRowAt, limmaValueAt, limmaWorkLength, lmFit,
} from '../assets/js/numerics/linear-models/limma.js';
import { blockCorrelation } from '../assets/js/numerics/linear-models/block-correlation.js';
import { nbDesignInto, nbDesignLength, nbResidualDfZeros, nbScratchLength } from '../assets/js/numerics/linear-models/nb-glm.js';
import { TMM_REFUSALS, logCpm, logCpmWorkLength, tmmNormFactors, tmmWorkLength } from '../assets/js/numerics/linear-models/edger.js';
import { limmaTrend, limmaTrendWorkLength, tmmLogCpm } from '../assets/js/numerics/linear-models/limma-trend.js';
import { ascendingOrder, ascendingOrderInto, ascendingOrderScratch, ranksWithTies } from '../assets/js/numerics/numeric-order.js';
import { orderByKey } from '../assets/js/numerics/order-stats.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { pseudobulkLimma } from '../assets/js/app/analysis/stats/pseudobulk.js';
import { saidRefusal } from '../assets/js/app/analysis/shared/run-refusals.js';
import { madeWhile } from './helpers/arrays-made.mjs';

const ROWS = Object.keys(LIMMA_ROW);

/** The two arrays `ascendingOrderInto` takes for `count` values (TMM's ranks' order). */
function orderScratch(count) {
  const { order, keys } = ascendingOrderScratch(count);
  return { order: new Uint32Array(order), keys: new Uint32Array(keys) };
}
const VALUES = Object.keys(LIMMA_VALUE);

/** Every answer of a fit in a work, as plain numbers (NaN and -0 kept by `Object.is` in `deepEqual`). */
function answersOf(work, genes) {
  const out = {};
  for (const key of VALUES) out[key] = work[limmaValueAt(LIMMA_VALUE[key], genes)];
  for (const key of ROWS) out[key] = Array.from({ length: genes }, (_, gene) => work[limmaRowAt(LIMMA_ROW[key], genes) + gene]);
  return out;
}

/** Counts of `genes` genes on `samples` samples (A first, then B), some genes higher in A; every gene counted somewhere. */
function countsOf(stream, genes, samples) {
  const counts = new Float64Array(genes * samples);
  const depth = Array.from({ length: samples }, () => 0.6 + stream.unit());
  for (let gene = 0; gene < genes; gene++) {
    const base = 2 + 400 * stream.unit() ** 3;
    const effect = gene % 7 === 0 ? 3 : 1;
    // Each gene its own spread between samples, so the variances spread more than chance.
    const spread = 0.05 + 1.2 * stream.unit() ** 2;
    for (let s = 0; s < samples; s++) {
      const noise = Math.exp(spread * (stream.unit() + stream.unit() + stream.unit() - 1.5));
      counts[gene * samples + s] = 1 + Math.floor(base * depth[s] * (s < samples / 2 ? effect : 1) * noise);
    }
  }
  return counts;
}

/** The design pseudobulk fits unpaired: intercept, then group A (1) against B (0). */
function groupDesign(samples) {
  const design = new Float64Array(samples * 2);
  for (let s = 0; s < samples; s++) {
    design[s * 2] = 1;
    design[s * 2 + 1] = s < samples / 2 ? 1 : 0;
  }
  return design;
}

/** Two halves of the samples, as pseudobulk takes its units and their design. */
const twoHalves = samples => ({
  unitGroup: Int32Array.from({ length: samples }, (_, s) => (s < samples / 2 ? 0 : 1)), groupCount: 2, question: /** @type {const} */ ('groups'),
  design: { fitUnits: Int32Array.from({ length: samples }, (_, s) => s), matrix: groupDesign(samples), columns: 2, tested: 1, against: null },
});

test('limma-trend\'s two steps on counts are pseudobulk\'s fit where pseudobulk fits every gene on every sample', () => {
  const genes = 400;
  const samples = 8;
  const counts = countsOf(makeStream(7), genes, samples);
  const libraries = new Float64Array(samples);
  for (let gene = 0; gene < genes; gene++) for (let s = 0; s < samples; s++) libraries[s] += counts[gene * samples + s];
  const { genes: pseudobulk, model } = pseudobulkLimma({
    sums: counts, measured: new Float64Array(genes * samples).fill(50), expressing: new Float64Array(genes * samples).fill(10),
    geneCount: genes, ...twoHalves(samples), counts: true, minCellsPerSample: 10, foldChange: { mode: 'stored', base: null },
  });
  assert.equal(model.genesFit, genes);
  const factors = new Float64Array(samples);
  const values = new Float64Array(genes * samples);
  const work = new Float64Array(limmaTrendWorkLength(genes, samples, 2));
  const { order, keys } = orderScratch(genes);
  const reference = tmmLogCpm(counts, genes, samples, libraries, factors, values, work, order, keys);
  limmaTrend(values, genes, samples, groupDesign(samples), 2, 1, work);
  assert.equal(reference, model.referenceSample);
  assert.deepEqual(Array.from(factors), model.normFactors);
  const fit = answersOf(work, genes);
  assert.deepEqual(fit.t, Array.from(pseudobulk.statistic));
  assert.deepEqual(fit.pValue, Array.from(pseudobulk.pValue));
  assert.deepEqual(fit.coefficient, Array.from(pseudobulk.log2FoldChange));
  assert.equal(fit.dfPrior, model.priorDf);
  assert.equal(fit.splineDf, model.splineDf);
  assert.ok(fit.splineDf === 4 && Number.isFinite(fit.dfPrior), 'the trend and a finite prior are exercised');
});

/** The R fixture's cases as limma fits them: its values (genes kept) and its design. */
function fixtureFits() {
  const { cases } = JSON.parse(readFileSync(new URL('./fixtures/analysis/pseudobulk-limma-reference.json', import.meta.url), 'utf8'));
  const number = v => (v === null ? NaN : v === 'Infinity' ? Infinity : v === '-Infinity' ? -Infinity : v);
  return cases.map(({ name, input, expected }) => {
    const fitUnits = expected.fitUnits;
    const samples = fitUnits.length;
    const all = expected.values.map(number);
    const values = new Float64Array(expected.keep.length * samples);
    expected.keep.forEach((gene, row) => {
      for (let s = 0; s < samples; s++) values[row * samples + s] = all[gene * samples + s];
    });
    const donors = input.paired ? [...new Set(fitUnits.map(unit => input.samples[unit]))].sort((a, b) => a - b) : [];
    const columns = 2 + Math.max(donors.length - 1, 0);
    const design = new Float64Array(samples * columns);
    fitUnits.forEach((unit, row) => {
      design[row * columns] = 1;
      const donor = donors.indexOf(input.samples[unit]);
      if (donor > 0) design[row * columns + donor] = 1;
      if (input.sides[unit] === 1) design[row * columns + columns - 1] = 1;
    });
    return { name, values, genes: expected.keep.length, samples, design, columns };
  });
}

/** A work of `length` values, each one left by something else (a value no fit writes). */
function leftovers(length, stream) {
  const work = new Float64Array(length);
  for (let i = 0; i < length; i++) work[i] = i % 5 === 0 ? NaN : (stream.unit() - 0.5) * 1e6;
  return work;
}

test('lmFit and eBayes: a work longer than their length, holding another fit\'s leftovers, gives the same bits, and nothing is made', () => {
  const fits = fixtureFits();
  for (const kase of fits) {
    const { values, genes, samples, design, columns } = kase;
    const fresh = new Float64Array(limmaWorkLength(genes, samples, columns));
    lmFit(values, genes, samples, design, columns, 1, fresh);
    eBayes(fresh, genes, samples, columns, 1);
    const expected = answersOf(fresh, genes);
    // A work for the largest case, used by every case in turn.
    const shared = leftovers(Math.max(...fits.map(f => limmaWorkLength(f.genes, f.samples, f.columns))) + 37, makeStream(3));
    for (const other of fits) {
      lmFit(other.values, other.genes, other.samples, other.design, other.columns, 1, shared);
      eBayes(shared, other.genes, other.samples, other.columns, 1);
    }
    const made = madeWhile(() => 'lmFit and eBayes', () => {
      lmFit(values, genes, samples, design, columns, 1, shared);
      eBayes(shared, genes, samples, columns, 1);
    });
    assert.deepEqual(made, {}, kase.name);
    assert.deepEqual(answersOf(shared, genes), expected, kase.name);
  }
});

test('lmFit: a gene missing samples has the bits of a fit made for it alone, whichever genes came before it', () => {
  const stream = makeStream(11);
  const genes = 120;
  const samples = 9;
  const columns = 4;
  // Donors 0..2 three times over, the group last; samples missing in patterns that repeat, alternate, alias a donor
  // (all of donor 1's) and alias the group (all of B's).
  const design = new Float64Array(samples * columns);
  for (let s = 0; s < samples; s++) {
    design[s * columns] = 1;
    const donor = s % 3;
    if (donor > 0) design[s * columns + donor] = 1;
    design[s * columns + 3] = s < 5 ? 1 : 0;
  }
  const values = new Float64Array(genes * samples);
  const patterns = [[], [2], [2], [0, 4], [2], [1, 4, 7], [], [5, 6, 7, 8], [], [3, 6], [0, 3, 6, 1, 4, 7, 2, 5], [5, 8], [5, 6, 7, 8]];
  for (let gene = 0; gene < genes; gene++) {
    const missing = patterns[gene % patterns.length];
    for (let s = 0; s < samples; s++) values[gene * samples + s] = missing.includes(s) ? NaN : 5 + 3 * stream.unit() + (s < 5 ? gene % 3 : 0);
  }
  const work = new Float64Array(limmaWorkLength(genes, samples, columns));
  lmFit(values, genes, samples, design, columns, 1, work);
  const together = answersOf(work, genes);
  const alone = new Float64Array(limmaWorkLength(1, samples, columns));
  let aliased = 0;
  let partial = 0;
  for (let gene = 0; gene < genes; gene++) {
    lmFit(values.subarray(gene * samples, (gene + 1) * samples), 1, samples, design, columns, 1, alone);
    const own = answersOf(alone, 1);
    for (const key of ['coefficient', 'stdevUnscaled', 'sigma', 'dfResidual', 'Amean']) {
      assert.ok(Object.is(together[key][gene], own[key][0]), `gene ${gene} ${key}: ${together[key][gene]} alone ${own[key][0]}`);
    }
    if (patterns[gene % patterns.length].length > 0) partial += 1;
    if (Number.isNaN(own.coefficient[0]) && own.dfResidual[0] > 0) aliased += 1;
  }
  assert.ok(partial > 0 && aliased > 0, 'genes missing samples, and a coefficient aliased by them, are exercised');
});

test('samples of one block share a correlation: a gene missing some is fit as on the samples it has, and genes that tell of none are refused', () => {
  const stream = makeStream(17);
  // Donors 0 to 3 in both groups, 4 and 5 in the first, 6 in the second.
  const blocks = [0, 1, 2, 3, 4, 5, 0, 1, 2, 3, 6];
  const samples = blocks.length;
  const design = Float64Array.from({ length: 2 * samples }, (_, at) => (at % 2 === 0 ? 1 : Number(at < 12)));
  const genes = 40;
  const donors = Float64Array.from({ length: genes * 7 }, () => 2 * stream.unit());
  const values = Float64Array.from({ length: genes * samples }, (_, at) => donors[Math.floor(at / samples) * 7 + blocks[at % samples]] + stream.unit());
  const correlation = blockCorrelation(values, genes, samples, design, 2, blocks);
  assert.ok(correlation > 0.5 && correlation < 0.95, `${correlation}`);
  const missing = [1, 4, 9];
  const kept = blocks.map((_, sample) => sample).filter(sample => !missing.includes(sample));
  const row = Float64Array.from(values.subarray(0, samples), (value, sample) => (missing.includes(sample) ? NaN : value));
  const [whole, few] = [new Float64Array(limmaWorkLength(1, samples, 2)), new Float64Array(limmaWorkLength(1, kept.length, 2))];
  lmFit(row, 1, samples, design, 2, 1, whole, { shared: { blocks, correlation } });
  lmFit(Float64Array.from(kept, sample => row[sample]), 1, kept.length, Float64Array.from(kept.flatMap(sample => [1, design[2 * sample + 1]])), 2, 1, few, { shared: { blocks: kept.map(sample => blocks[sample]), correlation } });
  assert.deepEqual(answersOf(whole, 1), answersOf(few, 1));
  // Not the fit that takes each sample by itself.
  lmFit(row, 1, samples, design, 2, 1, whole);
  assert.notEqual(answersOf(whole, 1).stdevUnscaled[0], answersOf(few, 1).stdevUnscaled[0]);
  // A single donor with two samples, and genes with nothing left beside the design.
  assert.throws(() => blockCorrelation(values, genes, samples, design, 2, [0, 1, 2, 3, 4, 5, 0, 7, 8, 9, 6]), { name: 'KernelRefusal', code: LIMMA_REFUSALS.noCorrelation });
  assert.throws(() => blockCorrelation(new Float64Array(2 * samples), 2, samples, design, 2, blocks), { name: 'KernelRefusal', code: LIMMA_REFUSALS.noCorrelation });
});

test('a design\'s rank is one rule, R\'s qr: what lmFit aliases, and what edgeR\'s residual df takes of the rows left once its fitted zeros are out', () => {
  /** The rank of a row-major design by `designRank`, from an offset in a work holding leftovers. */
  const rankOf = (design, rows, columns) => {
    const q = 7;
    const work = new Float64Array(q + designRankLength(rows, columns)).fill(3.5);
    const matrix = designRankMatrixAt(q, columns);
    for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) work[matrix + c * rows + r] = design[r * columns + c];
    return designRank(work, q, rows, columns);
  };
  // An intercept and a group; a third column the sum of the others' difference; a column of zeros; more columns than rows.
  assert.equal(rankOf([1, 0, 1, 0, 1, 1, 1, 1], 4, 2), 2);
  assert.equal(rankOf([1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1, 0], 4, 3), 2);
  assert.equal(rankOf([1, 0, 1, 0, 1, 0, 1, 0], 4, 2), 1);
  assert.equal(rankOf([1, 0, 1, 0, 1, 1], 2, 3), 2);
  // A column whose remainder is 4e-9 of its length is aliased (R's 1e-7), as lmFit finds its coefficient not estimable.
  const near = [1, 1, 1, 1, 1, 1, 1, 1 + 1e-8];
  assert.equal(rankOf(near, 4, 2), 1);
  const work = new Float64Array(limmaWorkLength(1, 4, 2));
  lmFit(Float64Array.of(1, 2, 3, 4), 1, 4, near, 2, 1, work);
  assert.ok(Number.isNaN(work[limmaRowAt(LIMMA_ROW.coefficient, 1)]), 'lmFit aliases the column designRank does not count');
  assert.equal(rankOf([1, 1, 1, 1, 1, 1, 1, 1 + 1e-5], 4, 2), 2);
  // edgeR's residual df: the samples a fitted zero leaves, less the rank of their rows of the design.
  const samples = 4;
  const columns = 2;
  const dw = new Float64Array(nbDesignLength(samples, columns));
  const sw = new Float64Array(nbScratchLength(samples, columns));
  nbDesignInto(Float64Array.of(1, 0, 1, 0, 1, 1, 1, 1), 0, samples, columns, 1, dw, 0, sw, 0);
  const dfOf = (y, mu) => nbResidualDfZeros(Float64Array.from(y), 0, Float64Array.from(mu), 0, dw, 0, sw, 0);
  assert.equal(dfOf([3, 4, 5, 6], [3, 4, 5, 6]), 2, 'no fitted zero: the samples less the columns');
  assert.equal(dfOf([3, 4, 0, 0], [3, 4, 0, 0]), 1, 'the group of zeros out: two rows of one group, rank 1');
  assert.equal(dfOf([3, 0, 5, 0], [3, 0, 5, 0]), 0, 'one row of each group: rank 2');
});

test('edgeR: TMM and log-CPM in a work holding another run\'s leftovers give the same bits and make nothing; a refusal names its input', () => {
  const stream = makeStream(5);
  const genes = 5000;
  const samples = 6;
  const counts = countsOf(stream, genes, samples);
  // Zero rows, which TMM leaves out, and many equal log-ratios, which tie.
  for (let s = 0; s < samples; s++) counts[s] = 0;
  for (let gene = 1; gene < 400; gene++) for (let s = 0; s < samples; s++) counts[gene * samples + s] = 7;
  const libraries = new Float64Array(samples).fill(0);
  for (let gene = 0; gene < genes; gene++) for (let s = 0; s < samples; s++) libraries[s] += counts[gene * samples + s];
  const factors = new Float64Array(samples);
  const fresh = orderScratch(genes);
  const reference = tmmNormFactors(counts, genes, samples, libraries, factors, new Float64Array(tmmWorkLength(genes, samples)), fresh.order, fresh.keys);
  const values = new Float64Array(genes * samples);
  logCpm(counts, genes, samples, libraries, factors, values, new Float64Array(logCpmWorkLength(samples)));
  const again = new Float64Array(samples);
  const work = leftovers(tmmWorkLength(genes, samples) + 11, makeStream(9));
  // Scratch longer than its length, left by another run.
  const order = Uint32Array.from({ length: 2 * genes + 9 }, (_, i) => (i * 2654435761) >>> 0);
  const keys = Uint32Array.from({ length: 3 * genes + 9 }, (_, i) => (i * 40503) >>> 0);
  tmmNormFactors(countsOf(makeStream(6), 300, samples), 300, samples, new Float64Array(samples).fill(1e5), again, work, order, keys);
  const out = leftovers(genes * samples, makeStream(10));
  let referenceAgain = -2;
  const made = madeWhile(() => 'TMM and log-CPM', () => {
    referenceAgain = tmmNormFactors(counts, genes, samples, libraries, again, work, order, keys);
    logCpm(counts, genes, samples, libraries, again, out, work);
  });
  assert.deepEqual(made, {});
  assert.equal(referenceAgain, reference);
  assert.deepEqual(again, factors);
  assert.deepEqual(out, values);
  assert.ok(Math.min(...factors) < 1 && Math.max(...factors) > 1, 'the factors are not all 1');
  // One sample, or no row counted: every factor 1 and no reference.
  assert.equal(tmmNormFactors(counts, genes, 1, libraries, again, work, order, keys), -1);
  assert.equal(tmmNormFactors(new Float64Array(12), 4, 3, [1, 1, 1], again, work, order, keys), -1);
  assert.deepEqual(Array.from(again.subarray(0, 3)), [1, 1, 1]);
  assert.throws(() => tmmNormFactors(Float64Array.of(1, -1), 1, 2, [1, 1], again, work, order, keys), { name: 'KernelRefusal', code: TMM_REFUSALS.notCounts });
  assert.throws(() => tmmNormFactors(Float64Array.of(1, NaN), 1, 2, [1, 1], again, work, order, keys), { name: 'KernelRefusal', code: TMM_REFUSALS.notCounts });
  assert.throws(() => tmmNormFactors(Float64Array.of(1, 1), 1, 2, [1, 0], again, work, order, keys), { name: 'KernelRefusal', code: TMM_REFUSALS.libraryNotPositive, facts: { sample: 1 } });
  assert.throws(() => tmmNormFactors(counts, genes, samples, libraries, again, new Float64Array(tmmWorkLength(genes, samples) - 1), order, keys), { code: 'tmm-scratch-length' });
  assert.throws(() => tmmNormFactors(counts, genes, samples, libraries, again, work, order.subarray(0, 2 * genes - 1), keys), { code: 'tmm-scratch-length' });
  assert.throws(() => logCpm(counts, genes, samples, libraries, again, out, new Float64Array(logCpmWorkLength(samples) - 1)), { code: 'log-cpm-work-length' });
  assert.throws(() => lmFit(values, genes, samples, groupDesign(samples), 2, 1, new Float64Array(limmaWorkLength(genes, samples, 2) - 1)), { code: 'limma-work-length' });
});

test('limma-trend\'s two steps on counts make nothing in a work a kernel holds', () => {
  const genes = 3000;
  const samples = 10;
  const counts = countsOf(makeStream(21), genes, samples);
  const libraries = new Float64Array(samples).fill(0);
  for (let gene = 0; gene < genes; gene++) for (let s = 0; s < samples; s++) libraries[s] += counts[gene * samples + s];
  const design = groupDesign(samples);
  const factors = new Float64Array(samples);
  const values = new Float64Array(genes * samples);
  const work = new Float64Array(limmaTrendWorkLength(genes, samples, 2));
  const { order, keys } = orderScratch(genes);
  const made = madeWhile(() => 'limma-trend of counts', () => {
    tmmLogCpm(counts, genes, samples, libraries, factors, values, work, order, keys);
    limmaTrend(values, genes, samples, design, 2, 1, work);
  });
  assert.deepEqual(made, {});
  assert.equal(work[limmaValueAt(LIMMA_VALUE.splineDf, genes)], 4);
});

test('a fit\'s refusal is a code with its facts, which pseudobulk words as it always has', () => {
  const fitOf = (values, genes, samples) => pseudobulkLimma({
    sums: values, measured: new Float64Array(genes * samples).fill(1), expressing: new Float64Array(genes * samples).fill(1),
    geneCount: genes, ...twoHalves(samples), counts: false, minCellsPerSample: 1, foldChange: { mode: 'stored', base: null },
  });
  // One sample a side: no residual degrees of freedom.
  const none = Float64Array.from({ length: 6 }, (_, i) => 1 + i);
  const work = new Float64Array(limmaWorkLength(3, 2, 2));
  lmFit(none, 3, 2, groupDesign(2), 2, 1, work);
  assert.throws(() => eBayes(work, 3, 2, 2, 1), { name: 'KernelRefusal', code: LIMMA_REFUSALS.noResidualDf });
  const worded = code => error => {
    const said = saidRefusal(error);
    return error.name === 'KernelRefusal' && error.code === code && said.name === 'RangeError' && said.code === code && said.message !== code;
  };
  assert.throws(() => fitOf(none, 3, 2), worded(LIMMA_REFUSALS.noResidualDf));
  // Thirty genes, twenty-four of them with the same mean (the lowest): the trend's interior knots all lie on its left boundary.
  const genes = 30;
  const samples = 6;
  const values = new Float64Array(genes * samples);
  for (let gene = 0; gene < genes; gene++) {
    for (let s = 0; s < samples; s++) values[gene * samples + s] = gene < 24 ? 1 + ((gene + s) % 3) - 1 : 5 + gene + (s % 2);
  }
  const trend = new Float64Array(limmaWorkLength(genes, samples, 2));
  lmFit(values, genes, samples, groupDesign(samples), 2, 1, trend);
  assert.throws(() => eBayes(trend, genes, samples, 2, 1), { name: 'KernelRefusal', code: LIMMA_REFUSALS.trendKnotsAtBoundary, facts: { side: 'left' } });
  assert.throws(() => fitOf(values, genes, samples), worded(LIMMA_REFUSALS.trendKnotsAtBoundary));
});

/** Mid-ranks and the tie term by their definitions: a value's rank the mean of the places its copies take. */
function ranksByDefinition(values) {
  const sorted = Array.from(values).sort((a, b) => a - b);
  const ranks = Array.from(values, value => {
    let first = sorted.findIndex(other => other === value);
    let last = first;
    while (last + 1 < sorted.length && sorted[last + 1] === value) last++;
    return (first + 1 + last + 1) / 2;
  });
  // The blocks in the order their first value occurs.
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let tieTerm = 0;
  for (const count of counts.values()) if (count > 1) tieTerm += count * count * count - count;
  return { ranks, tieTerm };
}

test('ranks: mid-ranks by their definition from either order, the tie term in the order values first occur, and nothing made', () => {
  const stream = makeStream(13);
  const cases = {
    one: [4],
    tied: [2, 2, 2, 2],
    'signed zeros': [0, -0, 1, -0, 0, -1, 0, -0],
    'few distinct': Array.from({ length: 3000 }, () => Math.floor(stream.unit() * 6)),
    distinct: Array.from({ length: 3000 }, () => stream.unit() - 0.5),
  };
  for (const [name, list] of Object.entries(cases)) {
    const values = Float64Array.from(list);
    const n = values.length;
    const expected = ranksByDefinition(values);
    const byRadix = new Float64Array(n);
    const radixTie = ranksWithTies(values, ascendingOrder(values), 0, n, byRadix, 0);
    const into = orderScratch(n);
    ascendingOrderInto(values, 0, n, into.order, into.keys);
    assert.deepEqual(Array.from(into.order.subarray(0, n)), Array.from(ascendingOrder(values)), name);
    // In one work: the values at its front (the keys of the order), the order and the ranks after them.
    const work = new Float64Array(3 * n + 5);
    for (let i = 0; i < n; i++) {
      work[i] = values[i];
      work[n + 2 + i] = i;
    }
    let workTie = NaN;
    const made = madeWhile(() => 'ranks', () => {
      orderByKey(work, n + 2, 2 * n + 2, work);
      workTie = ranksWithTies(work, work, n + 2, n, work, 2 * n + 5);
    });
    assert.deepEqual(made, {}, name);
    assert.deepEqual(Array.from(byRadix), expected.ranks, name);
    assert.deepEqual(Array.from(work.subarray(2 * n + 5)), expected.ranks, name);
    assert.equal(radixTie, expected.tieTerm, name);
    assert.equal(workTie, expected.tieTerm, name);
  }
});

test('ascendingOrderInto is ascendingOrder\'s permutation, from any offset, in scratch left by another order, making nothing', () => {
  const stream = makeStream(17);
  const lists = {
    empty: [],
    one: [3],
    'signed zeros, NaN and infinities': [0, -0, NaN, Infinity, -Infinity, -0, 0, NaN, 1e-310, -1e-310, 5, -5],
    'float32 values': Array.from({ length: 2000 }, () => Math.fround(stream.unit() * 10 - 5)),
    'few values, many copies': Array.from({ length: 3000 }, () => Math.floor(stream.unit() * 4) - 2),
    'doubles past a 16-bit count': Array.from({ length: 70_000 }, () => (stream.unit() - 0.5) * 2 ** (Math.floor(stream.unit() * 40) - 20)),
  };
  for (const [name, list] of Object.entries(lists)) {
    const values = Float64Array.from(list);
    const n = values.length;
    // At an offset, in arrays longer than their length holding another order's leftovers.
    const shifted = new Float64Array(n + 7).fill(-1);
    shifted.set(values, 7);
    const order = Uint32Array.from({ length: 2 * n + 5 }, (_, i) => (i * 7919) >>> 0);
    const keys = Uint32Array.from({ length: 3 * n + 5 }, (_, i) => (i * 104729) >>> 0);
    const made = madeWhile(() => 'ascendingOrderInto', () => ascendingOrderInto(shifted, 7, n, order, keys));
    assert.deepEqual(made, {}, name);
    assert.deepEqual(Array.from(order.subarray(0, n)), Array.from(ascendingOrder(values)), name);
  }
});

test('ranks: blocks of more than 208,000 equal values sum their tie term in the order the values first occur', () => {
  // Three values of about 300,000 copies each, laid so their order of first occurrence (5, 1, 3) is not their numeric order:
  // each t³ − t passes 2^53, so the order of the additions decides the rounding.
  const n = 900_001;
  const values = Float64Array.from({ length: n }, (_, i) => (i === n - 1 ? 2 : [5, 1, 3][i % 3]));
  const ranks = new Float64Array(n);
  const tieTerm = ranksWithTies(values, ascendingOrder(values), 0, n, ranks, 0);
  const t = 300_000;
  const term = t * t * t - t;
  assert.equal(tieTerm, term + term + term);
  assert.equal(ranks[1], (t + 1) / 2);
  assert.equal(ranks[2], t + 1 + (t + 1) / 2);
  assert.equal(ranks[0], 2 * t + 1 + (t + 1) / 2);
  assert.equal(ranks[n - 1], t + 1);
  // Blocks of unequal sizes, whose sum rounds differently by order: the first-occurrence order is the one taken.
  const sizes = [250_001, 610_007, 400_009];
  const mixed = new Float64Array(sizes.reduce((a, b) => a + b, 0));
  let at = 0;
  for (const [block, size] of sizes.entries()) mixed.fill([7, -1, 4][block], at, (at += size));
  // The values first occur as 7, -1, 4; their numeric order is -1, 4, 7.
  const mixedRanks = new Float64Array(mixed.length);
  const mixedTie = ranksWithTies(mixed, ascendingOrder(mixed), 0, mixed.length, mixedRanks, 0);
  const cube = s => s * s * s - s;
  const firstOccurrence = (cube(sizes[0]) + cube(sizes[1])) + cube(sizes[2]);
  const numeric = (cube(sizes[1]) + cube(sizes[2])) + cube(sizes[0]);
  assert.notEqual(firstOccurrence, numeric, 'the two orders round differently');
  assert.equal(mixedTie, firstOccurrence);
  assert.equal(mixedRanks[0], sizes[1] + sizes[2] + (sizes[0] + 1) / 2);
  assert.equal(mixedRanks[mixed.length - 1], sizes[1] + (sizes[2] + 1) / 2);
});
