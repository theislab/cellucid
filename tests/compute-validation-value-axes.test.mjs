/**
 * The method `value-axes` (`assets/js/app/compute/methods/value-axes.js`,
 * `kernels/value-axes.js`), held to numpy's `column_stack` of the two values:
 * its coordinates are the values the page shows, to the last bit of a
 * float32, and a cell without one of them has no place.
 *
 * On a page: two proteins of another modality as their centered log ratios
 * and as their counts, a gene against a number of the cells, a rerun of what
 * was read, and one refused where the values shown are other ones.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { VALUE_AXES_KERNEL } from '../assets/js/app/compute/kernels/value-axes.js';
import { inputsRead } from '../assets/js/app/compute/methods/lines.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { STORED_SETTING } from '../assets/js/data/expression-transform.js';
import { openGenesOf } from './helpers/cite-state.mjs';
import { computeInline } from './helpers/compute-inline.mjs';
import { elementOf, resolvedMethod } from './helpers/compute-run.mjs';
import { loadFieldsOf, openComputePage, readElement, removeForGood, stepsOf } from './helpers/compute-page.mjs';
import { array } from './helpers/anndata-store.mjs';
import { pageOf } from './helpers/method-openings.mjs';

const METHOD = methodOf('value-axes');
const gene = key => ({ type: 'gene_expression', key });
const number = key => ({ type: 'continuous_obs', key });

/** The method on two arrays of values, a cell an entry. */
function axesOf(x, y, { options = {}, values = { x: {}, y: {} } } = {}) {
  const shape = { cells: x.length, values };
  const resolved = resolvedMethod('value-axes', { x: number('a'), y: number('b'), ...options }, shape);
  const inputs = { x: { key: 'a' }, y: { key: 'b' } };
  return computeInline([{ method: METHOD, resolved, shape, inputs, keys: { embedding: 'X_a_b', record: 'a_b' }, arrays: { x: { values: Float64Array.from(x) }, y: { values: Float64Array.from(y) } } }])[0];
}

/** Rows `[x, y]` of an array of two columns. */
const rowsOf = values => Array.from({ length: values.length / 2 }, (_, i) => [values[2 * i], values[2 * i + 1]]);
const near = (made, expected) => {
  assert.equal(made.length, expected.length);
  made.forEach(([x, y], i) => assert.ok(Object.is(x, Math.fround(expected[i][0])) && Object.is(y, Math.fround(expected[i][1])), `cell ${i}: ${x}, ${y} for ${expected[i]}`));
};

test('value-axes is the method whose kernel this file validates', () => {
  assert.equal(METHOD.kernel, VALUE_AXES_KERNEL);
});

test('value-axes: a row a cell of its two values, and none for a cell without one of them', () => {
  const x = [1, 2, NaN, 4, 0.1];
  const y = [10, NaN, 30, 40, -5];
  const made = axesOf(x, y);
  const { array } = elementOf(made, 'obsm', 'X_a_b');
  assert.deepEqual(array.shape, [5, 2]);
  near(rowsOf(array.values), [[1, 10], [NaN, NaN], [NaN, NaN], [4, 40], [0.1, -5]]);
  assert.deepEqual(made.summary, { cells: 3, without: 2, x_min: 0.1, x_max: 4, y_min: -5, y_max: 40 });
  assert.deepEqual(elementOf(made, 'uns', 'a_b').value, { columns: ['a', 'b'], params: { scale: 'values' } });
  assert.match(METHOD.notes(made.summary, {}).join('\n'), /2 cells are not placed/);
});

test('value-axes: the cells in another order are the same rows in that order, over more than one unit of cells', () => {
  const n = 150_000;
  const x = Array.from({ length: n }, (_, i) => Math.sin(i) * 3);
  const y = Array.from({ length: n }, (_, i) => (i % 11 === 0 ? NaN : Math.cos(i * 0.7)));
  const straight = rowsOf(elementOf(axesOf(x, y), 'obsm', 'X_a_b').array.values);
  const turned = rowsOf(elementOf(axesOf([...x].reverse(), [...y].reverse()), 'obsm', 'X_a_b').array.values).reverse();
  assert.deepEqual(turned, straight);
});

