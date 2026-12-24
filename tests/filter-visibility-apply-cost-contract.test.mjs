import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DataStateColorMethods,
} from '../assets/js/app/state/managers/color-manager.js';
import {
  DataStateFilterMethods,
} from '../assets/js/app/state/managers/filter-manager.js';
import {
  writableCellVisibilityMask,
  writableTransparency as writableTransparencyOf,
} from '../assets/js/app/state/managers/per-cell-array-ownership.js';
import {
  DataStateViewMethods,
} from '../assets/js/app/state/managers/view-manager.js';
import { cellSampleFilterOf, withCategoryCellLimit } from '../assets/js/app/state/managers/category-cell-sample.js';
import { createCellIdentity } from '../assets/js/data/cell-identity.js';
import { visibleOf } from './helpers/category-state.mjs';

/**
 * Cost contract for `computeGlobalVisibility`.
 *
 * Hiding eight cells out of ten million costs the same as hiding five million
 * because the apply path walks the whole dataset several times over. These
 * tests pin the traversal shape itself — how many times each dataset-length
 * array is read, and whether the unfiltered publication is one typed-array copy
 * or a per-element loop — so a later regression is a test failure rather than a
 * benchmark regression nobody runs.
 *
 * They count operations, never time, so they are unaffected by machine load.
 */

/** A Float32Array whose element reads are counted. Passes `instanceof`. */
function countingFloat32(values) {
  const target = Float32Array.from(values);
  const counter = { reads: 0 };
  const proxy = new Proxy(target, {
    get(object, property) {
      if (typeof property === 'string') {
        const index = Number(property);
        if (Number.isInteger(index) && index >= 0) counter.reads++;
      }
      // The typed array itself must stay the receiver: `length` and the other
      // %TypedArray% accessors reject a proxy receiver outright.
      const value = Reflect.get(object, property, object);
      return typeof value === 'function' ? value.bind(object) : value;
    },
  });
  return { counter, proxy, target };
}

function rangeField(key, values, filter) {
  const counted = countingFloat32(values);
  const known = values.filter(value => !Number.isNaN(value));
  return {
    counter: counted.counter,
    field: {
      key,
      kind: 'continuous',
      values: counted.proxy,
      _filterEnabled: true,
      _continuousStats: { min: Math.min(...known), max: Math.max(...known) },
      _continuousFilter: { min: filter.min, max: filter.max },
    },
  };
}

function continuousState({ mask, values, filter }) {
  const pointCount = mask.length;
  const counted = rangeField('score', values, filter);
  const { field } = counted;
  const state = Object.assign(Object.create(DataStateFilterMethods.prototype), {
    pointCount,
    obsData: { fields: [field] },
    varData: { fields: [] },
    activeFieldSource: null,
    activeFieldIndex: -1,
    activeVarFieldIndex: -1,
    categoryTransparency: new Uint8Array(pointCount).fill(1),
    cellVisibilityMask: Uint8Array.from(mask),
    colorsArray: new Uint8Array(pointCount * 4).fill(255),
    ensureContinuousMetadata:
      DataStateColorMethods.prototype.ensureContinuousMetadata,
    isOutlierFilterEnabledForActiveField: () => false,
    getCurrentOutlierThreshold: () => 1,
    _updateActiveCategoryCounts: () => false,
    _pushTransparencyToViewer() {},
    _pushCentroidsToViewer() {},
    _syncActiveContext() {},
    updateFilterSummary() {},
    _notifyVisibilityChange() {},
  });
  return { counter: counted.counter, field, state };
}

test('one range filter reads each value once, whatever the mask hides', () => {
  const values = [0, 1, 2, 3, 4, 5, 6, 7];
  const mask = [1, 0, 0, 1, 0, 0, 0, 1];
  const { counter, state } = continuousState({
    filter: { max: 6, min: 1 },
    mask,
    values,
  });
  const pointCount = values.length;

  counter.reads = 0;
  state.computeGlobalVisibility();

  // `ensureContinuousMetadata` derives min/max over the whole field the first
  // time, one full pass; the filter is another. Its loop tests no mask entry
  // before it reads a value: a guess about a cell costs more than the value.
  assert.equal(counter.reads, 2 * pointCount, 'one read a cell in each pass');
  assert.deepEqual(
    Array.from(state.categoryTransparency),
    [0, 0, 0, 1, 0, 0, 0, 0],
  );
});

