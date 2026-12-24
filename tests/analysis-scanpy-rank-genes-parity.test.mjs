/**
 * Marker genes and differential expression compute the numbers scanpy and
 * SciPy compute, on the shared synthetic AnnData of
 * `tests/fixtures/analysis/scanpy-reference.json` (made by
 * `scripts/generate-analysis-fixtures.py` with pinned scanpy, SciPy, numpy):
 *
 * - `groupMarkers` against `sc.tl.rank_genes_groups`: Wilcoxon without and
 *   with tie correction (the `normal` and `normal_tie` conventions; a case
 *   that leaves `tie_correct` at scanpy's default runs under the Marker genes
 *   form's default convention, so a form left as it opens is scanpy's), t-test,
 *   t-test with overestimated variance; against the rest, against `g2`, for a
 *   subset of groups (the others stay in the rest); on negative (scaled)
 *   values; scores, log fold changes (log1p undone, scanpy's 1e-9), p-values,
 *   BH and Bonferroni adjusted p-values over every gene, and the fraction of
 *   cells with a non-zero value in the group and in the rest; each case runs
 *   the test and correction its scanpy names map to in the table a saved
 *   `uns['rank_genes_groups']` is written by (`shared/rank-genes-groups.js`),
 *   and the cases cover every row of it;
 * - `twoSampleDifferential`'s U and AUROC and the two-sample test of the
 *   Detailed analysis (`math-utils.js` `mannWhitneyU`) against SciPy
 *   `mannwhitneyu`: exact for untied samples under 50, asymptotic with tie
 *   and continuity correction where a sample holds 50 or more. SciPy's exact
 *   method leaves ties out, so a tied sample under 50 is held elsewhere, to
 *   its permutation test (`analysis-exact-rank-sum.test.mjs`).
 *
 * Tolerances, each for a stated reason:
 * - scanpy stores `scores` and `logfoldchanges` as float32 and the kernel
 *   keeps them in Float32Array lanes: equal within one float32 ulp (the two
 *   float64 values may round to neighboring float32s);
 * - the fractions are float32 lanes in percent: within one float32 ulp;
 * - p-values: both sides evaluate the normal / t tail in float64 with
 *   different special-function code (SciPy cephes, our incomplete gamma and
 *   beta): rank tests within relative 1e-12 (2e-14 in practice). scanpy's
 *   t-test variance is `E[x²] − E[x]²`, which cancels, where ours is the
 *   centered sum of squares: t-test p-values within relative 1e-10
 *   (2.3e-11 in practice, on a gene whose variance is small beside its mean);
 * - every input value is a multiple of 1/4, so sums, means and rank sums are
 *   exact on both sides; the U statistic is compared exactly.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  createGroupingContext,
  geneSampleOf,
  groupMarkers,
  twoSampleDifferential,
} from '../assets/js/app/analysis/operations/gene-statistics.js';
import { benjaminiHochbergAdjusted, bonferroniAdjusted } from '../assets/js/app/analysis/stats/corrected-p-values.js';
import { mannWhitneyU } from '../assets/js/app/analysis/operations/math-utils.js';
import { MARKER_OPTIONS } from '../assets/js/app/analysis/options/marker-options.js';
import { SCANPY_CORRECTIONS, SCANPY_METHODS } from '../assets/js/app/analysis/shared/scanpy-names.js';

const FIXTURE_URL = new URL('./fixtures/analysis/scanpy-reference.json', import.meta.url);
const FIXTURE_TEXT = readFileSync(FIXTURE_URL, 'utf8');
const REFERENCE = JSON.parse(FIXTURE_TEXT);

/** Relative p-value tolerances (see the header). */
const P_TOLERANCE_RANK = 1e-12;
const P_TOLERANCE_T = 1e-10;

const { var_names: GENES, obs, X } = REFERENCE.data;
const CELLS = X.length;
const GROUP_NAMES = ['g0', 'g1', 'g2', 'g3', 'g4', 'g5'];
const GROUP_OF_CELL = Int32Array.from(obs.group, name => GROUP_NAMES.indexOf(name));

/** The gene's column, dense float32 as the AnnData stores it. */
function column(gene, layer) {
  const j = GENES.indexOf(gene);
  return Float32Array.from(X, row => (layer === 'scaled' ? row[j] - 1 : row[j]));
}

function float32Ulp(value) {
  const f = Math.fround(Math.abs(value));
  if (f === 0) return 2 ** -149;
  const exponent = Math.floor(Math.log2(f));
  return 2 ** (exponent - 23);
}

