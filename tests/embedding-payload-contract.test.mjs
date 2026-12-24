/**
 * Embedding and vector payloads made in the reader worker
 * (`data/embedding-payload.js`): one pass of checks and bounds, one pass of
 * float32 output, the refusals `prepare()` makes of the same array, the same
 * coordinates the app has always shown, and the vectors scaled once. A row
 * holding NaN or an infinity is a cell the array does not place: NaN on
 * every axis, left out of the bounds and the transform, counted and the
 * first named; only an array placing no cell is refused for it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  EmbeddingPayloads,
  UNPLACED_CELLS_NAMED,
  vectorPayloadOf,
} from '../assets/js/data/embedding-payload.js';
import { EmbeddingLoadError } from '../assets/js/data/data-mapping-candidates.js';
import { readPositionBounds, normalizePositions } from '../assets/js/data/position-layout.js';
import { embeddingPayload, payloadsOver as payloadsOfArrays } from './helpers/embedding-payload.mjs';

function bits(values) {
  return Array.from(new Uint32Array(values.buffer, values.byteOffset, values.length));
}

/** The format's rule, written out: centered per axis, one 2 / max range scale, float32 once. */
function formatRule(values, width) {
  const mins = new Array(width).fill(Infinity);
  const maxs = new Array(width).fill(-Infinity);
  values.forEach((value, index) => {
    mins[index % width] = Math.min(mins[index % width], value);
    maxs[index % width] = Math.max(maxs[index % width], value);
  });
  const maxRange = Math.max(...mins.map((min, axis) => maxs[axis] - min));
  const centers = mins.map((min, axis) => (min + maxs[axis]) / 2);
  return { positions: Float32Array.from(values, (value, index) => (value - centers[index % width]) * (2 / maxRange)), scale: 2 / maxRange, centers };
}

test('an array that cannot be drawn is refused for its first value past float32, for no placed cell or no variation', async () => {
  const cases = [
    // A cell whose row holds NaN or an infinity has no place, and is no refusal.
    [[0, 0, Number.NaN, 1, 2, 3], 2, null],
    [[Number.POSITIVE_INFINITY, 0, 0, 1, 2, 2], 2, null],
    [[0, 0, 0, Number.NEGATIVE_INFINITY, 1, 1], 2, null],
    [[Number.NaN, 0, Number.NaN, Number.NaN], 2, "every cell's coordinates are missing (NaN or infinite)"],
    [[1e308, 0, 0, 1], 2, 'not representable as float32 at cell 0'],
    [[Number.NaN, 0, 1e308, 0, 1, 1], 2, 'not representable as float32 at cell 1'],
    [[0, 0, 1e-60, 1], 2, 'not representable as float32 at cell 1'],
    [[2, 3, 2, 3], 2, 'no coordinate variation'],
    [[1, 2, 3], 1, null],
  ];
  for (const [values, width, defect] of cases) {
    for (const Type of [Float64Array, Float32Array]) {
      const array = Type.from(values);
      if (Type === Float32Array && !values.every(value => Object.is(Math.fround(value), value) || Number.isNaN(value))) continue;
      assert.equal((await embeddingPayload(array, width, true)).defect, defect, `${values} normalized`);
      // Kept as stored, a constant layout is shown (at unit range).
      assert.equal((await embeddingPayload(array, width, false)).defect, defect === 'no coordinate variation' ? null : defect, `${values} as stored`);
    }
  }
});

test('normalized coordinates follow the format rule bit for bit, with the transform from the stored ones and exact bounds', async () => {
  const raw = Float64Array.from([0.1, -3, 7.25, 2, -1.5, 9, 4.125, 0.3, 1e-3, -2.5, 6, 6]);
  for (const width of [1, 2, 3]) {
    const payload = await embeddingPayload(raw, width, true);
    const rule = formatRule(raw, width);
    assert.deepEqual(bits(payload.positions), bits(rule.positions), `${width}D`);
    // What a figure's axes and a file's centroids map the stored coordinates by: the rule's centre and scale.
    assert.deepEqual(payload.transform, { center: [0, 1, 2].map(axis => rule.centers[axis] ?? 0), scale: rule.scale });
    raw.forEach((value, index) => {
      const { center, scale } = payload.transform;
      assert.equal(Math.fround((value - center[index % width]) * scale), payload.positions[index], `${width}D value ${index}`);
    });
    assert.deepEqual(payload.bounds, structuredClone(readPositionBounds(new Float32Array(payload.positions), width)));
    // The payload is a fixed point of fitting it to the view.
    assert.deepEqual(normalizePositions(new Float32Array(payload.positions), width), { center: [0, 0, 0], scale: 1 });
  }
});

test('coordinates kept as stored are fitted exactly as the renderer fits any coordinates', async () => {
  const raw = Float64Array.from([0.1, -3, 7.25, 2, -1.5, 9, 4.125, 0.3]);
  const payload = await embeddingPayload(raw, 2, false);
  const expected = Float32Array.from(raw);
  const transform = normalizePositions(expected, 2);
  assert.deepEqual(bits(payload.positions), bits(expected));
  assert.deepEqual(payload.transform, transform);
  // A constant layout is shown, not refused, at unit range.
  assert.equal((await embeddingPayload(Float32Array.from([2, 3, 2, 3]), 2, false)).defect, null);
});

