/**
 * Per-cell arrays larger than one ArrayBuffer (`utils/large-arrays.js`).
 *
 * An engine grants one ArrayBuffer up to a size of its own; a WebAssembly
 * memory holds 2^32 bytes, and a 64-bit one more. An array the engine
 * refuses is made in a memory, and since a memory's buffer
 * can be neither transferred nor cloned piecemeal, it crosses threads in
 * pieces. Here every seam is driven at sizes that fit, with the refusal made
 * by a typed array type that refuses lengths past a small cap (the engine's
 * rule, at a size a test can afford), and with pieces of a few cells:
 *
 * - the allocator falls back to a memory exactly when the engine refuses;
 * - pieces sent by `PieceSender` (the reader, generator and figure-export
 *   seams) assemble into the same array, in a record, at any depth;
 * - embeddings and vector fields are read by row range and made in pieces
 *   (a float64 `obsm`, as a Seurat or float64 AnnData stores it), bit-equal
 *   to one whole read, with defects numbered as a whole read numbers them;
 * - CPU consumers read memory-backed positions as they read any other: the
 *   spatial tree and draw order (tree worker), the cell-order digest
 *   (sessions), the bounds and the in-place resize of layouts.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ARRAY_PIECE_BYTES,
  ArrayAssembly,
  MEMORY_MAX_BYTES,
  PieceReceiver,
  PieceSender,
  allocateInMemory,
  allocateLargeArray,
  arrayPieces,
  canTransfer,
  copyLargeArray,
  isMemoryBacked,
  makeMemory,
  pieceElements,
  placeArrays,
  wideMemoryAvailable,
  allocateTypedArray,
} from '../assets/js/utils/large-arrays.js';
import { COORDINATE_PIECE_CELLS, EmbeddingPayloads } from '../assets/js/data/embedding-payload.js';
import { buildSpatialTreeJob } from '../assets/js/rendering/high-perf/spatial-tree-job.js';
import { cellOrderDigest } from '../assets/js/data/cell-order-digest.js';
import { readPositionBounds } from '../assets/js/data/position-layout.js';

/** A Float32Array type whose engine refuses more than `cap` elements, as an engine refuses past what it grants one ArrayBuffer. */
function cappedType(Base, cap) {
  return class Capped extends Base {
    constructor(...args) {
      if (args.length === 1 && typeof args[0] === 'number' && args[0] > cap) {
        throw new RangeError('Array buffer allocation failed');
      }
      super(...args);
    }
  };
}

test('an array the engine refuses is made in a WebAssembly memory, any other in an ArrayBuffer', () => {
  const Capped = cappedType(Float32Array, 1000);
  const small = allocateLargeArray(Capped, 1000);
  assert.equal(isMemoryBacked(small), false);
  assert.equal(canTransfer(small), true);
  const large = allocateLargeArray(Capped, 1001);
  assert.equal(isMemoryBacked(large), true);
  assert.equal(large.length, 1001);
  assert.ok(large instanceof Float32Array);
  assert.ok(large.every(value => value === 0), 'zeroed as an ArrayBuffer is');
  // Never grown, so it stays attached; it cannot move by transfer.
  assert.equal(canTransfer(large), false);
  assert.throws(() => structuredClone(large, { transfer: [large.buffer] }));
  const Refusing = cappedType(Float64Array, 0);
  // Past a 32-bit memory: a 64-bit one where this engine makes them, else a refusal that says so.
  if (wideMemoryAvailable()) {
    const wide = allocateInMemory(Uint8Array, MEMORY_MAX_BYTES + 65536);
    wide[wide.length - 1] = 7;
    assert.equal(wide.length, MEMORY_MAX_BYTES + 65536);
    assert.equal(wide[wide.length - 1], 7);
    assert.equal(isMemoryBacked(wide), true);
    assert.equal(allocateLargeArray(Refusing, MEMORY_MAX_BYTES / 8 + 1).byteLength, MEMORY_MAX_BYTES + 8);
  } else {
    assert.throws(() => allocateInMemory(Float64Array, MEMORY_MAX_BYTES / 8 + 1), { code: 'array-memory-limit' });
    // With no memory to hold it, the engine's refusal of the array stands.
    assert.throws(() => allocateLargeArray(Refusing, MEMORY_MAX_BYTES / 8 + 1), /Array buffer allocation failed/);
  }
  const narrow = makeMemory(2);
  assert.equal(narrow.buffer.byteLength, 2 * 65536);
  assert.equal(makeMemory(1, { shared: true }).buffer instanceof SharedArrayBuffer, true);
});

