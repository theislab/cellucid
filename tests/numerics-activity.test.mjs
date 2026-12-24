/**
 * Pathway and factor activity by a univariate linear model
 * (`numerics/enrichment/ulm.js`), held to decoupler 2.3.1's `mt.ulm`
 * (`tests/fixtures/enrichment/activity-reference.json`, written by
 * `scripts/generate-activity-reference.py`): a few cells of the 10k PBMCs
 * and of Pancreas, and a dense contrast of each, with PROGENy and CollecTRI
 * of the data's organism.
 * - The score within 1e-9 of its size, or of 0.01 where it is nearer 0: it
 *   is the difference of two sums there, in another order than numpy's.
 * - Rounded to float32, within 1e-6 so measured of what decoupler makes of
 *   the float32 matrix a file holds.
 * - p within 1e-10 of scipy's at decoupler's score, the adjusted p within
 *   1e-6 (decoupler rounds it to float32).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { benjaminiHochbergAdjusted } from '../assets/js/app/analysis/stats/corrected-p-values.js';
import { addUlmEntry, ulmNetwork, ulmPValue, ulmScoresInto } from '../assets/js/numerics/enrichment/ulm.js';
import { madeWhile } from './helpers/arrays-made.mjs';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/enrichment/activity-reference.json', import.meta.url), 'utf8'));
const TYPES = { float32: Float32Array, float64: Float64Array, uint16: Uint16Array, uint32: Uint32Array };

/** An array of the fixture: its type, then its bytes in base64. */
function unpacked(text) {
  const [type, data] = text.split(':');
  return new TYPES[type](Uint8Array.from(Buffer.from(data, 'base64')).buffer);
}

/** A network over the genes of the data. */
function networkOf({ genes, sources, gene, source, weight }, dataGenes, minTargets) {
  const place = new Map(dataGenes.map((name, i) => [name, i]));
  return ulmNetwork({
    gene: Int32Array.from(unpacked(gene), g => place.get(genes[g]) ?? -1), source: unpacked(source), weight: unpacked(weight),
    genes: dataGenes.length, sourceCount: sources.length, minTargets,
  });
}

/** Every row's scores, a row after another, its entries added gene by gene. */
function scoresOf({ start, gene, value }, network) {
  const rows = start.length - 1;
  const width = network.sources.length;
  const products = new Float64Array(rows * width);
  const scores = new Float64Array(rows * width);
  for (let row = 0; row < rows; row++) {
    let sum = 0;
    let squares = 0;
    for (let i = start[row]; i < start[row + 1]; i++) {
      sum += value[i];
      squares += value[i] * value[i];
      addUlmEntry(products, row * width, gene[i], value[i], network.geneStart, network.edgeSource, network.edgeWeight);
    }
    ulmScoresInto(network.genes, sum, squares, products, row * width, network.weightSum, network.weightSpread, scores, row * width);
  }
  return scores;
}

const near = (actual, expected, bar, what) => assert.ok(Math.abs(actual - expected) <= bar, `${what}: ${actual}, not ${expected}`);

for (const { name, organism, cells, contrast, minTargets, expected } of FIXTURE.cases) {
  for (const [library, references] of Object.entries(expected)) {
    test(`ULM, ${name} with ${library}: decoupler's scores and p-values`, () => {
      const reference = FIXTURE.networks[organism][library];
      const network = networkOf(reference, cells.genes, minTargets);
      const sparse = { start: unpacked(cells.start), gene: unpacked(cells.gene), value: unpacked(cells.value) };
      const dense = unpacked(contrast);
      const wide = { start: [0, dense.length], gene: dense.map((_, i) => i), value: dense };
      for (const [rows, held] of [[sparse, references.cells], [wide, references.contrast]]) {
        assert.deepEqual([...network.sources].map(source => reference.sources[source]), held.sources);
        const width = held.sources.length;
        const [score, written, p, adjusted] = [held.score, held.written, held.p, held.adjusted].map(unpacked);
        const own = scoresOf(rows, network);
        assert.equal(own.length, score.length);
        own.forEach((value, i) => {
          near(value, score[i], 1e-9 * Math.max(0.01, Math.abs(score[i])), `score ${i}`);
          near(Math.fround(value), written[i], 1e-6 * Math.max(0.01, Math.abs(written[i])), `written score ${i}`);
          near(ulmPValue(score[i], network.genes), p[i], 1e-10 * p[i], `p ${i}`);
        });
        for (let at = 0; at < own.length; at += width) {
          const values = benjaminiHochbergAdjusted(own.subarray(at, at + width).map(value => ulmPValue(value, network.genes))).adjustedPValues;
          values.forEach((value, i) => near(value, adjusted[at + i], 1e-6 * adjusted[at + i], `adjusted p ${at + i}`));
        }
      }
    });
  }
}

test('ULM: a perfect fit has a score, a row or a source of one value has none', () => {
  const network = ulmNetwork({ gene: [0, 1, 0, 1, 2, 3, 3, -1], source: [0, 0, 1, 1, 1, 1, 2, 2], weight: [1, 1, 1, 1, 1, 1, 5, 5], genes: 4, sourceCount: 3, minTargets: 2 });
  assert.deepEqual([...network.sources], [0, 1]);
  assert.deepEqual([...network.targets], [2, 4]);
  const rows = { start: [0, 2, 6, 6], gene: [0, 1, 0, 1, 2, 3], value: [1, 1, 3, 3, 3, 3] };
  const scores = scoresOf(rows, network);
  // decoupler's, with the 2.2e-16 it adds.
  near(scores[0], Math.sqrt(2 / (2.2e-16 * (2 + 2.2e-16))), 1e-3, 'a perfect fit');
  assert.deepEqual([...scores.subarray(1)], [NaN, NaN, NaN, NaN, NaN]);
  assert.equal(ulmPValue(NaN, 4), NaN);
});

test('ULM: a unit makes nothing', () => {
  const network = ulmNetwork({ gene: [0, 1], source: [0, 0], weight: [1, -1], genes: 3, sourceCount: 1, minTargets: 1 });
  const { geneStart, edgeSource, edgeWeight, weightSum, weightSpread } = network;
  const products = new Float64Array(1);
  const scores = new Float64Array(1);
  assert.deepEqual(madeWhile(() => 'a unit', () => {
    addUlmEntry(products, 0, 1, 2, geneStart, edgeSource, edgeWeight);
    ulmScoresInto(3, 2, 4, products, 0, weightSum, weightSpread, scores, 0);
  }), {});
  assert.ok(scores[0] < 0);
});
