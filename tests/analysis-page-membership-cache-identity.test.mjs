/**
 * A highlight page's analysis cache identity is the *set* of its cell indices —
 * never its cardinality, and never a fixed-size sample of that set.
 *
 * A version built from the first five, last five, and (only when the count
 * exceeds 100) a tenth-step middle sample of the page's indices, or a cache
 * key reduced to `pageId@count`, would let replacing almost every cell in a
 * page while keeping its cardinality produce a byte-identical cache key, and
 * Correlation, Detailed Analysis, Quick Insights, Gene Signature and the
 * comparison module would all serve results computed over the previous cell
 * set.
 *
 * What the cells were read of is a field, never its name: a rename gives a
 * name to another gene.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { DataLayer } from '../assets/js/app/analysis/data/data-layer.js';
import { createRestOfPageId } from '../assets/js/app/analysis/shared/page-derivation-utils.js';

const POINT_COUNT = 5000;

function makeLayer(pages, pointCount = POINT_COUNT) {
  return new DataLayer(
    {
      pointCount,
      getHighlightPages: () => pages,
      obsData: { fields: [] },
      varData: { fields: [] },
    },
    {
      enableNotifications: false,
      enablePrefetch: false,
      enableVersionTracking: true,
    },
  );
}

function singleGroupPages(cellIndices, { name = 'Page 1' } = {}) {
  return [{
    id: 'page_1',
    name,
    highlightedGroups: [{
      id: 'highlight_1',
      type: 'lasso',
      label: 'Group 1',
      enabled: true,
      cellIndices: [...cellIndices],
      cellCount: cellIndices.length,
    }],
  }];
}

function keysFor(layer, pageIds = ['page_1']) {
  return {
    hash: layer._computePageHash(pageIds[0]),
    version: layer._getPageVersion(pageIds[0]),
    dataKey: layer._getCacheKey({
      type: 'gene_expression',
      variableKey: 'BRCA1',
      pageIds,
    }),
  };
}

/**
 * Swap `replacedCount` cells out of a page while preserving:
 * - the cell count,
 * - the five lowest and five highest indices (a first/last sample),
 * - every index a tenth-step middle sample would read.
 *
 * Any version derived from a bounded sample of the set is blind to this edit;
 * only a version derived from the whole set can see it.
 */
function replacePreservingOldSamples(cellIndices, replacedCount, freshBase) {
  const sorted = [...cellIndices].sort((a, b) => a - b);
  const count = sorted.length;
  const preserved = new Set();
  for (let i = 0; i < Math.min(5, count); i++) {
    preserved.add(i);
    preserved.add(count - 1 - i);
  }
  if (count > 100) {
    const step = Math.floor(count / 10);
    for (let i = step; i < count - step; i += step) preserved.add(i);
  }

  const next = [...sorted];
  let replaced = 0;
  for (let i = 0; i < count && replaced < replacedCount; i++) {
    if (preserved.has(i)) continue;
    next[i] = freshBase + replaced;
    replaced += 1;
  }
  assert.equal(
    replaced,
    replacedCount,
    'test fixture must be able to replace the requested number of cells',
  );
  return { next, replaced };
}

test('a 100-cell page whose membership is replaced gets a different cache identity', t => {
  // Sorted set: 5 low cells, 90 middle cells, 5 high cells. Count is 100, so
  // the old hash took no middle sample at all (`count > 100` was false).
  const low = [0, 1, 2, 3, 4];
  const high = [900, 901, 902, 903, 904];
  const middleBefore = Array.from({ length: 90 }, (_value, i) => 100 + i);
  const middleAfter = Array.from({ length: 90 }, (_value, i) => 300 + i);

  const pages = singleGroupPages([...low, ...middleBefore, ...high]);
  const layer = makeLayer(pages);
  t.after(() => layer.destroy());

  const before = keysFor(layer);
  layer.refreshPageVersions(['page_1']);

  pages[0].highlightedGroups[0].cellIndices = [...low, ...middleAfter, ...high];
  layer.refreshPageVersions(['page_1']);
  const after = keysFor(layer);

  assert.equal(
    layer.getCellIndicesForPage('page_1').length,
    100,
    'the scenario must keep the cell count unchanged',
  );
  assert.notEqual(
    before.hash,
    after.hash,
    'replacing 90 of 100 cells must change the page version hash',
  );
  assert.notEqual(
    before.dataKey,
    after.dataKey,
    'replacing 90 of 100 cells must change the analysis data cache key',
  );
});

