/**
 * Contract: every plot a picture can be taken of says what one of its marks
 * stands for (`analysis/plots/plot-picture.js` `marksOf`), which the agents'
 * data guard reads: a picture of cells is cell-level data.
 *
 * - The one list of plot types (`plots/types/index.js`, which `plotTypes`
 *   loads) registers every type a module of `plots/types/` registers, each
 *   once: a type added without its line is found by its id.
 * - Every registered type says `'cells'` or `'groups'`.
 * - Every registered type has its drawing in the table a picture of each is
 *   timed from at Suo (`helpers/suo-drawings.mjs`). Its spec compares times
 *   and so runs apart from the other suites (`BROWSER_ALONE_TAG`): a type
 *   left out of the table is found here, where its author runs the tests.
 * - An unknown type is refused by name.
 *
 * A diagnostic's marks are held to what its builder draws in
 * `compute-diagnostics-contract.test.mjs`.
 */

import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';

import { suoDrawings } from './helpers/suo-drawings.mjs';

const { MARKS, marksOf, plotTypeOf, plotTypes } = await import('../assets/js/app/analysis/plots/plot-picture.js');
const { PlotRegistry } = await import('../assets/js/app/analysis/shared/plot-registry-utils.js');

const TYPES = new URL('../assets/js/app/analysis/plots/types/', import.meta.url);

test('the one list of plot types holds every type a module registers, each once', async () => {
  const listed = (await plotTypes()).map(definition => definition.id);
  assert.equal(new Set(listed).size, listed.length, 'no type is listed twice');
  assert.deepEqual(PlotRegistry.getAll().map(definition => definition.id), listed, 'the list registers its types in its order');
  for (const file of readdirSync(TYPES).filter(name => name.endsWith('.js'))) await import(new URL(file, TYPES).href);
  const registered = PlotRegistry.getAll().map(definition => definition.id).sort();
  assert.deepEqual([...listed].sort(), registered, 'every registered plot type has its line');
  for (const id of listed) assert.equal((await plotTypeOf(id)).id, id);
});

test('every plot type has its drawing at Suo, whose picture is timed', async () => {
  const drawn = suoDrawings({
    types: ['T cell', 'B cell'], typeColors: ['#0072b2', '#e69f00'], typeOf: Int32Array.of(0, 1, 1, 0),
    samples: ['donor 1', 'donor 2'], sampleOf: Int32Array.of(0, 0, 1, 1), totals: Float32Array.of(900, 1200, 700, 1500), genesOf: Float32Array.of(400, 500, 300, 600),
    genes: Array.from({ length: 200 }, (_, gene) => `GENE${gene}`), fields: ['cell_type', 'sample_ID'],
  });
  const listed = (await plotTypes()).map(definition => definition.id);
  assert.deepEqual(listed.filter(id => drawn[id] === undefined), [], 'plot types without a drawing in tests/helpers/suo-drawings.mjs');
  assert.deepEqual(Object.keys(drawn).filter(id => !listed.includes(id)), [], 'drawings in tests/helpers/suo-drawings.mjs of no plot type');
});

test('every plot type says what one of its marks stands for', async () => {
  for (const { id } of await plotTypes()) {
    assert.ok(MARKS.includes(await marksOf(id)), `${id} says cells or groups`);
  }
});

test('an unknown plot type is refused', async () => {
  await assert.rejects(marksOf('radar'), { name: 'RangeError', code: 'analysis-plot-type-unknown' });
});
