/**
 * Pseudobulk differential expression held to edgeR and limma
 * (`stats/pseudobulk.js` `pseudobulkLimma`, `numerics/linear-models/edger.js`,
 * `numerics/linear-models/limma.js`): TMM factors and log-CPM as `normLibSizes(method =
 * "TMM")` and `cpm(log = TRUE, prior.count = 2)`, the per-gene fit as
 * `lmFit`, the moderation as `eBayes(trend = TRUE)` with `fitFDist`, at
 * 1e-6 (p-values relative), on the cases of
 * `tests/fixtures/analysis/pseudobulk-limma-reference.json`, written by
 * `scripts/generate-pseudobulk-limma-reference.R` with R 4.5.3, edgeR 4.10.7
 * and limma 3.68.5: unpaired and paired (`~ donor + group`, donors in one
 * group only left out, or kept with one correlation, `duplicateCorrelation`), library sizes as column sums and as stored totals,
 * the expression filter (`filterByExpr(y, design)`, then the column sums of
 * the genes kept) on and off, and by itself past 10 samples a group, missing
 * units (unequal residual df, a gene with none, a gene measured nowhere),
 * unexpressed genes, a trend knot shoved off its boundary, values that are
 * not counts, an infinite prior df, and two genes (no moderation).
 *
 * Of counts in two groups, what more donors would find
 * (`stats/donor-forecast.js`) as R's `pt(ncp = )` gives it from limma's fit.
 *
 * And to edgeR's quasi-likelihood (`stats/quasi-likelihood.js`), on the cases
 * of `tests/fixtures/numerics/edger-ql-reference.json` that are a design of
 * samples: the numbers at the bars its fits leave are
 * `numerics-edger-ql.test.mjs`'s, here that the analysis asks for those.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { GENE_STANDING, filterByExpr, pseudobulkLimma, smallestGroupOf } from '../assets/js/app/analysis/stats/pseudobulk.js';
import { describePseudobulkModel } from '../assets/js/app/analysis/stats/pseudobulk-words.js';
import { DE_OPTIONS } from '../assets/js/app/analysis/options/de-options.js';
import { saidRefusal } from '../assets/js/app/analysis/shared/run-refusals.js';
import { logCpm, logCpmWorkLength, tmmNormFactors, tmmWorkLength } from '../assets/js/numerics/linear-models/edger.js';
import { ascendingOrderScratch } from '../assets/js/numerics/numeric-order.js';
import { finishSteps } from '../assets/js/app/analysis/shared/concurrency-utils.js';
import { enrichmentSourceOf } from '../assets/js/app/analysis/enrichment/enrichment-source.js';
import { ANY_DIFFERENCE, comparisonOf, partsOf } from '../assets/js/app/analysis/stats/differential-parts.js';
import { comparisonTitle } from '../assets/js/app/analysis/stats/differential-words.js';
import { differentialCSVSteps } from '../assets/js/app/analysis/stats/differential-table.js';
import { aboutComparison, comparedWords, samplesCompared, samplesComparedLines, statisticsOf, statisticsOfRun } from '../assets/js/app/analysis/stats/differential-words.js';
import { rowOfSamples } from '../assets/js/app/analysis/stats/differential-rows.js';
import { naturalSpline } from '../assets/js/numerics/natural-spline.js';
import { forecastDonors, forecastWords, forecastsDonors } from '../assets/js/app/analysis/stats/donor-forecast.js';
import { UNTESTED_SENTENCES } from '../assets/js/app/analysis/stats/differential-run.js';
import { sampleDesign } from '../assets/js/app/analysis/stats/sample-design.js';
import { sampleUnits, unitLibrarySizes } from '../assets/js/app/analysis/stats/sample-units.js';
import { blockCorrelation } from '../assets/js/numerics/linear-models/block-correlation.js';
import { limmaTrend, limmaTrendWorkLength } from '../assets/js/numerics/linear-models/limma-trend.js';
import { LIMMA_REFUSALS, LIMMA_ROW, LIMMA_VALUE, eBayes, limmaRowAt, limmaValueAt, limmaWorkLength, lmFit } from '../assets/js/numerics/linear-models/limma.js';
import { fitOfCase, fitOfDesign, number, numbers } from './helpers/limma-reference.mjs';
import { unitsGiven } from './helpers/sample-units.mjs';

const FIXTURE = new URL('./fixtures/analysis/pseudobulk-limma-reference.json', import.meta.url);
const text = readFileSync(FIXTURE, 'utf8');
const { versions, cases, designs, filterLargeGroups } = JSON.parse(text);
const { cases: quasiLikelihood, responses } = JSON.parse(readFileSync(new URL('./fixtures/numerics/edger-ql-reference.json', import.meta.url), 'utf8'));

function close(actual, expected, label, { relative = false, within = 1e-6 } = {}) {
  if (Number.isNaN(expected)) {
    assert.ok(Number.isNaN(actual), `${label}: ${actual}, expected NA`);
    return;
  }
  if (!Number.isFinite(expected)) {
    assert.equal(actual, expected, label);
    return;
  }
  const scale = relative ? Math.max(Math.abs(expected), 1e-300) : Math.max(1, Math.abs(expected));
  assert.ok(Math.abs(actual - expected) <= within * scale, `${label}: ${actual}, R ${expected}`);
}

/** The fit's design as the app builds it: intercept, the donors past the first (paired), the group (1 for A). */
function designOf(input, fitUnits) {
  const design = [];
  const donors = input.paired ? [...new Set(fitUnits.map(unit => input.samples[unit]))].sort((a, b) => a - b) : [];
  const columns = 2 + Math.max(donors.length - 1, 0);
  for (const unit of fitUnits) {
    const row = new Array(columns).fill(0);
    row[0] = 1;
    const donor = donors.indexOf(input.samples[unit]);
    if (donor > 0) row[donor] = 1;
    if (input.sides[unit] === 1) row[columns - 1] = 1;
    design.push(...row);
  }
  return { design: Float64Array.from(design), columns };
}

test('the reference is the one the R script wrote, by edgeR 4.10.7 and limma 3.68.5', () => {
  assert.deepEqual(versions, { R: '4.5.3', edgeR: '4.10.7', limma: '3.68.5' });
  assert.equal(cases.length, 7);
  // The expression filter is held to R where it leaves genes out: with column sums and with stored totals, paired.
  const filtered = cases.filter(({ input, expected }) => input.filterByExpression && expected.filterKeep.length < input.genes);
  assert.deepEqual(filtered.map(({ input }) => [input.paired, input.unitLibraries === null]), [[false, true], [true, false]]);
});

/** A comparison of two groups as a run hands it on: its genes' rows, and what its summary says of its samples. */
function comparisonOfFit(genes, model, { samples, pairs = 0, kept = 0 }) {
  const results = Array.from(genes.pValue, (_, at) => rowOfSamples(`G${at}`, genes, at, 'groups'));
  return { results, summary: { question: 'groups', replicates: { test: 'limma-trend', change: 0, samples, pairs, kept, model } } };
}

/** What more donors would find, held to R's. */
function holdForecast(comparison, expected) {
  assert.ok(forecastsDonors(comparison.summary));
  for (const { change, threshold, today, donors, share } of expected) {
    const forecast = forecastDonors(comparison, { change, threshold });
    close(forecast.today, today, `found today of ${change}-fold changes`, { within: 2e-5 });
    donors.forEach((count, at) => close(forecast.curve.share[forecast.curve.donors.indexOf(count)], share[at], `found with ${count} donors`, { within: 2e-5 }));
    const { twice, curve } = forecast;
    assert.equal(twice.share, curve.share[curve.donors.indexOf(twice.donors)], 'twice as many is a point of the curve');
  }
}