test('vectors are scaled once, as the coordinates they move were', async () => {
  const embedding = Float64Array.from([0, 0, 4, 2, 2, 1]);
  const raw = Float64Array.from([0.1, 0.2, -0.3, 0.4, 3, -4]);
  const normalized = payloadsOfArrays({ X: { values: embedding, width: 2 }, V: { values: raw, width: 2 } });
  const scaled = await normalized.vectors('V', [0, 1], { key: 'X', columns: [0, 1] }, true);
  assert.deepEqual(bits(scaled.vectors), bits(Float32Array.from(raw, value => value * formatRule(embedding, 2).scale)));
  assert.equal(scaled.maxMagnitude, Math.hypot(scaled.vectors[4], scaled.vectors[5]));

  const asStored = payloadsOfArrays({ X: { values: embedding, width: 2 }, V: { values: raw, width: 2 } });
  const own = await asStored.embedding('X', [0, 1], false);
  const stored = await asStored.vectors('V', [0, 1], { key: 'X', columns: [0, 1] }, false);
  assert.deepEqual(bits(stored.vectors), bits(Float32Array.from(raw, value => Math.fround(value) * own.transform.scale)));
});

test('a vector a value cannot be drawn is named before any overflow; a NaN row is a cell without a vector', () => {
  const transform = { scales: [1e300, 1e300], roundFirst: false };
  const overflow = vectorPayloadOf(Float64Array.from([1, 2, 0, 0]), 2, transform);
  assert.equal(overflow.overflow, 0);
  const named = vectorPayloadOf(Float64Array.from([1, 2, 1e300, 0]), 2, transform);
  assert.equal(named.defect, 'not representable as float32 at cell 1');
  assert.equal(named.overflow, null);
  const gaps = vectorPayloadOf(Float64Array.from([3, 4, Number.NaN, 0, 0, Infinity, 1, 0]), 2, { scales: [2, 2], roundFirst: false });
  assert.deepEqual(Array.from(gaps.vectors), [6, 8, NaN, NaN, NaN, NaN, 2, 0]);
  assert.equal(gaps.unplacedCount, 2);
  assert.deepEqual(gaps.firstUnplaced, [1, 2]);
  assert.equal(gaps.maxMagnitude, 10);
});

test('cells an embedding does not place are NaN on every axis, outside the bounds and the transform', async () => {
  // Rows 1 and 3 unplaced (NaN in one axis, an infinity in the other).
  const raw = Float64Array.from([0, 0, Number.NaN, 5, 4, 2, 1e9, Infinity, 2, 1]);
  const placed = Float64Array.from([0, 0, 4, 2, 2, 1]);
  for (const normalize of [true, false]) {
    const payload = await embeddingPayload(raw, 2, normalize);
    const reference = await embeddingPayload(placed, 2, normalize);
    assert.equal(payload.defect, null);
    assert.deepEqual(payload.transform, reference.transform, 'the placed cells alone set the transform');
    assert.deepEqual(payload.bounds, reference.bounds);
    const shown = Array.from(payload.positions);
    assert.deepEqual([shown.slice(0, 2), shown.slice(4, 6), shown.slice(8, 10)], [0, 1, 2].map(i => Array.from(reference.positions.slice(i * 2, i * 2 + 2))));
    assert.ok([2, 3, 6, 7].every(i => Number.isNaN(shown[i])), 'every axis of an unplaced cell is NaN');
    assert.equal(payload.unplacedCount, 2);
    assert.deepEqual(payload.unplacedNames, ['cell1', 'cell3']);
  }
  // At most UNPLACED_CELLS_NAMED are named; all are counted.
  const many = await embeddingPayload(Float64Array.from([0, 0, NaN, NaN, NaN, 1, NaN, NaN, 1, 1, NaN, NaN, 2, 2]), 2, true);
  assert.equal(many.unplacedCount, 4);
  assert.deepEqual(many.unplacedNames, ['cell1', 'cell2', 'cell3'].slice(0, UNPLACED_CELLS_NAMED));
  assert.equal((await embeddingPayload(Float64Array.from([NaN, NaN]), 2, true)).defect, "every cell's coordinates are missing (NaN or infinite)");
});

function payloadsOver(arrays) {
  const reads = [];
  let generation = 0;
  const payloads = new EmbeddingPayloads(async (key, columns, { rows } = {}) => {
    reads.push(key);
    const { values, width } = arrays[key];
    const [start, end] = rows ?? [0, values.length / width];
    return Float64Array.from({ length: (end - start) * columns.length }, (_, index) =>
      values[(start + Math.floor(index / columns.length)) * width + columns[index % columns.length]]);
  }, { cellNames: async cells => cells.map(cell => `cell${cell}`), cellCount: () => 3, generation: () => generation });
  return { payloads, reads, advance: () => { generation++; } };
}

