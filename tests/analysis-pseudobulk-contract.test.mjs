/**
 * Pseudobulk differential expression: each
 * sample's cells of a group form one unit, a gene's unit value (a matrix
 * that is not counts) is its mean over those cells (per-unit sums from the
 * dot plot's one-pass kernel), and the fit is limma's (`~ group`; one gene:
 * too few to moderate, so its own residual variance). References are R
 * limma 3.68.5 `lmFit` + `eBayes(trend = TRUE)` on the same per-sample means
 * (NA for a sample short of measured cells). A sample with fewer of a
 * side's cells than the minimum per sample is left out of that side, and
 * counted. Samples that are several of one donor are found and said. The
 * counts path and moderation over many genes:
 * `analysis-pseudobulk-limma.test.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { pseudobulkLimma } from '../assets/js/app/analysis/stats/pseudobulk.js';
import { layOutSamples } from '../assets/js/app/analysis/stats/sample-design.js';
import { sampleUnits } from '../assets/js/app/analysis/stats/sample-units.js';
import { donorsOfGroups, sharedDonorsOf } from '../assets/js/app/analysis/stats/replicate-checks.js';
import { cellsOfDonorsCaution, sharedDonorCaution } from '../assets/js/app/analysis/stats/replicate-words.js';
import {
  createGroupSummaryContext,
  summarizeGenesByGroup
} from '../assets/js/app/analysis/operations/group-expression-summary.js';
import { log2 } from '../assets/js/numerics/det-math.js';

const MISSING = 255;
// cell: [side, sample, value]; side 0 is in neither group.
const CELLS = [
  [1, 0, 0], [1, 0, 2], // A, sample 0: mean 1.0
  [1, 1, 2.5], [1, 1, 2.5], // A, sample 1: mean 2.5
  [1, 2, 3], // A, sample 2: mean 3.0
  [1, MISSING, 100], // A, no sample: left out
  [2, 0, 1], [2, 0, 0], // B, sample 0: mean 0.5
  [2, 1, 0.7], // B, sample 1: mean 0.7
  [2, 3, 1.9], [2, 3, 1.9], // B, sample 3: mean 1.9
  [2, 4, 0.4], [2, 4, 0], // B, sample 4: mean 0.2
  [0, 2, 50], // neither group
];

/** The units of the fixture's two groups. */
const unitsOf = ({ codes, cellsA, cellsB }, minCellsPerSample) => sampleUnits({
  groups: [cellsA, cellsB], samples: { codes, missingCode: MISSING }, pointCount: CELLS.length, minCellsPerSample
});

/** One gene's fit from its unit sums (values as stored, not counts), each unit a sample of its own, in group 0 (A) or 1 (B). */
function geneTest(sum, expressing, measured, unitGroup, minCellsPerSample) {
  const unitCount = unitGroup.length;
  // `~ group`, A less B: a design of one sample a side is limma's to judge.
  const matrix = Float64Array.from({ length: 2 * unitCount }, (_, at) => (at % 2 === 0 ? 1 : 1 - unitGroup[at >> 1]));
  const { genes } = pseudobulkLimma({
    sums: Float64Array.from(sum), measured, expressing, geneCount: 1, unitGroup, groupCount: 2, question: 'groups',
    design: { fitUnits: Int32Array.from({ length: unitCount }, (_, unit) => unit), matrix, columns: 2, tested: 1, against: null },
    counts: false, minCellsPerSample, foldChange: { mode: 'stored', base: null }
  });
  const [[meanA, meanB], [pctA, pctB], [nA, nB]] = [genes.meanByGroup, genes.pctByGroup, genes.unitsByGroup];
  return { meanA, meanB, pctA, pctB, nA, nB, log2FoldChange: genes.log2FoldChange[0], statistic: genes.statistic[0], pValue: genes.pValue[0] };
}

