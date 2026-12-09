/**
 * Contract: every plot a picture can be taken of says what one of its marks
 * stands for (`analysis/plots/plot-picture.js` `marksOf`), which the agents'
 * data guard reads: a picture of cells is cell-level data.
 *
 * - Every plot type registers from the module `PLOT_TYPE_MODULES` names for
 *   it, and every module of `plots/types/` that registers a type is named
 *   there: a type added without its line is found by its id.
 * - Every registered type says `'cells'` or `'groups'`.
 * - An unknown type is refused by name.
 *
 * A diagnostic's marks are held to what its builder draws in
 * `compute-diagnostics-contract.test.mjs`.
 */

import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';

const { MARKS, PLOT_TYPE_MODULES, marksOf } = await import('../assets/js/app/analysis/plots/plot-picture.js');
const { PlotRegistry } = await import('../assets/js/app/analysis/shared/plot-registry-utils.js');

const TYPES = new URL('../assets/js/app/analysis/plots/types/', import.meta.url);

test('every plot type registers from the module named for it, and every type module is named', async () => {
  for (const [id, load] of Object.entries(PLOT_TYPE_MODULES)) {
    const { default: definition } = await load();
    assert.equal(definition.id, id, `PLOT_TYPE_MODULES.${id} loads the type it names`);
  }
  for (const file of readdirSync(TYPES).filter(name => name.endsWith('.js'))) await import(new URL(file, TYPES).href);
  const registered = PlotRegistry.getAll().map(definition => definition.id).sort();
  assert.deepEqual(Object.keys(PLOT_TYPE_MODULES).sort(), registered, 'every registered plot type has its module line');
});

test('every plot type says what one of its marks stands for', async () => {
  for (const id of Object.keys(PLOT_TYPE_MODULES)) {
    assert.ok(MARKS.includes(await marksOf(id)), `${id} says cells or groups`);
  }
});

test('an unknown plot type is refused by name', async () => {
  await assert.rejects(marksOf('radar'), new RangeError('Unknown analysis plot type: radar'));
});