for (const { name, input, expected } of cases) {
  test(`edgeR and limma: ${name}`, () => {
    const fitUnits = expected.fitUnits;
    const fitCount = fitUnits.length;
    const sums = numbers(input.sums);
    // Counts of a gene some of a unit's measured cells have no value of: 0 for the filter and TMM.
    const measured = numbers(input.measured);
    const cellsOf = unit => Math.max(...measured.filter((_, at) => at % input.units === unit));
    const fitSums = new Float64Array(input.genes * fitCount);
    for (let gene = 0; gene < input.genes; gene++) {
      fitUnits.forEach((unit, k) => {
        const at = gene * input.units + unit;
        fitSums[gene * fitCount + k] = measured[at] === cellsOf(unit) ? sums[at] : 0;
      });
    }
    const { design, columns } = designOf(input, fitUnits);
    // edgeR: the expression filter, library sizes, TMM factors, log-CPM.
    if (input.counts) {
      const libraries = numbers(expected.librarySizes);
      const columnSums = genes => Float64Array.from({ length: fitCount }, (_, k) => genes.reduce((sum, gene) => sum + fitSums[gene * fitCount + k], 0));
      const every = Array.from({ length: input.genes }, (_, gene) => gene);
      // filterByExpr(y, design) on the units' library sizes: every gene's column sums, or the stored totals.
      const filtered = filterByExpr(fitSums, input.genes, fitCount, input.unitLibraries === null ? columnSums(every) : Float64Array.from(fitUnits, unit => number(input.unitLibraries[unit])), smallestGroupOf(design, fitCount, columns));
      const passed = input.filterByExpression ? every.filter(gene => filtered.keep[gene] === 1) : every;
      assert.deepEqual(passed, expected.filterKeep, 'the genes the expression filter keeps');
      if (input.unitLibraries === null) columnSums(passed).forEach((sum, k) => close(sum, libraries[k], `column sum ${k}`));
      const rowSums = new Float64Array(passed.length * fitCount);
      passed.forEach((gene, row) => rowSums.set(fitSums.subarray(gene * fitCount, (gene + 1) * fitCount), row * fitCount));
      const factors = new Float64Array(fitCount);
      const scratch = ascendingOrderScratch(passed.length);
      tmmNormFactors(rowSums, passed.length, fitCount, libraries, factors, new Float64Array(tmmWorkLength(passed.length, fitCount)), new Uint32Array(scratch.order), new Uint32Array(scratch.keys));
      factors.forEach((factor, k) => close(factor, expected.normFactors[k], `TMM factor ${k}`));
      const values = new Float64Array(passed.length * fitCount);
      logCpm(rowSums, passed.length, fitCount, libraries, expected.normFactors, values, new Float64Array(logCpmWorkLength(fitCount)));
      const expectedValues = numbers(expected.values);
      passed.forEach((gene, row) => {
        for (let k = 0; k < fitCount; k++) {
          const want = expectedValues[gene * fitCount + k];
          if (!Number.isNaN(want)) close(values[row * fitCount + k], want, `log-CPM of gene ${gene}, unit ${k}`);
        }
      });
    }
    // limma on R's own values: lmFit, then eBayes.
    const keep = expected.keep;
    const allValues = numbers(expected.values);
    const values = new Float64Array(keep.length * fitCount);
    keep.forEach((gene, row) => values.set(allValues.subarray(gene * fitCount, (gene + 1) * fitCount), row * fitCount));
    const work = new Float64Array(limmaWorkLength(keep.length, fitCount, columns));
    const fitted = (key, at) => work[limmaRowAt(LIMMA_ROW[key], keep.length) + at];
    lmFit(values, keep.length, fitCount, design, columns, 1, work);
    for (const key of ['coefficient', 'stdevUnscaled', 'sigma', 'dfResidual', 'Amean']) {
      keep.forEach((gene, at) => close(fitted(key, at), number(expected[key][at]), `${key} of gene ${gene}`));
    }
    eBayes(work, keep.length, fitCount, columns, 1);
    close(work[limmaValueAt(LIMMA_VALUE.dfPrior, keep.length)], number(expected.dfPrior[0]), 'prior df');
    for (const key of ['s2Prior', 's2Post', 't', 'dfTotal']) {
      keep.forEach((gene, at) => close(fitted(key, at), number(expected[key][at]), `${key} of gene ${gene}`));
    }
    keep.forEach((gene, at) => close(fitted('pValue', at), number(expected.pValue[at]), `p of gene ${gene}`, { relative: true }));

    // The whole fit from the units' sums, as the analysis runs it.
    const { genes, model } = fitOfCase(input);
    const kept = new Set(keep);
    const passedFilter = new Set(expected.filterKeep);
    for (let gene = 0; gene < input.genes; gene++) {
      const row = keep.indexOf(gene);
      const standing = kept.has(gene) ? 'fit' : passedFilter.has(gene) ? 'notExpressed' : 'filteredOut';
      assert.equal(genes.standing[gene], GENE_STANDING[standing], `gene ${gene}: ${standing}`);
      if (row < 0) {
        assert.ok(Number.isNaN(genes.pValue[gene]), `gene ${gene} untested`);
        continue;
      }
      close(genes.statistic[gene], number(expected.t[row]), `moderated t of gene ${gene}`);
      close(genes.pValue[gene], number(expected.pValue[row]), `p of gene ${gene}`, { relative: true });
      if (input.counts) close(genes.log2FoldChange[gene], number(expected.coefficient[row]), `log2 fold change of gene ${gene}`);
    }
    close(model.priorDf ?? Infinity, number(expected.dfPrior[0]), 'model prior df');
    if (model.priorTrend !== null) {
      // Its values at a few knots are the whole trend: every gene's prior is read back from them.
      const logVariance = naturalSpline(model.priorTrend.at, model.priorTrend.logVariance);
      keep.forEach((gene, at) => close(Math.exp(logVariance(number(expected.Amean[at]))), number(expected.s2Prior[at]), `prior variance of gene ${gene} by the trend`));
    }
    if (expected.forecast !== undefined) {
      const held = [1, 2].map(side => fitUnits.filter(unit => input.sides[unit] === side).length);
      holdForecast(comparisonOfFit(genes, model, { samples: held, pairs: input.paired ? held[0] : 0 }), expected.forecast);
    }
    assert.equal(model.columns, columns);
    assert.equal(model.samples, fitCount);
    assert.equal(model.genesFit, keep.length);
    assert.equal(model.genesNotExpressed, expected.filterKeep.length - keep.length);
    assert.equal(model.filter?.kept ?? null, input.counts && input.filterByExpression ? expected.filterKeep.length : null);
    if (input.counts) {
      assert.equal(model.libraries, input.unitLibraries === null ? 'column sums' : 'stored totals');
      model.normFactors.forEach((factor, k) => close(factor, expected.normFactors[k], `model factor ${k}`));
    } else {
      assert.equal(model.libraries, null);
      assert.equal(model.normFactors, null);
    }
  });
}

for (const { name, input, expected } of designs) {
  test(`limma: ${name}`, () => {
    const { question, change } = input;
    const { design, genes: found, model } = fitOfDesign(input);
    assert.deepEqual([...design.fitUnits], expected.fitUnits);
    assert.deepEqual([design.adjusted, design.saysNothing], [input.covariates.map(({ name: of }) => of), []]);
    const several = question === 'any';
    assert.equal(design.tested > 1, several);

    // limma on R's own values.
    const [genes, samples] = [expected.keep.length, expected.fitUnits.length];
    const values = new Float64Array(genes * samples);
    const allValues = numbers(expected.values);
    expected.keep.forEach((gene, row) => values.set(allValues.subarray(gene * samples, (gene + 1) * samples), row * samples));
    const work = new Float64Array(limmaTrendWorkLength(genes, samples, design.columns));
    const coefficients = several ? new Float64Array(genes * design.tested) : null;
    const kept = input.alone === 'kept';
    assert.equal(design.blocks !== null, kept);
    const { correlation } = limmaTrend(values, genes, samples, design.matrix, design.columns, design.tested, work, { change, coefficients, blocks: design.blocks });
    if (kept) {
      close(correlation, expected.correlation, 'the correlation of a donor\'s samples');
      expected.keep.forEach((gene, row) => close(
        blockCorrelation(values.subarray(row * samples, (row + 1) * samples), 1, samples, design.matrix, design.columns, design.blocks),
        expected.correlations[row], `that of gene ${gene}`, { within: 1e-5 }
      ));
    } else assert.equal(correlation, null);
    const fitted = (key, at) => work[limmaRowAt(LIMMA_ROW[key], genes) + at];
    close(work[limmaValueAt(LIMMA_VALUE.dfPrior, genes)], number(expected.dfPrior[0]), 'prior df');
    for (let at = 0; at < genes; at++) {
      for (const key of ['sigma', 'dfResidual', 'Amean', 's2Prior', 's2Post', 'dfTotal', ...(several ? ['F'] : ['coefficient', 'stdevUnscaled', 't'])]) {
        close(fitted(key, at), number(expected[key][at]), `${key} of gene ${expected.keep[at]}`);
      }
      for (let k = 0; several && k < design.tested; k++) close(coefficients[at * design.tested + k], expected.coefficients[at * design.tested + k], `coefficient ${k} of gene ${expected.keep[at]}`);
      close(fitted('pValue', at), number(expected.pValue[at]), `p of gene ${expected.keep[at]}`, { relative: true });
    }

    // The whole fit from the units' sums, as the analysis runs it.
    assert.deepEqual([...found.standing.keys()].filter(gene => found.standing[gene] === GENE_STANDING.fit), expected.keep);
    assert.deepEqual([model.tested, model.change, model.columns], [design.tested, change, design.columns]);
    if (expected.forecast !== undefined) holdForecast(comparisonOfFit(found, model, design), expected.forecast);
    expected.keep.forEach((gene, row) => {
      close(found.statistic[gene], number((several ? expected.F : expected.t)[row]), `statistic of gene ${gene}`);
      close(found.pValue[gene], number(expected.pValue[row]), `p of gene ${gene}`, { relative: true });
      if (!several) {
        close(found.log2FoldChange[gene], number(expected.coefficient[row]), `effect of gene ${gene}`);
        return;
      }
      // Any difference: the group highest in the fit less the one lowest, the first group's own coefficient 0.
      const estimates = [0, ...expected.coefficients.slice(row * design.tested, (row + 1) * design.tested)];
      const [high, low] = [Math.max(...estimates), Math.min(...estimates)];
      close(found.log2FoldChange[gene], high - low, `spread of gene ${gene}`);
      assert.deepEqual([found.highest[gene], found.lowest[gene]], [estimates.indexOf(high), estimates.indexOf(low)]);
    });
  });
}

test('a paired fit leaves out the donors in one group only; library sizes are the samples\' stored totals summed', () => {
  // Cells: A donors 0, 1, 2; B donors 0, 1, 3.
  const codes = Uint8Array.of(0, 1, 2, 0, 1, 3);
  const units = sampleUnits({ groups: [Uint32Array.of(0, 1, 2), Uint32Array.of(3, 4, 5)], samples: { codes, missingCode: 255 }, pointCount: 6, minCellsPerSample: 1 });
  const { design } = sampleDesign({ question: 'groups', units, paired: true });
  assert.deepEqual([[...design.fitUnits], design.pairs, design.unpaired, design.kept, design.blocks], [[0, 1, 3, 4], 2, 2, 0, null]);
  // Kept, they are fit too: the donor is no term of the model, and each unit's says whose samples are alike.
  const { design: every } = sampleDesign({ question: 'groups', units, paired: true, keepUnpaired: true });
  assert.deepEqual([[...every.fitUnits], every.pairs, every.unpaired, every.kept, [...every.blocks], every.columns], [[0, 1, 2, 3, 4, 5], 2, 0, 2, [0, 1, 2, 0, 1, 3], 2]);
  // Nothing to keep beside the pairs: the paired model itself.
  const both = sampleUnits({ groups: [Uint32Array.of(0, 1), Uint32Array.of(3, 4)], samples: { codes, missingCode: 255 }, pointCount: 6, minCellsPerSample: 1 });
  const [asked, plain] = [true, false].map(keepUnpaired => sampleDesign({ question: 'groups', units: both, paired: true, keepUnpaired }).design);
  assert.deepEqual(asked, plain);
  assert.deepEqual([...unitLibrarySizes(units, Float64Array.of(10, 20, NaN, 40, 50, 60))], [10, 20, 0, 40, 50, 60]);
  // A paired case of the reference has 10 units, 8 of them fit.
  const paired = cases.find(({ input }) => input.paired);
  assert.equal(fitOfCase(paired.input).model.samples, 8);
});

