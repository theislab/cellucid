/**
 * Analysis throughput work must not move a single result.
 *
 * - Page data keeps a continuous field's typed-array element type, so a page's
 *   values are the field's own numbers at the field's width (4 bytes a cell for
 *   Float32 instead of a JavaScript number array's 8).
 * - The page-data cache is bounded by the bytes of the values it holds and
 *   by nothing else: no entry count, no age (a count cap would evict small
 *   results while memory is free).
 * - A density curve is computed once per page-values array and bandwidth, and
 *   the narrow/wide bandwidths do not run (and discard) the auto kernel sum
 *   first; the curves are bit-identical to that double computation.
 * - The page's thread computes a density or a histogram in slices, pausing
 *   wherever its steps allow, with the bits of the run made whole (an
 *   analysis worker's), and a cancelled run ends at a pause.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { pageValueAt } from '../assets/js/app/analysis/shared/category-counts.js';

import { DataLayer } from '../assets/js/app/analysis/data/data-layer.js';
import { LRUCache } from '../assets/js/app/analysis/shared/lru-cache.js';
import { exp, pow } from '../assets/js/numerics/det-math.js';

const POINT_COUNT = 64;

function lcg(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function makeLayer({ varFields = [], obsFields = [], pages, options = {} }) {
  return new DataLayer(
    {
      pointCount: POINT_COUNT,
      getHighlightPages: () => pages,
      obsData: { fields: obsFields },
      varData: { fields: varFields },
      ensureFieldLoaded: async () => {},
      ensureVarFieldLoaded: async () => {},
    },
    {
      enableNotifications: false,
      enablePrefetch: false,
      enableVersionTracking: true,
      ...options,
    },
  );
}

function page(id, cellIndices) {
  return {
    id,
    name: `Page ${id}`,
    highlightedGroups: [{
      id: `${id}-group`,
      type: 'lasso',
      label: id,
      enabled: true,
      // A group holds a cell list, as the highlight manager publishes it.
      cellIndices: Uint32Array.from(cellIndices),
      cellCount: cellIndices.length,
    }],
  };
}

const EVEN = Array.from({ length: POINT_COUNT / 2 }, (_, i) => i * 2);
const ODD = Array.from({ length: POINT_COUNT / 2 }, (_, i) => i * 2 + 1);

test('continuous page values keep the field element type and exact numbers', async t => {
  const random = lcg(3);
  const gene = Float32Array.from({ length: POINT_COUNT }, () => random() * 7 - 1);
  gene[5] = NaN;
  const score = Float64Array.from({ length: POINT_COUNT }, () => random() * 1e-3 + 1 / 3);
  const layer = makeLayer({
    pages: [page('a', EVEN), page('b', ODD)],
    varFields: [{ key: 'G1', kind: 'continuous', loaded: true, values: gene }],
    obsFields: [
      { key: 'score', kind: 'continuous', loaded: true, values: score },
      {
        key: 'cluster',
        kind: 'category',
        loaded: true,
        codes: Uint16Array.from({ length: POINT_COUNT }, (_, i) => i % 3),
        categories: ['x', 'y', 'z'],
      },
    ],
  });
  t.after(() => layer.destroy());

  for (const [type, key, source, Expected] of [
    ['gene_expression', 'G1', gene, Float32Array],
    ['continuous_obs', 'score', score, Float64Array],
  ]) {
    const pages = await layer.getDataForPages({ type, variableKey: key, pageIds: ['a', 'b'] });
    for (const pd of pages) {
      assert.ok(pd.values instanceof Expected, `${key} ${pd.pageId} keeps ${Expected.name}`);
      assert.equal(pd.values.length, pd.cellIndices.length);
      assert.equal(pd.cellCount, pd.cellIndices.length);
      for (let i = 0; i < pd.values.length; i++) {
        assert.ok(Object.is(pd.values[i], source[pd.cellIndices[i]]), `${key} cell ${pd.cellIndices[i]}`);
      }
    }
  }

  const categorical = await layer.getDataForPages({
    type: 'categorical_obs', variableKey: 'cluster', pageIds: ['a'],
  });
  // Category codes at the field's own width, decoded through the page's categories.
  const [categoricalPage] = categorical;
  assert.ok(ArrayBuffer.isView(categoricalPage.values), 'category codes stay typed');
  assert.deepEqual(
    Array.from({ length: 4 }, (_, i) => pageValueAt(categoricalPage, i)),
    ['x', 'z', 'y', 'x']
  );
});

test('an empty page publishes empty values of the field type', async t => {
  const layer = makeLayer({
    pages: [page('a', EVEN), { id: 'empty', name: 'Empty', highlightedGroups: [] }],
    varFields: [{ key: 'G1', kind: 'continuous', loaded: true, values: new Float32Array(POINT_COUNT) }],
  });
  t.after(() => layer.destroy());
  const [, empty] = await layer.getDataForPages({
    type: 'gene_expression', variableKey: 'G1', pageIds: ['a', 'empty'],
  });
  assert.ok(empty.values instanceof Float32Array);
  assert.equal(empty.values.length, 0);
  assert.equal(empty.cellCount, 0);
});

test('the page-data cache is bounded by the bytes of the values it holds', async t => {
  const genes = Array.from({ length: 6 }, (_, g) => ({
    key: `G${g}`,
    kind: 'continuous',
    loaded: true,
    values: Float32Array.from({ length: POINT_COUNT }, (_, i) => g + i),
  }));
  // Each result is one 32-cell Float32 page: 128 bytes. Three fit in 400.
  const layer = makeLayer({
    pages: [page('a', EVEN)],
    varFields: genes,
    options: { cacheMaxBytes: 400 },
  });
  t.after(() => layer.destroy());

  const first = await layer.getDataForPages({ type: 'gene_expression', variableKey: 'G0', pageIds: ['a'] });
  assert.equal(layer._dataCache.getStats().bytes, 128);
  assert.equal(
    await layer.getDataForPages({ type: 'gene_expression', variableKey: 'G0', pageIds: ['a'] }),
    first,
    'a cached result is served by identity'
  );
  for (let g = 1; g < 6; g++) {
    await layer.getDataForPages({ type: 'gene_expression', variableKey: `G${g}`, pageIds: ['a'] });
  }
  const stats = layer._dataCache.getStats();
  assert.equal(stats.size, 3, 'the oldest results were evicted by bytes');
  assert.equal(stats.bytes, 384);
  assert.equal(stats.maxBytes, 400);
  assert.notEqual(
    await layer.getDataForPages({ type: 'gene_expression', variableKey: 'G0', pageIds: ['a'] }),
    first,
    'an evicted result is rebuilt'
  );
});

test('LRUCache byte budget accounting', () => {
  assert.throws(() => new LRUCache({ maxBytes: 10 }), { code: 'record-keys', missingKeys: ['sizeOf'] });
  assert.throws(() => new LRUCache({}), { code: 'record-keys', missingKeys: ['maxBytes', 'sizeOf'] }, 'a cache without a byte budget would be unbounded');
  assert.throws(() => new LRUCache({ maxBytes: 0, sizeOf: () => 0 }), { code: 'lru-max-bytes' });
  for (const made of ['maxSize', 'maxAge']) {
    assert.throws(
      () => new LRUCache({ maxBytes: 10, sizeOf: () => 0, [made]: 5 }),
      { code: 'record-keys', unexpectedKeys: [made] },
      `${made} is not an option: the byte budget is the one bound`
    );
  }
  assert.throws(() => new LRUCache({ maxBytes: -1, sizeOf: () => 0 }), { code: 'lru-max-bytes' });
  const cache = new LRUCache({
    maxBytes: 100,
    sizeOf: value => value.length,
  });
  cache.set('a', 'x'.repeat(40)).set('b', 'x'.repeat(40));
  assert.equal(cache.getStats().bytes, 80);
  cache.get('a');
  cache.set('c', 'x'.repeat(30));
  assert.deepEqual([...cache.keys()], ['a', 'c'], 'the least recently used entry goes first');
  assert.equal(cache.getStats().evictions, 1);
  assert.equal(cache.getStats().bytes, 70);
  cache.set('a', 'x'.repeat(10));
  assert.equal(cache.getStats().bytes, 40, 'replacing an entry replaces its bytes');
  cache.set('huge', 'x'.repeat(101));
  assert.equal(cache.has('huge'), false, 'a value over the whole budget is not kept');
  assert.equal(cache.getStats().bytes, 40);
  assert.equal(cache.delete('c'), true);
  assert.equal(cache.getStats().bytes, 10);
  cache.clear();
  assert.equal(cache.getStats().bytes, 0);
  assert.throws(
    () => new LRUCache({ maxBytes: 5, sizeOf: () => NaN }).set('k', 1),
    { code: 'lru-size-of' }
  );
});

test('the page-data cache keeps any number of small results while its bytes fit (no entry cap)', async t => {
  const genes = Array.from({ length: 300 }, (_, g) => ({
    key: `G${g}`,
    kind: 'continuous',
    loaded: true,
    values: Float32Array.from({ length: POINT_COUNT }, (_, i) => g + i),
  }));
  const layer = makeLayer({ pages: [page('a', EVEN)], varFields: genes, options: { cacheMaxBytes: 1024 * 1024 } });
  t.after(() => layer.destroy());
  const first = await layer.getDataForPages({ type: 'gene_expression', variableKey: 'G0', pageIds: ['a'] });
  for (let g = 1; g < genes.length; g++) {
    await layer.getDataForPages({ type: 'gene_expression', variableKey: `G${g}`, pageIds: ['a'] });
  }
  const stats = layer._dataCache.getStats();
  assert.equal(stats.size, genes.length, 'every result is kept while the budget holds them');
  assert.equal(stats.evictions, 0);
  assert.equal(
    await layer.getDataForPages({ type: 'gene_expression', variableKey: 'G0', pageIds: ['a'] }),
    first,
    'the first result is still served from the cache'
  );
  assert.equal('maxSize' in stats, false, 'the cache reports no entry cap');
});

/**
 * The reference density plot's KDE, verbatim: the auto
 * curve first, then, for a bandwidth multiplier other than 1, a second curve
 * that replaced it.
 */
