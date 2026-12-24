/**
 * The method `co-occurrence` (`assets/js/app/compute/methods/co-occurrence.js`,
 * `kernels/co-occurrence.js`, over `numerics/programs/pair-rings.js`), run as
 * the page runs it and held to squidpy on a planted tissue of four sections
 * (`scripts/generate-spatial-reference.py`): over the cells as one section
 * the ratios are squidpy's, and over the four the pairs are those SciPy
 * counts in each.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DIAGNOSTIC_BUILDERS } from '../assets/js/app/compute/diagnostics.js';
import { CO_OCCURRENCE_KERNEL } from '../assets/js/app/compute/kernels/co-occurrence.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { elementAt, runAlone } from './helpers/graph-tools-reference.mjs';
import { CELLS, REFERENCE, plantedTissue, tissueRead } from './helpers/spatial-reference.mjs';

const CO_OCCURRENCE = methodOf('co-occurrence');
const KEY = 'cell_type_co_occurrence';
const { farthest: FARTHEST, steps: STEPS, whole: WHOLE, nearest: NEAREST, occ: OCC, count: COUNT, mean: MEAN } = REFERENCE.nearby;
const TYPES = 4;

/** What a plan's sizing reads of the run, stepped to its end. */
function sizeOf(shape, read) {
  const sizing = CO_OCCURRENCE_KERNEL.sizedBy.sizes(shape, read);
  let step = sizing.next();
  while (!step.done) step = sizing.next();
  return step.value;
}

/** A run over the cell types `types` and the sections `sections` (null: one). */
function counted(asked, { places, types, sections = null, ...read }) {
  const { shape: tissue, inputs } = tissueRead({ places, sections, ...read });
  const shape = { ...tissue, labelings: { groupby: { key: 'cell_type', categories: types.categories.length }, ...tissue.labelings } };
  shape.sized = sizeOf(shape, { places, sections: sections?.codes ?? null, within: null });
  const { made, resolved } = runAlone(CO_OCCURRENCE, asked, shape, { ...inputs, groupby: { key: 'cell_type', parts: { codes: types.codes }, categories: types.categories } });
  return { made, params: resolved.params, record: elementAt(made, KEY, 'uns').value };
}

const near = (ours, theirs, allowed, what) => {
  assert.equal(ours.length, theirs.length, what);
  ours.forEach((value, at) => assert.ok(Math.abs(value - theirs[at]) <= allowed * Math.abs(theirs[at]), `${what} ${at}: ${value}, theirs ${theirs[at]}`));
};

test('over one section the ratios are squidpy\'s, and over four the pairs are those SciPy counts in each', async t => {
  const { places, sections, types } = await plantedTissue(t);
  const whole = counted({ section_key: false, radius: FARTHEST, n_steps: STEPS }, { places, types });
  // squidpy sums its shares as float32.
  near(Array.from(whole.record.occ.$array), WHOLE, 1e-6, 'one section');

  const { made, params, record } = counted({ radius: FARTHEST, n_steps: STEPS }, { places, types, sections });
  assert.deepEqual(record.occ.shape, [TYPES, TYPES, STEPS]);
  assert.deepEqual(Array.from(record.count.$array), COUNT);
  near(Array.from(record.mean.$array), MEAN, 1e-14, 'the pairs of chance');
  near(Array.from(record.occ.$array), OCC, 1e-14, 'four sections');
  assert.deepEqual(Array.from(record.interval.$array), Array.from({ length: STEPS + 1 }, (_, step) => (FARTHEST / STEPS) * step));
  assert.deepEqual(Array.from(record.cells.$array), Array.from({ length: TYPES }, (_, type) => types.codes.filter(code => code === type).length));
  assert.deepEqual(record.params, { cluster_key: 'cell_type', spatial_key: 'spatial', radius: FARTHEST, library_key: 'section' });
  assert.deepEqual(params, { groupby: 'cell_type', basis: 'spatial', section_key: 'section', within_key: null, radius: FARTHEST, n_steps: STEPS, dimensions: 2, micrometers: null });

  const { share, ...said } = made.summary;
  const pairs = Array.from({ length: TYPES ** 2 }, (_, pair) => COUNT[pair * STEPS + STEPS - 1]).reduce((sum, count) => sum + count, 0) / 2;
  assert.deepEqual(said, { cells: CELLS, types: TYPES, sections: 4, pairs, within: FARTHEST, without: 0, spots: false });
  assert.equal(share, pairs / (4 * (120 * 119) / 2));
  assert.equal(CO_OCCURRENCE.answer({}, made.summary), 'up to 150 units · 4 types');
});