function fixture() {
  const codes = Uint8Array.from(CELLS, ([, sample]) => sample);
  const cellsOf = side => Uint32Array.from(CELLS.flatMap(([s], cell) => (s === side ? [cell] : [])));
  const column = Float32Array.from(CELLS, ([, , value]) => value);
  return { codes, cellsA: cellsOf(1), cellsB: cellsOf(2), column };
}

test('each sample of each group is one unit; cells without a sample are left out', () => {
  const units = unitsOf(fixture(), 1);
  assert.equal(units.unitCount, 7);
  assert.deepEqual([...units.unitGroup], [0, 0, 0, 1, 1, 1, 1]);
  assert.deepEqual([...units.unitSample], [0, 1, 2, 0, 1, 3, 4]);
  assert.deepEqual([...units.unitCells], [2, 2, 1, 2, 1, 2, 2]);
  assert.deepEqual(units.groups[0].map(({ units: count, withoutSample }) => [count, withoutSample]), [[3, 1], [4, 0]]);
  assert.deepEqual([...units.cellUnit], [0, 0, 1, 1, 2, -1, 3, 3, 4, 5, 5, 6, 6, -1]);
});

test('the sample-level t matches limma on the per-sample means, from one pass of unit sums', () => {
  const { column, ...cells } = fixture();
  const units = unitsOf(cells, 1);
  const context = createGroupSummaryContext(units.cellUnit, units.unitCount);
  // The kernel reads the gene's non-zero entries: dense and sparse agree.
  const indices = Uint32Array.from([...column.keys()].filter(cell => column[cell] !== 0));
  const sparse = { length: column.length, indices, values: Float32Array.from(indices, cell => column[cell]) };
  for (const gene of [column, sparse]) {
    const summary = summarizeGenesByGroup(context, [gene], 0, 0);
    const row = geneTest(summary.sum, summary.expressing, summary.measured, units.unitGroup, 1);
    assert.ok(Math.abs(row.statistic - 2.006022230728274) < 1e-6, `t ${row.statistic}`);
    assert.ok(Math.abs(row.pValue - 0.10115864056452907) < 1e-6, `p ${row.pValue}`);
    assert.ok(Math.abs(row.meanA - (1 + 2.5 + 3) / 3) < 1e-6);
    assert.ok(Math.abs(row.meanB - (0.5 + 0.7 + 1.9 + 0.2) / 4) < 1e-6);
    assert.equal(row.nA, 3);
    assert.equal(row.nB, 4);
    // Cells above 0: A 4 of 5 grouped, B 5 of 7.
    assert.ok(Math.abs(row.pctA - 80) < 1e-9);
    assert.ok(Math.abs(row.pctB - (500 / 7)) < 1e-9);
    assert.ok(Math.abs(row.log2FoldChange - log2((row.meanA + 0.01) / (row.meanB + 0.01))) < 1e-6);
  }
});

test('a second limma reference, and a side with one sample is still fit (its variance from the other side)', () => {
  const sizes = Uint32Array.of(1, 1, 1, 1, 1);
  const side = Uint8Array.of(0, 0, 1, 1, 1);
  const row = geneTest(Float64Array.of(0.25, 0.75, 1.5, 2, 4), Uint32Array.of(1, 1, 1, 1, 1), sizes, side, 1);
  assert.ok(Math.abs(row.statistic - -1.9930915164897594) < 1e-6);
  assert.ok(Math.abs(row.pValue - 0.14026243996564908) < 1e-6);
  // limma fits ~ group on 1 + 2 samples: one residual df.
  const lone = geneTest(Float64Array.of(1, 2, 3), Uint32Array.of(1, 1, 1), Uint32Array.of(1, 1, 1), Uint8Array.of(0, 1, 1), 1);
  assert.equal(lone.nA, 1);
  assert.ok(Math.abs(lone.statistic - -1.7320508075688763) < 1e-6);
  assert.ok(Math.abs(lone.pValue - 0.33333333333333343) < 1e-6);
});