const ARRAYS = {
  X_umap: { values: [0, 0, 4, 2, 2, 1], width: 2 },
  velocity_umap: { values: [1, 1, 2, 2, 3, 3], width: 2 },
  X_bad: { values: [0, 0, 1e300, 1, 1, 1], width: 2 },
};
const UMAP = { key: 'X_umap', columns: [0, 1] };

test('a vector field reuses its embedding\'s transform, and an embedding read for a vector field is handed on', async () => {
  const shown = payloadsOver(ARRAYS);
  await shown.payloads.embedding('X_umap', [0, 1], true);
  await shown.payloads.vectors('velocity_umap', [0, 1], UMAP, true);
  assert.deepEqual(shown.reads, ['X_umap', 'velocity_umap'], 'the embedding is read once');

  const first = payloadsOver(ARRAYS);
  const vectors = await first.payloads.vectors('velocity_umap', [0, 1], UMAP, true);
  const embedding = await first.payloads.embedding('X_umap', [0, 1], true);
  assert.deepEqual([...first.reads].sort(), ['X_umap', 'velocity_umap']);
  assert.deepEqual(Array.from(vectors.vectors), [0.5, 0.5, 1, 1, 1.5, 1.5]);
  assert.deepEqual(Array.from(embedding.positions), [-1, -0.5, 1, 0.5, 0, 0]);

  // A cleared reader forgets the transform: its vectors read the embedding again.
  first.advance();
  await first.payloads.vectors('velocity_umap', [0, 1], UMAP, true);
  assert.equal(first.reads.filter(key => key === 'X_umap').length, 2);
});

test('refusals arrive as the errors the adapter passes on', async () => {
  const { payloads } = payloadsOver({
    ...ARRAYS,
    velocity_bad: { values: [1, 1, 1e300, 2, 3, 3], width: 2 },
    velocity_none: { values: [NaN, 1, NaN, NaN, Infinity, 0], width: 2 },
    velocity_gaps: { values: [1, 1, NaN, 2, 3, 3], width: 2 },
  });
  await assert.rejects(payloads.embedding('X_bad', [0, 1], true), error =>
    error instanceof EmbeddingLoadError && error.reason === 'not representable as float32 at cell 1' && error.key === 'X_bad');
  await assert.rejects(payloads.vectors('velocity_bad', [0, 1], UMAP, true),
    { name: 'MappingLoadError', key: 'velocity_bad', reason: 'not representable as float32 at cell 1' });
  await assert.rejects(payloads.vectors('velocity_none', [0, 1], UMAP, true),
    { name: 'MappingLoadError', key: 'velocity_none', reason: "every cell's vector is missing (NaN or infinite)" });
  await assert.rejects(payloads.vectors('velocity_umap', [0, 1], { key: 'X_bad', columns: [0, 1] }, true), EmbeddingLoadError);
  const gaps = await payloads.vectors('velocity_gaps', [0, 1], UMAP, true);
  assert.equal(gaps.unplacedCount, 1);
  assert.deepEqual(gaps.unplacedNames, ['cell1'], 'the first cells without a vector, by obs name');
  // Rows of an opening grown in place that are all unplaced are not refused.
  const rows = await payloads.vectors('velocity_none', [0, 1], UMAP, true, { rows: [0, 2] });
  assert.equal(rows.unplacedCount, 2);
});

test('every payload the page reads names its unplaced cells by obs name, and never hands on open-cell positions', async () => {
  const arrays = { ...ARRAYS, X_gaps: { values: [0, 0, NaN, NaN, 2, 1], width: 2 } };
  // A whole read: counted, named by obs name (`unplacedNames`), and the
  // open-cell positions it found them by (`firstUnplaced`) stay in the reader.
  const whole = await payloadsOver(arrays).payloads.embedding('X_gaps', [0, 1], true);
  assert.equal(whole.unplacedCount, 1);
  assert.deepEqual(whole.unplacedNames, ['cell1']);
  assert.equal(Object.hasOwn(whole, 'firstUnplaced'), false);
  // Rows of an opening grown in place, in the frame of the cells before:
  // cell 1 of the store is named, not row 0 of the rows read.
  const grown = payloadsOver(arrays);
  await grown.payloads.embedding('X_gaps', [0, 1], true);
  const rows = await grown.payloads.embedding('X_gaps', [0, 1], true, { rows: [1, 3] });
  assert.equal(rows.unplacedCount, 1);
  assert.deepEqual(rows.unplacedNames, ['cell1']);
  assert.equal(Object.hasOwn(rows, 'firstUnplaced'), false);
  // An embedding read for a vector field and handed on is named the same.
  const handed = payloadsOver({ ...arrays, velocity_gaps: { values: [1, 1, 2, 2, 3, 3], width: 2 } });
  await handed.payloads.vectors('velocity_gaps', [0, 1], { key: 'X_gaps', columns: [0, 1] }, true);
  const after = await handed.payloads.embedding('X_gaps', [0, 1], true);
  assert.deepEqual(handed.reads.filter(key => key === 'X_gaps').length, 1, 'read once, handed on');
  assert.deepEqual(after.unplacedNames, ['cell1']);
  assert.equal(Object.hasOwn(after, 'firstUnplaced'), false);
});