/** A Uint8Array whose element reads are counted. Passes `instanceof`. */
function countingUint8(values) {
  const target = Uint8Array.from(values);
  const counter = { reads: 0 };
  const proxy = new Proxy(target, {
    get(object, property) {
      if (typeof property === 'string') {
        const index = Number(property);
        if (Number.isInteger(index) && index >= 0) counter.reads++;
      }
      const value = Reflect.get(object, property, object);
      return typeof value === 'function' ? value.bind(object) : value;
    },
  });
  return { counter, proxy };
}

test('the unfiltered publication is one pass: visibility and the shown count, the colors untouched', () => {
  const mask = [1, 0, 1, 1, 0, 1, 1, 1];
  const pointCount = mask.length;
  const counted = countingUint8(mask);
  const state = Object.assign(Object.create(DataStateFilterMethods.prototype), {
    pointCount,
    obsData: { fields: [] },
    varData: { fields: [] },
    activeFieldSource: null,
    activeFieldIndex: -1,
    activeVarFieldIndex: -1,
    categoryTransparency: new Uint8Array(pointCount).fill(1),
    cellVisibilityMask: counted.proxy,
    colorsArray: new Uint8Array(pointCount * 4).fill(255),
    isOutlierFilterEnabledForActiveField: () => false,
    getCurrentOutlierThreshold: () => 1,
    _updateActiveCategoryCounts: () => false,
    _pushTransparencyToViewer() {},
    _pushCentroidsToViewer() {},
    _syncActiveContext() {},
    updateFilterSummary() {},
    _notifyVisibilityChange() {},
  });

  const nativeFill = Uint8Array.prototype.fill;
  const nativeSet = Uint8Array.prototype.set;
  const bulkWrites = [];
  Uint8Array.prototype.fill = function countingFill(...args) {
    bulkWrites.push(this);
    return nativeFill.apply(this, args);
  };
  Uint8Array.prototype.set = function countingSet(...args) {
    bulkWrites.push(this);
    return nativeSet.apply(this, args);
  };
  try {
    state.computeGlobalVisibility();
    // The first computation proves the mask binary (four cells a word, read
    // from the mask's buffer, which this proxy does not see) and applies it
    // (one element read a cell); a second one with the same inputs adopts
    // the first one's result and reads nothing.
    assert.equal(counted.counter.reads, pointCount);
    counted.counter.reads = 0;
    state.computeGlobalVisibility();
    assert.equal(counted.counter.reads, 0);
    // A mask handed out for writing is proven and applied again.
    assert.equal(writableCellVisibilityMask(state), counted.proxy);
    state.computeGlobalVisibility();
    assert.equal(counted.counter.reads, pointCount);
  } finally {
    Uint8Array.prototype.fill = nativeFill;
    Uint8Array.prototype.set = nativeSet;
  }

  assert.equal(bulkWrites.length, 0, 'no fill or copy runs beside the pass');
  assert.deepEqual(Array.from(state.categoryTransparency), mask);
  assert.deepEqual(
    Array.from(state.colorsArray).filter((_, i) => i % 4 === 3),
    mask.map(() => 255),
    'a filter never writes the colors: visibility is the transparency alone',
  );
  const shown = mask.filter(entry => entry === 1).length;
  assert.deepEqual(state.filteredCount, { shown, total: pointCount });
});

