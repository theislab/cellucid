/**
 * Contract: every plot a picture can be taken of says what one of its marks
 * stands for (`analysis/plots/plot-picture.js` `marksOf`), which the agents'
 * data guard reads: a picture of cells is cell-level data.
 *
 * - The one list of plot types (`plots/types/index.js`, which `plotTypes`
 *   loads) registers every type a module of `plots/types/` registers, each
 *   once: a type added without its line is found by its id.
 * - Every registered type says `'cells'` or `'groups'`.
 * - An unknown type is refused by name.
 *
 * A diagnostic's marks are held to what its builder draws in
 * `compute-diagnostics-contract.test.mjs`.
 */

import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';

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

test('every plot type says what one of its marks stands for', async () => {
  for (const { id } of await plotTypes()) {
    assert.ok(MARKS.includes(await marksOf(id)), `${id} says cells or groups`);
  }
});

test('an unknown plot type is refused by name', async () => {
  await assert.rejects(marksOf('radar'), new RangeError('Unknown analysis plot type: radar'));
});