test('a distance left to the cells is twenty times that between neighbors, in micrometers where the scale is known', async t => {
  const { places, sections, types } = await plantedTissue(t);
  const own = Number((20 * NEAREST).toPrecision(2));
  const plain = counted({}, { places, types, sections });
  assert.equal(plain.params.radius, null, 'the recipe says it was left to the cells');
  assert.equal(plain.record.params.radius, own);
  assert.equal(plain.made.summary.within, own);

  const scaled = counted({}, { places, types, sections, micrometers: 0.5 });
  const micrometers = Number((10 * NEAREST).toPrecision(2));
  assert.equal(scaled.made.summary.within_um, micrometers);
  assert.equal(scaled.record.params.radius, micrometers / 0.5);
  assert.equal(scaled.record.params.micrometers, 0.5);
  // The same distance asked in micrometers is the same result.
  assert.deepEqual(counted({ radius: micrometers }, { places, types, sections, micrometers: 0.5 }).record.count, scaled.record.count);
  assert.match(CO_OCCURRENCE.notes(plain.made.summary, plain.params).join(' '), plain.made.summary.share >= 0.5 ? /the curves end near 1/ : /^$/);
});

test('a price follows the pairs a sample of the cells says there are', async t => {
  const { places, sections, types } = await plantedTissue(t);
  const { shape } = tissueRead({ places, sections });
  const sized = { ...shape, labelings: { groupby: { key: 'cell_type', categories: TYPES }, ...shape.labelings }, sized: sizeOf(shape, { places, sections: sections.codes, within: null }) };
  const expected = radius => {
    const resolved = CO_OCCURRENCE_KERNEL.resolve({ radius, n_steps: STEPS }, sized);
    return CO_OCCURRENCE_KERNEL.chain(resolved, sized).steps.at(-1).params.expected;
  };
  const [half, whole] = [FARTHEST / 2, FARTHEST].map(radius => COUNT.filter((_, at) => at % STEPS === Math.round((radius / FARTHEST) * STEPS) - 1).reduce((sum, count) => sum + count, 0));
  // Every cell is in the sample, and a bin is an eighth of the distance wide at most.
  for (const [radius, seen] of [[FARTHEST / 2, half], [FARTHEST, whole]]) {
    assert.ok(expected(radius) >= seen && expected(radius) <= seen * 1.4, `within ${radius}: ${expected(radius)} expected, ${seen} seen`);
  }
});

test('what cannot be counted is refused in words that say what to do, and a type of no cell has no curve', async t => {
  const { places, sections, types } = await plantedTissue(t);
  const refused = (asked, of, code) => assert.throws(() => counted(asked, of), error => {
    assert.equal(error.code, code);
    const words = CO_OCCURRENCE.refusals[code](error.facts);
    assert.match(words, /\((Up to|Cell types|Cells|Section|Coordinates)\)/, words);
    return true;
  });
  refused({ radius: 1e-6 }, { places, types, sections }, 'none-within-distance');
  refused({}, { places, types: { ...types, codes: types.codes.map(() => 1) }, sections }, 'one-type');
  refused({}, { places, types: { ...types, codes: types.codes.map(() => -1) }, sections }, 'no-cell-placed');
  // Every section one point; and most cells of a section at one, so no spacing follows from them.
  refused({}, { places: new Float32Array(places.length), types, sections }, 'sections-at-one-point');
  refused({}, { places: places.map((at, i) => (i % 20 < 2 ? at : 0)), types, sections }, 'at-one-point');
  // Sections of two cells, one of them of no type: none has another to be near.
  const lone = { places, types: { ...types, codes: types.codes.map((code, cell) => (cell % 2 === 0 ? code : -1)) }, sections: { codes: Int32Array.from({ length: CELLS }, (_, cell) => cell >> 1), categories: Array.from({ length: CELLS / 2 }, (_, pair) => `s${pair}`) } };
  refused({}, lone, 'no-neighbor');

  const { record } = counted({ radius: FARTHEST, n_steps: STEPS }, { places, sections, types: { codes: types.codes, categories: [...types.categories, 'B cell'] } });
  const read = {
    method: CO_OCCURRENCE, choice: {},
    element: async () => ({ value: record, labeling: { key: 'cell_type', categories: [...types.categories, 'B cell'] } }),
    key: async (_role, names) => names.map(name => ({ name, color: 'rgb(0,0,0)' })),
  };
  const drawn = await DIAGNOSTIC_BUILDERS['type-curves'].draw({ recipe: {} }, CO_OCCURRENCE.diagnostics[0], read);
  assert.deepEqual(drawn.plot.pageData.curves.map(({ name }) => name).toSorted(), [...types.categories].toSorted());
  assert.ok(drawn.notes.includes('1 type with no cell is not drawn.'), drawn.notes.join('\n'));
});
