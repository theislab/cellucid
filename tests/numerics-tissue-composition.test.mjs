/**
 * What the surroundings of a cell are made of
 * (`assets/js/numerics/programs/tissue-composition.js`) against every pair
 * of each section. The parts and the scope are in the program's module
 * overview; its bytes on any number of workers are held by
 * `numerics-programs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { TISSUE_COMPOSITION } from '../assets/js/numerics/programs/tissue-composition.js';
import { exampleTypedTissue } from '../assets/js/numerics/programs/typed-tree.js';
import { makeStream } from '../assets/js/numerics/rng.js';

/** The shares over every pair: the k nearest typed cells of a cell's section, itself first, an equal distance to the smaller row. */
function whole({ places, codes, within, labels }, { dim, withins, types, k }) {
  const n = labels.length;
  const section = i => (codes.length === 0 ? 0 : codes[i] < 0 || (withins > 1 && within[i] < 0) ? -1 : codes[i] * withins + (withins > 1 ? within[i] : 0));
  const finite = i => Array.from({ length: dim }, (_, axis) => places[i * dim + axis]).every(Number.isFinite);
  const there = Array.from({ length: n }, (_, i) => i).filter(i => labels[i] >= 0 && section(i) >= 0 && finite(i));
  const shares = new Float32Array(n * types).fill(NaN);
  const reach = [];
  for (const i of there) {
    const near = there.filter(j => section(j) === section(i)).map(j => {
      let square = 0;
      for (let axis = 0; axis < dim; axis++) square += (places[i * dim + axis] - places[j * dim + axis]) ** 2;
      return { j, square: j === i ? -1 : square };
    }).sort((a, b) => a.square - b.square || a.j - b.j).slice(0, k);
    const counts = new Array(types).fill(0);
    for (const { j } of near) counts[labels[j]]++;
    counts.forEach((count, type) => {
      shares[i * types + type] = count / near.length;
    });
    reach.push(Math.sqrt(Math.max(0, near.at(-1).square)));
  }
  reach.sort((a, b) => a - b);
  const at = reach.length / 2;
  return { shares, placed: there.length, reach: reach.length % 2 === 1 ? reach[Math.floor(at)] : (reach[at - 1] + reach[at]) / 2 };
}

const run = (inputs, params) => runInline(TISSUE_COMPOSITION, { params, inputs, guard: true });

test('the shares are those over every pair, in sections, slices of donors and three coordinates, with ties, cells of no type and of no section', () => {
  for (const [of, params] of [
    [{ n: 900, dims: 2, codes: 5, withins: 1, step: 8, types: 6 }, { dim: 2, codes: 5, withins: 1, types: 6, k: 30 }],
    [{ n: 400, dims: 3, codes: 2, withins: 3, types: 3 }, { dim: 3, codes: 2, withins: 3, types: 3, k: 9 }],
    [{ n: 300, dims: 2, codes: 0, withins: 1, types: 4 }, { dim: 2, codes: 1, withins: 1, types: 4, k: 300 }],
    [{ n: 200, dims: 2, codes: 0, withins: 1, types: 2 }, { dim: 2, codes: 1, withins: 1, types: 2, k: 1 }],
  ]) {
    const tissue = exampleTypedTissue(makeStream(3, 0), of);
    const { outputs, summary } = run(tissue, params);
    const expected = whole(tissue, params);
    assert.deepEqual(outputs.shares, expected.shares);
    assert.equal(summary.placed, expected.placed);
    assert.ok(Math.abs(summary.reach - expected.reach) < 1e-9);
    assert.equal(outputs.typeCells.reduce((sum, count) => sum + count, 0), expected.placed);
  }
});

test('a tissue moved, turned a quarter and drawn on another scale has the same surroundings', () => {
  const tissue = exampleTypedTissue(makeStream(8, 0), { n: 600, dims: 2, codes: 0, withins: 1, types: 5 });
  const params = { dim: 2, codes: 1, withins: 1, types: 5, k: 12 };
  const moved = Float32Array.from(tissue.places, (_, at) => 4 * (at % 2 === 0 ? -tissue.places[at + 1] : tissue.places[at - 1]));
  assert.deepEqual(run({ ...tissue, places: moved }, params).outputs.shares, run(tissue, params).outputs.shares);
});

test('cells of one type, and none with a type and a place, are refused with what a sentence needs', () => {
  const tissue = exampleTypedTissue(makeStream(8, 0), { n: 50, dims: 2, codes: 0, withins: 1, types: 2 });
  const params = { dim: 2, codes: 1, withins: 1, types: 2, k: 5 };
  assert.throws(() => run({ ...tissue, labels: new Int32Array(50) }, params), error => error.code === 'one-type' && error.facts.types === 1);
  assert.throws(() => run({ ...tissue, labels: new Int32Array(50).fill(-1) }, params), error => error.code === 'no-cell-placed' && error.facts.typed === 0 && error.facts.cells === 50);
});
