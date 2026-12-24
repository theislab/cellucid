/**
 * Cell selections never live in a JS Set or Map: V8 refuses more than
 * 16,777,216 entries, so a selection of a large cluster at 30M+ cells failed
 * outright. They are CellSets (data/cell-set.js), one bit a cell.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CellSet,
  cellListsEqual,
  requireCellList,
} from '../assets/js/data/cell-set.js';
import { combineAnnotationCandidates } from '../assets/js/app/ui/modules/highlight/annotation-cells.js';
import { requireCellIndices, requireHighlightSelectionState } from '../assets/js/app/ui/modules/highlight/exact-contract.js';
import {
  createHighlightSelectionState, pushHistoryStep, selectionUnchanged,
} from '../assets/js/app/ui/modules/highlight/selection-state.js';
import { KnnExpansion, LassoHitTest, ProximityHitTest } from '../assets/js/rendering/selection-gesture-queries.js';
import { watchCollections } from './helpers/largest-collections.mjs';

test('CellSet behaves as a Set of cell indices, iterating ascending', () => {
  const set = new CellSet(100);
  for (const cell of [64, 3, 99, 3, 0, 31, 32]) set.add(cell);
  assert.equal(set.size, 6);
  assert.deepEqual(set.toArray(), [0, 3, 31, 32, 64, 99]);
  assert.deepEqual(Array.from(set), [0, 3, 31, 32, 64, 99]);
  assert.deepEqual(Array.from(set.toUint32Array()), [0, 3, 31, 32, 64, 99]);
  assert.equal(set.has(31), true);
  assert.equal(set.has(30), false);
  assert.equal(set.has(-1), false);
  assert.equal(set.has(100), false);
  assert.equal(set.delete(31), true);
  assert.equal(set.delete(31), false);
  assert.equal(set.size, 5);
  assert.throws(() => set.add(100), RangeError);
  assert.throws(() => set.add(1.5), RangeError);
  assert.throws(() => new CellSet(undefined), RangeError);
});

test('the list a CellSet makes is a cell list by how it is made: no reader looks at its order again', () => {
  const list = CellSet.from([7, 2, 90], 100).toUint32Array();
  // Written against the rule that a list handed on is not: only what does not look says nothing.
  list[0] = 50;
  list[1] = 40;
  assert.equal(requireCellList(list, 100, 'T'), list);
  assert.throws(() => requireCellList(Uint32Array.from(list), 100, 'T'), { code: 'cells-ascending' });
});

test('CellSet algebra matches Set algebra and keeps the count exact', () => {
  let seed = 9;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };
  const cellCount = 1000;
  const a = Array.from({ length: 400 }, () => random() % cellCount);
  const b = Array.from({ length: 400 }, () => random() % cellCount);
  const setA = new Set(a);
  const setB = new Set(b);
  const sorted = values => Array.from(values).sort((x, y) => x - y);
  const left = () => CellSet.from(a, cellCount);
  const right = CellSet.from(b, cellCount);
  const union = left().unionWith(right);
  assert.deepEqual(union.toArray(), sorted(new Set([...setA, ...setB])));
  assert.equal(union.size, new Set([...setA, ...setB]).size);
  const intersection = left().intersectWith(right);
  assert.deepEqual(intersection.toArray(), sorted([...setA].filter(cell => setB.has(cell))));
  const difference = left().subtract(right);
  assert.deepEqual(difference.toArray(), sorted([...setA].filter(cell => !setB.has(cell))));
  const original = left();
  const copy = original.clone().subtract(original);
  assert.equal(copy.size, 0);
  assert.equal(original.size, setA.size, 'a clone is independent');
  assert.throws(() => left().unionWith(new CellSet(cellCount + 1)), TypeError);
});

test('a CellSet holds more cells than a JS Set can', () => {
  const cellCount = 16_777_216 + 64;
  const set = new CellSet(cellCount);
  for (let cell = 0; cell < cellCount; cell++) set.add(cell);
  assert.equal(set.size, cellCount);
  assert.equal(set.has(cellCount - 1), true);
  assert.equal(set.clone().intersectWith(set).size, cellCount);
});

test('a cell list is checked in one pass, with no Set', () => {
  const list = Uint32Array.of(0, 2, 5);
  assert.equal(requireCellList(list, 6, 'cells'), list);
  assert.deepEqual(Array.from(CellSet.fromCellList(list, 6)), [0, 2, 5]);
  assert.throws(() => requireCellList([0, 2, 5], 6, 'cells'), { code: 'cells-ascending' });
  assert.throws(() => requireCellList(Uint32Array.of(0, 5, 2), 6, 'cells'), { code: 'cells-ascending' });
  assert.throws(() => requireCellList(Uint32Array.of(0, 2, 2), 6, 'cells'), { code: 'cells-ascending' });
  assert.throws(() => requireCellList(Uint32Array.of(0, 6), 6, 'cells'), { code: 'cells-outside-dataset' });
  assert.equal(requireCellList(new Uint32Array(0), 0, 'cells').length, 0);
  assert.equal(cellListsEqual(Uint32Array.of(1, 4), Uint32Array.of(1, 4)), true);
  assert.equal(cellListsEqual(Uint32Array.of(1, 4), Uint32Array.of(1, 5)), false);
});

test('annotation candidates combine as CellSets', () => {
  const cellCount = 10;
  const start = CellSet.from([1, 2, 3], cellCount);
  const cases = [
    ['continuous', 'intersect', [2, 3, 4], [2, 3]],
    ['continuous', 'union', [5], [1, 2, 3, 5]],
    ['continuous', 'subtract', [2], [1, 3]],
    ['category', 'intersect', [7, 8], [7, 8]],
    ['category', 'union', [7], [1, 2, 3, 7]],
    ['category', 'subtract', [1], [2, 3]],
  ];
  for (const [fieldKind, mode, cellIndices, expected] of cases) {
    const { candidates } = combineAnnotationCandidates({
      candidates: start, cellIndices: Uint32Array.from(cellIndices), mode, fieldKind, cellCount,
    });
    assert.ok(candidates instanceof CellSet, `${fieldKind} ${mode}`);
    assert.deepEqual(candidates.toArray(), expected, `${fieldKind} ${mode}`);
  }
  assert.deepEqual(start.toArray(), [1, 2, 3], 'the standing candidates are never mutated');
  assert.throws(
    () => combineAnnotationCandidates({
      candidates: new Set([1]), cellIndices: new Uint32Array(0), mode: 'union', fieldKind: 'continuous', cellCount,
    }),
    { code: 'annotation-combine-cells' },
  );
});

test('a selection of every cell is held in no Set or Map, from the gesture to its history', async () => {
  // Each step handles one entry a selected cell; a JS Set or Map there fails past 2^24 cells, so none may grow
  // with the cells. Shown on a few thousand: every cell drawn, in a 64 × 64 grid of the plane, and selected.
  const side = 64;
  const cellCount = side * side;
  const positions = new Float32Array(cellCount * 2);
  for (let cell = 0; cell < cellCount; cell++) {
    positions[cell * 2] = ((cell % side) + 0.5) / side * 1.8 - 0.9;
    positions[cell * 2 + 1] = (Math.floor(cell / side) + 0.5) / side * 1.8 - 0.9;
  }
  const transparency = new Uint8Array(cellCount).fill(1);
  const everyCell = Uint32Array.from({ length: cellCount }, (_, cell) => cell);
  const watch = watchCollections();
  try {
    // A lasso around the whole plot, in pixels of a 100 × 100 view on the plane's clip space.
    const lasso = new LassoHitTest({
      positions, dimensionLevel: 2, transparency, mvpMatrix: Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1),
      viewport: {
        vpOffsetX: 0, vpOffsetY: 0, vpWidth: 100, vpHeight: 100, visibleOffsetX: 0, visibleOffsetY: 0, visibleWidth: 100, visibleHeight: 100,
      },
    });
    lasso.prepare(Infinity);
    for (const [x, y] of [[0, 0], [100, 0], [100, 100], [0, 100]]) lasso.appendVertex(x, y);
    assert.equal(lasso.hits().size, cellCount, 'the lasso takes every cell');
    // A proximity over every cell.
    const proximity = new ProximityHitTest({ positions, dimensionLevel: 2, transparency, center: [0, 0, 0] });
    proximity.setRadius(2);
    while (!proximity.prepare(Infinity)) { /* one pass */ }
    assert.equal(proximity.hits().size, cellCount, 'the proximity takes every cell');
    // A KNN expansion from one cell to every other, its neighbors.
    const knn = new KnnExpansion({
      graph: {
        nCells: cellCount,
        readRows: cells => {
          const offsets = new Uint32Array(cells.length + 1);
          const neighbors = [];
          cells.forEach((cell, i) => {
            if (cell === 0) for (let other = 1; other < cellCount; other++) neighbors.push(other);
            else neighbors.push(0);
            offsets[i + 1] = neighbors.length;
          });
          return Promise.resolve({ offsets, neighbors: Uint32Array.from(neighbors) });
        },
      },
      seed: 0,
      transparency,
    });
    while (!knn.expandTo(1, Infinity)) await knn.waiting;
    assert.equal(knn.completedDegree, 1);
    // Combined as annotation candidates, checked, compared and recorded as the selection's step.
    const all = CellSet.fromCellList(everyCell, cellCount);
    for (const fieldKind of ['category', 'continuous']) {
      for (const mode of ['union', 'intersect', 'subtract']) {
        combineAnnotationCandidates({ candidates: all, cellIndices: everyCell, mode, fieldKind, cellCount });
      }
    }
    requireCellIndices(everyCell, 'the selection', { allowEmpty: false, pointCount: cellCount });
    const selection = createHighlightSelectionState();
    assert.equal(selectionUnchanged(all, everyCell), true);
    pushHistoryStep(selection, 'lassoHistory', { candidates: everyCell, step: 1 });
    selection.lastLassoCandidates = everyCell;
    selection.lastLassoStep = 1;
    pushHistoryStep(selection, 'annotationHistory', { candidates: all, step: 1 });
    selection.annotationCandidateSet = all;
    selection.annotationStepCount = 1;
    requireHighlightSelectionState(selection, cellCount);
  } finally {
    watch.stop();
  }
  assert.ok(watch.largest() < 64, `a Set or Map held ${watch.largest()} entries of ${cellCount} cells`);
});

test('a cell list is proven once; its dataset bound is checked on every use', async () => {
  const { copyCellList, isCellList, requireCellList } = await import('../assets/js/data/cell-set.js');
  const list = Uint32Array.of(2, 5, 9);
  assert.equal(requireCellList(list, 10, 'L'), list);
  assert.equal(isCellList(list, 10), true);
  assert.throws(() => requireCellList(list, 9, 'L'), { code: 'cells-outside-dataset' });
  assert.equal(isCellList(list, 9), false);
  const copy = copyCellList(list);
  assert.notEqual(copy, list);
  assert.deepEqual([...copy], [2, 5, 9]);
  assert.equal(isCellList(copy, 10), true);
  assert.equal(isCellList(Uint32Array.of(3, 3), 10), false);
  assert.equal(isCellList([1, 2], 10), false);
  assert.throws(() => requireCellList(Uint32Array.of(4, 1), 10, 'L'), { code: 'cells-ascending' });
});