test('a sample with fewer cells than the minimum is left out of its side, and counted', () => {
  const { column, ...cells } = fixture();
  assert.throws(() => unitsOf(cells, 0), { code: 'sample-units-minimum' });
  // A's sample 2 and B's sample 1 hold one cell each.
  const units = unitsOf(cells, 2);
  assert.deepEqual([...units.unitGroup], [0, 0, 1, 1, 1]);
  assert.deepEqual([...units.unitSample], [0, 1, 0, 3, 4]);
  assert.deepEqual(units.groups, [[
    { cells: 6, units: 2, withoutSample: 1, smallUnits: 1, cellsInSmallUnits: 1 },
    { cells: 7, units: 3, withoutSample: 0, smallUnits: 1, cellsInSmallUnits: 1 },
  ]]);
  assert.deepEqual([...units.cellUnit], [0, 0, 1, 1, -1, -1, 2, 2, -1, 3, 3, 4, 4, -1]);
  const context = createGroupSummaryContext(units.cellUnit, units.unitCount);
  const summary = summarizeGenesByGroup(context, [column], 0, 0);
  const row = geneTest(summary.sum, summary.expressing, summary.measured, units.unitGroup, 2);
  // limma: lmFit(c(1.0, 2.5, 0.5, 1.9, 0.2), ~ group), eBayes.
  assert.ok(Math.abs(row.statistic - 1.0067122891834714) < 1e-6, `t ${row.statistic}`);
  assert.ok(Math.abs(row.pValue - 0.38823601425710602) < 1e-6, `p ${row.pValue}`);
  assert.equal(row.nA, 2);
  assert.equal(row.nB, 3);
});

test('a number is followed within the donors whose cells hold several values of it; what cannot be followed says why, by the cells and not by who has enough of them', () => {
  // Donors 0 to 2, twenty cells each on days 0 and 7: `few` of them on the second.
  const laidOut = ({ dayOf = (_donor, late) => (late ? 7 : 0), few = 10, paired = true, categories = null }) => {
    const cells = [0, 1, 2].flatMap(donor => Array.from({ length: 20 }, (_, cell) => [donor, cell >= 20 - few]));
    return layOutSamples({
      question: 'number', groups: [Uint32Array.from(cells.keys())], samples: { codes: Uint8Array.from(cells, ([donor]) => donor), missingCode: MISSING },
      number: { name: 'day', values: Float64Array.from(cells, ([donor, late], cell) => dayOf(donor, late, cell)) }, paired, pointCount: cells.length, minCellsPerSample: 5,
      categories: categories && { codes: Int32Array.from(cells, ([, late]) => categories(late)), count: 2 },
    });
  };
  const { units, designs: [{ design }] } = laidOut({});
  assert.deepEqual([[...units.unitSample], design.pairs, design.columnsOf.length, design.tested], [[0, 0, 1, 1, 2, 2], 3, 4, 1], 'a donor and day each, the donors terms of the model');
  assert.deepEqual(laidOut({ paired: false }).differs, { name: 'day', sample: 0, use: 'compared' });
  assert.deepEqual(laidOut({ dayOf: (_donor, _late, cell) => cell / 7, paired: false }).differs.use, 'of cells', 'one value a cell');
  assert.deepEqual(laidOut({ dayOf: (_donor, _late, cell) => cell / 7 }).differs.use, 'of cells');
  const refusals = how => laidOut(how).designs.map(({ refusal }) => refusal);
  assert.deepEqual(refusals({ dayOf: donor => 30 + donor }), [{ code: 'number-of-donors' }]);
  // Too few cells of the second day leave each donor one day: pairs are missing, not days.
  assert.deepEqual(refusals({ few: 3 }), [{ code: 'few-pairs', pairs: 0 }]);
  // Each category by its own cells: the first holds both days, too few cells of the second, the other that day alone.
  assert.deepEqual(refusals({ few: 6, dayOf: (_donor, late, cell) => (late || cell % 20 > 10 ? 7 : 0), categories: Number }), [{ code: 'few-pairs', pairs: 0 }, { code: 'number-of-donors' }]);
});

