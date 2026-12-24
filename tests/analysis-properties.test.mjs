/**
 * What must hold of every test the analyses make, whatever the data: another
 * order of the cells changes nothing, another order of the groups their order
 * alone, A against B is B against A with the sign turned, a scale the test
 * does not read is not read, and the same comparison asked in two ways is one
 * answer. No reference is needed, so the data are the awkward ones a
 * reference's examples leave out: ties everywhere, constant genes, genes
 * never seen, one huge value, negative values, values near what a float32
 * holds, missing values, groups of no, one and two cells.
 *
 * The numbers themselves are held to scanpy, R and scipy elsewhere
 * (`analysis-scanpy-rank-genes-parity`, `analysis-composition-stats`,
 * `analysis-pseudobulk-limma`). The same for Compute's methods:
 * `compute-properties.test.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { P_CONVENTIONS, TEST_METHODS, createGroupingContext, geneSampleOf, groupMarkers, twoSampleDifferential } from '../assets/js/app/analysis/operations/gene-statistics.js';
import { testComposition } from '../assets/js/app/analysis/stats/composition-tests.js';
import { wilcoxonSignedRank } from '../assets/js/app/analysis/stats/group-tests.js';
import { benjaminiHochbergAdjusted, bonferroniAdjusted } from '../assets/js/app/analysis/stats/corrected-p-values.js';
import { pseudobulkLimma } from '../assets/js/app/analysis/stats/pseudobulk.js';
import { sampleDesign } from '../assets/js/app/analysis/stats/sample-design.js';
import { kruskalWallis, mannWhitneyU, oneWayANOVA, tTest } from '../assets/js/app/analysis/stats/statistical-tests.js';
import { WIDE_SEEDS, holds, inverse, same, shuffled, without } from './helpers/properties.mjs';
import { unitsGiven } from './helpers/sample-units.mjs';

/** Sums taken in another order: a few roundings of a double. */
const ROUNDING = 1e-9;
/** Two float32 of a number that rounds either way: what a table of groups keeps its scores, means and fold changes as. */
const FLOAT32 = 2 ** -22;

/** One value of a gene, by the kind of gene drawn. */
const GENES = [
  rng => () => (rng.unit() < 0.7 ? 0 : 1 + rng.below(4)),
  () => () => 0,
  rng => { const value = rng.normal(); return () => value; },
  rng => () => rng.below(3) - 1,
  rng => () => rng.normal(),
  rng => () => (rng.unit() < 0.05 ? 1e30 : rng.below(2)),
  rng => () => 1e6 + rng.normal(),
  rng => () => (rng.normal() > 0 ? 3e38 : 1e38),
  rng => () => rng.below(5) * 1e-40,
  rng => () => (rng.unit() < 0.2 ? NaN : rng.normal()),
  rng => () => (rng.unit() < 0.5 ? 0 : rng.normal()),
];

/** A gene in `n` cells, a kind of `GENES`. */
function drawGene(rng, n) {
  const value = GENES[rng.below(GENES.length)](rng);
  return Array.from({ length: n }, () => Math.fround(value()));
}

const at = (values, order) => Array.from(order, i => values[i]);

/** Two groups of a gene, 2 to 30 cells each. */
const TWO_GROUPS = {
  draw(rng) {
    const sizes = [2 + rng.below(29), 2 + rng.below(29)];
    const gene = drawGene(rng, sizes[0] + sizes[1]);
    return { a: gene.slice(0, sizes[0]), b: gene.slice(sizes[0]) };
  },
  * smaller({ a, b }) {
    for (const kept of without(a.length)) if (kept.length >= 2) yield { a: at(a, kept), b };
    for (const kept of without(b.length)) if (kept.length >= 2) yield { a, b: at(b, kept) };
  },
};

