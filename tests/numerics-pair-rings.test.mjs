/**
 * How often cells of two types lie within a distance of each other
 * (`assets/js/numerics/programs/pair-rings.js`) against every pair of each
 * section. The parts and the definition are in the program's module
 * overview; its bytes on any number of workers are held by
 * `numerics-programs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { PAIR_RINGS, edgeOf } from '../assets/js/numerics/programs/pair-rings.js';
import { SPACINGS } from '../assets/js/numerics/facts/pair-rings.js';
import { exampleTypedTissue } from '../assets/js/numerics/programs/typed-tree.js';
import { makeStream } from '../assets/js/numerics/rng.js';

/** The counts over every pair of cells of each section, by the two types and the distance, against what the section's own mixture gives. */
function whole({ places, codes, within, labels }, { dim, withins, types, steps, radius, scale }) {
  const n = labels.length;
  const section = i => (codes.length === 0 ? 0 : codes[i] < 0 || (withins > 1 && within[i] < 0) ? -1 : codes[i] * withins + (withins > 1 ? within[i] : 0));
  const finite = i => Array.from({ length: dim }, (_, axis) => places[i * dim + axis]).every(Number.isFinite);
  const there = Array.from({ length: n }, (_, i) => i).filter(i => labels[i] >= 0 && section(i) >= 0 && finite(i));
  const table = () => new Float64Array(types * types * steps);
  const [count, mean] = [table(), table()];
  let [pairs, possible] = [0, 0];
  for (const own of new Set(there.map(section))) {
    const cells = there.filter(i => section(i) === own);
    const here = table();
    for (const i of cells) {
      for (const j of cells) {
        if (i === j) continue;
        let square = 0;
        for (let axis = 0; axis < dim; axis++) square += (places[i * dim + axis] - places[j * dim + axis]) ** 2;
        for (let r = 0; r < steps; r++) if (square <= edgeOf(radius / scale, steps, r + 1) ** 2) here[(labels[i] * types + labels[j]) * steps + r]++;
      }
    }
    for (let r = 0; r < steps; r++) {
      const starts = Array.from({ length: types }, (_, a) => Array.from({ length: types }, (_each, b) => here[(a * types + b) * steps + r]).reduce((sum, value) => sum + value, 0));
      const all = starts.reduce((sum, value) => sum + value, 0);
      if (r === steps - 1) pairs += all / 2;
      if (all > 0) starts.forEach((a, at) => starts.forEach((b, to) => { mean[(at * types + to) * steps + r] += (a * b) / all; }));
    }
    here.forEach((value, at) => { count[at] += value; });
    possible += (cells.length * (cells.length - 1)) / 2;
  }
  return { count, mean, pairs, possible, placed: there.length };
}

const run = (inputs, params) => runInline(PAIR_RINGS, { params: { scale: 1, expected: 0, withins: 1, codes: 1, dim: 2, ...params }, inputs, guard: true });

const near = (value, expected, share = 1e-12) => (Number.isNaN(expected) ? Number.isNaN(value) : Math.abs(value - expected) <= share * Math.max(1, Math.abs(expected)));

test('the pairs at every distance are those of every two cells of a section, and chance is that section\'s own; a distance met exactly is within', () => {
  for (const [of, params] of [
    [{ n: 700, dims: 2, codes: 5, withins: 1, step: 8, types: 6 }, { codes: 5, types: 6, steps: 8, radius: 256 }],
    [{ n: 400, dims: 3, codes: 2, withins: 3, types: 3 }, { dim: 3, codes: 2, withins: 3, types: 3, steps: 5, radius: 300, scale: 0.5 }],
    [{ n: 300, dims: 2, codes: 0, withins: 1, types: 4 }, { types: 5, steps: 1, radius: 1e6 }],
    [{ n: 300, dims: 2, codes: 0, withins: 1, step: 10, types: 2 }, { types: 2, steps: 20, radius: 10 }],
  ]) {
    const tissue = exampleTypedTissue(makeStream(3, 0), of);
    const { outputs, summary } = run(tissue, params);
    const expected = whole(tissue, { dim: 2, withins: 1, scale: 1, ...params });
    assert.deepEqual(outputs.count, expected.count);
    assert.ok(outputs.mean.every((value, at) => near(value, expected.mean[at])));
    assert.ok(outputs.ratio.every((value, at) => near(value, expected.mean[at] > 0 ? expected.count[at] / expected.mean[at] : NaN)));
    for (const name of ['pairs', 'possible', 'placed']) assert.equal(summary[name], expected[name], name);
    assert.equal(summary.radius, params.radius);
  }
});

test('the distance left to the cells is twenty times that to the median cell\'s nearest, to two digits; the tissue moved, turned a quarter and drawn on another scale gives the same ratios', () => {
  const tissue = exampleTypedTissue(makeStream(8, 0), { n: 600, dims: 2, codes: 0, withins: 1, types: 5 });
  const params = { types: 5, steps: 10, radius: 0 };
  const made = run(tissue, params);
  const spaced = tissue.places.length / 2;
  const nearest = Array.from({ length: spaced }, (_, i) => i).filter(i => tissue.labels[i] >= 0 && Number.isFinite(tissue.places[2 * i] + tissue.places[2 * i + 1])).map((i, _at, there) => Math.min(...there
    .filter(j => j !== i).map(j => Math.hypot(tissue.places[2 * i] - tissue.places[2 * j], tissue.places[2 * i + 1] - tissue.places[2 * j + 1])))).sort((a, b) => a - b);
  const median = (nearest[Math.floor((nearest.length - 1) / 2)] + nearest[Math.floor(nearest.length / 2)]) / 2;
  assert.equal(made.summary.radius, Number((SPACINGS * median).toPrecision(2)));
  const moved = Float32Array.from(tissue.places, (_, at) => 4 * (at % 2 === 0 ? -tissue.places[at + 1] : tissue.places[at - 1]));
  const again = run({ ...tissue, places: moved }, { ...params, radius: made.summary.radius, scale: 0.25 });
  assert.deepEqual(again.outputs, made.outputs);
});

test('what cannot be counted is refused with what a sentence needs', () => {
  const tissue = exampleTypedTissue(makeStream(8, 0), { n: 50, dims: 2, codes: 0, withins: 1, types: 2 });
  const params = { types: 2, steps: 4, radius: 0 };
  const refused = (inputs, asked, code, facts) => assert.throws(() => run({ ...tissue, ...inputs }, { ...params, ...asked }), error => {
    assert.equal(error.code, code);
    for (const [name, value] of Object.entries(facts)) assert.equal(error.facts[name], value, name);
    return true;
  });
  refused({ labels: new Int32Array(50) }, {}, 'one-type', { types: 1 });
  refused({ labels: new Int32Array(50).fill(-1) }, {}, 'no-cell-placed', { typed: 0, cells: 50 });
  refused({ places: new Float32Array(100) }, {}, 'at-one-point', {});
  refused({}, { radius: 1e-6 }, 'none-within-distance', { sections: 1 });
  const alone = { places: Float32Array.of(0, 0, 5, 5), laid: Float32Array.of(0, 0, 50, 5), codes: Int32Array.of(0, 1), labels: Int32Array.of(0, 1) };
  refused(alone, { codes: 2 }, 'no-neighbor', { cells: 2, sections: 2 });
});