test('value-axes: each axis from 0 to 1, and an axis of one value at 0', () => {
  const made = axesOf([1, 3, 2, NaN], [500, 100, 300, 9_000], { options: { scale: 'unit' } });
  // The cell without a place is no part of either range.
  near(rowsOf(elementOf(made, 'obsm', 'X_a_b').array.values), [[0, 1], [1, 0], [0.5, 0.5], [NaN, NaN]]);
  near(rowsOf(elementOf(axesOf([7, 7], [1, 2], { options: { scale: 'unit' } }), 'obsm', 'X_a_b').array.values), [[0, 0], [0, 1]]);
});

test('value-axes: unlike ranges are said with what to choose, and refusals say what to choose instead', () => {
  assert.match(METHOD.notes(axesOf([0, 1, 2], [0, 9_000, 20_000]).summary, {}).join('\n'), /X axis ranges 10,000 times less far.*Each axis 0 to 1/);
  assert.deepEqual(METHOD.notes(axesOf([0, 1, 2], [0, 4, 3]).summary, {}), []);
  assert.throws(() => axesOf([1, 2], [1, 2], { options: { y: number('a') } }), { code: 'same-value' });
  assert.throws(() => axesOf([1, NaN], [NaN, 2]), { code: 'no-cell-placed' });
});

const result = (page, id) => page.computed.value().results.find(each => each.id === id);
const mapModality = ({ state }, modality) => state.applyDataMapping(state.followMappingChanges(state.getDataMapping(), { modality }), { origin: 'user' });

test('value-axes on a page: two proteins beside the mapped genes as they are shown, what they were in recorded, and made again only of those values', async t => {
  const page = await openComputePage(t, { dataset: { n: 480, adt: 400, latent: false } });
  loadFieldsOf(t, page);
  const { state, act, compute } = page;
  await openGenesOf(t, page);
  await mapModality(page, 'hto');
  await state.setExpressionTransform({ ...STORED_SETTING, proteins: 'clr' });
  const outcome = await act('compute.value-axes', { x: gene('adt:CD3'), y: gene('adt:CD4') });
  await compute.queue.whenIdle();
  assert.deepEqual(outcome.arrays, [{ slot: 'obsm', key: 'X_CD3_CD4' }, { slot: 'uns', key: 'CD3_CD4' }]);
  assert.deepEqual(stepsOf(page.history).map(([label]) => label).slice(-1), ['Axes: adt:CD3, adt:CD4']);
  const read = async () => rowsOf((await readElement(page, outcome.result, 'obsm', 'X_CD3_CD4')).parts.values);
  const rows = await read();
  const placed = rows.filter(([x]) => !Number.isNaN(x));
  assert.equal(placed.length, 400, 'a cell the modality did not measure has no place');
  // The centered log ratio of a cell's three proteins: log1p(x / exp(mean log1p)).
  placed.slice(0, 20).forEach((row, cell) => {
    const counts = [0, 1, 2].map(j => ((3 * cell + j) * 5) % 7);
    const mean = Math.exp(counts.reduce((sum, value) => sum + Math.log1p(value), 0) / 3);
    row.forEach((value, j) => assert.ok(Math.abs(value - Math.log1p(counts[j] / mean)) < 1e-6, `cell ${cell}: ${value} for ${Math.log1p(counts[j] / mean)}`));
  });
  const { recipe } = result(page, outcome.result);
  assert.equal(recipe.params.x_values.target.rule, 'clr');
  assert.deepEqual(recipe.inputs.map(({ role, slot, modality, gene: name }) => [role, slot, modality, name]), [['x', 'X', 'adt', 'CD3'], ['y', 'X', 'adt', 'CD4']]);
  // The lines read the protein in its modality.
  const lines = METHOD.code(recipe.params, inputsRead(recipe, () => undefined));
  assert.match(lines, /mdata\.mod\["adt"\]/);
  assert.match(lines, /obs_vector\("CD3"\)/);

  // Another value of the same protein is another map; the first one is made again of the values it read only.
  await state.setExpressionTransform({ ...STORED_SETTING, proteins: 'raw' });
  const counts = await act('compute.value-axes', { x: gene('adt:CD3'), y: gene('adt:CD4'), key_added: 'X_counts' });
  await compute.queue.whenIdle();
  assert.equal(result(page, counts.result).recipe.params.x_values, null);
  await removeForGood(page, outcome);
  await page.history.undo();
  await assert.rejects(compute.make(outcome.result), error => error.code === 'rerun-shown-values-changed' && /it read .?adt:CD3.? as “CLR”, and it is shown as “Raw values” now/.test(error.message));
  await state.setExpressionTransform({ ...STORED_SETTING, proteins: 'clr' });
  await compute.make(outcome.result);
  await compute.queue.whenIdle();
  assert.deepEqual(await read(), rows);
});

