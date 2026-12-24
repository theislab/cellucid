/**
 * Preranked GSEA and over-representation (`numerics/enrichment/`: `ranking.js`,
 * `enrichment-score.js`, `first-stage.js`, `multilevel.js`, `mt19937.js`,
 * `over-representation.js`), held to R 4.5.3 and fgsea 1.40.0
 * (`tests/fixtures/enrichment/enrichment-reference.json`, written by
 * `scripts/generate-enrichment-reference.R`).
 *
 * A run takes the seeds fgsea handed its compiled core, so it is held to
 * fgsea's own table:
 * - exactly: the order of the genes, the integer weights, set sizes,
 *   enrichment scores, the counts of random sets, which sets go to the
 *   second stage, leading edges and overlaps;
 * - 1e-10 relative: p, `log2err` and NES (the digamma, the trigamma and the
 *   logarithm are other sums than C's);
 * - 1e-12 relative: adjusted p (a division);
 * - 1e-10 relative: the over-representation p, down to 1e-300.
 * With other seeds, 95 % of the p-values lie within three `log2err`.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { benjaminiHochbergAdjusted } from '../assets/js/app/analysis/stats/corrected-p-values.js';
import { enrichmentScore, leadingEdge, runningSum } from '../assets/js/numerics/enrichment/enrichment-score.js';
import { firstStage } from '../assets/js/numerics/enrichment/first-stage.js';
import { MersenneTwister } from '../assets/js/numerics/enrichment/mt19937.js';
import { multilevelP } from '../assets/js/numerics/enrichment/multilevel.js';
import { overRepresentationP } from '../assets/js/numerics/enrichment/over-representation.js';
import { placesOfSet, rankGenes } from '../assets/js/numerics/enrichment/ranking.js';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/enrichment/enrichment-reference.json', import.meta.url), 'utf8'));

/** Holds `actual` to `expected` within `bar` of its size; null is NaN. */
function near(actual, expected, bar, what) {
  if (expected === null) assert.ok(Number.isNaN(actual), `${what}: ${actual}, not NaN`);
  else assert.ok(Math.abs(actual - expected) <= bar * Math.abs(expected), `${what}: ${actual}, not ${expected}`);
}

/** The sets of a case as places in its ranking, cut to its sizes: the tested ones, and what each scores. */
function scored({ ranking, weight, minSize, maxSize, sets }) {
  const ranked = rankGenes(FIXTURE.rankings[ranking], weight);
  const places = sets.map(set => placesOfSet(set, ranked.placeOf));
  const tested = places.flatMap((set, i) => (set.length >= minSize && set.length <= maxSize ? [i] : []));
  const kept = tested.map(i => places[i]);
  return { ranked, tested, places: kept, sizes: kept.map(set => set.length), scores: kept.map(set => enrichmentScore(set, set.length, ranked.weights)) };
}

/** Both stages, a size of the second after another, in the order `turn` puts them. */
function gsea({ ranked, sizes, scores }, { draws, sampleSize, eps }, seeds, turn = bySize => bySize) {
  const { weights } = ranked;
  const first = firstStage({ weights, sizes, scores, draws, sampleSize, seed: seeds.first });
  const p = first.p.slice();
  const log2err = first.log2err.slice();
  const bySize = Map.groupBy(sizes.keys(), set => sizes[set]);
  for (const [size, sets] of turn([...bySize])) {
    const refined = sets.filter(set => first.refine[set] === 1);
    if (refined.length === 0) continue;
    const second = multilevelP({
      weights, size, scores: refined.map(set => scores[set]), sideShares: refined.map(set => first.sideShare[set]), sampleSize, seed: seeds.second, eps,
    });
    refined.forEach((set, i) => {
      p[set] = second.p[i];
      log2err[set] = second.log2err[i];
    });
  }
  return { first, p, log2err };
}

test('the generator is std::mt19937', () => {
  const generator = new MersenneTwister(5489);
  for (let i = 1; i < 10000; i++) generator.next();
  // The number the C++ standard names for its default seed.
  assert.equal(generator.next(), 4123659995);
});