async function legacyDensity(values, bandwidthMult) {
  const { isFiniteNumber } = await import('../assets/js/app/utils/number-utils.js');
  const { getFiniteMinMax, std } = await import(
    '../assets/js/app/analysis/shared/number-utils.js'
  );
  const { DistinctValueIndex, MAX_TABULATED_DISTINCT_VALUES } = await import(
    '../assets/js/app/analysis/operations/math-utils.js'
  );
  function weightedSupport(data) {
    const index = new DistinctValueIndex();
    const counts = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
    for (let i = 0; i < data.length; i++) {
      const number = index.numberOf(data[i]);
      if (number === -1) return { values: data, weights: new Float64Array(data.length).fill(1) };
      counts[number] += 1;
    }
    return { values: index.values.subarray(0, index.size), weights: counts.subarray(0, index.size) };
  }
  function kernelDensity(data, bandwidth = 'auto', nPoints = 100) {
    if (!data || data.length === 0) return { x: [], y: [] };
    const validData = Array.from(data).filter(isFiniteNumber);
    if (validData.length === 0) return { x: [], y: [] };
    const n = validData.length;
    const { min, max } = getFiniteMinMax(validData);
    const range = max - min;
    if (range === 0) return { x: [min], y: [1] };
    let h = bandwidth;
    if (bandwidth === 'auto') {
      h = 1.06 * std(validData) * pow(n, -0.2);
      if (h <= 0 || !Number.isFinite(h)) h = range / 10;
    }
    const padding = h * 3;
    const x = [];
    const step = (range + 2 * padding) / (nPoints - 1);
    for (let i = 0; i < nPoints; i++) x.push(min - padding + i * step);
    const { values: support, weights } = weightedSupport(validData);
    const y = x.map(xi => {
      let sum = 0;
      for (let k = 0; k < support.length; k++) {
        const u = (xi - support[k]) / h;
        sum += weights[k] * (exp(-0.5 * u * u) / Math.sqrt(2 * Math.PI));
      }
      return sum / (n * h);
    });
    return { x, y };
  }
  const finite = values.filter(v => typeof v === 'number' && Number.isFinite(v));
  let { x, y } = kernelDensity(finite, 'auto');
  if (bandwidthMult !== 1 && finite.length > 0) {
    const h = 1.06 * std(finite) * pow(finite.length, -0.2) * bandwidthMult;
    ({ x, y } = kernelDensity(finite, h));
  }
  return { x, y };
}

