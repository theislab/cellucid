/**
 * The method `niches` (`assets/js/app/compute/methods/niches.js`,
 * `kernels/niches.js`, over `numerics/programs/tissue-composition.js` and
 * `kmeans.js`), run as the page runs it and held to squidpy and
 * scikit-learn on a planted tissue of four sections
 * (`scripts/generate-spatial-reference.py`): the shares of the types among
 * the nearest cells of each are those of squidpy's graph, and the niches are
 * the best grouping of them that many starts of scikit-learn's KMeans find.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DIAGNOSTIC_BUILDERS } from '../assets/js/app/compute/diagnostics.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { elementAt, runAlone } from './helpers/graph-tools-reference.mjs';
import { CELLS, REFERENCE, plantedTissue, tissueRead } from './helpers/spatial-reference.mjs';

const NICHES = methodOf('niches');
const KEY = 'niche';
const { around: AROUND, niches: COUNT, counts, inertia: BEST, labels: THEIRS } = REFERENCE.niches;

/** A run over the cell types `types` and the sections `sections` (null: one). */
function grouped(asked, { places, types, sections = null, ...read }) {
  const { shape, inputs } = tissueRead({ places, sections, ...read });
  const { made, resolved } = runAlone(NICHES, asked, {
    ...shape, labelings: { groupby: { key: 'cell_type', categories: types.categories.length }, ...shape.labelings },
  }, { ...inputs, groupby: { key: 'cell_type', parts: { codes: types.codes }, categories: types.categories } });
  const [labels, space, record] = [elementAt(made, KEY, 'obs').column, elementAt(made, `X_${KEY}_shares`, 'obsm').array, elementAt(made, KEY, 'uns').value];
  return { made, params: resolved.params, labels, space, record };
}

test('the shares are squidpy\'s, and the niches the best grouping of them scikit-learn finds', async t => {
  const { places, sections, types } = await plantedTissue(t);
  const { made, params, labels, space, record } = grouped({ n_niches: COUNT, n_init: 50 }, { places, sections, types });
  assert.deepEqual(space.shape, [CELLS, 4]);
  assert.deepEqual(Array.from(space.values), counts.map(count => Math.fround(count / AROUND)));

  // The distances of the cells from the means of their niches, as KMeans sums them.
  const means = record.composition.$array;
  let inertia = 0;
  labels.codes.forEach((niche, cell) => {
    for (let type = 0; type < 4; type++) inertia += (counts[cell * 4 + type] / AROUND - means[niche * 4 + type]) ** 2;
  });
  assert.ok(Math.abs(inertia - BEST) < 1e-3 * BEST, `${inertia}, scikit-learn's ${BEST}`);
  // Each of its groups is one niche, but for the cells between two that a last round would move.
  const pairs = new Map();
  labels.codes.forEach((niche, cell) => pairs.set(`${niche} ${THEIRS[cell]}`, (pairs.get(`${niche} ${THEIRS[cell]}`) ?? 0) + 1));
  const alike = [...pairs.values()].sort((a, b) => b - a).slice(0, COUNT).reduce((sum, cells) => sum + cells, 0);
  assert.ok(alike >= 0.98 * CELLS, `${alike} of ${CELLS} cells grouped as scikit-learn groups them`);

  assert.deepEqual(params, { groupby: 'cell_type', basis: 'spatial', section_key: 'section', within_key: null, n_neighs: AROUND, n_niches: COUNT, n_init: 50, dimensions: 2, micrometers: null });
  assert.deepEqual([labels.categories, labels.ordered], [['0', '1', '2', '3', '4'], false]);
  assert.deepEqual(record.types, types.categories);
  assert.deepEqual(record.composition.shape, [COUNT, 4]);
  const held = Array.from({ length: COUNT }, (_, niche) => labels.codes.filter(code => code === niche).length);
  assert.deepEqual(Array.from(record.cells.$array), held);
  assert.deepEqual(held, held.toSorted((a, b) => b - a));
  assert.deepEqual(Array.from(record.type_cells.$array), Array.from({ length: 4 }, (_, type) => types.codes.filter(code => code === type).length));
  const { reach, explained, ...said } = made.summary;
  assert.deepEqual(said, { cells: CELLS, niches: COUNT, sections: 4, largest: held[0], smallest: held.at(-1), without: 0, fewer: 0, settled: true, spots: false });
  assert.ok(reach > 0 && explained > 0.5 && explained < 1);
  assert.deepEqual(NICHES.notes(made.summary, params), []);
});

test('ten starts, the default, end near the best of fifty, and with a scale the distance is in micrometers', async t => {
  const { places, sections, types } = await plantedTissue(t);
  const least = grouped({ n_niches: COUNT, n_init: 50 }, { places, sections, types }).made.summary.explained;
  const { made } = grouped({ n_niches: COUNT }, { places, sections, types, micrometers: 0.25 });
  assert.ok(1 - made.summary.explained <= (1 - least) * 1.02, `${made.summary.explained}, of 50 starts ${least}`);
  const plain = grouped({ n_niches: COUNT }, { places, sections, types }).made.summary;
  assert.equal(made.summary.reach_um, plain.reach / 4);
  assert.equal(made.summary.reach, undefined);
  assert.equal(NICHES.answer({}, plain), `5 niches · ${plain.reach.toPrecision(3)} units around a cell`);
});