const FOLD_CHANGES = [{ mode: 'log1p', base: null }, { mode: 'stored' }];
/** Each test of a gene, with each p-value it can give. */
const GENE_TESTS = TEST_METHODS.flatMap(method => (method === 'wilcox' ? P_CONVENTIONS : ['normal']).map(pConvention => ({ method, pConvention })));

/** The numbers of a comparison that turn with A and B, those that stay, and how close two of them are. */
function compared(one, other, { method }, { turned = false, kept = ROUNDING } = {}) {
  // A rank sum is a count of halves: no order of the cells rounds it.
  const tolerance = method === 'wilcox' ? 0 : kept;
  const wrong = [];
  const expect = (name, a, b, within) => { if (!same(a, b, within)) wrong.push(`${name}: ${a} and ${b}`); };
  expect('p', one.pValue, other.pValue, method === 'wilcox' ? 1e-12 : kept);
  // Means that are one but for their rounding: a t of that rounding.
  const score = turned ? -other.score : other.score;
  if (!(Math.abs(one.score - score) <= 1e-12)) expect('score', one.score, score, tolerance);
  const [meanA, meanB] = turned ? [other.meanB, other.meanA] : [other.meanA, other.meanB];
  // A mean of values that cancel is their rounding: beside values of about 1, nothing.
  for (const [name, a, b] of [['mean of A', one.meanA, meanA], ['mean of B', one.meanB, meanB]]) if (!(Math.abs(a - b) <= 1e-9)) expect(name, a, b, kept);
  // Two means that are one but for their rounding have the fold change of that rounding: over scanpy's 1e-9 where
  // they are near 0, and as large as the means where they are logarithms.
  const change = turned ? -other.log2FoldChange : other.log2FoldChange;
  if (!(Math.abs(one.log2FoldChange - change) <= 1e-6 + kept * (Math.abs(meanA) + Math.abs(meanB)))) expect('fold change', one.log2FoldChange, change, 1e-6);
  if (method === 'wilcox') expect('AUROC', one.auroc, turned ? 1 - other.auroc : other.auroc, 1e-12);
  return wrong.length === 0 ? null : wrong.join('\n');
}