test('a 1000-cell page keeps a distinct cache identity when 297 cells are swapped', t => {
  const original = Array.from({ length: 1000 }, (_value, i) => i);
  const pages = singleGroupPages(original);
  const layer = makeLayer(pages);
  t.after(() => layer.destroy());

  const before = keysFor(layer);
  layer.refreshPageVersions(['page_1']);

  const { next, replaced } = replacePreservingOldSamples(original, 297, 4000);
  assert.equal(replaced, 297);
  pages[0].highlightedGroups[0].cellIndices = next;
  layer.refreshPageVersions(['page_1']);
  const after = keysFor(layer);

  assert.equal(layer.getCellIndicesForPage('page_1').length, 1000);
  assert.notEqual(before.hash, after.hash);
  assert.notEqual(before.dataKey, after.dataKey);
});

test('a single swapped cell changes the page cache identity', t => {
  const original = Array.from({ length: 400 }, (_value, i) => i);
  const pages = singleGroupPages(original);
  const layer = makeLayer(pages);
  t.after(() => layer.destroy());

  const before = keysFor(layer);
  layer.refreshPageVersions(['page_1']);

  // Index 137 is neither in the first/last five nor on the old tenth-step grid.
  const next = [...original];
  next[137] = 3000;
  pages[0].highlightedGroups[0].cellIndices = next;
  layer.refreshPageVersions(['page_1']);
  const after = keysFor(layer);

  assert.equal(layer.getCellIndicesForPage('page_1').length, 400);
  assert.notEqual(before.hash, after.hash);
  assert.notEqual(before.dataKey, after.dataKey);
});

test('disabling one group and enabling a disjoint group of equal size changes the cache identity', t => {
  const pages = [{
    id: 'page_1',
    name: 'Page 1',
    highlightedGroups: [
      { id: 'highlight_1', enabled: true, cellIndices: [1, 2, 3], cellCount: 3 },
      { id: 'highlight_2', enabled: false, cellIndices: [7, 8, 9], cellCount: 3 },
    ],
  }];
  const layer = makeLayer(pages);
  t.after(() => layer.destroy());

  const before = keysFor(layer);
  layer.refreshPageVersions(['page_1']);

  pages[0].highlightedGroups[0].enabled = false;
  pages[0].highlightedGroups[1].enabled = true;
  layer.refreshPageVersions(['page_1']);
  const after = keysFor(layer);

  assert.deepEqual(Array.from(layer.getCellIndicesForPage('page_1')), [7, 8, 9]);
  assert.notEqual(before.hash, after.hash);
  assert.notEqual(before.dataKey, after.dataKey);
});

test('a derived "rest of" page tracks its base page membership, not just its size', t => {
  const pages = singleGroupPages([0, 1, 2]);
  const layer = makeLayer(pages, 1000);
  t.after(() => layer.destroy());

  const restOfId = createRestOfPageId('page_1');
  const before = layer._getPageVersion(restOfId);
  const beforeKey = layer._getCacheKey({
    type: 'gene_expression',
    variableKey: 'BRCA1',
    pageIds: [restOfId],
  });

  pages[0].highlightedGroups[0].cellIndices = [500, 501, 502];
  layer.refreshPageVersions(['page_1']);

  const after = layer._getPageVersion(restOfId);
  const afterKey = layer._getCacheKey({
    type: 'gene_expression',
    variableKey: 'BRCA1',
    pageIds: [restOfId],
  });

  assert.notEqual(
    before,
    after,
    'a "rest of" page is the complement of its base page, so a base membership '
    + 'change must change its version even when its size is unchanged',
  );
  assert.notEqual(beforeKey, afterKey);
});

