/**
 * A dataset's GPU stores can be allocated ahead of its publication
 * (`HighPerfRenderer.prepareDataStores`): WebGL reports a refused allocation
 * only through `getError`, which waits for the GPU, so it is read once the GPU
 * has made them (`settlePreparedDataStores`) and the publication itself reads
 * no error back. The positions are written ahead too, a part a task
 * (`fillPreparedDataStores`). The publication adopts exactly the stores made
 * for its size and dimension, writes into them what they do not hold yet, and
 * releases any it cannot use.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { HighPerfRenderer } from '../assets/js/rendering/high-perf-renderer.js';
import { SegmentedVertexArray } from '../assets/js/rendering/high-perf/point-store-segments.js';
import { bufferOf } from './helpers/point-stores.mjs';

function createRecordingGl({ refuse = null } = {}) {
  let nextId = 1;
  const calls = { bufferData: [], bufferSubData: [], texStorage3D: [], texSubImage3D: [], getError: 0, deleted: [], created: [] };
  let pendingError = 0;
  const gl = {
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    UNSIGNED_BYTE: 0x1401,
    RED: 0x1903,
    R8: 0x8229,
    NEAREST: 0x2600,
    CLAMP_TO_EDGE: 0x812f,
    TEXTURE_2D: 0x0de1,
    TEXTURE_2D_ARRAY: 0x8c1a,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    MAX_TEXTURE_SIZE: 0x0d33,
    MAX_ARRAY_TEXTURE_LAYERS: 0x88ff,
    NO_ERROR: 0,
    OUT_OF_MEMORY: 0x0505,
    createBuffer: () => {
      const handle = { id: nextId++, kind: 'buffer' };
      calls.created.push(handle);
      return handle;
    },
    createTexture: () => {
      const handle = { id: nextId++, kind: 'texture' };
      calls.created.push(handle);
      return handle;
    },
    createVertexArray: () => ({ id: nextId++, kind: 'vao' }),
    bindBuffer() {},
    bindTexture() {},
    bindVertexArray() {},
    enableVertexAttribArray() {},
    disableVertexAttribArray() {},
    vertexAttribPointer() {},
    texParameteri() {},
    bufferData(_target, dataOrSize, usage) {
      calls.bufferData.push({ size: typeof dataOrSize === 'number' ? dataOrSize : dataOrSize.byteLength, usage });
      if (refuse === 'buffer') pendingError = gl.OUT_OF_MEMORY;
    },
    bufferSubData(_target, offset, data, _from, length) {
      calls.bufferSubData.push({ offset, bytes: data.byteLength, length });
    },
    texStorage3D(...args) {
      calls.texStorage3D.push(args);
      if (refuse === 'texture') pendingError = gl.OUT_OF_MEMORY;
    },
    texSubImage3D(...args) {
      calls.texSubImage3D.push(args);
    },
    getError() {
      calls.getError += 1;
      const code = pendingError;
      pendingError = 0;
      return code;
    },
    getParameter(parameter) {
      if (parameter === gl.MAX_TEXTURE_SIZE) return 16_384;
      if (parameter === gl.MAX_ARRAY_TEXTURE_LAYERS) return 256;
      throw new Error(`unexpected getParameter(${parameter})`);
    },
    isContextLost: () => false,
    deleteBuffer(handle) { calls.deleted.push(handle); },
    deleteTexture(handle) { calls.deleted.push(handle); },
    deleteVertexArray(handle) { calls.deleted.push(handle); },
  };
  return { gl, calls };
}

function createRenderer(gl) {
  const renderer = Object.create(HighPerfRenderer.prototype);
  Object.assign(renderer, {
    gl,
    buffers: { positions: null, colors: null },
    vao: new SegmentedVertexArray(gl),
    pointCount: 0,
    stats: { gpuMemoryMB: 0 },
    snapshotBuffers: new Map(),
    _preparedDataStores: null,
    _pendingDataRetirements: new Set(),
    _pendingSnapshotRetirements: new Set(),
    _snapshotGeometryPools: new Map(),
  });
  renderer._assertOperational = () => {};
  renderer._refreshGpuMemoryStats = () => 0;
  renderer.getRetainedGeometryBytes = () => 0;
  renderer.getKeptColorBytes = () => 0;
  renderer._dormantSnapshotStoreBytes = () => 0;
  return renderer;
}

test('prepared stores are adopted by the publication of exactly their dataset, with no allocation and no error read back', () => {
  const { gl, calls } = createRecordingGl();
  const renderer = createRenderer(gl);
  const pointCount = 5;
  renderer.prepareDataStores(pointCount, 3);
  assert.deepEqual(calls.bufferData.map(call => call.size), [pointCount * 12, pointCount * 4]);
  assert.equal(calls.texStorage3D.length, 1);
  const readWhenAsked = calls.getError;
  renderer.settlePreparedDataStores();
  assert.equal(calls.bufferData.length, 2, 'stores the GPU made are not made again');
  assert.ok(readWhenAsked <= 1, 'the allocations are not read back as they are asked for: that waits for the GPU');
  const prepared = renderer._preparedDataStores;
  const { positions: positionBuffer, colors: colorBuffer } = prepared.buffers;
  const alphaTexture = prepared.alphaTexture;

  const taken = renderer._takePreparedDataStores(pointCount, 3);
  assert.equal(renderer._preparedDataStores, null);
  calls.bufferData.length = 0;
  calls.texStorage3D.length = 0;
  calls.getError = 0;
  const positions = new Float32Array(pointCount * 3).map((_, i) => i);
  const colors = new Uint8Array(pointCount * 4).fill(9);
  renderer._createPointStreams(positions, colors, 3, taken);
  renderer._alphaTexture = null;
  renderer._queueDataRetirement = () => {};
  renderer._drainDataRetirements = () => [];
  renderer._createAlphaTexture(pointCount, Uint8Array.of(1, 0, 1, 1, 0), taken);

  assert.equal(renderer.buffers.positions, positionBuffer);
  assert.equal(renderer.buffers.colors, colorBuffer);
  assert.equal(renderer._alphaTexture, alphaTexture);
  assert.equal(calls.bufferData.length, 0, 'nothing allocated');
  assert.equal(calls.texStorage3D.length, 0, 'no texture allocated');
  assert.equal(calls.getError, 0, 'no error read back');
  assert.equal(calls.texSubImage3D.length, 1, 'the alpha values are written once');
  const [, , , , , , , , , , written, srcOffset = 0] = calls.texSubImage3D[0];
  assert.deepEqual([...written.subarray(srcOffset, srcOffset + pointCount)], [255, 0, 255, 255, 0]);
  // The positions cross when first needed, the colors in the first frame.
  assert.equal(renderer._positionsUploadPending, true);
  assert.equal(renderer._colorsDirty, true);
  renderer._positions = positions;
  renderer._flushPendingPositionUpload();
  assert.deepEqual(calls.bufferSubData, [{ offset: 0, bytes: positions.byteLength, length: positions.length }]);
});

test('stores prepared for another size or dimension are released, not adopted', () => {
  const { gl, calls } = createRecordingGl();
  const renderer = createRenderer(gl);
  renderer.prepareDataStores(4, 2);
  const prepared = renderer._preparedDataStores;
  const handles = [bufferOf(prepared.buffers.positions), bufferOf(prepared.buffers.colors), prepared.alphaTexture];
  assert.equal(renderer._takePreparedDataStores(4, 3), null);
  assert.equal(renderer._preparedDataStores, null);
  for (const handle of handles) assert.ok(calls.deleted.includes(handle), `released ${handle.kind}`);

  renderer.prepareDataStores(6, 3);
  const second = renderer._preparedDataStores;
  const secondPositions = bufferOf(second.buffers.positions);
  renderer.prepareDataStores(6, 3);
  assert.ok(calls.deleted.includes(secondPositions), 'a new preparation replaces the previous one');
  renderer.releasePreparedDataStores();
  assert.equal(renderer._preparedDataStores, null);
});

test('positions written ahead, a part a task, are not written again by the publication; those of another array are', () => {
  const pointCount = 2 ** 19 + 3;
  const positions = new Float32Array(pointCount * 2).map((_, i) => i);
  for (const published of [positions, positions.slice()]) {
    const { gl, calls } = createRecordingGl();
    const renderer = createRenderer(gl);
    renderer.prepareDataStores(pointCount, 2);
    // A deadline already passed: one part a call.
    let tasks = 1;
    while (renderer.fillPreparedDataStores(positions, 0)) tasks += 1;
    assert.equal(tasks, 3);
    assert.deepEqual(calls.bufferSubData.map(call => call.offset), [0, 2 ** 18 * 8, 2 ** 19 * 8], 'each part where it belongs');
    assert.deepEqual(calls.bufferSubData.map(call => call.length ?? null), [2 ** 19, 2 ** 19, 6], 'and only its own values');

    const taken = renderer._takePreparedDataStores(pointCount, 2);
    renderer.currentDimensionLevel = 2;
    renderer._createPointStreams(published, new Uint8Array(pointCount * 4), 2, taken);
    renderer._positions = published;
    calls.bufferSubData.length = 0;
    renderer._flushPendingPositionUpload();
    assert.equal(calls.bufferSubData.length, published === positions ? 0 : 1);
  }
});

test('a dataset the device cannot hold is refused once the GPU has tried it, and nothing is kept', () => {
  for (const refuse of ['buffer', 'texture']) {
    const { gl, calls } = createRecordingGl({ refuse });
    const renderer = createRenderer(gl);
    renderer.prepareDataStores(8, 3);
    assert.throws(() => renderer.settlePreparedDataStores(), { code: 'gpu-allocation-refused' });
    assert.equal(renderer._preparedDataStores, null);
    assert.ok(calls.created.length >= 1, `${refuse}: a store was made`);
    for (const handle of calls.created) {
      assert.ok(calls.deleted.includes(handle), `${refuse}: the stores made are released (${handle.kind} ${handle.id})`);
    }
  }
});