for (const asked of GENE_TESTS) {
  const says = `${asked.method}${asked.method === 'wilcox' ? `, ${asked.pConvention}` : ''}`;
  const run = (a, b, foldChange = FOLD_CHANGES[1]) => twoSampleDifferential(
    geneSampleOf(Float32Array.from(a), 0), geneSampleOf(Float32Array.from(b), 1), asked.method, { pConvention: asked.pConvention, foldChange });

  test(`${says}: a gene in two groups, whatever the order of the cells and of the groups`, () => {
    holds('a p-value is a probability, or there is none', {
      ...TWO_GROUPS, seeds: 60,
      fails: ({ a, b }) => {
        const { pValue } = run(a, b);
        return Number.isNaN(pValue) || (pValue >= 0 && pValue <= 1) ? null : `p ${pValue}`;
      },
    });
    // The overestimated variance takes group A's cells for both sides' count, as scanpy's does: A and B are not alike in it.
    for (const foldChange of asked.method === 'ttest_overestim_var' ? [] : FOLD_CHANGES) {
      holds('B against A is A against B with the sign turned', {
        ...TWO_GROUPS, seeds: 60,
        fails: ({ a, b }) => compared(run(a, b, foldChange), run(b, a, foldChange), asked, { turned: true }),
      });
    }
    holds('another order of the cells', {
      ...TWO_GROUPS, seeds: 60,
      fails: ({ a, b }) => compared(run(a, b), run(a.toReversed(), b.toReversed()), asked),
    });
    holds('every value four times as large', {
      ...TWO_GROUPS, seeds: 60,
      // A value past what a float32 holds is another value.
      draw: rng => { const { a, b } = TWO_GROUPS.draw(rng); const fit = values => values.map(value => (Math.abs(value) > 1e30 ? Math.sign(value) : value)); return { a: fit(a), b: fit(b) }; },
      fails: ({ a, b }) => {
        const [one, four] = [run(a, b), run(a.map(value => 4 * value), b.map(value => 4 * value))];
        // The test alone: a mean is four times as large, and a fold change not that of the logarithm.
        const alone = made => ({ ...made, meanA: 0, meanB: 0, log2FoldChange: 0 });
        return compared(alone(one), alone(four), asked);
      },
    });
  });

  test(`${says}: marker genes, whatever the order of the cells and of the groups, are the comparison of two groups`, () => {
    const foldChange = FOLD_CHANGES[0];
    const markers = ({ gene, group, groups }, how = {}) => groupMarkers(geneSampleOf(Float32Array.from(gene)), createGroupingContext(Int32Array.from(group), groups, how),
      { method: asked.method, minCells: 2, pConvention: asked.pConvention, foldChange });
    const ofGroup = (made, g) => ({ pValue: made.pValues[g], score: made.scores[g], log2FoldChange: made.log2FoldChange[g], meanA: made.meanInGroup[g], meanB: made.meanOutGroup[g], auroc: NaN });
    const drawn = {
      seeds: 40,
      draw(rng) {
        const n = 8 + rng.below(60);
        const groups = 2 + rng.below(5);
        // The last group often has no cell, one or two; -1: a cell without a category.
        return { gene: drawGene(rng, n), group: Array.from({ length: n }, () => (rng.unit() < 0.1 ? -1 : Math.min(rng.below(groups), rng.below(groups)))), groups };
      },
      * smaller({ gene, group, groups }) {
        for (const kept of without(gene.length)) yield { gene: at(gene, kept), group: at(group, kept), groups };
      },
    };
    const each = (groups, compare) => {
      const wrong = Array.from({ length: groups }, (_, g) => [g, compare(g)]).filter(([, failure]) => failure !== null);
      return wrong.length === 0 ? null : wrong.map(([g, failure]) => `group ${g}: ${failure}`).join('\n');
    };
    holds('another order of the cells', {
      ...drawn,
      fails: ({ gene, group, groups }) => {
        const [one, other] = [markers({ gene, group, groups }), markers({ gene: gene.toReversed(), group: group.toReversed(), groups })];
        return each(groups, g => compared(ofGroup(one, g), ofGroup(other, g), asked, { kept: FLOAT32 }));
      },
    });
    holds('another order of the groups', {
      ...drawn,
      fails: ({ gene, group, groups }) => {
        const [one, other] = [markers({ gene, group, groups }), markers({ gene, group: group.map(g => (g < 0 ? g : groups - 1 - g)), groups })];
        return each(groups, g => compared(ofGroup(one, g), ofGroup(other, groups - 1 - g), asked, { kept: FLOAT32 }));
      },
    });
    for (const reference of [-1, 0]) {
      holds(reference < 0 ? 'a group against the rest' : 'a group against one group', {
        ...drawn,
        fails: ({ gene, group, groups }) => {
          const tested = Uint8Array.from({ length: groups }, (_, g) => (g === reference ? 0 : 1));
          const one = markers({ gene, group, groups }, { reference, tested });
          return each(groups, g => {
            if (g === reference) return null;
            const inside = gene.filter((_, cell) => group[cell] === g);
            const outside = gene.filter((_, cell) => (reference < 0 ? group[cell] >= 0 && group[cell] !== g : group[cell] === reference));
            if (inside.filter(Number.isFinite).length < 2 || outside.filter(Number.isFinite).length < 2) return Number.isNaN(one.pValues[g]) ? null : `p ${one.pValues[g]} of too few cells`;
            const two = run(inside, outside, foldChange);
            return compared(ofGroup(one, g), { ...two, auroc: NaN }, { method: 'float32' }, { kept: FLOAT32 });
          });
        },
      });
    }
  });
}