test('a cell without a value (NaN) is out of its unit mean, and a unit short of measured cells out of that gene', () => {
  const { column, ...cells } = fixture();
  const units = unitsOf(cells, 1);
  const context = createGroupSummaryContext(units.cellUnit, units.unitCount);
  // A's sample 1 loses one of its two cells (2.5 → NaN), B's sample 1 its only cell.
  const unmeasured = Float32Array.from(column);
  unmeasured[3] = NaN;
  unmeasured[8] = NaN;
  const indices = Uint32Array.from([...unmeasured.keys()].filter(cell => unmeasured[cell] !== 0));
  const sparse = { length: unmeasured.length, indices, values: Float32Array.from(indices, cell => unmeasured[cell]) };
  for (const gene of [unmeasured, sparse]) {
    const summary = summarizeGenesByGroup(context, [gene], 0, 0);
    assert.deepEqual([...summary.measured], [2, 1, 1, 2, 0, 2, 2]);
    assert.deepEqual([...summary.sizes], [2, 2, 1, 2, 1, 2, 2]);
    const row = geneTest(summary.sum, summary.expressing, summary.measured, units.unitGroup, 1);
    // limma on c(1.0, 2.5, 3.0) and c(0.5, NA, 1.9, 0.2): B's sample 1 has
    // no measured cell and is missing; A's sample 1 is its one cell.
    assert.equal(row.nA, 3);
    assert.equal(row.nB, 3);
    assert.ok(Math.abs(row.meanA - (1 + 2.5 + 3) / 3) < 1e-6, `meanA ${row.meanA}`);
    assert.ok(Math.abs(row.meanB - (0.5 + 1.9 + 0.2) / 3) < 1e-6, `meanB ${row.meanB}`);
    assert.ok(Math.abs(row.statistic - 1.6306719195138273) < 1e-6, `t ${row.statistic}`);
    assert.ok(Math.abs(row.pValue - 0.17829396619779228) < 1e-6, `p ${row.pValue}`);
    // Shares over the measured cells: A 3 of 4 measured above 0, B 4 of 6.
    assert.ok(Math.abs(row.pctA - 75) < 1e-9, `pctA ${row.pctA}`);
    assert.ok(Math.abs(row.pctB - (400 / 6)) < 1e-9, `pctB ${row.pctB}`);
    // With two measured cells needed, A's samples 1 and 2 (one each) are
    // missing too: limma on c(1.0, NA, NA) and c(0.5, NA, 1.9, 0.2).
    const strict = geneTest(summary.sum, summary.expressing, summary.measured, units.unitGroup, 2);
    assert.equal(strict.nA, 1);
    assert.ok(Math.abs(strict.statistic - 0.12725695259515582) < 1e-6, `t ${strict.statistic}`);
    assert.ok(Math.abs(strict.pValue - 0.91037785701035567) < 1e-6, `p ${strict.pValue}`);
  }
});