test('a sample without counts or stored totals has no library size, and is refused', () => {
  const { input } = cases[0];
  const sums = numbers(input.sums);
  for (let gene = 0; gene < input.genes; gene++) sums[gene * input.units] = 0;
  assert.throws(() => fitOfCase({ ...input, sums: Array.from(sums) }), { code: 'pseudobulk-sample-no-counts' });
  const libraries = new Array(input.units).fill(1000);
  libraries[2] = 0;
  assert.throws(() => fitOfCase({ ...input, unitLibraries: libraries }), { code: 'pseudobulk-sample-no-totals' });
});

test('samples that differ by what adding their cells up rounds by have no variance to test against, whatever is asked of them', () => {
  const genes = 60;
  const alike = (units, { counts }) => ({
    genes, units, counts, unitLibraries: null, minCellsPerSample: 10, filterByExpression: false,
    // Counts: the same shares of a gene at three depths. Values: one value added up over more cells in each sample.
    sums: Array.from({ length: genes * units }, (_, at) => {
      const [gene, unit] = [Math.floor(at / units), at % units];
      if (counts) return (10 + 13 * gene) * (1 + unit % 3);
      const cells = 30 + 7 * unit;
      let sum = 0;
      for (let cell = 0; cell < cells; cell++) sum += Math.fround(0.1 + 0.37 * gene);
      return (sum / cells) * 30;
    }),
    expressing: new Array(genes * units).fill(30),
  });
  const refused = { name: 'KernelRefusal', code: LIMMA_REFUSALS.noPriorVariance };
  const [sides, samples] = [[1, 1, 1, 1, 2, 2, 2, 2], [0, 1, 2, 3, 4, 5, 6, 7]];
  const values = { ...alike(8, { counts: false }), measured: new Array(genes * 8).fill(30), sides };
  assert.throws(() => fitOfCase({ ...values, samples, paired: false }), refused);
  assert.throws(() => fitOfCase({ ...values, samples: [0, 1, 2, 3, 0, 1, 2, 3], paired: true }), refused);
  // One gene that varies is enough for a fit.
  const varies = values.sums.with(3, values.sums[3] * 1.5);
  assert.ok(fitOfCase({ ...values, sums: varies, samples, paired: false }).genes.pValue.some(Number.isFinite));
  const plain = { ...alike(8, { counts: true }), measured: 30, covariates: [], number: null, paired: false, alone: 'left', change: 0, question: 'groups', groups: ['A', 'B'], unitGroup: sides.map(side => side - 1), samples };
  assert.throws(() => fitOfDesign(plain), refused);
  assert.throws(() => fitOfDesign({ ...plain, change: 0.5 }), refused);
  assert.throws(() => fitOfDesign({ ...plain, covariates: [{ name: 'sex', number: false, ofUnit: [0, 1, 0, 1, 0, 1, 0, 1] }] }), refused);
  assert.throws(() => fitOfDesign({ ...plain, question: 'number', groups: ['A'], unitGroup: new Array(8).fill(0), number: [1, 2, 3, 5, 7, 9, 11, 14] }), refused);
  assert.throws(() => fitOfDesign({ ...plain, ...alike(9, { counts: true }), question: 'any', groups: ['A', 'B', 'C'], unitGroup: [0, 0, 0, 1, 1, 1, 2, 2, 2], samples: [0, 1, 2, 3, 4, 5, 6, 7, 8] }), refused);
  assert.throws(() => fitOfDesign({ ...plain, ...alike(9, { counts: true }), unitGroup: [0, 0, 0, 0, 0, 1, 1, 1, 1], samples: [0, 1, 2, 3, 4, 0, 1, 2, 5], paired: true, alone: 'kept' }), refused);
});

test('counts with no value of a gene in some of a sample\'s cells: the sample is missing for that gene, and column sums are no library', () => {
  const { input } = cases[0];
  // Gene 3 has a value in 20 of the 30 cells of sample 1, past the minimum of 10.
  const measured = numbers(input.measured);
  measured[3 * input.units + 1] = 20;
  const short = { ...input, measured: Array.from(measured), filterByExpression: false };
  assert.throws(() => fitOfCase(short), error => error.code === 'pseudobulk-library-missing-values' && /total_counts/.test(saidRefusal(error).message));
  const libraries = Array.from({ length: input.units }, (_, unit) => numbers(input.sums).reduce((sum, value, at) => (at % input.units === unit ? sum + value : sum), 0));
  const { genes } = fitOfCase({ ...short, unitLibraries: libraries });
  const fitOfGene = gene => [...genes.unitsByGroup.subarray(gene * 2, gene * 2 + 2), genes.missingUnits[gene]];
  assert.deepEqual([fitOfGene(3), fitOfGene(2)], [[3, 5, 1], [4, 5, 0]]);
  // As a sample that measured the gene in no cell.
  measured[3 * input.units + 1] = 0;
  const sums = numbers(input.sums);
  sums[3 * input.units + 1] = 0;
  const none = fitOfCase({ ...short, measured: Array.from(measured), sums: Array.from(sums), unitLibraries: libraries });
  for (const key of ['log2FoldChange', 'statistic', 'pValue', 'meanByGroup']) assert.deepEqual(genes[key], none.genes[key], key);
});

test('past 10 samples a group, the expression filter eases the samples a gene must pass in as edgeR does', () => {
  const { genes, units, sums, sides, filterKeep } = filterLargeGroups;
  const counts = Float64Array.from(sums);
  const every = sides.map((_, unit) => unit);
  const libraries = Float64Array.from({ length: units }, (_, unit) => counts.reduce((sum, value, at) => (at % units === unit ? sum + value : sum), 0));
  const { design, columns } = designOf({ paired: false, sides, samples: every }, every);
  const filter = filterByExpr(counts, genes, units, libraries, smallestGroupOf(design, units, columns));
  // Groups of 14 and 15: 10 + 0.7 × 4 samples, so counted in 13 a gene stays and in 12 it goes.
  assert.ok(Math.abs(filter.minSamples - 12.8) < 1e-9);
  assert.deepEqual([...filter.keep.keys()].filter(gene => filter.keep[gene] === 1), filterKeep);
  assert.deepEqual([filter.keep[20], filter.keep[21]], [1, 0]);
});

test('the expression filter refuses a fit it leaves nothing for, saying the way out', () => {
  const { input } = cases[0];
  // Every count in the last gene, which one sample alone holds: that sample keeps nothing once the filter ran.
  const sums = numbers(input.sums);
  for (let gene = 0; gene < input.genes; gene++) sums[gene * input.units] = gene === input.genes - 1 ? 400 : 0;
  const alone = { ...input, sums: Array.from(sums) };
  assert.throws(() => fitOfCase(alone), error => error.code === 'pseudobulk-sample-no-counts-kept' && saidRefusal(error).message.includes(DE_OPTIONS.entry('filterByExpression').label));
  assert.equal(fitOfCase({ ...alone, filterByExpression: false }).model.samples, input.units);
  // One count a gene and sample: no gene reaches 15 counts.
  const few = { ...input, sums: Array.from(sums, () => 1) };
  assert.throws(() => fitOfCase(few), error => error.code === 'pseudobulk-filter-keeps-none' && /in 4 samples/.test(saidRefusal(error).message));
});

/**
 * A dataset of cells whose samples' sums are a case's: each unit 30 cells,
 * its first cell holding the unit's count of every gene, the rest 0; with
 * stored totals, the unit's library on its first cell.
 */
function datasetOf(input) {
  const cellsPerUnit = 30;
  const pointCount = input.units * cellsPerUnit;
  const sums = numbers(input.sums);
  /** A number of each unit, for each of its cells. */
  const ofCells = valueOf => Float64Array.from({ length: pointCount }, (_, cell) => valueOf(Math.floor(cell / cellsPerUnit)));
  const columns = Object.fromEntries(Array.from({ length: input.genes }, (_, gene) => {
    const column = new Float32Array(pointCount);
    for (let unit = 0; unit < input.units; unit++) column[unit * cellsPerUnit] = sums[gene * input.units + unit];
    return [`g${gene}`, column];
  }));
  const groupOf = input.unitGroup ?? input.sides.map(side => side - 1);
  const names = input.groups ?? ['A', 'B'];
  return {
    pointCount, columns, geneNames: Object.keys(columns), ofCells,
    groups: names.map((name, group) => ({ name, cells: Uint32Array.from([...ofCells(unit => groupOf[unit]).entries()].flatMap(([cell, of]) => (of === group ? [cell] : []))) })),
  };
}

/**
 * The analysis run on a case's dataset, asked what the case asks.
 * `categoryOfUnit` tests each category by itself (`{field, names, ofUnit}`);
 * `onlyUnits` keeps the groups to some units; `readUnits`: genes are read for
 * the cells of the first so many units alone; `workers` computes as a pool
 * of so many does, its answers in another order than asked.
 */