test('density curves are bit-identical to the double computation and computed once', async () => {
  const { default: densityplot } = await import(
    '../assets/js/app/analysis/plots/types/densityplot.js'
  );
  const random = lcg(19);
  const quantized = Float32Array.from({ length: 4000 }, () => (
    random() < 0.6 ? 0 : Math.fround(Math.round(random() * 254) * (2.9 / 254))
  ));
  const continuous = Float32Array.from({ length: 3000 }, () => Math.fround(random() * 4 - 2));
  continuous[7] = NaN;
  // More distinct values than the tabulation bound: summed value by value,
  // over the page's own Float32 values with unit weights.
  const distinct = Float32Array.from({ length: 6000 }, () => Math.fround(random() * 8 - 4));
  const pageData = [
    { pageId: 'q', pageName: 'Q', values: quantized },
    { pageId: 'c', pageName: 'C', values: continuous },
    { pageId: 'h', pageName: 'H', values: distinct },
    { pageId: 'e', pageName: 'E', values: new Float32Array(0) },
  ];
  for (const [bandwidth, mult] of [['auto', 1], ['narrow', 0.5], ['wide', 2]]) {
    const options = { ...densityplot.defaultOptions, bandwidth };
    const traces = densityplot.buildTraces(pageData, options, null);
    assert.equal(traces.length, 3);
    for (const [index, trace] of traces.entries()) {
      const expected = await legacyDensity(Array.from(pageData[index].values), mult);
      assert.equal(trace.x.length, expected.x.length);
      for (let i = 0; i < expected.x.length; i++) {
        assert.ok(Object.is(trace.x[i], expected.x[i]), `${bandwidth} ${trace.name} x${i}`);
        assert.ok(Object.is(trace.y[i], expected.y[i]), `${bandwidth} ${trace.name} y${i}`);
      }
    }
    // A redraw for an option that does not touch the curve reuses it.
    const again = densityplot.buildTraces(pageData, { ...options, fillOpacity: 80, logY: true }, null);
    assert.equal(again[0].x, traces[0].x);
    assert.equal(again[0].y, traces[0].y);
    const csv = densityplot.exportCSV(pageData, options);
    assert.equal(csv.rows.length, traces.reduce((sum, trace) => sum + trace.x.length, 0));
    assert.equal(csv.rows[0].density, traces[0].y[0].toFixed(6));
  }
});