test('every mask and filter shape produces the identical published generation', () => {
  // An identity guard: it passes against the current implementation too. It
  // exists so a traversal change cannot alter a single published value.
  const pointCount = 24;
  const values = Array.from({ length: pointCount }, (_, index) => index);
  const maskShapes = {
    all: () => 1,
    contiguous: index => (index >= 6 && index < 12 ? 0 : 1),
    half: index => (index < pointCount / 2 ? 0 : 1),
    none: () => 0,
    one: index => (index === 5 ? 0 : 1),
    scatter: index => (index % 7 === 3 ? 0 : 1),
  };
  const filterShapes = {
    full: { max: pointCount - 1, min: 0 },
    narrow: { max: 12, min: 10 },
    upper: { max: pointCount - 1, min: 8 },
  };

  for (const [maskName, maskAt] of Object.entries(maskShapes)) {
    for (const [filterName, filter] of Object.entries(filterShapes)) {
      const mask = Array.from({ length: pointCount }, (_, i) => maskAt(i));
      const { state } = continuousState({ filter, mask, values });
      state.computeGlobalVisibility();

      const fullRange =
        filter.min === 0 && filter.max === pointCount - 1;
      const expected = mask.map((entry, index) => {
        if (entry === 0) return 0;
        if (fullRange) return 1;
        return values[index] >= filter.min && values[index] <= filter.max
          ? 1
          : 0;
      });
      assert.deepEqual(
        Array.from(state.categoryTransparency),
        expected,
        `${maskName}/${filterName} transparency`,
      );
      assert.ok(
        Array.from(state.colorsArray).filter((_, i) => i % 4 === 3).every(alpha => alpha === 255),
        `${maskName}/${filterName}: the colors carry no visibility`,
      );
    }
  }
});

test('of several filters only the one that moves is read again, and the visibility is the whole rule\'s', () => {
  const pointCount = 64;
  // Values from 0 to 49, both ends held by a cell.
  const at = (seed, i) => (i === 10 ? 0 : i === 11 ? 49 : (Math.imul(i + seed, 2654435761) >>> 0) % 50);
  const columns = [1, 2, 3].map(seed => Array.from({ length: pointCount }, (_, i) => (i % 13 === seed ? NaN : at(seed, i))));
  const mask = Array.from({ length: pointCount }, (_, i) => (i % 9 === 4 ? 0 : 1));
  const { state } = continuousState({ filter: { min: 5, max: 45 }, mask, values: columns[0] });
  const ranges = columns.map((values, k) => rangeField(`range ${k}`, values, { min: 5, max: 45 }));
  const kinds = { ...categoryFilterState(pointCount, columns[0].map((_, i) => i % 3), [1]).field, outlierQuantiles: Float32Array.from(columns[1], (_, i) => (i % 7 === 0 ? -1 : (i % 10) / 10)) };
  kinds._outlierFilterEnabled = true;
  kinds._outlierThreshold = 0.8;
  withCategoryCellLimit(kinds, 0, { count: 9, seed: 3 });
  state.cellIdentity = createCellIdentity({ nObs: pointCount });
  state.ensureCategoryMetadata = () => {};
  state.obsData.fields = [...ranges.map(range => range.field), kinds];

  const whole = () => Array.from({ length: pointCount }, (_, i) => {
    const inRanges = ranges.every(({ field }, k) => {
      const value = columns[k][i];
      return !field._filterEnabled || (value >= field._continuousFilter.min && value <= field._continuousFilter.max);
    });
    const q = kinds.outlierQuantiles[i];
    const kept = kinds.codes[i] !== 0 || (cellSampleFilterOf(kinds, state.cellIdentity)?.bits[i >>> 3] & (1 << (i & 7))) !== 0;
    return mask[i] === 1 && inRanges && (kinds._categoryCellLimits === undefined || kept) && kinds._categoryVisible[kinds.codes[i]] === 1 && !(q > kinds._outlierThreshold) ? 1 : 0;
  });
  const check = (name) => {
    ranges.forEach(range => { range.counter.reads = 0; });
    state.computeGlobalVisibility();
    const reads = ranges.map(range => range.counter.reads);
    const expected = whole();
    assert.deepEqual(Array.from(state.categoryTransparency), expected, name);
    assert.deepEqual(state.filteredCount, { shown: expected.reduce((sum, shown) => sum + shown, 0), total: pointCount }, name);
    return reads;
  };

  check('every filter');
  for (const [moving, other] of [[0, 1], [2, 0]]) {
    ranges[moving].field._continuousFilter = { min: 8, max: 44 };
    check('the first move reads the others once, to keep what they show');
    for (const min of [10, 20, 30, 12, 49]) {
      ranges[moving].field._continuousFilter = { min, max: 49 };
      const reads = check(`range ${moving} from ${min}`);
      assert.equal(reads[moving], pointCount, 'one read a cell of the filter that moves');
      assert.equal(reads[other], 0, 'the others are not read');
    }
    ranges[moving].field._continuousFilter = { min: 5, max: 45 };
    check('back where it was');
  }
  kinds._categoryVisible = visibleOf([true, false, false]);
  check('a category moves');
  kinds._categoryVisible = visibleOf([true, true, false]);
  assert.deepEqual(check('and moves again'), [0, 0, 0]);
  for (const threshold of [0.6, 0.3, 0.1]) {
    kinds._outlierThreshold = threshold;
    check(`the outlier threshold at ${threshold}`);
  }

  withCategoryCellLimit(kinds, 0, { count: 5, seed: 3 });
  check('a category keeps fewer of its cells');
  withCategoryCellLimit(kinds, 0, { count: 3, seed: 3 });
  assert.deepEqual(check('and fewer again'), [0, 0, 0]);

  // What the others show is not taken for a mask, a value or a filter that is another now.
  mask[0] = 0;
  writableCellVisibilityMask(state)[0] = 0;
  check('a cell hidden by hand');
  ranges[0].field._continuousFilter = { min: 20, max: 49 };
  ranges[1].field._continuousFilter = { min: 20, max: 49 };
  check('two filters at once');
  ranges[1].field._filterEnabled = false;
  ranges[1].field._continuousFilter = { min: 0, max: 49 };
  check('a filter switched off');
  ranges.forEach(({ field }) => { field._filterEnabled = false; field._continuousFilter = { min: 0, max: 49 }; });
  kinds._categoryVisible = visibleOf([true, true, true]);
  delete kinds._categoryCellLimits;
  check('one filter left');
  assert.equal(state._standingVisibility ?? null, null, 'what was kept is let go with the last of several filters');
});