test('renaming a page changes its cache identity because results carry the page name', t => {
  const pages = singleGroupPages([1, 2, 3], { name: 'Before' });
  const layer = makeLayer(pages);
  t.after(() => layer.destroy());

  const before = keysFor(layer);
  layer.refreshPageVersions(['page_1']);

  pages[0].name = 'After';
  layer.refreshPageVersions(['page_1']);
  const after = keysFor(layer);

  assert.notEqual(before.hash, after.hash);
  assert.notEqual(before.dataKey, after.dataKey);
});

test('page versions are stable when membership is unchanged', t => {
  const cells = Array.from({ length: 250 }, (_value, i) => i * 3);
  const pages = singleGroupPages(cells);
  const layer = makeLayer(pages);
  t.after(() => layer.destroy());

  const first = keysFor(layer);
  layer.refreshPageVersions(['page_1']);

  // Same set, expressed as two overlapping groups in a different order.
  pages[0].highlightedGroups = [
    { id: 'highlight_2', enabled: true, cellIndices: [...cells].reverse(), cellCount: cells.length },
    { id: 'highlight_3', enabled: true, cellIndices: [...cells], cellCount: cells.length },
  ];
  layer.refreshPageVersions(['page_1']);
  const second = keysFor(layer);

  assert.equal(
    first.hash,
    second.hash,
    'the version is a function of the cell set, so re-expressing the same set '
    + 'must not invalidate a still-valid cached result',
  );
  assert.equal(first.dataKey, second.dataKey);
});

test('page version components stay free of the cache key separators', t => {
  const pages = singleGroupPages([1, 2, 3], { name: 'weird: name, with | separators' });
  const layer = makeLayer(pages);
  t.after(() => layer.destroy());

  const dataKey = layer._getCacheKey({
    type: 'gene_expression',
    variableKey: 'BRCA1',
    pageIds: ['page_1'],
  });
  for (const [label, key] of [['data', dataKey]]) {
    const parts = key.split(':');
    assert.equal(
      parts.at(-1).startsWith('v='),
      true,
      `${label} cache key must end with its version component`,
    );
    assert.match(
      parts.at(-1),
      /^v=page_1@[0-9a-f]{32}$/,
      `${label} cache key version must be an opaque hex digest`,
    );
  }
});

test('invalidatePages evicts the versioned data cache entries of a changed page', t => {
  const pages = singleGroupPages([1, 2, 3]);
  const layer = makeLayer(pages);
  t.after(() => layer.destroy());

  const dataKey = layer._getCacheKey({
    type: 'gene_expression',
    variableKey: 'BRCA1',
    pageIds: ['page_1'],
  });
  layer._dataCache.set(dataKey, ['stale']);

  layer.invalidatePages(['page_1']);

  assert.equal(layer._dataCache.has(dataKey), false, 'versioned data key must be evicted');
});

test('whole-column computations read the current membership of a page', t => {
  const pages = singleGroupPages([1, 2, 3]);
  const layer = makeLayer(pages);
  t.after(() => layer.destroy());

  const [before] = layer.getPageCells(['page_1']);
  assert.deepEqual(Array.from(before.cellIndices), [1, 2, 3]);
  // Same cardinality, entirely different cells.
  pages[0].highlightedGroups[0].cellIndices = [400, 500, 600];
  const [after] = layer.getPageCells(['page_1']);
  assert.deepEqual(Array.from(after.cellIndices), [400, 500, 600]);
  assert.equal(after.pageName, 'Page 1');
});