async function runDifferential(input, { geneList = null, donorOfSample = null, categories = null, within = null, onlyUnits = null, readUnits = null, workers = 0, job = null, onTask = () => {} } = {}) {
  const { MultiVariableAnalysis } = await import('../assets/js/app/analysis/stats/multi-variable-analysis.js');
  const { executeOperation } = await import('../assets/js/app/analysis/operations/operation-handlers.js');
  const data = datasetOf(input);
  const { question = 'groups' } = input;
  const codes = Uint8Array.from(data.ofCells(unit => input.samples[unit]));
  const analysis = Object.create(MultiVariableAnalysis.prototype);
  analysis.dataLayer = {
    state: { pointCount: data.pointCount },
    resolveExpressionMatrix: () => ({ matrix: 'X', read: null, label: 'Mapped (X)' }),
    geneCellsOf: async () => (readUnits === null ? null : { cells: readUnits * (data.pointCount / input.units), of: data.pointCount }),
    matrixHoldsCounts: () => input.counts ?? true,
    async getGeneKeys() { return data.geneNames; },
    getAvailableVariables: () => data.geneNames.map(key => ({ key })),
    async readGeneColumn(gene) { return { fieldIndex: 0, values: data.columns[gene], owned: false }; },
  };
  let asked = 0;
  analysis._getComputeManager = async () => ({
    selectBackend: () => (workers === 0 ? 'cpu' : 'worker'),
    getStatus: () => ({ worker: { stats: { poolSize: workers } } }),
    workerPool: () => null,
    async broadcast(operation, payloadFor) { return [executeOperation(operation, payloadFor(0))]; },
    async execute(operation, payload) {
      // The answers of a pool come in any order: here the earlier ones of every five last.
      for (let turns = workers === 0 ? 0 : 5 - (asked++ % 5); turns > 0; turns--) await null;
      onTask(payload);
      return executeOperation(operation, payload);
    },
  });
  const unitIn = data.ofCells(unit => (onlyUnits === null || onlyUnits(unit) ? 1 : 0));
  return analysis.differentialAcrossSamples({
    question, job, reference: input.reference ?? false,
    groups: data.groups.map(({ name, cells }) => ({ name, cells: cells.filter(cell => unitIn[cell] === 1) })),
    geneList,
    responses: input.responses ?? null,
    number: (input.number ?? null) !== null ? { name: 'age', values: data.ofCells(unit => input.number[unit] ?? NaN) } : null,
    covariates: (input.covariates ?? []).map(({ name, number: isNumber, ofUnit }) => (isNumber
      ? { name, values: data.ofCells(unit => ofUnit[unit] ?? NaN) }
      : { name, codes: Uint8Array.from(data.ofCells(unit => ofUnit[unit] ?? 255)), missingCode: 255, categories: ['a', 'b', 'c'] })),
    categories: categories === null ? null : { field: categories.field, names: categories.names, codes: Int32Array.from(data.ofCells(unit => categories.ofUnit[unit])) },
    change: input.change ?? 0,
    replicates: {
      name: 'sample', codes, categories: Array.from({ length: Math.max(...input.samples) + 1 }, (_, sample) => `S${sample}`), missingCode: 255,
      minCellsPerSample: input.minCellsPerSample ?? 10, filterByExpression: input.filterByExpression,
      mayShare: donorOfSample === null ? [] : [{ field: 'donor', of: 'donor', codes: codes.map(donorOfSample), categories: data.geneNames }],
    },
    within,
    paired: input.paired,
    keepUnpaired: input.alone === 'kept',
    test: input.test ?? 'limma-trend',
    cellTotals: (input.unitLibraries ?? null) === null ? null : { field: 'total_counts', totals: data.ofCells(unit => number(input.unitLibraries[unit])).map((total, cell) => (cell % 30 === 0 ? total : 0)) },
  });
}

test('differential expression with replicates streams every gene, fits once, and reports the genes asked for', async () => {
  for (const index of [0, 3]) {
    const { input, expected } = cases[index];
    const result = await runDifferential(input);
    const model = result.summary.replicates.model;
    assert.match(describePseudobulkModel(result.summary), input.paired ? /^limma lmFit ~ donor \+ group over the 4 samples of sample in both groups/ : /^limma lmFit ~ group over 9 samples of sample, then eBayes\(trend = TRUE\)/);
    assert.equal(model.libraries, input.unitLibraries === null ? 'column sums' : 'stored totals');
    assert.equal(model.libraryField, input.unitLibraries === null ? null : 'total_counts');
    assert.deepEqual(result.summary.foldChange, { mode: 'log2cpm', base: null, by: null });
    assert.equal(result.summary.method, 'pseudobulk');
    assert.equal(result.summary.replicates.paired, input.paired);
    assert.equal(result.summary.genesTested, expected.keep.length);
    for (const [row, gene] of expected.keep.entries()) {
      const entry = result.results.find(candidate => candidate.gene === `g${gene}`);
      close(entry.score, number(expected.t[row]), `${input.paired ? 'paired' : 'unpaired'} t of g${gene}`);
      close(entry.pValue, number(expected.pValue[row]), `p of g${gene}`, { relative: true });
      close(entry.log2FoldChange, number(expected.coefficient[row]), `log2 fold change of g${gene}`);
    }
    // A gene of no count: left out by the expression filter where it applies, else as not expressed.
    const unexpressed = result.results.find(candidate => candidate.gene === `g${input.genes - 1}`);
    assert.equal(unexpressed.error, input.filterByExpression ? 'Left out by the expression filter (edgeR filterByExpr)' : 'Not expressed in any sample compared');
    // Asking for three genes: their rows only, the fit (and its prior) of every gene.
    const asked = expected.keep.slice(0, 3).map(gene => `g${gene}`);
    const subset = await runDifferential(input, { geneList: asked });
    assert.deepEqual(subset.results.map(entry => entry.gene).sort(), [...asked].sort());
    for (const entry of subset.results) {
      const row = expected.keep.indexOf(Number(entry.gene.slice(1)));
      close(entry.score, number(expected.t[row]), `subset t of ${entry.gene}`);
    }
    assert.equal(subset.summary.replicates.model.genesFit, expected.keep.length);
  }
});

test('any difference, a number, fields adjusted for and a smallest change: the analysis answers what limma does', async () => {
  for (const { name, input, expected } of designs) {
    const { results, summary } = await runDifferential(input);
    const { question } = input;
    const byGene = new Map(results.map(row => [row.gene, row]));
    assert.equal(summary.genesTested, expected.keep.length, name);
    assert.deepEqual([summary.question, summary.replicates.adjusted, summary.replicates.model.samples], [question, input.covariates.map(({ name: of }) => of), expected.fitUnits.length], name);
    // The sample without an age is no part of the model, and the result can say so.
    assert.equal(summary.replicates.withoutValue, expected.fitUnits.length < input.units && !input.paired ? 1 : 0, name);
    expected.keep.forEach((gene, at) => {
      const row = byGene.get(`g${gene}`);
      close(row.score, number((question === 'any' ? expected.F : expected.t)[at]), `${name}: statistic of g${gene}`);
      close(row.pValue, number(expected.pValue[at]), `${name}: p of g${gene}`, { relative: true });
    });
  }
});

test('several groups with a reference: each other one over it is what topTable and topTreat give for its coefficient, beside the test of them all', async () => {
  const several = designs.filter(({ input }) => input.question === 'any');
  assert.equal(several.length, 3);
  for (const { name, input, expected } of several) {
    const [run, beyond, plain] = [await runDifferential({ ...input, reference: true }), await runDifferential({ ...input, reference: true, change: 0.5 }), await runDifferential(input)];
    const [first, ...others] = input.groups;
    assert.deepEqual([run.reference, run.against.map(({ name: group }) => group)], [first, others], name);
    // The single test is that of a run without a reference, whatever change the comparisons are held to.
    const anyOf = full => comparisonOf(full, { category: null, group: ANY_DIFFERENCE });
    const tested = plain.results.filter(({ pValue }) => Number.isFinite(pValue));
    assert.deepEqual([anyOf(run).results, anyOf(beyond).results], [tested, tested], name);
    others.forEach((group, k) => {
      const { results, summary } = comparisonOf(run, { category: null, group });
      const [byGene, past] = [results, comparisonOf(beyond, { category: null, group }).results].map(rows => new Map(rows.map(row => [row.gene, row])));
      const [r, anyByGene] = [expected.against[k], new Map(tested.map(row => [row.gene, row]))];
      assert.equal(summary.genesTested, expected.keep.length, `${name}: ${group}`);
      expected.keep.forEach((gene, at) => {
        const row = byGene.get(`g${gene}`);
        close(row.log2FoldChange, r.logFC[at], `${name}: change of g${gene} in ${group}`);
        close(row.score, r.t[at], `${name}: t of g${gene} in ${group}`);
        for (const [key, value] of [['pValue', r.pValue[at]], ['adjustedPValue', r.adjusted[at]]]) close(row[key], value, `${name}: ${key} of g${gene} in ${group}`, { relative: true });
        close(past.get(`g${gene}`).pValue, r.pBeyondHalf[at], `${name}: p of g${gene} beyond a half in ${group}`, { relative: true });
        const { pValue, adjustedPValue } = anyByGene.get(`g${gene}`);
        assert.deepEqual([row.pValueOfAny, row.adjustedPValueOfAny], [pValue, adjustedPValue], `g${gene}`);
      });
      // What it says of itself: two groups, their samples, and the groups beside them in the model.
      const { groupAName, groupBName, replicates } = summary;
      const samplesOf = place => expected.fitUnits.filter(unit => input.unitGroup[unit] === place).length;
      assert.deepEqual([groupAName, groupBName, replicates.samples, replicates.beside], [group, first, [samplesOf(k + 1), samplesOf(0)], others.filter(other => other !== group)]);
      assert.equal(comparisonTitle(summary), `${group} over ${first}`);
      assert.match(describePseudobulkModel(summary), new RegExp(`moderated t of the coefficient of ${group} over ${first} on d \\+ d0 df`));
      assert.equal(forecastsDonors(summary), false, 'the forecast is of a model of two groups');
    });
  }
});

/** What edgeR's quasi-likelihood says of a case of its reference, as the analysis is to say it: a gene's statistic, p and change (an F edgeR has below 0 by rounding is 0). */
function quasiLikelihoodExpected({ input: { rows, tested }, expected }, question) {
  return (row) => {
    const changes = Array.from({ length: tested }, (_, column) => expected.logFC[column * rows + row]);
    const estimates = [0, ...changes];
    return question === 'any'
      ? { statistic: expected.F[row], pValue: expected.pValue[row], change: Math.max(...estimates) - Math.min(...estimates), highest: estimates.indexOf(Math.max(...estimates)) }
      : { statistic: Math.sign(changes[0]) * Math.sqrt(Math.max(0, expected.F[row])), pValue: expected.pValue[row], change: changes[0] };
  };
}

/** Each group over the reference as `glmQLFTest` gives its one coefficient, on the dispersions of the model of every group; the test of them all as it is without a reference. */
async function holdAgainst(input, against, keep, ofAll) {
  const run = await runDifferential(input);
  assert.deepEqual(comparisonOf(run, { category: null, group: ANY_DIFFERENCE }).results, ofAll.filter(({ pValue }) => Number.isFinite(pValue)));
  input.groups.slice(1).forEach((group, k) => {
    const byGene = new Map(comparisonOf(run, { category: null, group }).results.map(row => [row.gene, row]));
    keep.forEach((gene, at) => {
      const row = byGene.get(`g${gene}`);
      close(row.log2FoldChange, against[k].logFC[at], `change of g${gene} in ${group}`, { within: 4e-4 });
      close(row.pValue, against[k].pValue[at], `p of g${gene} in ${group}`, { within: 1.5e-4 });
      close(row.score ** 2, Math.max(0, against[k].F[at]), `F of g${gene} in ${group}`, { within: 3e-5 });
    });
  });
}

