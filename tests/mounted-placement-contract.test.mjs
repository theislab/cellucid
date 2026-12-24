/**
 * How a base's rows lie on a computed result's scope rows
 * (`data/anndata/views/mounted.js` `placementOf`), and the rows of one
 * modality as a base (`modalityRowsOriginals`):
 *
 * - a base whose rows are the scope's is the result's own node (`same`);
 *   one whose every row has a scope row gathers (`all`); one with rows
 *   outside the scope places (`some`), each row's scope row or none;
 * - a modality's rows take the original position of the cell that reaches
 *   them through the base's cell map; a row no cell reaches is outside
 *   every scope, and a row two cells reach is a cell map that is refused.
 *
 * Without it a modality's computed column would be placed on rows of other
 * cells, or a row of no cell would stop the mount.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { modalityRowsOriginals, placementOf } from '../assets/js/data/anndata/views/mounted.js';

const scopeRows = placement => (placement.at === null ? null : Array.from(placement.at));

test('a base\'s rows on a scope\'s: its own rows in order, gathered, or placed among the rows outside it', () => {
  const every = { nObs: 6, cells: null };
  const some = { nObs: 6, cells: Uint32Array.of(1, 2, 4) };
  assert.equal(placementOf(every, { rows: 6, originals: null }).kind, 'same');
  const reordered = placementOf(every, { rows: 3, originals: Uint32Array.of(5, 0, 2) });
  assert.deepEqual([reordered.kind, scopeRows(reordered)], ['all', [5, 0, 2]]);
  assert.equal(placementOf(some, { rows: 3, originals: Uint32Array.of(1, 2, 4) }).kind, 'same');
  const gathered = placementOf(some, { rows: 2, originals: Uint32Array.of(4, 1) });
  assert.deepEqual([gathered.kind, scopeRows(gathered)], ['all', [2, 0]]);
  const placed = placementOf(some, { rows: 6, originals: null });
  assert.deepEqual([placed.kind, scopeRows(placed), Array.from(placed.rows.kept)], ['some', [-1, 0, 1, -1, 2, -1], [0, 1, 2]]);
});

test('a row of no cell is outside every scope, with every cell in it or some', () => {
  const originals = Int32Array.of(3, -1, 0, 5);
  const every = placementOf({ nObs: 6, cells: null }, { rows: 4, originals });
  assert.deepEqual([every.kind, scopeRows(every), Array.from(every.rows.kept)], ['some', [3, -1, 0, 5], [3, 0, 5]]);
  const some = placementOf({ nObs: 6, cells: Uint32Array.of(0, 3) }, { rows: 4, originals });
  assert.deepEqual([some.kind, scopeRows(some), Array.from(some.rows.kept)], ['some', [1, -1, 0, -1], [1, 0]]);
  // Rows of a cell each, in an Int32Array, lie as the same positions would in a Uint32Array.
  const whole = placementOf({ nObs: 6, cells: null }, { rows: 2, originals: Int32Array.of(4, 1) });
  assert.deepEqual([whole.kind, scopeRows(whole)], ['all', [4, 1]]);
});

test('a modality\'s rows take the original position of the cell that reaches them; a row no cell reaches has none', () => {
  // The base's cells 0..4 at original positions 10, 11, 13, 14, 16; the modality measured cells 0, 2, 3 at rows 2, 0, 1.
  const originals = Uint32Array.of(10, 11, 13, 14, 16);
  const rows = Int32Array.of(2, -1, 0, 1, -1);
  assert.deepEqual(Array.from(modalityRowsOriginals({ rows }, 3, originals, 'adt')), [13, 14, 10]);
  assert.deepEqual(Array.from(modalityRowsOriginals({ rows }, 4, null, 'adt')), [2, 3, 0, -1]);
  // No cell map: each base row is its own modality row.
  assert.deepEqual(Array.from(modalityRowsOriginals({ rows: null }, 5, originals, 'rna')), [10, 11, 13, 14, 16]);
  assert.deepEqual(Array.from(modalityRowsOriginals({ rows: null }, 3, null, 'rna')), [0, 1, 2]);
  // Placed on a scope: the modality's rows of cells outside it, and the row of none, hold nothing.
  const placement = placementOf({ nObs: 20, cells: Uint32Array.of(10, 14) }, { rows: 4, originals: modalityRowsOriginals({ rows }, 4, originals, 'adt') });
  assert.deepEqual(scopeRows(placement), [-1, 1, 0, -1]);
});

test('a cell map that places two cells on one row, or a cell beyond the modality\'s rows, is refused', () => {
  assert.throws(() => modalityRowsOriginals({ rows: Int32Array.of(0, 0) }, 2, null, 'adt'), { code: 'anndata-obsmap-row-twice' });
  assert.throws(() => modalityRowsOriginals({ rows: Int32Array.of(0, 2) }, 2, null, 'adt'), { code: 'anndata-obsmap-row-range' });
  assert.throws(() => modalityRowsOriginals({ rows: null }, 3, Uint32Array.of(0, 1), 'adt'), { code: 'anndata-modality-cell-map' });
});