/** The membership definition, written out: union of enabled groups, sorted. */
function referenceMembership(page) {
  const union = new Set();
  for (const group of page.highlightedGroups || []) {
    if (group.enabled === false || !group.cellIndices) continue;
    for (const index of group.cellIndices) union.add(index);
  }
  return Array.from(union).sort((a, b) => a - b);
}

function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('page membership equals the set-union definition for every group shape', t => {
  const random = seededRandom(11);
  const randomList = (count, { ascending }) => {
    const list = Array.from({ length: count }, () => Math.floor(random() * POINT_COUNT));
    if (ascending) return [...new Set(list)].sort((a, b) => a - b);
    return list;
  };
  const pages = [{
    id: 'page_1',
    name: 'Page 1',
    highlightedGroups: [
      { id: 'g1', enabled: true, cellIndices: randomList(900, { ascending: true }) },
      { id: 'g2', enabled: true, cellIndices: Uint32Array.from(randomList(700, { ascending: false })) },
      { id: 'g3', enabled: false, cellIndices: randomList(400, { ascending: false }) },
      { id: 'g4', enabled: true, cellIndices: randomList(50, { ascending: false }) },
    ],
  }];
  const layer = makeLayer(pages);
  t.after(() => layer.destroy());

  const check = label => {
    const expected = referenceMembership(pages[0]);
    const cells = layer.getCellIndicesForPage('page_1');
    assert.ok(cells instanceof Uint32Array, `${label}: a cell list`);
    assert.deepEqual(Array.from(cells), expected, label);
    assert.equal(layer.getCellCountForPageId('page_1'), expected.length, label);
  };
  check('mixed ascending, unordered, typed and disabled groups');

  pages[0].highlightedGroups = [pages[0].highlightedGroups[0]];
  check('one ascending group');

  pages[0].highlightedGroups.push({
    id: 'g5', enabled: true, cellIndices: randomList(300, { ascending: false }),
  });
  check('a group pushed into the same list');

  pages[0].highlightedGroups.splice(0, 1);
  check('a group spliced out of the same list');

  pages[0].highlightedGroups[0].enabled = false;
  check('the only group disabled');
});

test('a reused page membership never outlives the structure it describes', t => {
  const pages = singleGroupPages([5, 6, 7]);
  const layer = makeLayer(pages);
  t.after(() => layer.destroy());

  const first = layer._getPageVersion('page_1');
  layer.refreshPageVersions(['page_1']);
  assert.equal(layer._getPageVersion('page_1'), first, 'unchanged pages keep their version');

  // Every published edit replaces an array or a group, so each one is seen.
  pages[0].highlightedGroups.push({ id: 'h2', enabled: true, cellIndices: [9], cellCount: 1 });
  layer.refreshPageVersions(['page_1']);
  const pushed = layer._getPageVersion('page_1');
  assert.notEqual(pushed, first);
  assert.deepEqual(Array.from(layer.getCellIndicesForPage('page_1')), [5, 6, 7, 9]);

  pages[0].name = 'Renamed';
  layer.refreshPageVersions(['page_1']);
  assert.notEqual(layer._getPageVersion('page_1'), pushed, 'the digest carries the page name');
});

test('indices outside the dataset are still reported, as before', t => {
  // A page that outlived a dataset reload can carry indices past the new
  // dataset's end; membership keeps them so the fetch rejects them loudly.
  const pages = singleGroupPages([2, POINT_COUNT + 3, 1]);
  const layer = makeLayer(pages);
  t.after(() => layer.destroy());
  assert.deepEqual(Array.from(layer.getCellIndicesForPage('page_1')), [1, 2, POINT_COUNT + 3]);
  assert.equal(layer.getCellCountForPageId('page_1'), 3);
});