for (const reference of FIXTURE.cases) {
  test(`GSEA, ${reference.name}: fgsea's table`, () => {
    const { expected } = reference;
    const run = scored(reference);
    assert.equal(run.ranked.weights.reduce((sum, weight) => sum + weight, 0), expected.weightsSum);
    if (expected.weights) assert.deepEqual([...run.ranked.weights], expected.weights);
    if (expected.order) assert.deepEqual([...run.ranked.order], expected.order);
    assert.deepEqual(run.tested, expected.tested);
    assert.deepEqual(run.sizes, expected.size);
    assert.deepEqual(run.scores, expected.es);
    assert.deepEqual(run.places.map(set => [...leadingEdge(set, run.ranked.weights)].map(place => run.ranked.order[place])), expected.leadingEdge.map(edge => edge ?? []));

    const { first, p, log2err } = gsea(run, reference, reference.seeds);
    for (const count of ['atMost', 'atLeast', 'notAbove', 'notBelow']) assert.deepEqual([...first[count]], expected[count], count);
    assert.deepEqual(run.tested.filter((_, set) => first.refine[set] === 1), expected.refined);
    const adjusted = benjaminiHochbergAdjusted(p).adjustedPValues;
    run.tested.forEach((set, i) => {
      near(first.nes[i], expected.nes[i], 1e-10, `NES of set ${set}`);
      near(p[i], expected.p[i], 1e-10, `p of set ${set}`);
      near(log2err[i], expected.log2err[i], 1e-10, `log2err of set ${set}`);
      near(adjusted[i], expected.adjusted[i], 1e-10, `adjusted p of set ${set}`);
    });
    // The adjustment itself, from fgsea's own p.
    benjaminiHochbergAdjusted(expected.p.map(value => value ?? NaN)).adjustedPValues.forEach((value, i) => near(value, expected.adjusted[i], 1e-12, `adjustment of set ${i}`));
  });
}

test('GSEA: the sizes may be taken in any order, and another seed agrees within the error it states', () => {
  const reference = FIXTURE.cases.find(({ name }) => name === 'real: Hallmark');
  const { expected } = reference;
  const run = scored(reference);
  const seeds = { first: 0, second: 1 };
  const { p, log2err } = gsea(run, reference, seeds);
  const reversed = gsea(run, reference, seeds, bySize => bySize.reverse());
  assert.deepEqual(reversed.p, p);
  assert.deepEqual(reversed.log2err, log2err);
  const isNear = (value, i) => Math.abs(Math.log2(value / expected.p[i])) <= 3 * Math.hypot(log2err[i], expected.log2err[i]);
  assert.ok(p.filter(isNear).length >= 0.95 * p.length);
});

test('GSEA: where genes have no score, the second stage is held to every set there is', () => {
  // fgsea's own second stage is not: it finds a set of such genes alone equal to every score.
  const scores = Float64Array.from({ length: 60 }, (_, gene) => (gene < 25 ? 25 - gene : gene < 45 ? 0 : 44 - gene));
  const { weights } = rankGenes(scores, 1);
  const every = [];
  for (let a = 0; a < 60; a++) for (let b = a + 1; b < 60; b++) every.push(enrichmentScore([a, b], 2, weights));
  const asked = [0.7, 0.95, 1, -0.9, -1];
  const sideShares = asked.map(score => every.filter(value => value * score >= 0).length / every.length);
  for (const seed of [1, 2, 3]) {
    const { p, log2err } = multilevelP({ weights, size: 2, scores: asked, sideShares, sampleSize: 101, seed, eps: 0 });
    asked.forEach((score, i) => {
      const share = every.filter(value => (score > 0 ? value >= score : value <= score)).length / every.length / sideShares[i];
      assert.ok(Math.abs(Math.log2(p[i] / share)) <= 3 * log2err[i], `${score}: ${p[i]}, not ${share}`);
    });
  }
});

test('GSEA: a ranking with no score but 0 is refused by name', () => {
  assert.throws(() => rankGenes(new Float64Array(20), 1), { code: 'enrichment-ranking-flat' });
});

test('the running sum of a set is plotEnrichmentData\'s', () => {
  const { placeOf, weights } = rankGenes(FIXTURE.rankings.made, 1);
  for (const { set, at, sum } of FIXTURE.curves) {
    const curve = runningSum(placesOfSet(set, placeOf), weights);
    assert.deepEqual([...curve.at], at);
    assert.deepEqual([...curve.sum], sum);
  }
});

test('over-representation: fora\'s table', () => {
  for (const { name, case: title, list, background, set, overlap, p, adjusted } of FIXTURE.over) {
    if (title) {
      const { ranking, weight, sets } = FIXTURE.cases.find(reference => reference.name === title);
      const { placeOf } = rankGenes(FIXTURE.rankings[ranking], weight);
      const places = sets.map(genes => placesOfSet(genes, placeOf));
      assert.deepEqual(places.map(genes => genes.length), set);
      assert.deepEqual(places.map(genes => genes.filter(place => place < list).length), overlap);
    }
    set.forEach((size, i) => {
      const own = overRepresentationP(overlap[i], size, list, background);
      if (p[i] >= 1e-300) near(own, p[i], 1e-10, `${name}: p of ${overlap[i]} of ${size}`);
      else assert.ok(own < 1e-299, `${name}: ${own}, not ${p[i]}`);
    });
    benjaminiHochbergAdjusted(p).adjustedPValues.forEach((value, i) => near(value, adjusted[i], 1e-12, `${name}: adjustment of set ${i}`));
  }
});
