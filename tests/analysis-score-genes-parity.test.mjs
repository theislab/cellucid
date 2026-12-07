/**
 * The module score's controls (`numerics/scores/controls.js`, which the gene
 * score's program draws by, `numerics/programs/gene-score.js`), on the
 * synthetic AnnData of `tests/fixtures/analysis/scanpy-reference.json`:
 *
 * - genes binned by the rank (min) of their mean over all cells,
 *   `n_items = round(genes / (bins − 1))` half to even;
 * - controls drawn from each bin a set gene falls in, reproducibly by the
 *   seed, the set's own genes removed (`ctrl_as_ref`).
 *
 * Every cell's module score against scanpy's is `numerics-gene-score.test.mjs`'s.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  controlsInto,
  expressionBinsInto,
  mulberryNext,
  mulberryValue,
  roundHalfEven,
} from '../assets/js/numerics/scores/controls.js';
import { describeSample } from '../assets/js/numerics/scores/column-moments.js';

const REFERENCE = JSON.parse(readFileSync(new URL('./fixtures/analysis/scanpy-reference.json', import.meta.url), 'utf8'));
const { var_names: GENES, X } = REFERENCE.data;
const COLUMNS = new Map(GENES.map((gene, j) => [gene, Float32Array.from(X, row => row[j])]));

/** Each gene's bin (−1 for a gene without a finite mean). */
function binsOf(means, bins) {
  const binOf = new Int32Array(means.length);
  expressionBinsInto(means, means.length, bins, binOf, new Float64Array(means.length));
  return Array.from(binOf);
}

test('rounding and binning follow numpy and pandas', () => {
  assert.deepEqual([0.5, 1.5, 2.5, 2.4, 2.6, 3].map(roundHalfEven), [0, 2, 2, 2, 3, 3]);
  // Five finite means at 3 bins: n_items = round(2.5) = 2; rank(method='min')
  // gives 4, 1, 1, 3, 5 (ties share the lowest rank); bin = rank // 2.
  assert.deepEqual(binsOf([3, 1, 1, 2, NaN, 5], 3), [2, 0, 0, 1, -1, 2]);
  const drawsOf = seed => {
    let state = seed;
    return Array.from({ length: 5 }, () => mulberryValue((state = mulberryNext(state))));
  };
  const draws = drawsOf(0);
  assert.ok(draws.every(value => value >= 0 && value < 1));
  assert.deepEqual(drawsOf(0), draws, 'a seed draws the same numbers');
});

/** The controls of `setGenes` drawn by `seed`, by name in var order (`controlsInto`, as the program draws them). */
function controlsOf(means, setGenes, controlSize, bins, seed) {
  const G = GENES.length;
  const controls = new Int32Array(G);
  const count = controlsInto(
    Float64Array.from(means), G, Int32Array.from(setGenes, gene => GENES.indexOf(gene)), setGenes.length, controlSize, bins, seed,
    new Uint8Array(G), controls, new Int32Array(G), new Float64Array(G), new Int32Array(G), new Int32Array(setGenes.length),
  );
  return Array.from(controls.subarray(0, count), index => GENES[index]);
}

test('a bin larger than the control size is drawn reproducibly and without the set genes', () => {
  const means = GENES.map(gene => {
    const column = COLUMNS.get(gene);
    const indices = Uint32Array.from({ length: column.length }, (_, cell) => cell).filter(cell => column[cell] !== 0);
    return describeSample({ length: column.length, indices, values: Float32Array.from(indices, cell => column[cell]) }, gene).mean;
  });
  const setGenes = REFERENCE.score_genes.bins_25.genes;
  const draw = seed => controlsOf(means, setGenes, 2, 5, seed);
  assert.deepEqual(draw(3), draw(3));
  const controls = draw(3);
  assert.ok(controls.every(gene => !setGenes.includes(gene)));
  const bins = binsOf(means, 5);
  const setBins = new Set(setGenes.map(gene => bins[GENES.indexOf(gene)]));
  assert.ok(controls.every(gene => setBins.has(bins[GENES.indexOf(gene)])), 'controls come from the set genes’ bins');
  assert.ok(controls.length <= 2 * setBins.size);
});