function assertFloat32Close(actual, expected, label) {
  if (expected === null) {
    assert.ok(!Number.isFinite(actual), `${label}: expected no value, got ${actual}`);
    return;
  }
  assert.ok(
    Math.abs(actual - expected) <= float32Ulp(expected),
    `${label}: ${actual} vs ${expected}`,
  );
}

function assertRelative(actual, expected, tolerance, label) {
  if (expected === null) {
    assert.ok(!Number.isFinite(actual), `${label}: expected no value, got ${actual}`);
    return;
  }
  const scale = Math.max(Math.abs(expected), Number.MIN_VALUE);
  assert.ok(
    Math.abs(actual - expected) / scale <= tolerance,
    `${label}: ${actual} vs ${expected} (relative ${Math.abs(actual - expected) / scale})`,
  );
}

/**
 * scanpy's test and correction names as Cellucid's: the table a saved
 * AnnData's `uns['rank_genes_groups']` is written by, read backwards. scanpy
 * computed each case under its own name, so a row that names the wrong test
 * or correction gives other numbers here.
 */
const backwards = table => Object.fromEntries(Object.entries(table).map(([ours, scanpys]) => [scanpys, ours]));
const METHODS = backwards(SCANPY_METHODS);
const CORRECTIONS = backwards(SCANPY_CORRECTIONS);
/** scanpy's `corr_method` when a case names none. */
const SCANPY_DEFAULT_CORRECTION = 'benjamini-hochberg';
const ADJUSTED = { bh: benjaminiHochbergAdjusted, bonferroni: bonferroniAdjusted };

/** Every gene through `groupMarkers` as the case's options say. */
function runCase(options) {
  const method = METHODS[options.method];
  assert.ok(method !== undefined, `scanpy's ${options.method} is no row of SCANPY_METHODS`);
  const pConvention = options.tie_correct === undefined
    ? MARKER_OPTIONS.entry('pConvention').default
    : options.tie_correct === true ? 'normal_tie' : 'normal';
  const reference = options.reference === undefined ? -1 : GROUP_NAMES.indexOf(options.reference);
  const chosen = options.groups ?? GROUP_NAMES;
  const tested = Uint8Array.from(GROUP_NAMES, name => (chosen.includes(name) && name !== options.reference ? 1 : 0));
  const context = createGroupingContext(GROUP_OF_CELL, GROUP_NAMES.length, { tested, reference });
  const lanes = GROUP_NAMES.map(() => ({
    scores: new Float64Array(GENES.length),
    logfoldchanges: new Float64Array(GENES.length),
    pvals: new Float64Array(GENES.length),
    pctIn: new Float64Array(GENES.length),
    pctRef: new Float64Array(GENES.length),
  }));
  GENES.forEach((gene, i) => {
    const result = groupMarkers(geneSampleOf(column(gene, options.layer)), context, {
      method,
      // Every group of the fixture is tested, the 4-cell one included, as
      // scanpy tests it ("Test anyway").
      minCells: 2,
      pConvention,
      foldChange: { mode: 'log1p', base: null },
    });
    GROUP_NAMES.forEach((_name, g) => {
      lanes[g].scores[i] = result.scores[g];
      lanes[g].logfoldchanges[i] = result.log2FoldChange[g];
      lanes[g].pvals[i] = result.pValues[g];
      lanes[g].pctIn[i] = result.percentInGroup[g];
      lanes[g].pctRef[i] = result.percentOutGroup[g];
    });
  });
  const correction = CORRECTIONS[options.corr_method ?? SCANPY_DEFAULT_CORRECTION];
  assert.ok(correction !== undefined, `scanpy's ${options.corr_method} is no row of SCANPY_CORRECTIONS`);
  for (const lane of lanes) lane.pvalsAdj = ADJUSTED[correction](lane.pvals).adjustedPValues;
  return lanes;
}

test('the fixture is the one the generator wrote', () => {
  assert.equal(REFERENCE.versions.scanpy, '1.11.4');
  assert.equal(CELLS, 600);
  assert.equal(GENES.length, 48);
  assert.deepEqual(
    GROUP_NAMES.map(name => obs.group.filter(group => group === name).length),
    [200, 160, 130, 97, 4, 9],
  );
});