test('allocateTypedArray takes the memory route and reports only a refusal of both', () => {
  const Capped = cappedType(Float32Array, 10);
  const array = allocateTypedArray(Capped, 64, 'Test positions');
  assert.equal(isMemoryBacked(array), true);
  const Refusing = cappedType(Float32Array, 0);
  assert.throws(
    // More than any memory of any engine holds.
    () => allocateTypedArray(Refusing, 2 ** 48, 'Test positions'),
    { code: 'allocation-refused' }
  );
});

test('a copy of a memory-backed array is a copy at any size', () => {
  const source = allocateInMemory(Float32Array, 9);
  source.set([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const copy = copyLargeArray(source);
  assert.notEqual(copy.buffer, source.buffer);
  assert.deepEqual(Array.from(copy), Array.from(source));
});

test('pieces are whole cells under ARRAY_PIECE_BYTES, and assemble in any order', () => {
  assert.equal(ARRAY_PIECE_BYTES, COORDINATE_PIECE_CELLS * 3 * 4, 'a piece is one point-store segment of 3-D positions');
  assert.equal(pieceElements(Float32Array, 3) % 3, 0);
  assert.equal(pieceElements(Float32Array, 2) * 4 <= ARRAY_PIECE_BYTES, true);
  const values = Float32Array.from({ length: 30 }, (_, i) => i * 0.5);
  const assembly = new ArrayAssembly(Float32Array, 30);
  assembly.put(12, values.slice(12, 30));
  assert.throws(() => assembly.result, { code: 'array-incomplete' });
  assembly.put(0, values.slice(0, 12));
  assert.deepEqual(Array.from(assembly.result), Array.from(values));
  // One piece that is the whole array is taken as it is.
  const whole = new ArrayAssembly(Float32Array, 30);
  whole.put(0, values);
  assert.equal(whole.result, values);
  assert.throws(() => new ArrayAssembly(Float32Array, 4).put(2, new Float32Array(3)), { code: 'array-piece-outside' });
  assert.throws(() => new ArrayAssembly(Float32Array, 4).put(0, new Uint8Array(4)), { code: 'array-piece-type' });
  // Pieces that overlap would fill the count and leave elements unfilled.
  const twice = new ArrayAssembly(Float32Array, 4);
  twice.put(0, new Float32Array(2));
  assert.throws(() => twice.put(1, new Float32Array(2)), { code: 'array-piece-overlap' });
  twice.put(2, new Float32Array(2));
  assert.equal(twice.result.length, 4);
  assert.deepEqual([...arrayPieces(values, 3)].map(piece => piece.offset), [0]);
});

test('a record with memory-backed arrays crosses as pieces and placeholders, and comes back equal', () => {
  const positions = allocateInMemory(Float32Array, 12);
  positions.set(Array.from({ length: 12 }, (_, i) => i + 0.25));
  const vectors = allocateInMemory(Float32Array, 6);
  vectors.set([1, 2, 3, 4, 5, 6]);
  const plain = Uint32Array.from([7, 8]);
  const posted = [];
  const sender = new PieceSender((piece, transfer) => {
    assert.equal(transfer.length, 1);
    assert.equal(transfer[0], piece.values.buffer);
    posted.push(structuredClone(piece, { transfer }));
  });
  const record = { positions, nested: { items: [{ vectors }] }, plain, n: 4 };
  const placed = placeArrays(record, view => sender.send(view));
  assert.deepEqual(placed.positions, { arrayPieces: 0 });
  assert.deepEqual(placed.nested.items[0].vectors, { arrayPieces: 1 });
  assert.equal(placed.plain, plain, 'a transferable array is left for the transfer list');
  assert.equal(record.positions, positions, 'the record itself is not changed');
  // Crosses (cloned here as postMessage would), then is assembled.
  const arrived = structuredClone(placed);
  const receiver = new PieceReceiver();
  for (const piece of posted) receiver.receive(piece);
  const resolved = receiver.resolve(arrived);
  assert.deepEqual(Array.from(resolved.positions), Array.from(positions));
  assert.deepEqual(Array.from(resolved.nested.items[0].vectors), Array.from(vectors));
  assert.deepEqual(Array.from(resolved.plain), [7, 8]);
  assert.equal(resolved.n, 4);
  // An array made piece by piece never exists whole on the sending side.
  const streamed = [];
  const stream = new PieceSender(piece => streamed.push(piece)).begin(Float32Array, 5);
  stream.put(0, Float32Array.from([1, 2]));
  stream.put(2, Float32Array.from([3, 4, 5]));
  const again = new PieceReceiver();
  for (const piece of streamed) again.receive(piece);
  assert.deepEqual(Array.from(again.resolve({ v: stream.result }).v), [1, 2, 3, 4, 5]);
  assert.throws(() => new PieceReceiver().resolve({ v: { arrayPieces: 3 } }), { code: 'array-pieces-missing' });
});

/**
 * An `obsm` reader over float64 values that records every row range it
 * read (as a Seurat reduction or a float64 AnnData `obsm` is read).
 */
function float64Obsm(arrays) {
  const reads = [];
  const read = async (key, columns, { rows = null } = {}) => {
    const { values, width } = arrays[key];
    const n = values.length / width;
    const [start, end] = rows ?? [0, n];
    reads.push({ key, rows: [start, end] });
    const out = new Float64Array((end - start) * columns.length);
    for (let row = start; row < end; row++) {
      columns.forEach((column, i) => { out[(row - start) * columns.length + i] = values[row * width + column]; });
    }
    return out;
  };
  return { read, reads };
}

/** A sink that takes each piece as the reader worker's does: transferred, so the caller's array is empty once it is put. */
function sinkRecorder() {
  const puts = [];
  const sinks = (ArrayType, length) => {
    const assembly = new ArrayAssembly(ArrayType, length);
    return {
      put(offset, values) {
        puts.push({ offset, length: values.length });
        assembly.put(offset, structuredClone(values, { transfer: [values.buffer] }));
      },
      get result() { return assembly.result; },
    };
  };
  return { sinks, puts };
}

test('a float64 obsm is read by row range and made in pieces, bit-equal to one whole read', async () => {
  const n = 11;
  const umap = Float64Array.from({ length: n * 3 }, (_, i) => Math.sin(i * 1.7) * 1e3 + i / 7);
  const velocity = Float64Array.from({ length: n * 3 }, (_, i) => Math.cos(i) / 3);
  const arrays = { X_umap: { values: umap, width: 3 }, velocity: { values: velocity, width: 3 } };
  const whole = float64Obsm(arrays);
  const pieced = float64Obsm(arrays);
  const reference = new EmbeddingPayloads(whole.read, { cellNames: async cells => cells.map(cell => `cell${cell}`), cellCount: () => n });
  const payloads = new EmbeddingPayloads(pieced.read, { cellNames: async cells => cells.map(cell => `cell${cell}`), cellCount: () => n, pieceCells: 4 });
  for (const normalize of [true, false]) {
    const expected = await new EmbeddingPayloads(whole.read, { cellNames: async cells => cells.map(cell => `cell${cell}`), cellCount: () => n }).embedding('X_umap', [0, 1, 2], normalize);
    const recorder = sinkRecorder();
    const got = await new EmbeddingPayloads(pieced.read, { cellNames: async cells => cells.map(cell => `cell${cell}`), cellCount: () => n, pieceCells: 4 })
      .embedding('X_umap', [0, 1, 2], normalize, { pieces: recorder.sinks });
    assert.deepEqual(new Uint32Array(got.positions.buffer, got.positions.byteOffset, got.positions.length),
      new Uint32Array(expected.positions.buffer, expected.positions.byteOffset, expected.positions.length), `normalize ${normalize}: same bits`);
    assert.deepEqual(got.bounds, expected.bounds);
    assert.deepEqual(got.transform, expected.transform);
    assert.deepEqual(recorder.puts, [{ offset: 0, length: 12 }, { offset: 12, length: 12 }, { offset: 24, length: 9 }], 'pieces of 4 cells, in order');
  }
  assert.ok(pieced.reads.every(read => read.rows[1] - read.rows[0] <= 4), 'no read of more than a piece');

  const expectedVectors = await reference.vectors('velocity', [0, 1, 2], { key: 'X_umap', columns: [0, 1, 2] }, true);
  const vectorRecorder = sinkRecorder();
  const gotVectors = await payloads.vectors('velocity', [0, 1, 2], { key: 'X_umap', columns: [0, 1, 2] }, true, { pieces: vectorRecorder.sinks });
  assert.deepEqual(vectorRecorder.puts.map(put => put.offset), [0, 12, 24]);
  assert.deepEqual(Array.from(gotVectors.vectors), Array.from(expectedVectors.vectors));
  assert.equal(gotVectors.maxMagnitude, expectedVectors.maxMagnitude);

  // Rows of an opening grown in place: pieces over the range, same frame.
  const rowRecorder = sinkRecorder();
  const rows = await payloads.embedding('X_umap', [0, 1, 2], true, { rows: [2, 11], pieces: rowRecorder.sinks });
  assert.deepEqual(rowRecorder.puts.map(put => put.offset), [0, 12, 24]);
  const all = await reference.embedding('X_umap', [0, 1, 2], true);
  assert.deepEqual(Array.from(rows.positions), Array.from(all.positions.subarray(6)));
});

test('a defect in a later piece is named by its cell in the whole array, and so is an unplaced cell', async () => {
  const n = 9;
  const values = Float64Array.from({ length: n * 2 }, (_, i) => i);
  values[7 * 2 + 1] = 1e300;
  const vectors = Float64Array.from({ length: n * 2 }, (_, i) => i);
  vectors[6 * 2] = -1e300;
  const gaps = Float64Array.from({ length: n * 2 }, (_, i) => i);
  gaps[5 * 2] = Number.NaN;
  gaps[8 * 2 + 1] = Infinity;
  const { read } = float64Obsm({
    X_bad: { values, width: 2 },
    X_ok: { values: Float64Array.from({ length: n * 2 }, (_, i) => i), width: 2 },
    X_gaps: { values: gaps, width: 2 },
    v: { values: vectors, width: 2 },
  });
  const payloads = new EmbeddingPayloads(read, { cellNames: async cells => cells.map(cell => `cell${cell}`), cellCount: () => n, pieceCells: 3 });
  await assert.rejects(payloads.embedding('X_bad', [0, 1], true), { key: 'X_bad', reason: 'not representable as float32 at cell 7' });
  await assert.rejects(payloads.embedding('X_bad', [0, 1], true, { rows: [3, 9] }), { key: 'X_bad', reason: 'not representable as float32 at cell 7' });
  await assert.rejects(payloads.vectors('v', [0, 1], { key: 'X_ok', columns: [0, 1] }, true), { key: 'v', reason: 'not representable as float32 at cell 6' });
  const placed = await payloads.embedding('X_gaps', [0, 1], true);
  assert.equal(placed.unplacedCount, 2);
  assert.deepEqual(placed.unplacedNames, ['cell5', 'cell8']);
  const later = await payloads.embedding('X_gaps', [0, 1], true, { rows: [6, 9] });
  assert.deepEqual([later.unplacedCount, later.unplacedNames], [1, ['cell8']]);
});

test('CPU consumers read memory-backed positions as any others', () => {
  const n = 500;
  const plain = Float32Array.from({ length: n * 3 }, (_, i) => Math.sin(i * 0.37) + (i % 3) * 0.1);
  const backed = copyLargeArray(plain);
  const memory = allocateInMemory(Float32Array, plain.length);
  memory.set(plain);
  assert.equal(isMemoryBacked(memory), true);
  assert.equal(cellOrderDigest(memory, 3), cellOrderDigest(plain, 3), 'session cell-order digest');
  assert.deepEqual(readPositionBounds(memory, 3), readPositionBounds(plain, 3), 'bounds');
  const request = positions => ({ positions, dimensionLevel: 3, maxPointsPerNode: 32, maxDepth: 12 });
  const fromMemory = buildSpatialTreeJob(request(memory));
  const fromPlain = buildSpatialTreeJob(request(backed));
  assert.deepEqual(Array.from(fromMemory.order.indices), Array.from(fromPlain.order.indices), 'tree draw order');
  // The tree worker assembles the slices it is sent into one array.
  const assembly = new ArrayAssembly(Float32Array, plain.length);
  for (let offset = 0; offset < plain.length; offset += 300) assembly.put(offset, plain.slice(offset, offset + 300));
  assert.deepEqual(Array.from(assembly.result), Array.from(plain));
});

test('the reader worker never copies a memory-backed reply array whole: it crosses in pieces', async () => {
  const { ownedBuffers } = await import('../assets/js/data/anndata-reader-worker.js');
  const positions = allocateInMemory(Float32Array, 7);
  positions.set([1, 2, 3, 4, 5, 6, 7]);
  const plain = Float32Array.from([8, 9]);
  const owned = ownedBuffers({ positions, part: plain.subarray(1) });
  assert.equal(owned.positions, positions, 'not copied (a copy would need one ArrayBuffer of its size)');
  assert.equal(owned.part.length, 1);
  assert.notEqual(owned.part.buffer, plain.buffer, 'a view of part of an ordinary buffer is still copied out');
});

test('an array the engine makes but does not transfer crosses in pieces, wherever a big array crosses', async t => {
  const { ownedBuffers } = await import('../assets/js/data/anndata-reader-worker.js');
  // As Chromium: buffers over a size of its own are refused in a transfer list, though it makes them.
  const { structuredClone: clone } = globalThis;
  let asked = 0;
  globalThis.structuredClone = (value, options) => {
    asked += 1;
    if (options?.transfer?.some(buffer => buffer.byteLength > ARRAY_PIECE_BYTES)) throw new RangeError('The ArrayBuffer/ArrayBufferView size exceeds the supported range.');
    return clone(value, options);
  };
  t.after(() => { globalThis.structuredClone = clone; });
  const largest = new Uint8Array(ARRAY_PIECE_BYTES);
  assert.equal(canTransfer(largest), true);
  assert.equal(asked, 0, 'a piece is always transferred: nothing to ask');
  const positions = new Uint8Array(ARRAY_PIECE_BYTES + 8);
  positions[0] = 3;
  positions[positions.length - 1] = 7;
  assert.equal(canTransfer(positions), false);
  assert.equal(ownedBuffers({ positions }).positions, positions);
  const posted = [];
  const sender = new PieceSender((piece, transfer) => posted.push(clone(piece, { transfer })));
  const placed = placeArrays({ positions, largest }, view => sender.send(view));
  assert.deepEqual(placed.positions, { arrayPieces: 0 });
  assert.equal(placed.largest, largest);
  assert.equal(asked, 1, 'asked once');
  assert.ok(posted.every(({ values }) => values.byteLength <= ARRAY_PIECE_BYTES));
  const receiver = new PieceReceiver();
  for (const piece of posted) receiver.receive(piece);
  const arrived = receiver.resolve(placed).positions;
  assert.deepEqual([arrived.length, arrived[0], arrived[arrived.length - 1]], [positions.length, 3, 7]);
});