test('edgeR\'s quasi-likelihood of the samples\' counts: the analysis answers what edgeR does, for each question', async () => {
  const asked = designs.filter(({ input }) => input.change === 0 && input.alone !== 'kept');
  assert.deepEqual([...new Set(asked.map(({ input }) => input.question))], ['groups', 'any', 'number']);
  for (const { name, input, expected: { keep, fitUnits } } of asked) {
    const reference = quasiLikelihood.find(held => held.name === `design: ${name}`);
    const { results, summary } = await runDifferential({ ...input, test: 'quasi-likelihood' });
    const byGene = new Map(results.map(row => [row.gene, row]));
    const expectedOf = quasiLikelihoodExpected(reference, input.question);
    const { model } = summary.replicates;
    assert.deepEqual([summary.genesTested, model.genesFit, model.samples, model.tested], [keep.length, keep.length, fitUnits.length, reference.input.tested], name);
    close(model.dispersion.common, Number(reference.expected.commonDispersion), `${name}: common dispersion`, { within: 3e-5 });
    keep.forEach((gene, at) => {
      const row = byGene.get(`g${gene}`);
      const want = expectedOf(at);
      close(row.log2FoldChange, want.change, `${name}: change of g${gene}`, { within: 4e-4 });
      close(row.pValue, want.pValue, `${name}: p of g${gene}`, { within: 1.5e-4 });
      close(row.score ** 2, want.statistic ** 2, `${name}: F of g${gene}`, { within: 3e-5 });
      if (input.question === 'any') assert.equal(row.highest, want.highest, `${name}: g${gene}`);
      else if (row.score !== 0) assert.equal(Math.sign(row.score), Math.sign(row.log2FoldChange), `${name}: the statistic of g${gene} has its change's sign`);
    });
    if (input.question === 'any') await holdAgainst({ ...input, test: 'quasi-likelihood', reference: true }, reference.expected.against, keep, results);
    assert.match(describePseudobulkModel(summary), /^edgeR estimateDisp, then glmQLFit\(robust = TRUE\) in its edgeR 3 form and glmQLFTest ~ .* over .*quasi-dispersions moderated/);
  }
});

test('what two groups differ by, or a number changes by, in one category less that in another: the analysis answers what edgeR does, however the donors gave their samples', async () => {
  const told = [];
  for (const { name, input, expected } of responses) {
    const { results, summary } = await runDifferential(input);
    const { model, donors, adjusted } = summary.replicates;
    const byGene = new Map(results.map(row => [row.gene, row]));
    assert.deepEqual([summary.genesTested, model.genesFit, model.samples, model.tested, model.columns], [expected.keep.length, expected.keep.length, expected.fitUnits.length, 1, expected.columns], name);
    assert.deepEqual(adjusted, input.covariates.map(({ name: of }) => of), name);
    close(model.dispersion.common, Number(expected.commonDispersion), `${name}: common dispersion`, { within: 3e-5 });
    expected.keep.forEach((gene, at) => {
      const row = byGene.get(`g${gene}`);
      close(row.log2FoldChange, expected.logFC[at], `${name}: difference of g${gene}`, { within: 4e-4 });
      close(row.pValue, expected.pValue[at], `${name}: p of g${gene}`, { within: 1.5e-4 });
      close(row.changeFirst, expected.changes[at], `${name}: change of g${gene} in X`, { within: 4e-4 });
      close(row.changeSecond, expected.changes[expected.keep.length + at], `${name}: change of g${gene} in Y`, { within: 4e-4 });
    });
    told.push(donors);

    // The other category read against this one: the same genes, the other way.
    const half = input.groups.length / 2;
    const swapped = await runDifferential({
      ...input, groups: [...input.groups.slice(half), ...input.groups.slice(0, half)], unitGroup: input.unitGroup.map(group => (group + half) % (2 * half)),
      responses: { ...input.responses, categories: ['Y', 'X'] },
    });
    for (const row of swapped.results.filter(({ pValue }) => Number.isFinite(pValue))) {
      const { log2FoldChange, pValue, changeFirst } = byGene.get(row.gene);
      close(row.log2FoldChange, -log2FoldChange, `${name}: the other way, difference of ${row.gene}`, { within: 1e-3 });
      close(row.pValue, pValue, `${name}: the other way, p of ${row.gene}`, { within: 3e-4 });
      close(row.changeSecond, changeFirst, `${name}: the other way, change of ${row.gene} in X`, { within: 1e-6 });
    }
  }
  assert.deepEqual(told, [
    { whole: 5, part: 0, leftOut: [] }, { whole: 0, part: 9, leftOut: [] }, { whole: 4, part: 3, leftOut: ['S7'] }, { whole: 0, part: 9, leftOut: [] }, null,
  ]);
});

test('two responses that the samples cannot tell apart are refused by the group that is short, and values that are no counts whatever the samples', async () => {
  const { input } = responses[0];
  const refused = (changes, code, sentence, how = {}) => assert.rejects(runDifferential({ ...input, ...changes }, how), error => error.code === code && sentence.test(error.message));
  // Group A of X has the cells of one donor alone.
  await refused({}, 'samples-few-samples', /at least 2 .*"?“?A, X”?"? has 1\b/, { onlyUnits: unit => input.unitGroup[unit] !== 0 || input.samples[unit] === 0 });
  await refused({ counts: false }, 'samples-responses-counts', /raw counts/);
  // Of a number, one age in all of a category's samples.
  const { input: aged } = responses[3];
  await refused({ ...aged, number: aged.number.map((age, unit) => (aged.unitGroup[unit] === 1 ? 40 : age)) }, 'samples-one-number', /Y/);
});

test('a quasi-likelihood fit of more genes than a task takes is the same whatever answers it, and says how far it is', async () => {
  const reference = quasiLikelihood.find(({ name }) => name.startsWith('planted shift'));
  const { input: { rows, samples, columns, counts, design }, expected } = reference;
  const input = {
    question: 'groups', genes: rows, units: samples, sums: counts, groups: ['A', 'B'], covariates: [], paired: false, filterByExpression: false,
    unitGroup: Array.from({ length: samples }, (_, sample) => 1 - design[sample * columns + 1]), samples: Array.from({ length: samples }, (_, sample) => sample), test: 'quasi-likelihood',
  };
  const said = [];
  const job = { signal: null, setPlan() {}, step(text) { said.push(text); }, items(done, total) { said.push([done, total]); }, addReadingTime() {} };
  const [page, pool] = [await runDifferential(input, { job }), await runDifferential(input, { workers: 3 })];
  assert.deepEqual(pool.results, page.results);
  assert.deepEqual(pool.summary.replicates.model, page.summary.replicates.model);
  const expectedOf = quasiLikelihoodExpected(reference, 'groups');
  for (const { gene, score, pValue, log2FoldChange } of page.results) {
    const want = expectedOf(Number(gene.slice(1)));
    close(pValue, want.pValue, `p of ${gene}`, { relative: true });
    close(score, want.statistic, `statistic of ${gene}`, { within: 1e-5 });
    close(log2FoldChange, want.change, `change of ${gene}`);
  }
  assert.equal(page.summary.genesTested, expected.pValue.length);
  // A task that fails ends the run with its error, and none waiting for a worker starts.
  const steps = [];
  const failing = { workers: 2, onTask({ step }) { steps.push(step); if (step === 'fits') throw new Error('out of memory'); } };
  await assert.rejects(runDifferential(input, failing), /out of memory/);
  assert.ok(steps.filter(step => step === 'fits').length <= 2 && !steps.includes('test'), steps.join());
  // From none to every fit, never back.
  const fits = said.slice(said.findIndex(step => /models of counts/.test(step))).filter(Array.isArray);
  assert.deepEqual([fits[0], fits.at(-1)], [[0, rows], [rows, rows]]);
  assert.ok(fits.length > 10 && fits.every(([done], at) => at === 0 || done >= fits[at - 1][0]));
});

test('a gene some sample has too few measured cells of, or fewer than of other genes, is tested by limma-trend and not by the quasi-likelihood, which says so; samples all alike it refuses', async () => {
  const { input } = designs[0];
  const { fitQuasiLikelihood, QUASI_LIKELIHOOD_STEPS } = await import('../assets/js/app/analysis/stats/quasi-likelihood.js');
  const units = unitsGiven(input.unitGroup, input.samples, 2);
  const { design } = sampleDesign({ question: 'groups', units, paired: false });
  const totalsOf = sums => Float64Array.from({ length: input.units }, (_, unit) => sums.reduce((sum, value, at) => (at % input.units === unit ? sum + value : sum), 0));
  /** The fit, with the samples' stored totals, where `cells` says how many of the first sample's 30 cells measured a gene. */
  const fitOf = (cells, sums = numbers(input.sums)) => fitQuasiLikelihood(async payload => { const { step, ...task } = payload(); return QUASI_LIKELIHOOD_STEPS[step](task); }, () => ({
    sums, measured: Float64Array.from(input.sums, (_, at) => (at % input.units === 0 ? cells(Math.floor(at / input.units)) : 30)), expressing: numbers(input.expressing),
    geneCount: input.genes, unitGroup: units.unitGroup, groupCount: 2, question: 'groups', design, counts: true, unitLibraries: totalsOf(sums), minCellsPerSample: 10, filterByExpression: false, foldChange: { mode: 'stored', base: null },
  }), () => {});
  const { genes, model } = await fitOf(gene => ({ 3: 9, 5: 29 })[gene] ?? 30);
  for (const gene of [3, 5]) assert.deepEqual([genes.standing[gene], genes.missingUnits[gene], genes.pValue[gene]], [GENE_STANDING.notInEverySample, 1, NaN]);
  assert.ok(Number.isFinite(genes.pValue[4]));
  assert.equal(model.genesFit + model.genesNotExpressed + 2, input.genes);
  assert.match(UNTESTED_SENTENCES[rowOfSamples('g3', genes, 3, 'groups').untested](), /takes only genes every sample measured/);
  await assert.rejects(fitOf(() => 9), error => error.code === 'pseudobulk-no-gene-in-every-sample' && /limma-trend, which takes each gene/.test(saidRefusal(error).message));
  // The same shares of every gene in each sample, at three depths.
  const alike = Float64Array.from(input.sums, (_, at) => (10 + 13 * Math.floor(at / input.units)) * (1 + (at % input.units) % 3));
  await assert.rejects(fitOf(() => 30, alike), { name: 'KernelRefusal', code: LIMMA_REFUSALS.noPriorVariance });
});