test('value-axes on a page: a gene against a number of the cells; refused for a field that is no number, a gene there is not, and one value twice', async t => {
  const n = 480;
  const page = await openComputePage(t, { dataset: { n, latent: false, obs: { depth: array(Float32Array.from({ length: n }, (_, cell) => cell * 2), { dtype: '<f4' }) } } });
  loadFieldsOf(t, page);
  await openGenesOf(t, page);
  const { state, act, compute } = page;
  const [name] = state.varData.fields.map(field => field.key);
  const outcome = await act('compute.value-axes', { x: gene(name), y: number('depth') });
  await compute.queue.whenIdle();
  const { values } = (await readElement(page, outcome.result, 'obsm', `X_${name}_depth`)).parts;
  const shown = state.varData.fields.find(field => field.key === name).values;
  near(rowsOf(values), Array.from(shown, (value, cell) => [value, cell * 2]));
  const { recipe } = result(page, outcome.result);
  assert.deepEqual(recipe.inputs.map(({ slot, key, gene: of }) => [slot, key, of]), [['X', null, name], ['obs', 'depth', undefined]]);
  assert.ok('x_values' in recipe.params && !('y_values' in recipe.params));
  await assert.rejects(act('compute.value-axes', { x: gene(name), y: number('cell_type') }), { code: 'field-not-numeric' });
  await assert.rejects(act('compute.value-axes', { x: gene('no such gene'), y: number('depth') }), { code: 'no-such-gene' });
  await assert.rejects(act('compute.value-axes', { x: number('depth'), y: number('depth') }), error => error.cause?.code === 'same-value' && /choose another gene, protein or numeric field/.test(error.message));
});

test('value-axes on a page that reads genes for a sample of the cells: the others are not placed, which the run says with where more are read; read for every cell, each is placed', async t => {
  const { page } = await pageOf(t, { cellSubset: { mode: 'all', genes: 120, order: { method: 'blocks', seed: 0, blockSize: 4 } } });
  const { state, act, compute } = page;
  const asked = { x: gene('g0'), y: gene('g1') };
  const sampled = await act('compute.value-axes', asked);
  await compute.queue.whenIdle();
  const { cells, of } = state.getGeneSample();
  assert.ok(cells < of);
  assert.equal(result(page, sampled.result).summary.cells, cells);
  assert.equal(result(page, sampled.result).summary.without, of - cells);
  const said = sampled.notes.join('\n');
  assert.match(said, new RegExp(`Genes read for ${cells} of ${of} cells.*Genes read for, then run it again`));
  await state.readGenesForMoreCells(of);
  const every = await act('compute.value-axes', asked);
  await compute.queue.whenIdle();
  assert.deepEqual([result(page, every.result).summary.cells, result(page, every.result).summary.without], [of, 0]);
  assert.doesNotMatch((every.notes ?? []).join('\n'), /Genes read for/);
});