test('cells of no type are in no niche, and fewer surroundings than niches asked for make as many niches, both said', async t => {
  const { places, sections, types } = await plantedTissue(t);
  const codes = types.codes.map((code, cell) => (cell % 10 === 0 ? -1 : code));
  const { made, labels, space } = grouped({ n_niches: COUNT }, { places, sections, types: { ...types, codes } });
  codes.forEach((code, cell) => assert.equal(labels.codes[cell] === -1 && Number.isNaN(space.values[cell * 4]), code === -1, `cell ${cell}`));
  assert.equal(made.summary.without, 48);
  assert.match(NICHES.notes(made.summary)[0], /^48 cells have no type or no place and are in no niche\.$/);

  // The nearest 2 of cells of two types are three surroundings.
  const two = { codes: types.codes.map(code => code % 2), categories: ['a', 'b'] };
  const few = grouped({ n_neighs: 2, n_niches: 12 }, { places, sections, types: two });
  assert.deepEqual([few.made.summary.niches, few.labels.categories], [3, ['0', '1', '2']]);
  assert.match(NICHES.notes(few.made.summary, few.params)[0], /^The cells here have only 3 different surroundings/);
});

test('its picture: a niche a row and a type a column, by share or against all the cells, and every number in the table, the largest first', async () => {
  const value = {
    types: ['A', 'B', 'none'], composition: { $array: Float64Array.of(0.75, 0.25, 0, 0.2, 0.8, 0), shape: [2, 3] },
    cells: { $array: Int32Array.of(60, 40), shape: [2] }, type_cells: { $array: Int32Array.of(50, 50, 0), shape: [3] },
  };
  const [diagnostic] = NICHES.diagnostics;
  const drawn = choice => DIAGNOSTIC_BUILDERS[diagnostic.id].draw({}, diagnostic, {
    method: NICHES, element: async () => ({ value }), choice, names: async (role, names) => (role === 'labels' ? ['rim', names[1]] : names),
  });
  const { plot, table, picks, notes } = await drawn({});
  const { values, genes, groupNames } = plot.pageData.matrix;
  assert.deepEqual([genes, groupNames], [['A', 'B'], ['rim', '1']]);
  assert.deepEqual(Array.from(values), [0.75, 0.2, 0.25, 0.8].map(Math.fround));
  assert.deepEqual([plot.options.zmin, plot.options.zmax], [0, 0.8]);
  assert.deepEqual(table.columns, ['niche', 'cells', 'cell_type', 'share', 'share_of_all', 'log2']);
  assert.deepEqual(table.rows, [
    ['rim', 60, 'A', 0.75, 0.5, Math.log2(1.5)], ['rim', 60, 'B', 0.25, 0.5, -1],
    ['1', 40, 'B', 0.8, 0.5, Math.log2(1.6)], ['1', 40, 'A', 0.2, 0.5, Math.log2(0.4)],
  ]);
  assert.deepEqual(picks.map(({ key, value: now, options }) => [key, now, options.length]), [['colors', 'share', 2]]);
  assert.deepEqual(notes, ['1 type with no cell is not drawn.']);
  const against = await drawn({ colors: 'fold' });
  assert.deepEqual(Array.from(against.plot.pageData.matrix.values), [Math.log2(1.5), Math.log2(0.4), -1, Math.log2(1.6)].map(Math.fround));
  assert.deepEqual([against.plot.options.zmin, against.plot.options.zmax], [Math.log2(0.4), -Math.log2(0.4)]);
  assert.deepEqual(against.table, table);
});

test('what cannot be grouped is refused with what to do, and its lines ask squidpy and scikit-learn for what was read', async t => {
  const { places, sections, types } = await plantedTissue(t);
  const refused = read => {
    let refusal = null;
    assert.throws(() => grouped({}, { places, sections, types, ...read }), error => { refusal = error; return typeof error.code === 'string'; });
    return NICHES.refusals[refusal.code](refusal.facts);
  };
  assert.match(refused({ types: { ...types, codes: new Int32Array(CELLS) } }), /^All 480 cells with a type and a place are of one type/);
  assert.match(refused({ types: { ...types, codes: new Int32Array(CELLS).fill(-1) } }), /^None of the cells here \(480 cells\) has a cell type/);
  assert.match(refused({ places: new Float32Array(places.length).fill(NaN) }), /^None of the/);

  const lines = NICHES.code({ ...NICHES.options.defaults(), groupby: 'cell_type', section_key: 'slice', basis: 'spatial' }).split('\n');
  assert.deepEqual(lines, [
    'sq.gr.spatial_neighbors_knn(adata, spatial_key="spatial", library_key="slice", n_neighs=29, key_added="niche")',
    'types = pd.get_dummies(adata.obs["cell_type"]).to_numpy(float)',
    'around = types + adata.obsp["niche_connectivities"] @ types',
    'adata.obsm["X_niche_shares"] = around / around.sum(axis=1, keepdims=True)',
    'niches = sklearn.cluster.KMeans(n_clusters=10, n_init=10, random_state=0)',
    'adata.obs["niche"] = pd.Categorical(niches.fit_predict(adata.obsm["X_niche_shares"]).astype(str))',
  ]);
});