test('samples of one donor are found by a field every sample holds one value of, and answered as the donors stand in the groups', () => {
  /** Samples as `[group, sample, donor]`, two cells each (donor null: not known), against the candidates that name the donors. */
  const shared = (samples, { categories = ['P0', 'P1', 'P2', 'P3'], of = 'donor', more = [] } = {}) => sharedDonorsOf({
    sampleCodes: Uint8Array.from(samples.flatMap(([, sample]) => [sample, sample])),
    sampleNames: ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7'],
    unitSample: Int32Array.from(samples, ([, sample]) => sample),
    unitGroup: Uint8Array.from(samples, ([group]) => group),
    candidates: [...more, { field: 'patient', of, codes: Uint8Array.from(samples.flatMap(([, , donor]) => [donor ?? MISSING, donor ?? MISSING])), categories }],
  });
  const caution = (found, how = {}) => sharedDonorCaution(found, {
    samples: 'biopsy', label: 'Replicates', leastPairs: 2, mostGroups: 2, paired: false,
    options: (field, paired, without) => ({ replicates: field, paired, ...(without.length === 0 ? {} : { without }) }), ...how,
  });

  // Three samples of P0 in one group: counted as three donors.
  const nested = shared([[1, 0, 0], [1, 1, 0], [1, 2, 0], [1, 3, 1], [2, 4, 2], [2, 5, 3]]);
  assert.deepEqual(nested, {
    field: 'patient', of: 'donor', samples: 6, donors: 4, mostInOneGroup: 3, fewestInAGroup: 2, pairedAcross: 0,
    example: { donor: 'P0', samples: ['S0', 'S1', 'S2'] },
  });
  assert.deepEqual([caution(nested).tone, caution(nested).use], ['warning', { label: 'Use patient', options: { replicates: 'patient', paired: false } }]);

  // Every donor in both groups: compared with itself, whether it gave one sample a group or two.
  const crossed = shared([[1, 0, 0], [2, 1, 0], [1, 2, 1], [2, 3, 1]]);
  assert.deepEqual([caution(crossed).tone, caution(crossed).use.options], ['info', { replicates: 'patient', paired: true }]);
  assert.equal(caution(crossed, { leastPairs: 3 }), null, 'too few pairs for a paired test');
  assert.equal(caution(crossed, { paired: true }), null);
  assert.deepEqual(caution(shared([[1, 0, 0], [1, 4, 0], [2, 1, 0], [1, 2, 1], [2, 3, 1]])).use.options, { replicates: 'patient', paired: true });
  // Every donor in each of three groups: paired only where the paired test takes three.
  const series = shared([[1, 0, 0], [2, 1, 0], [3, 2, 0], [1, 3, 1], [2, 4, 1], [3, 5, 1]]);
  assert.equal(caution(series), null);
  assert.deepEqual(caution(series, { mostGroups: Infinity }).use.options, { replicates: 'patient', paired: true });
  // Some donors in both groups, one sample each: no p-value is too small for it.
  assert.equal(caution(shared([[1, 0, 0], [2, 1, 0], [1, 2, 1], [2, 3, 2]])), null);

  // A group of one donor: its samples are said to be one, and no option is offered that could not run.
  const single = caution(shared([[1, 0, 0], [1, 1, 0], [2, 2, 1], [2, 3, 2]]));
  assert.equal(single.use, null);
  assert.match(single.value, /One group holds a single donor/);

  // What a run of the donors would be, where the test says it: a field that differs within a donor is left out of the offer;
  // no offer where the number followed does, or where no model of the donors can be fit.
  const asSamples = (without, blocked) => caution({ ...nested, asSamples: { without, blocked } });
  assert.deepEqual(asSamples(['phase'], null).use, { label: 'Use patient without phase', options: { replicates: 'patient', paired: false, without: ['phase'] } });
  assert.match(asSamples(['phase'], null).value, /Replicates should be patient, and phase, which differs within a donor, not adjusted for\.$/);
  assert.equal(asSamples([], { number: 'week' }).use, null);
  assert.match(asSamples([], { number: 'week' }).value, /week holds about as many values as a donor has cells, .* read the p-values as too small\.$/);
  assert.equal(asSamples([], { design: true }).use, null);
  // Where the analysis follows a number within each donor, that is what is offered, of enough donors.
  const followed = how => caution({ ...nested, asSamples: { without: [], follows: 'week', blocked: null } }, how);
  assert.deepEqual(followed().use, { label: 'Use patient, paired', options: { replicates: 'patient', paired: true } });
  assert.match(followed().value, /too large or too small\. Replicates should be patient, paired, which follows week within each donor\.$/);
  assert.equal(followed({ leastPairs: 5 }).use, null);
  assert.match(followed({ leastPairs: 5 }).value, /week differs within a donor, and following it within each needs at least 5 donors\.$/);
  assert.equal(caution({ ...crossed, asSamples: { without: [], blocked: { design: true } } }), null);

  // No answer: a donor a sample, donors not known, a sample of several donors, a field that answers yes or no.
  assert.equal(shared([[1, 0, 0], [1, 1, 1], [2, 2, 2], [2, 3, 3]]), null);
  assert.equal(shared([[1, 0, null], [1, 1, null], [2, 2, 2], [2, 3, 3]]), null, 'each stands for a donor of its own');
  assert.equal(shared([[1, 0, 0], [1, 0, 1], [1, 1, 0], [2, 2, 2]]), null);
  assert.equal(shared([[1, 0, 0], [1, 1, 0], [2, 2, 1], [2, 3, 1]], { categories: ['False', 'True'] }), null);
  // The next field answers where the first does not.
  const everyOne = { field: 'pool', of: 'donor', codes: Uint8Array.of(0, 1, 0, 1, 0, 1, 0, 1), categories: ['a', 'b'] };
  assert.equal(shared([[1, 0, 0], [1, 1, 0], [2, 2, 1], [2, 3, 2]], { more: [everyOne] }).field, 'patient');
});

