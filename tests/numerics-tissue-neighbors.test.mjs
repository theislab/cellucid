/**
 * Which cells lie beside which in a tissue (`assets/js/numerics/programs/tissue-neighbors.js`
 * over `section-tree.js`), held to a search of every pair of cells.
 *
 * - The nearest: every cell's those of comparing it with every other cell of
 *   its section on its own coordinates, an equal distance to the smaller
 *   row; fewer where the section holds fewer; none for a cell of no section
 *   or no finite place, which no other names.
 * - Within a distance: every other cell of the section at it or nearer; the
 *   counting run says the entries the writing run writes.
 * - On a grid: the edge's far spots left out by the section's own median,
 *   each ring the spots first reached in as many steps.
 * - What changes nothing: where the sections lie, their order and names, the
 *   cells' order, a tissue moved or turned by a quarter.
 *
 * The same bits on gangs, transports and engines: the program's examples
 * (`numerics-programs.test.mjs` and the determinism specs).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { SECTION_GRID } from '../assets/js/numerics/programs/section-grid.js';
import { TISSUE_NEIGHBORS, exampleGrid } from '../assets/js/numerics/programs/tissue-neighbors.js';
import { makeStream } from '../assets/js/numerics/rng.js';

const NONE = new Int32Array(0);

/** The sections as the chain lays them, from their own coordinates; nothing for one section. */
function tissue({ places, codes = NONE, within = NONE, dim = 2, categories = 1, withins = 1 }) {
  if (codes.length === 0) return { params: { dim, codes: 1, withins: 1 }, inputs: { places, laid: new Float32Array(0), codes, within } };
  const { outputs } = runInline(SECTION_GRID, { params: { dims: dim, codes: categories, withins, gap: 0.05 }, inputs: { places, codes, within } });
  return { params: { dim, codes: categories, withins }, inputs: { places, laid: outputs.laid, codes, within } };
}

/** The graph of a rule, its rows as lists of [column, distance]; a rule whose size is not known first run to count. */
function graphOf(of, rule) {
  const { params, inputs } = tissue(of);
  const run = more => runInline(TISSUE_NEIGHBORS, { params: { ...params, ...rule, ...more }, inputs, guard: true });
  let { outputs, summary } = run({});
  if (outputs.indptr.length === 0) {
    const counted = summary;
    ({ outputs, summary } = run({ entries: counted.entries, widest: counted.widest }));
    assert.deepEqual(summary, counted, 'the counting run says what the writing run makes');
  }
  const n = inputs.places.length / params.dim;
  assert.equal(outputs.indptr[n], summary.entries);
  assert.ok(outputs.ones.subarray(0, summary.entries).every(one => one === 1));
  const rows = Array.from({ length: n }, (_, i) => Array.from({ length: outputs.indptr[i + 1] - outputs.indptr[i] }, (_, at) => [outputs.indices[outputs.indptr[i] + at], outputs.distances[outputs.indptr[i] + at]]));
  return { rows, summary };
}

/** Every pair of cells compared: each cell's others of its section, [column, squared distance], the nearest first; null for a cell with no place. */
function everyPair({ places, codes = NONE, within = NONE, dim = 2 }) {
  const n = places.length / dim;
  const place = i => places.subarray(i * dim, (i + 1) * dim);
  const section = i => (codes.length === 0 ? 'one' : codes[i] < 0 || (within.length > 0 && within[i] < 0) ? null : `${codes[i]}|${within[i] ?? ''}`);
  const placed = Array.from({ length: n }, (_, i) => section(i) !== null && place(i).every(Number.isFinite));
  return Array.from({ length: n }, (_, i) => {
    if (!placed[i]) return null;
    const others = [];
    for (let j = 0; j < n; j++) {
      if (j === i || !placed[j] || section(j) !== section(i)) continue;
      let squared = 0;
      for (let axis = 0; axis < dim; axis++) squared += (place(j)[axis] - place(i)[axis]) ** 2;
      others.push([j, squared]);
    }
    return others.sort((left, right) => left[1] - right[1] || left[0] - right[0]);
  });
}

const byColumn = row => row.map(([j, squared]) => [j, Math.fround(Math.sqrt(squared))]).sort((left, right) => left[0] - right[0]);

/** Planted tissues, by name. */
const PLANTED = {
  'sections on top of each other, of unlike sizes and far from the origin': rng => {
    const codes = Int32Array.from({ length: 900 }, (_, i) => (i % 17 === 0 ? -1 : rng.below(5)));
    return { places: Float32Array.from({ length: 1800 }, (_, at) => 60000 + (1 + codes[at >> 1] ** 3) * 40 * rng.unit()), codes, categories: 6 };
  },
  'equal distances on a square grid, one section': rng => ({ places: Float32Array.from({ length: 800 }, () => 10 * rng.below(16)) }),
  'cells at one place, places that are not finite': rng => {
    const places = Float32Array.from({ length: 600 }, (_, at) => (at < 80 ? 5 : 100 * rng.unit()));
    places[99] = NaN;
    places[200] = Infinity;
    return { places, codes: Int32Array.from({ length: 300 }, (_, i) => i % 2), categories: 2 };
  },
  'slices of the same names in several donors, three coordinates': rng => ({
    dim: 3, categories: 3, withins: 4,
    places: Float32Array.from({ length: 1500 }, () => 300 * rng.unit()),
    codes: Int32Array.from({ length: 500 }, () => rng.below(3)),
    within: Int32Array.from({ length: 500 }, () => rng.below(5) - 1),
  }),
  'sections of fewer cells than the neighbors asked for': rng => ({ places: Float32Array.from({ length: 120 }, () => rng.unit()), codes: Int32Array.from({ length: 60 }, (_, i) => i % 14), categories: 14 }),
};