test('every number of a gene is of the samples its test read: one the run leaves out, or one missing for the gene, is as one that is not there', () => {
  const { genes, units: count, sums } = designs[0].input;
  const every = Array.from({ length: count }, (_, unit) => unit);
  const [halves, eleven] = [every.map(unit => Number(unit > 4)), every];
  /** The genes' rows of a run of some of the units, where a gene's cells are 30 a unit but as `cells` says, and `out` names units whose every cell expresses every gene. */
  const rowsOf = ({ question = 'groups', unitGroup = halves, unitSample = eleven, paired = false, site = null, age = null, counts = true }, taken, out, cells = () => 30) => {
    const groupCount = Math.max(...unitGroup) + 1;
    const units = unitsGiven(taken.map(unit => unitGroup[unit]), taken.map(unit => unitSample[unit]), groupCount);
    const { design } = sampleDesign({
      question, units, paired, number: age === null ? null : { name: 'age', ofUnit: Float64Array.from(taken, unit => age[unit]) },
      covariates: site === null ? [] : [{ name: 'site', ofUnit: Int32Array.from(taken, unit => site[unit]) }],
    });
    const table = valueOf => Float64Array.from({ length: genes * taken.length }, (_, at) => valueOf(Math.floor(at / taken.length), taken[at % taken.length]));
    const { genes: fit } = pseudobulkLimma({
      sums: table((gene, unit) => sums[gene * count + unit]), measured: table(cells), expressing: table((gene, unit) => (out.includes(unit) ? cells(gene, unit) : (gene * 7 + unit * 5) % 9)),
      geneCount: genes, unitGroup: units.unitGroup, groupCount, question, design, counts, unitLibraries: counts ? Float64Array.from(taken, unit => 1000 + unit) : null, minCellsPerSample: 10, filterByExpression: counts, foldChange: { mode: 'stored', base: null },
    });
    return { fitUnits: Array.from(design.fitUnits, at => taken[at]), rows: Array.from({ length: genes }, (_, gene) => rowOfSamples(`g${gene}`, fit, gene, question)) };
  };
  /** Who is out, and why. */
  const cases = [
    [{ site: every.map(unit => (unit === 10 ? -1 : unit % 2)) }, [10]],
    [{ age: every.map(unit => (unit === 10 ? NaN : 20 + unit)), question: 'number', unitGroup: every.map(() => 0) }, [10]],
    [{ paired: true, unitSample: [0, 1, 2, 3, 4, 0, 1, 2, 3, 5, 6] }, [4, 9, 10]],
    [{ question: 'any', unitGroup: every.map(unit => (unit === 10 ? 2 : halves[unit])) }, [10]],
  ];
  for (const [asked, out] of cases) {
    const whole = rowsOf(asked, every, out);
    assert.deepEqual(whole.fitUnits, every.filter(unit => !out.includes(unit)));
    assert.deepEqual(whole.rows, rowsOf(asked, whole.fitUnits, out).rows, `${asked.question ?? 'groups'} without units ${out.join()}`);
    assert.ok(whole.rows.some(({ pct, pctA }) => (pct ?? pctA) > 0));
  }
  // The first gene is measured in too few cells of the last unit: its numbers are of the others, and every other gene's of them all.
  for (const counts of [true, false]) {
    const [missing] = rowsOf({ counts }, every, [10], (gene, unit) => (gene === 0 && unit === 10 ? 9 : 30)).rows;
    const [without] = rowsOf({ counts }, every.slice(0, 10), []).rows;
    for (const key of ['pctA', 'pctB', 'expressing', 'nA', 'nB']) assert.equal(missing[key], without[key], `${counts ? 'counts' : 'values'}: ${key}`);
  }
});

test('any difference of two groups is their comparison: the same p, a statistic of its square, and the change without its side', async () => {
  const { input } = designs[0];
  const [any, two] = await Promise.all(['any', 'groups'].map(question => runDifferential({ ...input, question })));
  const byGene = new Map(two.results.map(row => [row.gene, row]));
  assert.equal(any.summary.genesTested, two.summary.genesTested);
  for (const row of any.results.filter(({ pValue }) => Number.isFinite(pValue))) {
    const same = byGene.get(row.gene);
    close(row.pValue, same.pValue, `p of ${row.gene}`, { relative: true });
    close(row.score, same.score ** 2, `F of ${row.gene}`);
    close(row.log2FoldChange, Math.abs(same.log2FoldChange), `change of ${row.gene}`);
    assert.deepEqual([row.highest, row.lowest], same.log2FoldChange > 0 ? [0, 1] : [1, 0], row.gene);
  }
});

/** Two cases' units as the units of two categories, and a third category of two of the first case's units again: one sample a group. */
function inCategories([first, second]) {
  const few = [first.unitGroup.indexOf(0), first.unitGroup.indexOf(1)];
  const from = [...Array.from({ length: first.units }, (_, unit) => [first, unit, 2]), ...Array.from({ length: second.units }, (_, unit) => [second, unit, 0]), ...few.map(unit => [first, unit, 1])];
  return {
    input: {
      ...first, units: from.length, groups: ['A', 'B'],
      unitGroup: from.map(([of, unit]) => of.unitGroup[unit]), samples: from.map(([of, unit]) => of.samples[unit]),
      sums: Array.from({ length: first.genes }, (_, gene) => from.map(([of, unit]) => of.sums[gene * of.units + unit])).flat(),
      covariates: first.covariates.map((field, at) => ({ ...field, ofUnit: from.map(([of, unit]) => of.covariates[at].ofUnit[unit]) })),
    },
    categories: { field: 'cell_type', names: ['T cell', 'Mast', 'B cell'], ofUnit: from.map(([, , category]) => category) },
  };
}

test('what more donors would find is said of two groups of samples, counts and limma-trend alone, and never as exact as it is not', () => {
  const comparison = { question: 'groups', replicates: { test: 'limma-trend', change: 0, model: { counts: true } } };
  assert.equal(forecastsDonors(comparison), true);
  for (const other of [{ question: 'any' }, { question: 'number' }, { replicates: null }, ...[{ test: 'quasi-likelihood' }, { change: 0.5 }, { model: { counts: false } }].map(each => ({ replicates: { ...comparison.replicates, ...each } }))]) {
    assert.equal(forecastsDonors({ ...comparison, ...other }), false, JSON.stringify(other));
  }
  const { genes, model } = fitOfCase(cases[0].input);
  const whole = comparisonOfFit(genes, model, { samples: [4, 5] });
  const asked = { change: 2, threshold: 0.001 };
  const { curve, twice, today } = forecastDonors(whole, asked);
  assert.deepEqual([curve.donors[0], curve.donors.at(-1) >= 4 * twice.donors / 2], [3, true]);
  assert.ok(curve.share.every((share, at) => share > 0 && share < 1 && (at === 0 || share > curve.share[at - 1])), 'more donors find more');
  assert.deepEqual(forecastDonors(whole, asked, { curve: false }).curve, { donors: [], share: [] });
  assert.ok(today < forecastDonors(whole, { ...asked, change: 4 }).today && today < forecastDonors(whole, { ...asked, threshold: 0.05 }).today, 'a larger change and a larger p are found in more genes');
  assert.equal(forecastDonors({ ...whole, results: whole.results.map(row => ({ ...row, statistic: NaN })) }, asked), null, 'no gene has a test');
  const words = (now, later) => forecastWords({ paired: false, samples: [6, 4], today: now, twice: { donors: 10, share: later } }, asked);
  assert.match(words(0.052, 0.144), /about 5%.*about 14%/);
  assert.match(words(0.0001, 0.9999), /under 1%.*over 99%/);
});

test('each category of a field in one run is what a run within it gives, however many workers answer and whatever its name', async () => {
  // One case, and it again with the samples' sums the other way round: the same samples, other numbers.
  const { input: first } = designs.find(({ input }) => input.question === 'groups' && !input.paired && input.filterByExpression);
  const mirrored = { ...first, sums: Array.from({ length: first.genes }, (_, gene) => first.sums.slice(gene * first.units, (gene + 1) * first.units).reverse()).flat() };
  const { input, categories } = inCategories([first, mirrored]);
  const run = await runDifferential(input, { categories });
  assert.deepEqual(run.categories.map(({ name, table }) => [name, table === null]), [['T cell', false], ['Mast', true], ['B cell', false]]);
  assert.equal(run.categories[1].refusal.code, 'samples-few-samples');
  assert.equal(run.categories[1].untested, null);
  for (const { table, untested } of run.categories) {
    if (table !== null) assert.deepEqual(Array.from(untested.keys()).filter(place => untested[place] === 0), Array.from(table.gene).sort((a, b) => a - b), 'a gene is in the table or says why it is not');
  }
  for (const [category, name] of [[2, 'B cell'], [0, 'T cell']]) {
    const alone = await runDifferential(input, { onlyUnits: unit => categories.ofUnit[unit] === category });
    const { results, summary } = comparisonOf(run, { category: name, group: null });
    assert.deepEqual(results.map(({ adjustedPValueOfAll, ...row }) => row), alone.results.filter(({ pValue }) => Number.isFinite(pValue)), name);
    for (const key of ['genesTested', 'genesUntestable', 'groupASize', 'groupBSize', 'replicates']) assert.deepEqual(summary[key], alone.summary[key], `${name}: ${key}`);
    // Enrichment reads the category as it reads that run: the same genes on the same sides, under the category's name.
    const [inAll, inOne] = [run, alone].map(full => enrichmentSourceOf('differential', full, gene => run.genes.indexOf(gene)));
    const [column, only] = [inAll.groups.find(group => group.name === name), inOne.groups[0]];
    for (const key of ['score', 'log2FoldChange', 'pValue', 'adjustedP']) assert.deepEqual(column[key], only[key], `${name}: ${key} for Enrichment`);
    assert.deepEqual([column.cells, column.up, column.down], [only.cells, `${name}: ${only.up}`, `${name}: ${only.down}`]);
    const filters = { maxAdjP: 0.5, minLog2FC: 0, minPct: 0, maxPctRef: 100 };
    assert.deepEqual(run.genes.map((_, gene) => column.listed(gene, filters)), run.genes.map((_, gene) => only.listed(gene, filters)));
    assert.deepEqual(inAll.notTested, [{ category: 'Mast', group: null }]);
  }

  // Corrected over every gene of every category: Benjamini-Hochberg by its definition.
  const tests = run.categories.flatMap(({ name }) => (comparisonOf(run, { category: name, group: null })?.results ?? []));
  const ascending = tests.map(({ pValue }) => pValue).sort((a, b) => a - b);
  for (const { pValue, adjustedPValueOfAll } of tests) {
    const expected = Math.min(1, ...ascending.flatMap((p, at) => (p >= pValue ? [p * ascending.length / (at + 1)] : [])));
    close(adjustedPValueOfAll, expected, 'p over every category', { relative: true });
  }

  const tables = ({ categories: tested }) => tested.map(({ table }) => table);
  assert.deepEqual(tables(await runDifferential(input, { categories, workers: 8 })), tables(run));
  assert.deepEqual(tables(await runDifferential(input, { categories: { ...categories, names: ['x', 'y', 'z'] } })), tables(run));

  // The file: a row a tested gene and category, the category's name first and its p over them all last.
  const lines = (await finishSteps(differentialCSVSteps(run, gene => gene)).text()).split('\n');
  assert.equal(lines.length, 1 + run.summary.genesTested);
  assert.match(lines[0], /^cell_type,names,scores,.*,pvals_adj_all$/);
  assert.deepEqual([...new Set(lines.slice(1).map(line => line.split(',')[0]))], ['T cell', 'B cell']);
  // One comparison kept to some cells says to which, all of them, in every row.
  const some = await runDifferential(cases[0].input, { within: { field: 'cell_type', categories: ['T cell', 'B, memory', 'NK', 'Mast', 'Plasma'] } });
  const kept = (await finishSteps(differentialCSVSteps(some, gene => gene)).text()).split('\n');
  assert.match(kept[0], /,within$/);
  assert.ok(kept.slice(1).every(line => line.endsWith(',"cell_type: T cell; B, memory; NK; Mast; Plasma"')));
  const whole = (await finishSteps(differentialCSVSteps(await runDifferential(cases[0].input), gene => gene)).text()).split('\n');
  assert.doesNotMatch(whole[0], /within/);
});