test('the tests of values: another order, B against A, and a scale change nothing they should not', () => {
  const byScale = [tTest, oneWayANOVA, mannWhitneyU, kruskalWallis];
  const overGroups = new Set([oneWayANOVA, kruskalWallis]);
  const small = values => values.map(value => (Math.abs(value) > 1e30 ? Math.sign(value) : value));
  for (const statistic of byScale) {
    const run = (a, b) => (overGroups.has(statistic) ? statistic([a, b]) : statistic(a, b));
    const wrong = (one, other) => (same(one.pValue, other.pValue, ROUNDING) ? null : `p ${one.pValue} and ${other.pValue}`);
    const drawn = { ...TWO_GROUPS, seeds: 60, draw: rng => { const { a, b } = TWO_GROUPS.draw(rng); return { a: small(a), b: small(b) }; } };
    holds(`${statistic.name}: B against A`, { ...drawn, fails: ({ a, b }) => wrong(run(a, b), run(b, a)) });
    holds(`${statistic.name}: another order`, { ...drawn, fails: ({ a, b }) => wrong(run(a, b), run(a.toReversed(), b.toReversed())) });
    holds(`${statistic.name}: four times as large`, { ...drawn, fails: ({ a, b }) => wrong(run(a, b), run(a.map(value => 4 * value), b.map(value => 4 * value))) });
  }
  for (const statistic of [wilcoxonSignedRank]) {
    const drawn = {
      seeds: 200,
      draw(rng) {
        const n = 2 + rng.below(rng.below(8) === 0 ? 70 : 12);
        const step = rng.below(2) === 0 ? value => value : value => Math.round(2 * value) / 2;
        return Array.from({ length: n }, () => [step(rng.normal()), step(rng.normal())]);
      },
      * smaller(pairs) { for (const kept of without(pairs.length)) if (kept.length >= 2) yield at(pairs, kept); },
    };
    const run = pairs => statistic(pairs.map(([a]) => a), pairs.map(([, b]) => b));
    const wrong = (one, other) => (same(one.pValue, other.pValue, ROUNDING) ? null : `p ${one.pValue} and ${other.pValue}`);
    holds(`${statistic.name}: B against A`, { ...drawn, fails: pairs => wrong(run(pairs), run(pairs.map(([a, b]) => [b, a]))) });
    holds(`${statistic.name}: another order of the pairs`, { ...drawn, fails: pairs => wrong(run(pairs), run(pairs.toReversed())) });
    holds(`${statistic.name}: four times as large`, { ...drawn, fails: pairs => wrong(run(pairs), run(pairs.map(([a, b]) => [4 * a, 4 * b]))) });
  }
});

test('a correction for many tests: in any order the same, never below the p-value, and none for a gene not tested', () => {
  const drawn = {
    seeds: 200,
    draw: rng => Array.from({ length: 1 + rng.below(40) }, () => [NaN, 0, 1, 1e-310, rng.unit(), rng.below(4) / 4][rng.below(6)]),
    * smaller(p) { for (const kept of without(p.length)) if (kept.length >= 1) yield at(p, kept); },
    show: p => p.join(', '),
  };
  for (const correction of [benjaminiHochbergAdjusted, bonferroniAdjusted]) {
    holds(correction.name, {
      ...drawn,
      fails: p => {
        const adjusted = correction(p).adjustedPValues;
        const other = correction(p.toReversed()).adjustedPValues;
        for (let i = 0; i < p.length; i++) {
          if (!same(adjusted[i], other[p.length - 1 - i], 1e-14)) return `at ${i}: ${adjusted[i]}, in another order ${other[p.length - 1 - i]}`;
          if (Number.isNaN(p[i]) !== Number.isNaN(adjusted[i])) return `at ${i}: p ${p[i]}, adjusted ${adjusted[i]}`;
          if (adjusted[i] < p[i] || adjusted[i] > 1) return `at ${i}: p ${p[i]}, adjusted ${adjusted[i]}`;
          for (let j = 0; j < p.length; j++) if (p[i] < p[j] && adjusted[i] > adjusted[j]) return `${p[i]} < ${p[j]}, adjusted ${adjusted[i]} > ${adjusted[j]}`;
        }
        return null;
      },
    });
  }
});