test('a test of cells is told which donors its groups are of, and warns where no donor is in two of them', () => {
  /** Two groups' cells as the donors they are of (null: not known). */
  const found = (groups, { categories = ['P0', 'P1', 'P2', 'P3'], more = [] } = {}) => donorsOfGroups({
    groups: groups.map((donors, group) => Uint32Array.from(donors, (_, at) => groups.slice(0, group).flat().length + at)),
    candidates: [...more, { field: 'patient', of: 'donor', codes: Uint8Array.from(groups.flat(), donor => donor ?? MISSING), categories }],
  });
  const caution = (donors, { names = ['F', 'M'], leastPairs = 2 } = {}) => cellsOfDonorsCaution(donors, {
    names, compare: { label: 'Replicates', leastPairs, options: (field, paired) => ({ replicates: field, paired }) },
  });

  // Women and men: each donor in one group, so its difference is one between donors too.
  const apart = found([[0, 0, 1, null], [2, 2, 3, 3]]);
  assert.deepEqual(apart, { field: 'patient', of: 'donor', donors: 4, inGroup: [2, 2], inSeveral: 0 });
  assert.deepEqual([caution(apart).tone, caution(apart).use], ['warning', { label: 'Use patient', options: { replicates: 'patient', paired: false } }]);
  // Every donor in both groups is compared with itself; some of them, no donor is.
  const both = caution(found([[0, 1], [1, 0, 0]]));
  assert.deepEqual([both.tone, both.use.options], ['info', { replicates: 'patient', paired: true }]);
  assert.deepEqual([caution(found([[0, 1, 2], [1, 0]])).tone, caution(found([[0, 1, 2], [1, 0]])).use.options.paired], ['info', false]);
  // A group of one donor: no option is offered that could not run.
  const single = caution(found([[0, 0], [1, 2]]));
  assert.deepEqual([single.tone, single.use], ['warning', null]);
  assert.match(single.value, /One group holds a single donor/);
  // Three groups are counted together; an analysis with no test of donors offers none.
  const three = found([[0, 1], [1, 2], [2, 3]]);
  assert.deepEqual([three.inGroup, three.inSeveral], [[2, 2, 2], 2]);
  assert.equal(cellsOfDonorsCaution(three, { names: ['a', 'b', 'c'], compare: null }).use, null);

  // Nothing to say: one donor's cells, one group, a group of no known donor, a field that answers yes or no.
  assert.equal(caution(found([[0, 0], [0]])), null);
  assert.equal(found([[0, 1]]), null);
  assert.equal(found([[0, 1], [null, null]]), null);
  assert.equal(found([[0, 0], [1, 1]], { categories: ['False', 'True'] }), null);
});