test('a density, a histogram, a scatter\'s density, a category count, a box, a violin and order statistics computed in slices are the whole run, to the bit; a cancelled run stops at a pause', async () => {
  const { densitySteps, densityCurveOrPlan } = await import('../assets/js/app/analysis/plots/density-curve.js');
  const { histogramSampleSteps, histogramSamples } = await import('../assets/js/app/analysis/plots/plotly-histogram-bins.js');
  const { plotlyBoxCalc, plotlyBoxCalcSteps } = await import('../assets/js/app/analysis/plots/plotly-box-statistics.js');
  const { plotlyViolinDensitySteps, plotlyViolinSteps } = await import('../assets/js/app/analysis/plots/plotly-violin-density.js');
  const { finishSteps, finishStepsInSlices } = await import('../assets/js/app/analysis/shared/concurrency-utils.js');
  const { PARALLEL_MIN_KERNEL_TERMS } = await import('../assets/js/app/analysis/plots/types/densityplot.js');
  const random = lcg(23);
  // Every value distinct (the kernel over every value), and a few hundred distinct values (the weighted support).
  const distinct = Float32Array.from({ length: 9_000 }, () => Math.fround(random() * 8 - 4));
  distinct[11] = NaN;
  const tabulated = Float32Array.from({ length: 30_000 }, () => Math.fround(Math.round(random() * 300) / 40));
  // A pause at every step: the most a slice can divide the work.
  let pauses = 0;
  const pauseEveryStep = () => {
    pauses += 1;
    return Promise.resolve();
  };
  for (const values of [distinct, tabulated]) {
    for (const mult of [1, 0.5, 2]) {
      pauses = 0;
      const sliced = await finishStepsInSlices(densitySteps(values, mult, PARALLEL_MIN_KERNEL_TERMS), { yieldIfSliceSpent: pauseEveryStep });
      assert.ok(pauses > 1, 'the work pauses');
      const whole = densityCurveOrPlan(values, mult, PARALLEL_MIN_KERNEL_TERMS);
      assert.ok(Object.is(sliced.mean, whole.mean));
      assert.equal(sliced.curve.x.length, whole.curve.x.length);
      for (let i = 0; i < whole.curve.x.length; i++) {
        assert.ok(Object.is(sliced.curve.x[i], whole.curve.x[i]), `x${i}`);
        assert.ok(Object.is(sliced.curve.y[i], whole.curve.y[i]), `y${i}`);
      }
    }
  }
  pauses = 0;
  const slicedHistogram = await finishStepsInSlices(histogramSampleSteps([distinct, tabulated], 30), { yieldIfSliceSpent: pauseEveryStep });
  assert.ok(pauses > 1, 'the histogram pauses');
  assert.deepEqual(slicedHistogram, histogramSamples([distinct, tabulated], 30));
  const { scatterDensity, scatterDensitySteps } = await import('../assets/js/app/analysis/plots/plotly-density-bins.js');
  // A categorical page's labels counted in slices are the counts of one pass, in first-occurrence order, and kept.
  const { categoryCounts, categoryCountsSteps, hasCategoryCounts } = await import('../assets/js/app/analysis/shared/category-counts.js');
  const labels = Array.from(tabulated, v => `T${Math.round(v * 3) % 41}`);
  const recounted = new Map();
  for (const label of labels) recounted.set(label, (recounted.get(label) ?? 0) + 1);
  assert.equal(hasCategoryCounts(labels), false);
  pauses = 0;
  const counted = await finishStepsInSlices(categoryCountsSteps(labels), { yieldIfSliceSpent: pauseEveryStep });
  assert.ok(pauses > 0, 'the count pauses');
  assert.deepEqual([...counted], [...recounted]);
  assert.ok(hasCategoryCounts(labels) && categoryCounts(labels) === counted, 'the count is kept');
  const along = tabulated.map(v => v * 0.4 + random());
  for (const logX of [false, true]) {
    const options = { logX, logY: false, sampleSize: 500, fit: { slope: 0.4, intercept: 2 } };
    pauses = 0;
    const slicedDensity = await finishStepsInSlices(scatterDensitySteps(tabulated, along, options), { yieldIfSliceSpent: pauseEveryStep });
    assert.ok(pauses > 2, 'the scatter density pauses');
    assert.deepEqual(slicedDensity, scatterDensity(tabulated, along, options));
  }
  // A box and a violin: over every value, and over a few hundred runs of
  // equal values (the violin's windowed kernel), signed zeros among them.
  const signedZeros = tabulated.map((v, i) => (i % 9 === 0 ? -0 : v));
  for (const values of [distinct.filter(Number.isFinite), signedZeros]) {
    pauses = 0;
    assert.deepEqual(await finishStepsInSlices(plotlyBoxCalcSteps(values), { yieldIfSliceSpent: pauseEveryStep }), plotlyBoxCalc(values));
    assert.ok(pauses > 2, 'the box pauses');
    pauses = 0;
    const plan = await finishStepsInSlices(plotlyViolinSteps(values), { yieldIfSliceSpent: pauseEveryStep });
    assert.deepEqual(plan, finishSteps(plotlyViolinSteps(values)));
    const { kernel, grid } = plan;
    const density = await finishStepsInSlices(plotlyViolinDensitySteps(kernel, grid, 0, grid.count), { yieldIfSliceSpent: pauseEveryStep });
    assert.deepEqual(density, finishSteps(plotlyViolinDensitySteps(kernel, grid, 0, grid.count)));
    assert.ok(pauses > grid.count, 'the violin pauses at every grid point');
  }

  // Order statistics of a long column: of values all distinct (sorted), as float32 and as 64-bit numbers, and of a few hundred (a tabulation).
  const { selectSorted, selectSortedSteps } = await import('../assets/js/app/analysis/operations/math-utils.js');
  for (const values of [Float32Array.from({ length: 80_000 }, () => Math.fround(random() * 8 - 4)), Float64Array.from({ length: 80_000 }, () => random() * 8 - 4), Float32Array.from({ length: 80_000 }, (_, i) => tabulated[i % tabulated.length])]) {
    const positions = [0, 20_000, 39_999, 40_000, 79_999];
    pauses = 0;
    assert.deepEqual(await finishStepsInSlices(selectSortedSteps(values, positions), { yieldIfSliceSpent: pauseEveryStep }), selectSorted(values, positions));
    assert.ok(pauses >= 5, 'the order statistics pause within the column');
  }

  const controller = new AbortController();
  let reached = 0;
  const cancelAtThird = () => {
    reached += 1;
    if (reached === 3) controller.abort();
    return Promise.resolve();
  };
  await assert.rejects(
    finishStepsInSlices(densitySteps(distinct, 1, PARALLEL_MIN_KERNEL_TERMS), { yieldIfSliceSpent: cancelAtThird, signal: controller.signal }),
    { name: 'AbortError' }
  );
  assert.equal(reached, 3, 'no step runs after the pause that saw the cancellation');
  const boxController = new AbortController();
  reached = 0;
  const cancelBoxAtSecond = () => {
    reached += 1;
    if (reached === 2) boxController.abort();
    return Promise.resolve();
  };
  await assert.rejects(
    finishStepsInSlices(plotlyBoxCalcSteps(tabulated), { yieldIfSliceSpent: cancelBoxAtSecond, signal: boxController.signal }),
    { name: 'AbortError' }
  );
  assert.equal(reached, 2, 'no step of the box runs after the pause that saw the cancellation');
});