test('where genes are read for the first cells of a file stored by donor, the test is of the samples among them, and whoever reads it is told of how many, and which are not', async () => {
  // S0 to S3 are group A, S4 to S8 group B: the cells of the first six are read.
  const { input } = cases[0];
  const run = await runDifferential(input, { readUnits: 6 });
  const alone = await runDifferential(input, { onlyUnits: unit => unit < 6 });
  assert.deepEqual(run.results, alone.results, 'the numbers are of the six');
  assert.deepEqual(samplesComparedLines(run.summary), ['4 of 4 vs 2 of 5 samples', '6 of 9 samples']);
  assert.deepEqual(samplesComparedLines(alone.summary), ['4 vs 2 samples'], 'every cell read: no "of"');

  const shown = { counts: { up: 0, down: 0 }, cutoffs: { maxAdjP: 0.05, minLog2FC: 1, minPct: 0 } };
  const statistics = Object.fromEntries(statisticsOf(run.summary, shown));
  assert.equal(statistics.Replicates, 'sample: 4 of 4 vs 2 of 5 samples');
  assert.match(statistics['Not read'], /^Samples of sample not read: 3 of B \(S6, S7, S8\)\..*180 cells that genes are read for\.$/);
  // None of the three is a sample of few cells: those left out for that are counted over every open cell.
  assert.match(statistics['Samples left out (fewer than 10 cells)'], /^0 vs 0/);
  assert.equal(Object.fromEntries(statisticsOf(alone.summary, shown))['Not read'], undefined);
  const about = aboutComparison(run.summary, { ...shown, withheld: false });
  assert.equal(about.samples_compared, '4 of 4 vs 2 of 5 samples');
  assert.match(about.samples_not_read, /S6, S7, S8.*Genes read for.*run again/);
  assert.match(comparedWords(run.summary), /A \(120 cells, 4 samples tested\) against B \(60 cells, 2 of 5 samples tested\)/);
  const file = async full => (await finishSteps(differentialCSVSteps(full, gene => gene)).text()).split('\n');
  const [header, ...rows] = await file(run);
  assert.match(header, /,samples_compared$/);
  assert.ok(rows.length > 0 && rows.every(line => line.endsWith(',4 of 4 vs 2 of 5 samples')));
  assert.doesNotMatch((await file(alone))[0], /samples_compared/);

  // Pairs are counted as pairs: of four donors in both groups, the cells of two are read in both.
  assert.equal(samplesCompared((await runDifferential(cases[2].input, { readUnits: 7 })).summary), '2 of 4 pairs');
  // More of the file is the way out of a group left with one sample, and only where its other samples are there to read.
  const refused = (options, check) => assert.rejects(runDifferential(input, options), (error) => {
    assert.equal(error.code, 'samples-few-samples');
    check(error.message);
    return true;
  });
  await refused({ readUnits: 5 }, said => assert.match(said, /^Too few samples read\..*"B" has 1\. Genes are read for 150 open cells: 30 of the 150 of "B"\. Read genes for more cells/));
  await refused({ onlyUnits: unit => unit < 5, readUnits: 4 }, said => assert.doesNotMatch(said, /Genes are read for|Read genes for more/));
});

test('a run of each category counts each one\'s samples against its own open cells', async () => {
  const { input: first } = designs.find(({ input }) => input.question === 'groups' && !input.paired && input.filterByExpression);
  const { input, categories } = inCategories([first, first]);
  // The first category's samples are all among the cells read, the second's all but the last two.
  const run = await runDifferential(input, { categories, readUnits: 2 * first.units - 2 });
  const samples = Object.fromEntries(run.categories.filter(({ table }) => table !== null).map(({ name, summary }) => [name, samplesCompared(summary)]));
  const lacking = Object.keys(samples).filter(name => / of /.test(samples[name]));
  assert.equal(lacking.length, 1, JSON.stringify(samples));
  assert.match(Object.fromEntries(statisticsOfRun(run, { maxAdjP: 0.05, minLog2FC: 1, minPct: 0 }))['Not read'], /^In 1 of the 2 categories tested/);
  const rows = (await finishSteps(differentialCSVSteps(run, gene => gene)).text()).split('\n').slice(1).map(line => line.split(','));
  assert.deepEqual(Object.fromEntries(rows.map(row => [row[0], row.at(-1)])), samples);
});

test('a comparison that the samples cannot answer is refused before a gene is read, by the field to take out', async () => {
  const { input } = designs[0];
  const refused = (changes, code, sentence) => assert.rejects(runDifferential({ ...input, ...changes }), (error) => {
    assert.equal(error.code, code);
    assert.match(error.message, sentence);
    return true;
  });
  const field = (name, ofUnit) => ({ name, number: false, ofUnit });
  await refused({ covariates: [field('batch', input.unitGroup)] }, 'samples-confounded', /batch/);
  // Together two fields tell the groups apart, neither alone: B's samples are those of the second plate and the second lane.
  const [one, two] = [input.unitGroup.map((group, unit) => (group === 1 && unit < 8 ? 1 : 0)), input.unitGroup.map((group, unit) => (group === 1 && unit >= 8 ? 1 : 0))];
  await refused({ covariates: [field('plate', one), field('lane', two)] }, 'samples-confounded', /plate|lane/);
  await refused({ question: 'number', groups: ['every'], unitGroup: input.unitGroup.map(() => 0), number: input.unitGroup.map(() => 40), covariates: [] }, 'samples-one-number', /age/);
  // A number that changes within the samples is followed by pairing them; one that does not leaves nothing to pair.
  const { input: visits } = designs.find(({ name }) => name === 'a number within donors');
  await refused({ ...visits, paired: false }, 'samples-field-differs', /S0.*age.*Pair samples/);
  await refused({ ...visits, number: visits.samples.map(donor => 30 + donor) }, 'samples-number-of-donors', /age.*sample/);
  // A field that says nothing of these samples is left out, and the result says it.
  const { summary } = await runDifferential({ ...input, covariates: [field('site', input.covariates[0].ofUnit), field('species', input.unitGroup.map(() => 0))] });
  assert.deepEqual([summary.replicates.adjusted, summary.replicates.saysNothing], [['site'], ['species']]);
});

test('a methods text cites what tested the samples: the test, the filter and the normalization that ran, never what was asked and not done', async () => {
  const { DEAnalysisUI } = await import('../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js');
  const cited = full => {
    const cite = Object.assign(Object.create(DEAnalysisUI.prototype), { _lastResult: { full } }).resultCitation();
    return cite === null ? null : cite.split('; ').map(paper => /^(\S+) .*\((\d{4})\)\. https:\/\/doi\.org\/10\.\S+$/.exec(paper).slice(1).join(' '));
  };
  const plain = designs.find(({ input }) => input.question === 'groups' && !input.paired && input.change === 0 && input.filterByExpression).input;
  const limma = ['Ritchie 2015', 'Law 2014', 'Chen 2016', 'Robinson 2010'];
  assert.deepEqual(cited(await runDifferential(plain)), limma);
  assert.deepEqual(cited(await runDifferential({ ...plain, filterByExpression: false })), ['Ritchie 2015', 'Law 2014', 'Robinson 2010'], 'no filter, no paper of it');
  assert.deepEqual(cited(await runDifferential({ ...plain, change: 1 })), ['Ritchie 2015', 'Law 2014', 'McCarthy 2009', 'Chen 2016', 'Robinson 2010']);
  assert.deepEqual(cited(await runDifferential({ ...plain, test: 'quasi-likelihood' })), ['Robinson 2010', 'Chen 2016', 'Robinson 2010'], 'edgeR, its pipeline and TMM');
  const { input: kept } = designs.find(({ input }) => input.alone === 'kept' && input.question === 'groups');
  assert.equal(cited(await runDifferential(kept)).at(-1), 'Smyth 2005', 'the correlation of a donor\'s samples');
  // Values that are no counts are neither filtered nor normalized.
  assert.deepEqual(cited(await runDifferential(cases[4].input)), ['Ritchie 2015']);
  // Of a run by category, what tested its categories; of cells, a textbook test.
  const { input, categories } = inCategories([plain, plain]);
  assert.deepEqual(cited(await runDifferential(input, { categories })), limma);
  assert.equal(cited({ summary: { replicates: null } }), null);
});