for (const [name, plant] of Object.entries(PLANTED)) {
  test(`the nearest and those within a distance are every pair's: ${name}`, () => {
    const of = plant(makeStream(7));
    const pairs = everyPair(of);
    const held = pairs.map(row => row ?? []);
    for (const k of [1, 6, 30]) {
      const { rows, summary } = graphOf(of, { rule: 'nearest', k });
      assert.deepEqual(rows, held.map(row => byColumn(row.slice(0, k))), `the ${k} nearest`);
      assert.equal(summary.placed, pairs.filter(row => row !== null).length);
      assert.equal(summary.alone, pairs.filter(row => row?.length === 0).length);
      const spans = held.flatMap(row => row.slice(0, k).map(([, squared]) => Math.sqrt(squared))).sort((left, right) => left - right);
      assert.equal(summary.distance, (spans[(spans.length - 1) >> 1] + spans[spans.length >> 1]) / 2, 'the median distance');
    }
    // A distance some pairs lie at exactly, one that takes in many, and one past every cell.
    const [exact] = held.find(row => row.length > 2).slice(2, 3).map(([, squared]) => Math.sqrt(squared));
    for (const radius of [exact || 1, exact * 6 || 10, 1e6]) {
      const { rows } = graphOf(of, { rule: 'within', radius });
      assert.deepEqual(rows, held.map(row => byColumn(row.filter(([, squared]) => squared <= radius * radius))), `within ${radius}`);
    }
  });
}

test('a grid leaves out the far spots an edge finds by its own section\'s spacing, and its rings are steps', () => {
  const of = { ...exampleGrid(makeStream(3), { side: 14, sections: 2 }), categories: 2 };
  const pairs = everyPair(of);
  const spacing = section => 100 * (section + 1);
  const { rows, summary } = graphOf(of, { rule: 'grid', k: 6, rings: 1 });
  const beside = pairs.map((row, i) => row.filter(([, squared]) => Math.sqrt(squared) < 1.3 * spacing(of.codes[i])).map(([j]) => j).sort((left, right) => left - right));
  assert.deepEqual(rows, beside.map(row => row.map(j => [j, 1])));
  assert.ok(summary.distance >= 99 && summary.distance <= 201, 'the spacing is said as a length');
  const steps = i => {
    const at = new Map([[i, 0]]);
    let front = [i];
    for (let ring = 1; ring <= 3; ring++) {
      front = [...new Set(front.flatMap(j => beside[j]))].filter(j => !at.has(j));
      for (const j of front) at.set(j, ring);
    }
    at.delete(i);
    return [...at].sort((left, right) => left[0] - right[0]);
  };
  assert.deepEqual(graphOf(of, { rule: 'grid', k: 6, rings: 3 }).rows, beside.map((_, i) => steps(i)));
});

test('neither where a tissue lies, nor its turn, nor the order of cells and sections changes who is beside whom', () => {
  const rng = makeStream(11);
  const n = 700;
  // Whole numbers, so a move and a quarter turn keep every distance to the bit.
  const places = Float32Array.from({ length: 2 * n }, () => rng.below(4000));
  const codes = Int32Array.from({ length: n }, () => rng.below(3));
  const rule = { rule: 'nearest', k: 6 };
  const { rows } = graphOf({ places, codes, categories: 3 }, rule);
  const moved = Float32Array.from(places, (value, at) => value + (at % 2 === 0 ? 1 + codes[at >> 1] : -7) * 5000);
  assert.deepEqual(graphOf({ places: moved, codes, categories: 3 }, rule).rows, rows);
  const turned = Float32Array.from(places, (_, at) => (at % 2 === 0 ? -places[at + 1] : places[at - 1]));
  assert.deepEqual(graphOf({ places: turned, codes, categories: 3 }, rule).rows, rows);
  assert.deepEqual(graphOf({ places, codes: codes.map(code => (code + 1) % 3), categories: 3 }, rule).rows, rows);
  // The cells the other way round, with no two of a row's distances equal.
  const apart = Float32Array.from({ length: 2 * n }, () => 4000 * rng.unit());
  const back = Float32Array.from(apart, (_, at) => apart[2 * (n - 1 - (at >> 1)) + (at % 2)]);
  const there = graphOf({ places: apart, codes, categories: 3 }, rule).rows;
  const here = graphOf({ places: back, codes: Int32Array.from(codes, (_, i) => codes[n - 1 - i]), categories: 3 }, rule).rows;
  assert.deepEqual(here.toReversed().map(row => row.map(([j, distance]) => [n - 1 - j, distance]).toReversed()), there);
});

test('what it refuses', () => {
  const { params, inputs } = tissue({ places: new Float32Array(8) });
  const run = more => () => runInline(TISSUE_NEIGHBORS, { params: { ...params, ...more }, inputs });
  for (const [more, code] of [
    [{ rule: 'delaunay' }, 'tissue-neighbors-rule'],
    [{ rule: 'nearest', k: 0 }, 'tissue-neighbors-k'],
    [{ rule: 'within', radius: 0 }, 'tissue-neighbors-radius'],
    [{ rule: 'grid', k: 6, rings: 1.5 }, 'tissue-neighbors-rings'],
    [{ rule: 'nearest', k: 2 ** 30 }, 'tissue-neighbors-row-pointer-range'],
    [{ rule: 'nearest', k: 6, codes: 2 }, 'section-tree-codes-length'],
  ]) assert.throws(run(more), error => error.code === code, code);
});