test('a page share runs each page\'s steps in one slice series, skips a page a run beside it finished, and stops when cancelled', async () => {
  const { finishEachInSlices } = await import('../assets/js/app/analysis/shared/concurrency-utils.js');
  const started = [];
  function* stepsOf(item) {
    started.push(item);
    yield;
    return item * 10;
  }
  // The second page is finished by a run beside this one once the first is under way.
  const done = new Set();
  const results = await finishEachInSlices([1, 2, 3], item => {
    if (item === 1) done.add(2);
    return stepsOf(item);
  }, { isDone: item => done.has(item) });
  assert.deepEqual(results, [10, undefined, 30]);
  assert.deepEqual(started, [1, 3], 'a finished page\'s steps never start');
  assert.deepEqual(await finishEachInSlices([], stepsOf), []);
  const controller = new AbortController();
  const cancelled = finishEachInSlices([4], stepsOf, { signal: controller.signal });
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  assert.equal(started.includes(4), false, 'a share cancelled before its first slice starts nothing');
});

test('tasks in lanes: so many at once, the first run\'s before a later one\'s, and one that fails leaves the others theirs', async () => {
  const { createTaskLanes } = await import('../assets/js/app/analysis/shared/concurrency-utils.js');
  const inLane = createTaskLanes(2);
  const [started, ends] = [[], new Map()];
  const ask = (rank, name) => inLane(rank, () => { started.push(name); return new Promise((resolve, reject) => ends.set(name, { resolve, reject })); });
  const settled = async () => { for (let turn = 0; turn < 8; turn++) await null; };
  const answers = [ask(1, 'b1'), ask(1, 'b2'), ask(1, 'b3'), ask(2, 'c1'), ask(0, 'a1'), ask(0, 'a2')];
  const failed = assert.rejects(answers[1], /no room/);
  assert.deepEqual(started, ['b1', 'b2']);
  ends.get('b2').reject(new Error('no room'));
  await settled();
  assert.deepEqual(started, ['b1', 'b2', 'a1']);
  for (const name of ['a1', 'b1', 'a2', 'b3', 'c1']) {
    ends.get(name).resolve(name);
    await settled();
  }
  await failed;
  assert.deepEqual(started, ['b1', 'b2', 'a1', 'a2', 'b3', 'c1']);
  assert.deepEqual(await Promise.all(answers.toSpliced(1, 1)), ['b1', 'b3', 'c1', 'a1', 'a2']);
  await assert.rejects(inLane(0, () => { throw new Error('at its start'); }), /at its start/);
  assert.throws(() => createTaskLanes(0), TypeError);
});