test('scanpy computed a case under every test and correction a saved record can name', () => {
  const cases = Object.values(REFERENCE.rank_genes_groups).map(({ options }) => options);
  assert.deepEqual([...new Set(cases.map(options => options.method))].sort(), Object.values(SCANPY_METHODS).sort());
  assert.deepEqual([...new Set(cases.map(options => options.corr_method ?? SCANPY_DEFAULT_CORRECTION))].sort(), Object.values(SCANPY_CORRECTIONS).sort());
});

for (const [name, { options, groups }] of Object.entries(REFERENCE.rank_genes_groups)) {
  test(`rank_genes_groups ${name}: every gene of every group as scanpy computes it`, () => {
    const lanes = runCase(options);
    const pTolerance = options.method === 'wilcoxon' ? P_TOLERANCE_RANK : P_TOLERANCE_T;
    const expectedGroups = (options.groups ?? GROUP_NAMES).filter(group => group !== options.reference);
    assert.deepEqual(Object.keys(groups).sort(), expectedGroups.toSorted());
    for (const [groupName, expected] of Object.entries(groups)) {
      const lane = lanes[GROUP_NAMES.indexOf(groupName)];
      assert.equal(expected.names.length, GENES.length);
      expected.names.forEach((gene, rank) => {
        const i = GENES.indexOf(gene);
        const label = `${name} ${groupName} ${gene}`;
        assertFloat32Close(lane.scores[i], expected.scores[rank], `${label} score`);
        assertFloat32Close(lane.logfoldchanges[i], expected.logfoldchanges[rank], `${label} log2FC`);
        assertRelative(lane.pvals[i], expected.pvals[rank], pTolerance, `${label} p`);
        assertRelative(lane.pvalsAdj[i], expected.pvals_adj[rank], pTolerance, `${label} adjusted p`);
        assertFloat32Close(lane.pctIn[i] / 100, expected.pct_nz_group[rank], `${label} % in group`);
        if (expected.pct_nz_reference !== null) {
          assertFloat32Close(lane.pctRef[i] / 100, expected.pct_nz_reference[rank], `${label} % in rest`);
        } else {
          // scanpy gives no share of a chosen reference: it is that group's own, wherever the group is listed.
          assert.equal(lane.pctRef[i], lanes[GROUP_NAMES.indexOf(options.reference)].pctIn[i], `${label} % in the reference`);
        }
      });
      // scanpy's order is the score's, largest first.
      const ordered = expected.names.map(gene => Math.fround(lane.scores[GENES.indexOf(gene)]));
      for (let k = 1; k < ordered.length; k++) {
        assert.ok(ordered[k - 1] >= ordered[k] || !Number.isFinite(ordered[k]), `${name} ${groupName} rank ${k}`);
      }
    }
  });
}

test('the two-sample test equals SciPy mannwhitneyu, exact and asymptotic', () => {
  const groupValues = (gene, groupName) => {
    const values = column(gene);
    return Float32Array.from(values.filter((_value, cell) => obs.group[cell] === groupName));
  };
  let exactCases = 0;
  let asymptoticCases = 0;
  for (const entry of REFERENCE.mannwhitneyu) {
    const x = entry.x !== undefined ? Float64Array.from(entry.x) : groupValues(entry.gene, entry.a);
    const y = entry.y !== undefined ? Float64Array.from(entry.y) : groupValues(entry.gene, entry.b);
    const label = entry.gene ? `${entry.a} vs ${entry.b} ${entry.gene}` : `${x.length} vs ${y.length} untied`;
    const result = twoSampleDifferential(geneSampleOf(x, 0), geneSampleOf(y, 1), 'wilcox', { pConvention: 'exact' });
    assert.equal(result.statistic, Math.min(entry.U, x.length * y.length - entry.U), `${label} U`);
    assert.equal(result.auroc, entry.U / (x.length * y.length), `${label} AUROC`);
    const { pValue, pValueMethod } = mannWhitneyU(x, y);
    assert.equal(pValueMethod, x.length < 50 && y.length < 50 ? 'exact' : 'asymptotic', label);
    if (pValueMethod !== entry.method) continue;
    assertRelative(pValue, entry.p, P_TOLERANCE_RANK, `${label} p (${entry.method})`);
    if (entry.method === 'exact') {
      exactCases++;
      assertRelative(result.pValue, entry.p, P_TOLERANCE_RANK, `${label} p of differential expression`);
    } else {
      asymptoticCases++;
    }
  }
  assert.ok(exactCases >= 3 && asymptoticCases >= 10, 'both are exercised');
});