test('a mask written after its proof is proven again: a value above one is then rejected', () => {
  const pointCount = 9;
  const { state } = continuousState({
    filter: { max: pointCount - 1, min: 0 },
    mask: new Array(pointCount).fill(1),
    values: Array.from({ length: pointCount }, (_, index) => index),
  });
  state.computeGlobalVisibility();
  // Every word and the unaligned tail are checked: a bad byte in either.
  for (const index of [2, 8]) {
    writableCellVisibilityMask(state)[index] = 2;
    assert.throws(
      () => state.computeGlobalVisibility(),
      { code: 'visibility-mask-value', message: new RegExp(`entry ${index} `) },
    );
    writableCellVisibilityMask(state)[index] = 1;
    state.computeGlobalVisibility();
  }
});

test('a mask value that is neither zero nor one is still rejected before anything is published', () => {
  const mask = [1, 1, 2, 1];
  const { state } = continuousState({
    filter: { max: 3, min: 0 },
    mask,
    values: [0, 1, 2, 3],
  });
  const before = Array.from(state.categoryTransparency);
  assert.throws(
    () => state.computeGlobalVisibility(),
    { code: 'visibility-mask-value' },
  );
  assert.deepEqual(
    Array.from(state.categoryTransparency),
    before,
    'a rejected mask must leave the published generation untouched',
  );
});

function categoryFilterState(pointCount, codes, hidden) {
  const field = {
    key: 'cluster',
    kind: 'category',
    categories: ['a', 'b', 'c'],
    codes: Uint8Array.from(codes),
    _categoryVisible: visibleOf([0, 1, 2].map(index => !hidden.includes(index))),
    _categoryFilterEnabled: true,
  };
  const state = Object.assign(Object.create(DataStateFilterMethods.prototype), {
    pointCount,
    obsData: { fields: [field] },
    varData: { fields: [] },
    activeFieldSource: null,
    activeFieldIndex: -1,
    activeVarFieldIndex: -1,
    activeViewId: 'live',
    viewContexts: new Map(),
    categoryTransparency: new Uint8Array(pointCount).fill(1),
    cellVisibilityMask: new Uint8Array(pointCount).fill(1),
    colorsArray: new Uint8Array(pointCount * 4).fill(255),
    isOutlierFilterEnabledForActiveField: () => false,
    getCurrentOutlierThreshold: () => 1,
    ensureCategoryMetadata() {},
    _updateActiveCategoryCounts: () => false,
    _pushTransparencyToViewer() {},
    _pushCentroidsToViewer() {},
    _pushColorsToViewer() {},
    _syncActiveContext() {},
    updateFilterSummary() {},
    _notifyVisibilityChange() {},
  });
  return { state, field };
}