test('kernel density slices computed apart join into the one-thread curve', async () => {
  const { executeOperation } = await import('../assets/js/app/analysis/operations/operation-handlers.js');
  const { OperationType } = await import('../assets/js/app/analysis/operations/operations.js');
  const { kernelDensityAt } = await import('../assets/js/app/analysis/operations/math-utils.js');
  const random = lcg(77);
  const support = Float64Array.from({ length: 5000 }, () => Math.fround(random() * 6 - 3));
  const weights = new Float64Array(support.length).fill(1);
  const xs = Float64Array.from({ length: 100 }, (_, i) => -3.5 + i * 0.07);
  const whole = kernelDensityAt(support, weights, xs, 0.11, support.length);
  const joined = new Float64Array(xs.length);
  for (let start = 0; start < xs.length; start += 13) {
    const { density } = executeOperation(OperationType.COMPUTE_KERNEL_DENSITY, {
      support, weights, xs: xs.slice(start, start + 13), bandwidth: 0.11, count: support.length,
    });
    joined.set(density, start);
  }
  for (let i = 0; i < xs.length; i++) assert.ok(Object.is(joined[i], whole[i]), `point ${i}`);
  assert.throws(
    () => executeOperation(OperationType.COMPUTE_KERNEL_DENSITY, {
      support: [1], weights, xs, bandwidth: 1, count: 1,
    }),
    { code: 'density-support' }
  );
  assert.throws(
    () => executeOperation(OperationType.COMPUTE_KERNEL_DENSITY, {
      support, weights, xs, bandwidth: 0, count: 1,
    }),
    { code: 'density-bandwidth' }
  );
});