/** Samples of two conditions, with each cell type's cells: `counts` types × units. */
const COMPOSITIONS = {
  seeds: 40,
  draw(rng) {
    const typeCount = 2 + rng.below(6);
    const donors = 3 + rng.below(5);
    // Every donor in both conditions, its two samples one after the other.
    const size = Array.from({ length: 2 * donors }, () => 1 + rng.below(rng.below(3) === 0 ? 2000 : 50));
    const counts = Array.from({ length: typeCount }, () => {
      const share = rng.below(5) === 0 ? 0 : rng.unit() / typeCount;
      return size.map(cells => rng.below(1 + Math.round(2 * share * cells)));
    });
    // A sample holds cells: the last type gives it one.
    size.forEach((_, unit) => { counts[typeCount - 1][unit] += 1; });
    return counts;
  },
  * smaller(counts) {
    for (const kept of without(counts.length)) if (kept.length >= 2 && kept.at(-1) === counts.length - 1) yield at(counts, kept);
    for (const donors of without(counts[0].length / 2)) if (donors.length >= 3) yield counts.map(row => donors.flatMap(donor => [row[2 * donor], row[2 * donor + 1]]));
  },
};

test('composition: another order of the types and of the samples, and the conditions the other way round', () => {
  for (const method of ['logit', 'clr', 'rank']) {
    for (const paired of [true, false]) {
      const run = (counts, unitOrder, first) => testComposition({
        counts: Uint32Array.from(counts.flatMap(row => at(row, unitOrder))), typeCount: counts.length, unitCount: unitOrder.length,
        conditionOfUnit: Int32Array.from(unitOrder, unit => (unit % 2 === 0 ? first : 1 - first)), unitSample: Int32Array.from(unitOrder, unit => unit >> 1),
        conditionCount: 2, samples: true, paired, method, correction: 'bh',
      });
      const wrong = (one, other, typeOf, turned) => {
        for (let type = 0; type < one.pValue.length; type++) {
          const to = typeOf(type);
          for (const lane of ['pValue', 'adjustedP']) if (!same(one[lane][type], other[lane][to], ROUNDING)) return `type ${type}: ${lane} ${one[lane][type]} and ${other[lane][to]}`;
          if (!same(one.log2Ratio[type], turned ? -other.log2Ratio[to] : other.log2Ratio[to], ROUNDING)) return `type ${type}: log2 ratio ${one.log2Ratio[type]} and ${other.log2Ratio[to]}`;
          if (one.typeTest[type] !== other.typeTest[to]) return `type ${type}: ${one.typeTest[type]} and ${other.typeTest[to]}`;
        }
        return null;
      };
      const units = counts => Array.from(counts[0], (_, unit) => unit);
      const said = `${method}${paired ? ', paired' : ''}`;
      holds(`${said}: another order of the types`, { ...COMPOSITIONS, fails: counts => wrong(run(counts, units(counts), 0), run(counts.toReversed(), units(counts), 0), type => counts.length - 1 - type, false) });
      holds(`${said}: another order of the samples`, { ...COMPOSITIONS, fails: counts => wrong(run(counts, units(counts), 0), run(counts, units(counts).toReversed(), 0), type => type, false) });
      holds(`${said}: the conditions the other way round`, { ...COMPOSITIONS, fails: counts => wrong(run(counts, units(counts), 0), run(counts, units(counts), 1), type => type, true) });
    }
  }
});