test('a view with the same filters as a kept view adopts its visibility instead of recomputing it', () => {
  const codes = [0, 1, 2, 0, 1, 2, 0, 1];
  const pointCount = codes.length;
  const { state, field } = categoryFilterState(pointCount, codes, [1]);
  state.computeGlobalVisibility();
  const expected = Array.from(state.categoryTransparency);
  assert.deepEqual(expected, [1, 0, 1, 1, 0, 1, 1, 0]);

  // Keep the view: the kept context holds the live arrays, so the next write
  // on the live view goes to a copy.
  const kept = state.categoryTransparency;
  state.viewContexts.set('snap_1', { categoryTransparency: kept });
  state.categoryTransparency = new Uint8Array(pointCount).fill(1);
  state.colorsArray = new Uint8Array(pointCount * 4).fill(255);

  // The same filters reached by another route (a session view's replay
  // rebuilds the per-code tables): adopted from the kept view, by copy.
  const colorsBefore = state.colorsArray;
  field._categoryVisible = visibleOf([true, false, true]);
  state.computeGlobalVisibility();
  assert.notEqual(state.categoryTransparency, kept);
  assert.deepEqual(Array.from(state.categoryTransparency), expected);
  assert.equal(state.colorsArray, colorsBefore, 'the colors are neither copied nor written');
  assert.ok(Array.from(state.colorsArray).every(byte => byte === 255));
  assert.deepEqual(state.filteredCount, { shown: 5, total: pointCount });

  // Different filters compute, and leave the kept view's array untouched.
  field._categoryVisible = visibleOf([false, true, true]);
  state.computeGlobalVisibility();
  assert.deepEqual(Array.from(state.categoryTransparency), [0, 1, 1, 0, 1, 1, 0, 1]);
  assert.deepEqual(Array.from(kept), expected);
});

test('a result is not adopted once its array was written again', () => {
  const codes = [0, 1, 2, 0];
  const { state, field } = categoryFilterState(codes.length, codes, [0]);
  state.computeGlobalVisibility();
  assert.deepEqual(Array.from(state.categoryTransparency), [0, 1, 1, 0]);
  // A recolor writes the array outside a visibility pass (through the
  // ownership module, as every writer does).
  state.categoryTransparency.fill(1);
  writableTransparencyOf(state);
  state.computeGlobalVisibility();
  assert.deepEqual(Array.from(state.categoryTransparency), [0, 1, 1, 0]);
  assert.equal(field._categoryVisible[0], 0);
});

test('inside a batch the visibility pass runs once, at its end', () => {
  const codes = [0, 1, 2, 0];
  const { state, field } = categoryFilterState(codes.length, codes, []);
  let passes = 0;
  state._notifyVisibilityChange = () => { passes++; };
  Object.assign(state, {
    _batchDepth: 0,
    _batchMode: false,
    _batchDirty: { visibility: false, colors: false, affectedFields: new Set() },
    beginBatch: DataStateViewMethods.prototype.beginBatch,
    endBatch: DataStateViewMethods.prototype.endBatch,
  });
  state.beginBatch();
  state.computeGlobalVisibility();
  // A change makes a new visibility array (`utils/category-state.js`).
  field._categoryVisible = visibleOf([true, true, false]);
  state.computeGlobalVisibility();
  assert.equal(passes, 0);
  state.endBatch();
  assert.equal(passes, 1);
  assert.deepEqual(Array.from(state.categoryTransparency), [1, 1, 0, 1]);
});