test('what the samples hold that the p-values take for granted is said on the line, with the options that answer it, and to an agent', async () => {
  const { DEAnalysisUI } = await import('../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js');
  const { mostPressingTone } = await import('../assets/js/app/analysis/ui/components/result-line.js');
  const ui = Object.create(DEAnalysisUI.prototype);
  const runs = [];
  Object.assign(ui, {
    _options: { maxAdjP: 0.05, minLog2FC: 1, minPct: 0, forecastChange: 2, forecastP: 0.001 },
    _opened: { group: null, comparison: null },
    _pressRun: options => runs.push(options),
  });
  const said = (summary) => {
    const result = { full: { summary, results: [] } };
    const { facts, actions: every } = ui._resultSay(result);
    // The way on from any result, after what is advised of this one.
    const actions = every.slice(0, -1);
    assert.equal(every.at(-1).label, 'Pathways in Enrichment');
    Object.assign(ui, { _lastResult: result, _resultInputs: null });
    // Each caution, as an agent reads it, without the label the line has it by.
    const cautions = ui.describeResult(1).about.cautions?.map(caution => caution.slice(caution.indexOf(': ') + 2));
    return { tone: mostPressingTone(facts.map(({ tone }) => tone)), facts: Object.fromEntries(facts.map(({ label, value }) => [label, value])), actions, cautions };
  };
  const { input } = cases[0];

  // Each sample a donor of its own, both groups as deep: nothing to say.
  const plain = said((await runDifferential(input, { donorOfSample: sample => sample })).summary);
  assert.deepEqual([plain.tone, plain.actions, plain.cautions, Object.keys(plain.facts)], ['muted', [], undefined, ['Compared']]);

  // What more donors would find stands in the result's facts, and an agent reads the same.
  const compared = await runDifferential(input);
  const { facts } = ui._resultSay({ full: compared });
  const forecast = facts.find(({ label }) => label === 'Enough donors?').value;
  assert.match(forecast, /^With 4 vs 5 samples, about \d+% of .* 2-fold .*0\.001\); with 9 a group, about \d+%\.$/);
  assert.equal(ui._resultAbout(compared, compared, 'the rows', false).enough_donors, forecast);

  // The samples are those tested, not every one with enough cells: of 5 in each group, 4 have a pair.
  const { summary: ofPairs } = await runDifferential(cases.find(({ input: held }) => held.paired).input);
  assert.deepEqual([ofPairs.replicates.samples, ofPairs.replicates.unpaired], [[4, 4], 2]);
  assert.equal(ui._resultSay({ full: { summary: ofPairs, results: [] } }).text[0], '0 significant genes · 4 pairs');
  assert.match(said(ofPairs).facts.Compared, /, 4 samples tested\) against .*, 4 samples tested\)\.$/);

  // The same samples not paired: 4 are in both groups and 2 in one, so pairing them is offered, of one comparison and of each category.
  const { summary: unpaired } = await runDifferential({ ...cases.find(({ input: held }) => held.paired).input, paired: false });
  const could = said(unpaired);
  assert.deepEqual([could.facts['Pairs not used'], could.cautions[0]], Array(2).fill(
    '4 samples (sample) are in both groups and tested as if each were several. Pair samples compares each with itself, which finds more.'));
  could.actions[0].onClick();
  assert.deepEqual(runs.splice(0), [{ paired: true }]);
  const { samples, samplesInBoth, ...rest } = unpaired.replicates;
  const few = { ...unpaired, replicates: { ...rest, samples: [4, 4], samplesInBoth: 1 } };
  const every = categories => ui._cautionsOf({ summary: unpaired, categories }).map(({ value }) => value);
  assert.match(every([{ name: 'T', table: [], summary: few }, { name: 'B', table: [], summary: unpaired }])[0], /^Up to 4 samples \(sample\) are in both groups /);
  assert.deepEqual(every([{ name: 'T', table: [], summary: few }, { name: 'B', table: null, summary: unpaired }]).filter(value => / both groups /.test(value)), []);

  // Samples 0 and 1, 2 and 3, 4 and 5, 6 and 7 are a donor each.
  const nested = said((await runDifferential(input, { donorOfSample: sample => sample >> 1 })).summary);
  assert.equal(nested.tone, 'warning');
  const sentence = 'The 9 samples (sample) are of 5 donors (donor): S0 and S1 are all of g0. Cells of one donor are alike, so counting each of its samples makes the p-values too small. Replicates should be donor.';
  assert.equal(nested.facts['Samples of one donor'], sentence);
  assert.deepEqual(nested.cautions, [sentence]);
  assert.deepEqual(nested.actions.map(({ label }) => label), ['Use donor']);
  nested.actions[0].onClick();
  assert.deepEqual(runs, [{ replicates: 'donor' }]);

  // Fields that differ between a donor's samples cannot be adjusted for once the donors are the samples: they are let go.
  const { input: withSite } = designs[0];
  const adjusted = said((await runDifferential(withSite, { donorOfSample: sample => sample >> 1 })).summary);
  assert.match(adjusted.facts['Samples of one donor'], / Replicates should be donor, and site and age, which differ within a donor, not adjusted for\.$/);
  assert.deepEqual(adjusted.actions.map(({ label }) => label), ['Use donor without site and age']);

  // Group B's samples thinned to a 20th of group A's.
  const sums = numbers(input.sums);
  const thin = { ...input, sums: Array.from(sums, (sum, at) => (input.sides[at % input.units] === 2 ? Math.round(sum / 20) : sum)) };
  const { summary } = await runDifferential(thin);
  const { model } = summary.replicates;
  const median = side => model.librarySizes.filter((_, unit) => input.sides[unit] === side).sort((a, b) => a - b);
  const [a, b] = [median(1), median(2)];
  assert.deepEqual(model.medianLibrarySizes, [(a[1] + a[2]) / 2, b[2]]);
  const uneven = said(summary);
  assert.equal(uneven.tone, 'warning');
  assert.match(uneven.facts['Unequal depth'], /^Samples of B hold \d+ times fewer molecules than those of A \(medians [\d,]+ and [\d,]+\)\. limma-trend takes the groups to be about as deep/);
  assert.deepEqual(uneven.actions.map(({ label }) => label), ['Use quasi-likelihood']);
  uneven.actions[0].onClick();
  assert.deepEqual(runs.at(-1), { sampleTest: 'quasi-likelihood' });
  // The test of the counts weighs each sample by them: nothing to say of their depths.
  const weighed = said((await runDifferential({ ...thin, test: 'quasi-likelihood' })).summary);
  assert.deepEqual([weighed.tone, weighed.actions, Object.keys(weighed.facts)], ['muted', [], ['Compared']]);
  // Donors in one group beside pairs: left out, with the press that keeps them; kept, nothing is left to say of them.
  const { input: some } = designs.find(({ input: held }) => held.alone === 'kept' && held.question === 'groups');
  const pairsOnly = await runDifferential({ ...some, alone: 'left out' });
  const left = said(pairsOnly.summary);
  assert.equal(left.tone, 'muted');
  assert.match(left.facts['Samples with no pair'], /^6 samples in one group only are left out, more than the 4 pairs tested\. With Keep unpaired samples they count too/);
  assert.equal(Object.hasOwn(left.facts, 'Left out'), false);
  assert.deepEqual(left.actions.map(({ label }) => label), ['Keep them']);
  left.actions[0].onClick();
  assert.deepEqual(runs.at(-1), { keepUnpaired: true });
  const everyDonor = await runDifferential(some);
  assert.deepEqual([said(everyDonor.summary).actions, everyDonor.summary.replicates.model.samples, pairsOnly.summary.replicates.model.samples], [[], 14, 8]);
  assert.match(describePseudobulkModel(everyDonor.summary), /^limma lmFit ~ group over 14 samples of 10 donors \(sample; block = donor, duplicateCorrelation 0\.4661\), then eBayes/);
  assert.match(describePseudobulkModel(pairsOnly.summary), /^limma lmFit ~ donor \+ group over the 4 samples of sample in both groups/);

  // Samples of donors seen at several ages: with the donors as the samples and each followed within itself, the change is theirs.
  const { input: visits } = designs.find(({ name }) => name === 'a number within donors');
  const apart = said((await runDifferential({ ...visits, paired: false, samples: visits.samples.map((_, unit) => unit) }, { donorOfSample: sample => visits.samples[sample] })).summary);
  assert.equal(apart.tone, 'warning');
  assert.match(apart.facts['Samples of one donor'], /^The 18 samples \(sample\) are of 7 donors .* Replicates should be donor, paired, which follows age within each donor\.$/);
  assert.deepEqual(apart.actions.map(({ label }) => label), ['Use donor, paired']);
  apart.actions[0].onClick();
  assert.deepEqual(runs.at(-1), { replicates: 'donor', paired: true });
  const { summary: within } = await runDifferential(visits);
  assert.equal(ui._resultSay({ full: { summary: within, results: [] } }).text[0], '0 significant genes · 6 paired');
  assert.deepEqual([within.replicates.samples, within.replicates.pairs, within.replicates.unpaired], [[17], 6, 1]);
  const { facts: followed, tone, cautions } = said(within);
  assert.deepEqual([followed, tone, cautions], [{
    Compared: 'One more of age within each of the 6 samples of sample with two values of age or more, over 540 cells.',
    Rates: 'The change along age is taken to be alike in every sample; where they change at different rates, the test finds too much.',
    'Left out': '1 sample with one value of age only left out.',
  }, 'muted', undefined]);
  assert.match(describePseudobulkModel(within), /^limma lmFit ~ donor \+ age over the 6 samples of sample with two values of age or more \(each its own level, blocked\).*; the change along age is taken to be alike in every sample; /);
  // More donors seen once than several times: with every one kept, theirs counts too.
  const { input: once } = designs.find(({ name }) => name === 'a number within donors, those with one value kept');
  const seldom = said((await runDifferential({ ...once, alone: 'left out' })).summary);
  assert.match(seldom.facts['Samples with no pair'], /^5 samples with one value of age only are left out, more than the 3 pairs tested\./);
  assert.match(describePseudobulkModel((await runDifferential(once)).summary), /^limma lmFit ~ age over 14 samples of 8 donors \(sample; block = donor, duplicateCorrelation 0\.\d+\)/);

  // Values that are no counts have no depth.
  assert.equal((await runDifferential(cases[4].input)).summary.replicates.model.medianLibrarySizes, null);
});