test('pseudobulk: another order of the genes and of the samples, and B against A', () => {
  const drawn = {
    seeds: 25,
    draw(rng) {
      const donors = 3 + rng.below(4);
      // Each gene in each donor's two samples: some genes never seen, some in one sample, the rest counts about a mean of their own.
      return Array.from({ length: 12 + rng.below(30) }, () => {
        const kind = rng.below(8);
        const mean = 2 ** (1 + rng.below(9));
        const only = rng.below(2 * donors);
        return Array.from({ length: 2 * donors }, (_, unit) => (kind === 0 || (kind === 1 && unit !== only) ? 0 : Math.max(0, Math.round(mean * (1 + 0.4 * rng.normal())))));
      });
    },
    * smaller(genes) { for (const kept of without(genes.length)) if (kept.length >= 8) yield at(genes, kept); },
  };
  for (const paired of [true, false]) {
    const run = (genes, unitOrder, groupOfFirst) => {
      const units = unitsGiven(unitOrder.map(unit => (unit % 2 === 0 ? groupOfFirst : 1 - groupOfFirst)), unitOrder.map(unit => unit >> 1), 2);
      const sums = Float64Array.from(genes.flatMap(row => at(row, unitOrder)));
      return pseudobulkLimma({
        sums, measured: new Float64Array(sums.length).fill(20), expressing: sums.map(sum => Math.min(sum, 20)), geneCount: genes.length,
        unitGroup: units.unitGroup, groupCount: 2, question: 'groups', change: 0, design: sampleDesign({ question: 'groups', units, paired }).design, unitLibraries: null, counts: true, minCellsPerSample: 1, foldChange: { mode: 'stored', base: null }, filterByExpression: true,
      });
    };
    const wrong = ({ genes: one }, { genes: other }, geneOf, turned) => {
      for (let gene = 0; gene < one.pValue.length; gene++) {
        const to = geneOf(gene);
        // The prior is a fit over every gene, which stops at a tolerance of its own.
        if (!same(one.pValue[gene], other.pValue[to], 1e-6)) return `gene ${gene}: p ${one.pValue[gene]} and ${other.pValue[to]}`;
        const change = turned ? -other.log2FoldChange[to] : other.log2FoldChange[to];
        if (!same(one.log2FoldChange[gene], change, 1e-6) && Math.abs(one.log2FoldChange[gene] - change) > 1e-12) return `gene ${gene}: fold change ${one.log2FoldChange[gene]} and ${change}`;
      }
      return null;
    };
    const units = genes => Array.from(genes[0], (_, unit) => unit);
    const said = paired ? 'paired' : 'unpaired';
    holds(`${said}: another order of the genes`, { ...drawn, fails: genes => wrong(run(genes, units(genes), 0), run(genes.toReversed(), units(genes), 0), gene => genes.length - 1 - gene, false) });
    // TMM measures the samples against the one whose upper quartile is nearest the mean, the first of two as near (edgeR's rule).
    let otherReference = 0;
    holds(`${said}: another order of the samples`, {
      ...drawn,
      fails: genes => {
        const [one, other] = [run(genes, units(genes), 0), run(genes, units(genes).toReversed(), 0)];
        const factors = other.model.normFactors.toReversed();
        if (one.model.normFactors.some((factor, unit) => !same(factor, factors[unit], ROUNDING))) {
          otherReference += 1;
          return null;
        }
        return wrong(one, other, gene => gene, false);
      },
    });
    assert.ok(otherReference <= (WIDE_SEEDS ?? 0) / 100, `${said}: ${otherReference} drawn with other factors in another order`);
    holds(`${said}: B against A`, { ...drawn, fails: genes => wrong(run(genes, units(genes), 0), run(genes, units(genes), 1), gene => gene, true) });
  }
});

test('a failing case is made smaller and said with the seed that draws it', () => {
  const property = {
    seeds: 3, draw: () => [1, 2, 3, 40, 5, 6], fails: values => (values.some(value => value > 9) ? 'a value above 9' : null),
    * smaller(values) { for (const kept of without(values.length)) yield at(values, kept); },
  };
  assert.throws(() => holds('small values', property), { seed: 1, reason: 'a value above 9', smallest: [40] });
  assert.deepEqual([...inverse(shuffled({ below: () => 0 }, 4))].toSorted(), [0, 1, 2, 3]);
});