test('a page\'s count and cells never copy a group\'s cells', t => {
  // The page selectors count every page on every highlight change, and every
  // analysis reads its pages' cells: copying a selection of millions of cells
  // into an array costs time on every change and time and memory on every read
  // (measured: 37_decisions_analysis.md). A page of one group is that group's
  // own cell list.
  const cells = new Uint32Array(200_000);
  for (let i = 0; i < cells.length; i++) cells[i] = i * 3;
  const pages = [{
    id: 'page_1',
    name: 'Page 1',
    highlightedGroups: [{ id: 'g', type: 'annotation', label: 'G', enabled: true, cellIndices: cells, cellCount: cells.length }],
  }];
  const layer = makeLayer(pages, 1_000_000);
  t.after(() => layer.destroy());
  const from = Array.from;
  let copies = 0;
  t.mock.method(Array, 'from', function counted(...args) {
    copies++;
    return Reflect.apply(from, this, args);
  });
  assert.equal(layer.getCellCountForPageId('page_1'), cells.length);
  assert.equal(layer.getCellCountForPageId('page_1'), cells.length);
  assert.equal(layer.getCellIndicesForPage('page_1'), cells, 'the group\'s own list');
  assert.equal(layer.getCellIndicesForPage('page_1'), cells, 'every read');
  assert.equal(copies, 0, 'nothing copied');
  assert.equal(layer._heldPageCellBytes(), 0, 'a group\'s list is not the data layer\'s to count');
});

test('every page cell list is a Uint32Array, and the lists the data layer makes count against its cache budget', t => {
  const a = Uint32Array.of(1, 4, 9);
  const b = Uint32Array.of(2, 4, 10);
  const pages = [{
    id: 'page_1',
    name: 'Page 1',
    highlightedGroups: [
      { id: 'a', enabled: true, cellIndices: a, cellCount: 3 },
      { id: 'b', enabled: true, cellIndices: b, cellCount: 3 },
    ],
  }];
  const layer = makeLayer(pages, 12);
  t.after(() => layer.destroy());
  const union = layer.getCellIndicesForPage('page_1');
  assert.ok(union instanceof Uint32Array);
  assert.deepEqual(Array.from(union), [1, 2, 4, 9, 10]);
  const rest = layer.getCellIndicesForPage('restof__page_1');
  assert.ok(rest instanceof Uint32Array);
  assert.deepEqual(Array.from(rest), [0, 3, 5, 6, 7, 8, 11]);
  // The union is the data layer's: counted once, however many reads share it.
  layer.getCellIndicesForPage('page_1');
  assert.equal(layer._heldPageCellBytes(), union.byteLength);
});

test('the values kept of a gene are that gene\'s, whatever is called by its name since', async t => {
  const layer = makeLayer(singleGroupPages([0, 1, 2]), 4);
  t.after(() => layer.destroy());
  const gene = (key, first, more = {}) => ({ key, kind: 'continuous', loaded: true, values: Float32Array.of(first, first + 1, first + 2, first + 3), ...more });
  const { fields } = layer.state.varData;
  fields.push(gene('A', 1), gene('B', 10));
  const read = async key => [...(await layer.getDataForPages({ type: 'gene_expression', variableKey: key, pageIds: ['page_1'] }))[0].values];
  assert.deepEqual([await read('A'), await read('B')], [[1, 2, 3], [10, 11, 12]]);

  // A shown under another name, and a copy of B under the name it had.
  Object.assign(fields[0], { key: 'was A', _originalKey: 'A' });
  fields.push(gene('A', 10, { _isUserDefined: true, _userDefinedId: 'copy' }));
  layer.forgetObsFieldValues();
  assert.deepEqual([await read('A'), await read('was A')], [[10, 11, 12], [1, 2, 3]]);

  // The copy deleted, and the gene's name put back: the name is the gene's that is shown.
  fields[2]._isDeleted = true;
  fields[0].key = 'A';
  delete fields[0]._originalKey;
  layer.forgetObsFieldValues();
  assert.deepEqual(await read('A'), [1, 2, 3]);
});