test('a grid is cut among any number of workers into ranges that hold a point each and cover it once', async () => {
  const { evenRanges } = await import('../assets/js/app/analysis/shared/concurrency-utils.js');
  for (const count of [1, 2, 13, 100, 113, 200, 512]) {
    for (let workers = 1; workers <= 254; workers++) {
      const ranges = evenRanges(count, workers);
      const sizes = ranges.map(([from, to]) => to - from);
      const what = `${count} points on ${workers} workers`;
      assert.equal(ranges.length, Math.min(count, workers), what);
      assert.deepEqual([ranges[0][0], ranges.at(-1)[1]], [0, count], what);
      assert.ok(ranges.every(([from], index) => index === 0 || from === ranges[index - 1][1]), `${what}: each starts where the one before ends`);
      assert.ok(Math.min(...sizes) >= 1 && Math.max(...sizes) - Math.min(...sizes) <= 1, `${what}: ${sizes}`);
    }
  }
});

test('order statistics are selected, not sorted, and stay the sorted values', async () => {
  const { median } = await import('../assets/js/app/analysis/shared/number-utils.js');
  const { PlotFactory } = await import('../assets/js/app/analysis/plots/plot-factory.js');
  const random = lcg(5150);
  const sortedMedian = values => {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  };
  for (const length of [1, 2, 3, 10, 999, 5000, 5001]) {
    for (const values of [
      Array.from({ length }, () => Math.fround(random() * 100 - 50)),
      Float32Array.from({ length }, () => Math.round(random() * 7) / 4),
    ]) {
      assert.ok(Object.is(median(values), sortedMedian(values)), `median of ${length}`);
    }
  }
  const values = Float32Array.from({ length: 4001 }, () => Math.fround(random() * 9));
  const { rows } = PlotFactory.exportDistributionCSV(
    [{ pageId: 'p', pageName: 'P', values, variableInfo: { name: 'v' } }],
    { metadata: { plotType: 'boxplot' } }
  );
  const sorted = Array.from(values).sort((a, b) => a - b);
  const n = sorted.length;
  assert.equal(rows[0].min, sorted[0].toFixed(4));
  assert.equal(rows[0].q1, sorted[Math.floor(n * 0.25)].toFixed(4));
  assert.equal(rows[0].median, sortedMedian(sorted).toFixed(4));
  assert.equal(rows[0].q3, sorted[Math.floor(n * 0.75)].toFixed(4));
  assert.equal(rows[0].max, sorted[n - 1].toFixed(4));
});
