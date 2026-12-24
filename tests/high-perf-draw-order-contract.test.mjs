/**
 * The renderer draws each geometry from a store kept in its draw order (see
 * "STORE ORDERS" in high-perf-renderer.js), a flat map's from its first frame
 * on, a 3D one's once its tree brings it:
 *
 * - full detail is one `drawArrays` over every point, a reduced level one
 *   `drawArrays` prefix;
 * - frustum culling draws runs of tree leaves as at most
 *   `MAX_CULLED_DRAW_RANGES` ranges, one `multiDrawArraysWEBGL` call where the
 *   engine has it and one `drawArrays` a range where it does not, and never
 *   uploads a per-point index: a steady frame and a camera move upload
 *   nothing;
 * - a store adopts its order in the frame that needs it, on the GPU, positions
 *   and every color stream of the views drawing it together: a flat map's
 *   whole, a 3D one's a bounded number of points a frame;
 * - views drawing one geometry draw it through the same permutation.
 */
import { DEFAULT_CELL_PRIORITY, OPEN_ORDER_PRIORITY } from '../assets/js/data/cell-priority.js';
import { DRAW_BAND_POINTS, mapDrawOrder, lodLadder } from '../assets/js/rendering/high-perf/draw-order.js';
import { lodMembershipAdmits } from '../assets/js/rendering/high-perf/renderer-contracts.js';
import { figureReadScale } from '../assets/js/app/ui/modules/figure-export/utils/point-size.js';
import { BENEATH_ALPHA_BYTE, UNREAD_ALPHA_BYTE } from '../assets/js/rendering/alpha-visibility.js';
import assert from 'node:assert/strict';
import test from 'node:test';

import { getNotificationCenter } from '../assets/js/app/notification-center.js';
import {
  HighPerfRenderer,
  RendererConfig,
} from '../assets/js/rendering/high-perf-renderer.js';
import { createCpuPermuter } from './helpers/cpu-permuter.mjs';
import { bufferOf, pointStoreOver, vertexArrayOver } from './helpers/point-stores.mjs';
import { PointStore } from '../assets/js/rendering/high-perf/point-store-segments.js';
import { StoreOrder } from '../assets/js/rendering/high-perf/store-order.js';
import { buildSpatialTreeJob } from '../assets/js/rendering/high-perf/spatial-tree-job.js';
import { planLinearTexture, resizedLinearPlan } from '../assets/js/rendering/linear-texture.js';

const MAX_RANGES = 256;
const LIVE_STORE_FOR_TEST = Object.freeze({ kind: 'live' });
// `STORE_ORDER_POINTS_PER_FRAME` in high-perf-renderer.js.
const STORE_ORDER_BUDGET_FOR_TEST = 2 ** 21;

function silenceCalculationNotifications(t) {
  const notifications = getNotificationCenter();
  const previous = {
    complete: notifications.complete,
    fail: notifications.fail,
    hasNotification: notifications.hasNotification,
    loading: notifications.loading,
  };
  Object.assign(notifications, {
    complete() {},
    fail() {},
    hasNotification: () => true,
    loading: () => 'draw-order-contract',
  });
  t.after(() => Object.assign(notifications, previous));
}

/**
 * A WebGL2 double that keeps every buffer's bytes and records uploads,
 * draws, and which textures each draw saw on units 0 and 1.
 */
function createGl({ multiDraw = false } = {}) {
  let nextId = 1;
  const bound = new Map();
  const stores = new Map();
  const units = new Map();
  let activeUnit = 0x84c0;
  let currentVao = null;
  const live = { buffers: new Set(), textures: new Set(), vertexArrays: new Set() };
  const calls = [];
  const draws = [];
  const handle = (kind, set) => {
    const value = Object.freeze({ id: `${kind}-${nextId++}`, kind });
    set.add(value);
    return value;
  };
  const drawSnapshot = () => ({
    vao: currentVao,
    unit0: units.get(0x84c0) ?? null,
    unit1: units.get(0x84c1) ?? null,
  });
  const extension = {
    multiDrawArraysWEBGL(mode, firsts, firstsOffset, counts, countsOffset, drawCount) {
      draws.push({
        kind: 'multi',
        firsts: Array.from(firsts.subarray(firstsOffset, firstsOffset + drawCount)),
        counts: Array.from(counts.subarray(countsOffset, countsOffset + drawCount)),
        ...drawSnapshot(),
      });
    },
  };
  const gl = {
    ARRAY_BUFFER: 0x8892,
    BLEND: 0x0be2,
    CLAMP_TO_EDGE: 0x812f,
    COPY_READ_BUFFER: 0x8f36,
    COPY_WRITE_BUFFER: 0x8f37,
    DEPTH_TEST: 0x0b71,
    DYNAMIC_DRAW: 0x88e8,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    FUNC_ADD: 0x8006,
    MAX_TEXTURE_SIZE: 0x0d33,
    NEAREST: 0x2600,
    NO_ERROR: 0,
    ONE: 1,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    POINTS: 0,
    R32UI: 0x8236,
    RED_INTEGER: 0x8d94,
    SRC_ALPHA: 0x0302,
    STATIC_DRAW: 0x88e4,
    TEXTURE0: 0x84c0,
    TEXTURE1: 0x84c1,
    TEXTURE_2D: 0x0de1,
    TEXTURE_2D_ARRAY: 0x8c1a,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    UNSIGNED_INT: 0x1405,
    activeTexture(unit) { activeUnit = unit; },
    bindBuffer(target, buffer) { bound.set(target, buffer); },
    bindTexture(_target, texture) { units.set(activeUnit, texture); },
    bindVertexArray(vao) { currentVao = vao; },
    blendEquation() {},
    blendFuncSeparate() {},
    bufferData(target, size) {
      const buffer = bound.get(target);
      calls.push({ kind: 'bufferData', buffer, size });
      stores.set(buffer, new Uint8Array(size));
    },
    bufferSubData(target, offset, data, srcOffset = 0, length) {
      const buffer = bound.get(target);
      const count = length ?? data.length - srcOffset;
      calls.push({ kind: 'bufferSubData', buffer, bytes: count * data.BYTES_PER_ELEMENT });
      stores.get(buffer).set(
        new Uint8Array(data.buffer, data.byteOffset + srcOffset * data.BYTES_PER_ELEMENT, count * data.BYTES_PER_ELEMENT),
        offset,
      );
    },
    getBufferSubData(target, srcByteOffset, out, dstOffset = 0, length) {
      const bytes = stores.get(bound.get(target));
      const count = length ?? out.length - dstOffset;
      new Uint8Array(out.buffer, out.byteOffset + dstOffset * out.BYTES_PER_ELEMENT, count * out.BYTES_PER_ELEMENT)
        .set(bytes.subarray(srcByteOffset, srcByteOffset + count * out.BYTES_PER_ELEMENT));
    },
    copyBufferSubData(readTarget, writeTarget, readOffset, writeOffset, size) {
      const from = bound.get(readTarget);
      const to = bound.get(writeTarget);
      calls.push({ kind: 'copy', from, to, size });
      stores.get(to).set(stores.get(from).subarray(readOffset, readOffset + size), writeOffset);
    },
    createBuffer() { return handle('buffer', live.buffers); },
    createTexture() { return handle('texture', live.textures); },
    createVertexArray() { return handle('vao', live.vertexArrays); },
    deleteBuffer(buffer) { calls.push({ kind: 'deleteBuffer', buffer }); live.buffers.delete(buffer); stores.delete(buffer); },
    deleteTexture(texture) { calls.push({ kind: 'deleteTexture', texture }); live.textures.delete(texture); },
    deleteVertexArray(vao) { live.vertexArrays.delete(vao); },
    disable() {},
    drawArrays(_mode, first, count) {
      draws.push({ kind: 'arrays', first, count, ...drawSnapshot() });
    },
    // The read cells' slot list (`ReadCellIndex`) is the one indexed draw.
    drawElements(_mode, count, _type, offset) {
      draws.push({ kind: 'elements', count, offset, element: bound.get(0x8893) ?? null, ...drawSnapshot() });
    },
    depthMask() {},
    enable() {},
    getError() { return 0; },
    // Fences pass at once: a check made in a later frame finds no error.
    SYNC_GPU_COMMANDS_COMPLETE: 0x9117,
    SYNC_FLUSH_COMMANDS_BIT: 0x1,
    ALREADY_SIGNALED: 0x911A,
    TIMEOUT_EXPIRED: 0x911B,
    fenceSync() { return {}; },
    clientWaitSync() { return 0x911A; },
    deleteSync() {},
    flush() {},
    getExtension(name) {
      return name === 'WEBGL_multi_draw' && multiDraw ? extension : null;
    },
    getParameter() { return 4096; },
    isBuffer(buffer) { return live.buffers.has(buffer); },
    isTexture(texture) { return live.textures.has(texture); },
    isVertexArray(vao) { return live.vertexArrays.has(vao); },
    texImage2D() { calls.push({ kind: 'texImage2D', texture: units.get(activeUnit) }); },
    texStorage2D() { calls.push({ kind: 'texImage2D', texture: units.get(activeUnit) }); },
    texParameteri() {},
    texSubImage2D(_target, _level, _x, _y, _w, _h, _format, _type, data) {
      calls.push({ kind: 'texSubImage2D', texture: units.get(activeUnit), data: Uint32Array.from(data) });
    },
    // Linear textures (rendering/linear-texture.js) are 2D arrays.
    texStorage3D() { calls.push({ kind: 'texImage2D', texture: units.get(activeUnit) }); },
    texSubImage3D(_target, _level, _x, _y, _z, w, h, _d, _format, _type, data, srcOffset = 0) {
      calls.push({
        kind: 'texSubImage2D',
        texture: units.get(activeUnit),
        data: Uint32Array.from(data.subarray(srcOffset, srcOffset + w * h)),
      });
    },
    uniform2i() {},
    uniform1f() {},
    uniform1i() {},
    uniform3fv() {},
    uniformMatrix4fv() {},
    useProgram() {},
    enableVertexAttribArray() {},
    disableVertexAttribArray() {},
    vertexAttribPointer() {},
    _state: { calls, draws, live, stores },
  };
  return gl;
}

function nullUniforms() {
  return Object.fromEntries([
    'u_alphaTex', 'u_alphaLayout', 'u_fogColor', 'u_fogScale', 'u_fogNear',
    'u_halfDir', 'u_invCenterShade', 'u_coverageFloor', 'u_lightDir',
    'u_lightingStrength', 'u_lodIndexTex', 'u_lodIndexTexWidth',
    'u_modelViewMatrix', 'u_mvpMatrix', 'u_pointSize', 'u_projectionMatrix',
    'u_sizeAttenuation', 'u_useAlphaTex', 'u_orderedSlots', 'u_pointScale', 'u_tint',
  ].map(name => [name, null]));
}

function makeCloud(pointCount, seed = 3, dimension = 2) {
  let state = seed;
  const random = () => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return state / 2 ** 32;
  };
  const positions = new Float32Array(pointCount * dimension);
  const colors = new Uint8Array(pointCount * 4);
  for (let id = 0; id < pointCount; id++) {
    for (let axis = 0; axis < dimension; axis++) positions[id * dimension + axis] = random() * 4 - 2;
    colors[id * 4] = id & 0xff;
    colors[id * 4 + 1] = (id >> 8) & 0xff;
    colors[id * 4 + 2] = (id >> 16) & 0xff;
    colors[id * 4 + 3] = 255;
  }
  return { positions, colors };
}

function createRenderer(gl, {
  pointCount = 4_000,
  lod = false,
  frustum = false,
  maxPointsPerNode = 32,
  segmentPoints = null,
  dimension = 2,
} = {}) {
  const { positions, colors } = makeCloud(pointCount, 3, dimension);
  let positionBuffer;
  let colorBuffer;
  if (segmentPoints === null) {
    positionBuffer = pointStoreOver(gl, gl.createBuffer(), pointCount, dimension * 4);
    colorBuffer = pointStoreOver(gl, gl.createBuffer(), pointCount, 4);
    gl._state.stores.set(bufferOf(positionBuffer), new Uint8Array(positions.buffer.slice(0)));
    gl._state.stores.set(bufferOf(colorBuffer), new Uint8Array(colors.buffer.slice(0)));
  } else {
    // Stores of several segments, as a publication allocates them.
    const allocate = (refusal, run) => run();
    positionBuffer = new PointStore(gl, segmentPoints);
    positionBuffer.allocate(pointCount, dimension * 4, gl.STATIC_DRAW, allocate, 'test positions');
    positionBuffer.write(positions);
    colorBuffer = new PointStore(gl, segmentPoints);
    colorBuffer.allocate(pointCount, 4, gl.DYNAMIC_DRAW, allocate, 'test colors');
    colorBuffer.write(colors);
  }
  const renderer = Object.assign(Object.create(HighPerfRenderer.prototype), {
    gl,
    _permuter: createCpuPermuter(gl),
    options: {
      ...RendererConfig,
      LOD_MAX_DEPTH: 8,
      LOD_MAX_POINTS_PER_NODE: maxPointsPerNode,
      ...(segmentPoints === null ? {} : { STORE_SEGMENT_POINTS: segmentPoints }),
    },
    useAdaptiveLOD: lod,
    useFrustumCulling: frustum,
    forceLODLevel: -1,
    activeProgram: {},
    activeQuality: 'full',
    programs: { full: {}, fullNoDepth: {} },
    uniformLocations: new Map([['full', nullUniforms()], ['fullNoDepth', nullUniforms()]]),
    buffers: { positions: positionBuffer, colors: colorBuffer },
    vao: vertexArrayOver(gl, positionBuffer, colorBuffer, dimension),
    pointCount,
    currentDimensionLevel: dimension,
    fogNear: 0,
    fogFar: 10,
    stats: {
      cullPercent: 0, drawCalls: 0, fps: 0, frustumCulled: false,
      gpuMemoryMB: 0, lastFrameTime: 0, lodLevel: -1, visiblePoints: 0,
    },
    _positions: positions,
    _colors: colors,
    _cellPriority: DEFAULT_CELL_PRIORITY,
    _positionGpuByteLength: positions.byteLength,
    _colorGpuByteLength: colors.byteLength,
    _colorsDirty: false,
    _liveOrder: null,
    _liveColorOrder: null,
    _liveGeometryGeneration: 1,
    _nextGeometryGeneration: 2,
    _alphaTexture: null,
    _alphaTexWidth: 0,
    _useAlphaTexture: false,
    _dummyLodIndexTexture: gl.createTexture(),
    _dummyLodIndexTextureByteLength: 4,
    _firstRenderDone: true,
    _perViewState: new Map(),
    _pendingDataRetirements: new Set(),
    _pendingSnapshotRetirements: new Set(),
    _snapshotGeometryPools: new Map(),
    _validatedSpatialIndices: new WeakSet(),
    snapshotBuffers: new Map(),
    spatialIndices: new Map(),
  });
  return { renderer, positions, colors };
}

function matrix(scale = 1, x = 0, y = 0) {
  return Float32Array.from([
    scale, 0, 0, 0,
    0, scale, 0, 0,
    0, 0, 1, 0,
    x, y, 0, 1,
  ]);
}

function params(viewId, { mvp = matrix(0.5), forceLOD = -1, dimension = 2 } = {}) {
  const identity = matrix();
  return {
    autoFog: false,
    cameraDistance: 4,
    // The sprite cap (rendering/point-sprite.js).
    pointSizeMax: 160,
    pixelRatio: 1,
    cameraPosition: Float32Array.from([0, 0, 4]),
    dimensionLevel: dimension,
    fogColor: Float32Array.from([0, 0, 0]),
    fogDensity: 0,
    forceLOD,
    fov: Math.PI / 4,
    lightDir: Float32Array.from([0, 0, 1]),
    lightingStrength: 0,
    modelMatrix: identity,
    mvpMatrix: mvp,
    overrideBounds: null,
    pointSize: 2,
    projectionMatrix: identity,
    quality: 'full',
    sizeAttenuation: 0,
    useAlphaTexture: false,
    viewId,
    viewMatrix: identity,
    viewportHeight: 600,
    viewportWidth: 800,
  };
}

const UPLOAD_KINDS = new Set(['bufferData', 'bufferSubData', 'copy', 'texImage2D', 'texSubImage2D']);
function uploadsSince(gl, mark) {
  return gl._state.calls.slice(mark).filter(call => UPLOAD_KINDS.has(call.kind));
}

/** Source ids a frame drew, through the store's draw order. */
function drawnIds(renderer, draws) {
  const indices = renderer._liveOrder.drawOrder.indices;
  const ids = new Set();
  for (const draw of draws) {
    const ranges = draw.kind === 'multi'
      ? draw.firsts.map((first, range) => [first, draw.counts[range]])
      : [[draw.first, draw.count]];
    for (const [first, count] of ranges) {
      for (let slot = first; slot < first + count; slot++) ids.add(indices[slot]);
    }
  }
  return ids;
}

function insideClip(positions, mvp, dimension = 2) {
  const inside = [];
  for (let id = 0; id < positions.length / dimension; id++) {
    const clip = Array.from({ length: dimension }, (_, axis) => mvp[axis * 5] * positions[id * dimension + axis] + mvp[12 + axis]);
    if (clip.every(value => Math.abs(value) <= 1)) inside.push(id);
  }
  return inside;
}

test('a culled frame draws node ranges covering every visible point, and a steady frame or a camera move uploads nothing', t => {
  silenceCalculationNotifications(t);
  for (const [multiDraw, dimension] of [[false, 2], [true, 2], [false, 3], [true, 3]]) {
    const gl = createGl({ multiDraw });
    const { renderer, positions } = createRenderer(gl, { frustum: true, pointCount: 6_000, dimension });

    // First frame: the tree is built and the store adopts the order.
    const zoomed = matrix(1.6, 0.4, -0.2);
    renderer.render(params('live', { mvp: zoomed, dimension }));
    assert.ok(renderer._liveOrder !== null, 'the store holds the tree\'s order');
    assert.equal(renderer._liveOrder.drawOrder, renderer.spatialIndices.get(dimension).drawOrder);

    // Steady frame: the same camera re-draws the accepted ranges, uploading nothing.
    let mark = gl._state.calls.length;
    let drawMark = gl._state.draws.length;
    renderer.render(params('live', { mvp: zoomed, dimension }));
    assert.deepEqual(uploadsSince(gl, mark), [], 'a steady culled frame uploads nothing');
    const steadyDraws = gl._state.draws.slice(drawMark);
    const covered = drawnIds(renderer, steadyDraws);
    for (const id of insideClip(positions, zoomed, dimension)) {
      assert.ok(covered.has(id), `visible point ${id} must be drawn`);
    }
    assert.ok(covered.size < positions.length / dimension, 'culling drops points outside the frustum');
    if (multiDraw) {
      assert.equal(steadyDraws.length, 1, 'one multi-draw call');
      assert.equal(steadyDraws[0].kind, 'multi');
      assert.ok(steadyDraws[0].firsts.length <= 1024);
    } else {
      assert.ok(steadyDraws.every(draw => draw.kind === 'arrays'));
      assert.ok(steadyDraws.length <= MAX_RANGES);
    }

    // Camera move: re-cull with zero uploads; the new frustum's points are drawn.
    const moved = matrix(1.6, -0.5, 0.3);
    mark = gl._state.calls.length;
    drawMark = gl._state.draws.length;
    renderer.render(params('live', { mvp: moved, dimension }));
    assert.deepEqual(uploadsSince(gl, mark), [], 'a camera move re-culls without uploading');
    const movedCovered = drawnIds(renderer, gl._state.draws.slice(drawMark));
    for (const id of insideClip(positions, moved, dimension)) {
      assert.ok(movedCovered.has(id), `visible point ${id} must be drawn after the move`);
    }
  }
});

test('ranges never exceed the cap, merging leaf runs across their smallest gaps', t => {
  silenceCalculationNotifications(t);
  const gl = createGl({ multiDraw: false });
  // Many small leaves and a frustum that cuts the cloud into many runs.
  const { renderer, positions } = createRenderer(gl, {
    frustum: true,
    lod: true,
    pointCount: 30_000,
    maxPointsPerNode: 8,
  });
  const mvp = matrix(3, 0.13, 0.07);
  renderer.render(params('live', { mvp, forceLOD: 0 }));
  renderer.render(params('live', { mvp }));
  const mark = gl._state.draws.length;
  renderer.render(params('live', { mvp }));
  const draws = gl._state.draws.slice(mark);
  const viewState = renderer._perViewState.get('live');
  assert.ok(viewState.cull.runCount > 1, 'the fixture yields several leaf runs');
  assert.ok(draws.length <= MAX_RANGES, `${draws.length} ranges`);
  assert.equal(draws.length, viewState.cull.rangeCount);
  const covered = drawnIds(renderer, draws);
  const level = renderer.spatialIndices.get(2).lodLevels[viewState.lastLodLevel];
  const admitted = level.isFullDetail ? null : new Set(level.indices);
  for (const id of insideClip(positions, mvp)) {
    if (admitted === null || admitted.has(id)) {
      assert.ok(covered.has(id), `admitted visible point ${id} must be drawn`);
    }
  }
});

test('full detail draws every stored point, a reduced level its prefix', t => {
  silenceCalculationNotifications(t);
  const gl = createGl();
  const { renderer } = createRenderer(gl, { lod: true, pointCount: 5_000 });

  // A forced level draws that level's prefix of the store.
  let mark = gl._state.draws.length;
  renderer.render(params('live', { forceLOD: 3 }));
  renderer.render(params('live', { forceLOD: 3 }));
  const tree = renderer.spatialIndices.get(2);
  let draws = gl._state.draws.slice(mark).slice(-1);
  assert.deepEqual(
    draws.map(draw => [draw.kind, draw.first, draw.count]),
    [['arrays', 0, tree.lodLevels[3].pointCount]],
  );
  // The store's prefix holds exactly the level's points.
  assert.deepEqual(
    new Set(renderer._liveOrder.drawOrder.indices.subarray(0, tree.lodLevels[3].pointCount)),
    new Set(tree.lodLevels[3].indices),
  );

  // Full detail: one draw of every point.
  renderer.useAdaptiveLOD = false;
  const alphaTexture = gl.createTexture();
  Object.assign(renderer, {
    _alphaTexture: alphaTexture,
    _alphaTexPlan: planLinearTexture(5_000, 4096, 256),
    _useAlphaTexture: true,
  });
  mark = gl._state.draws.length;
  renderer.render(params('live'));
  draws = gl._state.draws.slice(mark);
  assert.deepEqual(draws.map(draw => [draw.kind, draw.first, draw.count]), [['arrays', 0, 5_000]]);
  // Source-order alpha is read through the order's permutation.
  assert.strictEqual(draws[0].unit0, alphaTexture);
  assert.strictEqual(draws[0].unit1, renderer._liveOrder.texture);
});

test('the store adopts its order in the frame that needs it: positions and colors together, gathered on the GPU', t => {
  silenceCalculationNotifications(t);
  const gl = createGl();
  const pointCount = 140_000;
  const { renderer, positions, colors } = createRenderer(gl, { lod: true, pointCount, maxPointsPerNode: 1000 });
  const livePositions = renderer.buffers.positions;
  const liveColors = renderer.buffers.colors;

  const mark = gl._state.draws.length;
  renderer.render(params('live'));
  assert.ok(renderer._liveOrder !== null, 'adopted in the first frame');
  assert.strictEqual(renderer._liveColorOrder, renderer._liveOrder);
  // One GPU pass for the positions (2 words a point), one for the colors.
  assert.equal(renderer._permuter.wordWrites[2], 1);
  assert.equal(renderer._permuter.wordWrites[1], 1);
  // The frame drew from the ordered store.
  assert.equal(gl._state.draws.length - mark, 1);

  const indices = renderer._liveOrder.drawOrder.indices;
  const storedPositions = new Float32Array(gl._state.stores.get(bufferOf(livePositions)).buffer);
  const storedColors = gl._state.stores.get(bufferOf(liveColors));
  for (const slot of [0, 1, 77_777, pointCount - 1]) {
    const id = indices[slot];
    assert.equal(storedPositions[slot * 2], positions[id * 2]);
    assert.equal(storedPositions[slot * 2 + 1], positions[id * 2 + 1]);
    assert.deepEqual(
      Array.from(storedColors.subarray(slot * 4, slot * 4 + 4)),
      Array.from(colors.subarray(id * 4, id * 4 + 4)),
    );
  }
  // No staging is left behind: the stores were rewritten in place.
  renderer._refreshGpuMemoryStats();
  assert.equal(
    Math.round(renderer.stats.gpuMemoryMB * 1024 * 1024),
    pointCount * 12 + renderer._liveOrder.byteLength + 4,
  );
});

test('a view of the live geometry draws through the live permutation, its colors regathered once', t => {
  silenceCalculationNotifications(t);
  const gl = createGl();
  const { renderer, positions, colors } = createRenderer(gl, { lod: true, pointCount: 3_000 });
  Object.assign(renderer, {
    _alphaTexture: gl.createTexture(),
    _alphaTexPlan: planLinearTexture(3_000, 4096, 256),
    _useAlphaTexture: true,
  });
  renderer.render(params('live'));
  const liveDraw = gl._state.draws.at(-1);
  assert.strictEqual(liveDraw.unit1, renderer._liveOrder.texture);

  const colorBuffer = pointStoreOver(gl, gl.createBuffer(), 3_000, 4);
  gl._state.stores.set(bufferOf(colorBuffer), new Uint8Array(3_000 * 4));
  const snapshot = {
    // Every cell shown; the texture holds the published transparency.
    alphas: null,
    alphaTexHeight: 1,
    alphaTexPlan: planLinearTexture(3_000, 4096, 256),
    alphaTexWidth: 3_000,
    alphaTexture: gl.createTexture(),
    alphaTextureByteLength: 3_000,
    bounds: HighPerfRenderer.computeBoundsFromPositions(positions, 2),
    buffer: colorBuffer,
    bufferByteLength: 3_000 * 4,
    colorOwner: { buffer: colorBuffer, byteLength: 3_000 * 4, pointCount: 3_000, refCount: 1, order: null },
    colors,
    dimensionLevel: 2,
    geometryGeneration: 1,
    id: 'kept',
    pointCount: 3_000,
    positions,
    spatialIndex: null,
    vao: vertexArrayOver(gl, renderer.buffers.positions, colorBuffer, 2),
  };
  renderer.snapshotBuffers.set('kept', snapshot);

  let mark = gl._state.calls.length;
  renderer.renderWithSnapshot('kept', params('kept'));
  const snapshotDraw = gl._state.draws.at(-1);
  assert.strictEqual(snapshotDraw.vao, snapshot.vao.vaos[0]);
  assert.strictEqual(snapshotDraw.unit1, liveDraw.unit1, 'one geometry, one permutation');
  assert.strictEqual(snapshotDraw.unit0, snapshot.alphaTexture, 'its own source-order alpha');
  assert.strictEqual(snapshot.colorOwner.order, renderer._liveOrder);
  const regather = uploadsSince(gl, mark);
  // The view's colors in the new order live in the store it now draws; the
  // source-order store it left is kept for its order, not rewritten.
  const orderedStore = snapshot.colorOwner.buffer;
  assert.ok(
    regather.length > 0 && regather.every(call => call.buffer === bufferOf(orderedStore)),
    'only the view\'s own color store is written',
  );
  assert.ok(gl._state.live.buffers.has(bufferOf(colorBuffer)), 'the store for the order it left is kept');
  const stored = gl._state.stores.get(bufferOf(orderedStore));
  const indices = renderer._liveOrder.drawOrder.indices;
  for (const slot of [0, 1500, 2999]) {
    assert.deepEqual(
      Array.from(stored.subarray(slot * 4, slot * 4 + 4)),
      Array.from(colors.subarray(indices[slot] * 4, indices[slot] * 4 + 4)),
    );
  }

  mark = gl._state.calls.length;
  renderer.renderWithSnapshot('kept', params('kept'));
  assert.deepEqual(uploadsSince(gl, mark), [], 'colors already in order are not regathered');
});

test('a kept view takes the colors it shares with another view from the store that holds them, not from the page', t => {
  silenceCalculationNotifications(t);
  const gl = createGl();
  const pointCount = 3_000;
  const { renderer, positions, colors } = createRenderer(gl, { lod: true, pointCount, segmentPoints: 1_000 });
  renderer.render(params('live'));
  assert.ok(renderer._liveOrder !== null);
  const permuter = renderer._permuter;
  const storeOf = id => (id === 'live' ? renderer.buffers.colors : renderer.snapshotBuffers.get(id).colorOwner.buffer);
  const held = id => storeOf(id).segments.map(({ buffer }) => gl._state.stores.get(buffer));
  const keep = (id, given) => {
    const mark = gl._state.calls.length;
    const gathers = permuter.wordWrites[1];
    renderer.createSnapshotBuffer(id, given, null, positions, 2, 'live');
    const colorStore = new Set(storeOf(id).segments.map(({ buffer }) => buffer));
    return {
      gathers: permuter.wordWrites[1] - gathers,
      copies: gl._state.calls.slice(mark).filter(call => call.kind === 'copy' && colorStore.has(call.to)).map(call => call.from),
    };
  };
  const buffersOf = id => storeOf(id).segments.map(({ buffer }) => buffer);

  assert.deepEqual(keep('first', colors), { gathers: 0, copies: buffersOf('live') });
  assert.deepEqual(held('first'), held('live'));

  // The live view is recolored since, not yet drawn, then drawn: the first
  // kept view still holds the colors, the live store does not.
  const recolored = new Uint8Array(pointCount * 4).fill(7);
  renderer.updateColors(recolored);
  assert.deepEqual(keep('second', colors), { gathers: 0, copies: buffersOf('first') });
  const early = keep('early', recolored);
  assert.deepEqual(early.copies, [], 'the live store does not hold the new colors yet');
  assert.ok(early.gathers > 0);
  assert.ok(held('early').every(bytes => bytes.every(byte => byte === 7)));
  renderer.render(params('live'));
  assert.deepEqual(keep('third', recolored).copies, buffersOf('live'));
  assert.deepEqual(held('third'), held('early'));

  // Equal colors in an array of their own are sent.
  assert.deepEqual(keep('fourth', Uint8Array.from(colors)).copies, []);
  assert.deepEqual(held('fourth'), held('first'));
});

test('evicting a retained geometry deletes its permutation texture with its store', () => {
  const gl = createGl();
  const { renderer } = createRenderer(gl);
  const positionBuffer = gl.createBuffer();
  const permutation = gl.createTexture();
  renderer._snapshotGeometryPools.set(7, {
    generation: 7,
    dimension: 2,
    positions: new Float32Array(8),
    positionBuffer,
    positionBufferByteLength: 32,
    borrowsLivePositionBuffer: false,
    order: new StoreOrder({
      pointCount: 4,
      target: { indices: new Uint32Array(4), pointCount: 4 },
      adopted: 4,
      base: null,
      baseEnd: 4,
      map: { texture: permutation, plan: null, byteLength: 16 },
      ranked: false,
    }),
    refCount: 0,
    retained: true,
    lastUsed: 0,
    spatialIndices: new Map(),
  });
  assert.equal(renderer.getRetainedGeometryBytes(), 32 + 16);

  const freed = renderer.evictRetainedGeometry(Infinity);

  assert.equal(freed, 32 + 16);
  assert.equal(renderer._snapshotGeometryPools.size, 0);
  assert.equal(gl._state.live.buffers.has(positionBuffer), false);
  assert.equal(gl._state.live.textures.has(permutation), false);
});

// ---------------------------------------------------------------------------
// Cost budget (the regression check behind the renderer benchmarks): what an
// ordered store costs in GPU bytes a point, and what a recolor sends.
// ---------------------------------------------------------------------------

test('LOD and culling keep no second copy: a 2D store costs 8 + 4 + 4 bytes a point on the GPU', t => {
  silenceCalculationNotifications(t);
  const gl = createGl();
  const pointCount = 6_000;
  const { renderer } = createRenderer(gl, { lod: true, frustum: true, pointCount });
  renderer.render(params('live'));
  assert.ok(renderer._liveOrder !== null);
  renderer._refreshGpuMemoryStats();
  const permutationBytes = renderer._liveOrder.plan.texels * 4;
  // Positions (x, y Float32) + RGBA8 colors + the R32UI permutation, plus
  // the 4-byte dummy texture: nothing scales with the LOD level count or the
  // culled node count.
  assert.equal(
    Math.round(renderer.stats.gpuMemoryMB * 1024 * 1024),
    pointCount * 8 + pointCount * 4 + permutationBytes + 4,
  );
  assert.ok(
    permutationBytes < pointCount * 4 + renderer._liveOrder.plan.width * 4,
    'the permutation is one word a point, row-padded',
  );
});

test('a recolor of an ordered store sends 4 bytes a point once and gathers nothing on the CPU', t => {
  silenceCalculationNotifications(t);
  const gl = createGl();
  const pointCount = 6_000;
  const { renderer } = createRenderer(gl, { lod: true, frustum: true, pointCount });
  renderer.render(params('live'));
  assert.ok(renderer._liveOrder !== null);
  const permuter = renderer._permuter;
  const before = permuter.wordWrites[1];
  const mark = gl._state.calls.length;

  const recolored = new Uint8Array(pointCount * 4).fill(7);
  for (let cell = 0; cell < pointCount; cell++) recolored[cell * 4 + 3] = 255;
  renderer.updateColors(recolored);
  renderer.render(params('live'));

  // One GPU gather into the store, no reallocation, nothing else uploaded.
  assert.equal(permuter.wordWrites[1] - before, 1);
  const uploads = uploadsSince(gl, mark);
  assert.deepEqual(
    uploads.map(call => [call.kind, call.buffer, call.bytes]),
    [['bufferSubData', bufferOf(renderer.buffers.colors), pointCount * 4]],
    'the stand-in for the GPU pass is the only write, 4 bytes a point',
  );
  // Nothing is read back while the person waits: the gather is checked later.
  assert.equal(typeof permuter.lastOnError, 'function');
  // The color path reads no draw-order index on the CPU: the renderer's
  // color writers hand the permutation to the GPU.
  for (const name of ['_writeOrderedColors', '_publishLiveColors', '_adoptDrawOrder', '_swapColorStore']) {
    const source = HighPerfRenderer.prototype[name].toString();
    assert.doesNotMatch(source, /colorWords\[|words\[indices|colorView\[/, `${name} must not gather colors on the CPU`);
  }
});

// ---------------------------------------------------------------------------
// Trees are built off the main thread: a frame never builds one.
// ---------------------------------------------------------------------------


/** Replace the worker with a queue the test drains when it chooses. */
function deferTreeBuilds(renderer) {
  const jobs = [];
  renderer._buildSpatialTreeJob = (positions, dimensionLevel, priority, onDone, onError) => {
    jobs.push({ positions, dimensionLevel, priority, onDone, onError });
  };
  const land = job => job.onDone(buildSpatialTreeJob({
    positions: job.positions,
    dimensionLevel: job.dimensionLevel,
    priority: job.priority,
    maxPointsPerNode: renderer.options.LOD_MAX_POINTS_PER_NODE,
    maxDepth: renderer.options.LOD_MAX_DEPTH,
  }));
  return { jobs, land };
}

test('a 3D frame that needs a tree draws full detail and asks a worker for it once; the tree lands, then its order is adopted', t => {
  silenceCalculationNotifications(t);
  const gl = createGl();
  const pointCount = 5_000;
  const { renderer } = createRenderer(gl, { lod: true, pointCount, dimension: 3 });
  const { jobs, land } = deferTreeBuilds(renderer);
  let ready = 0;
  renderer.onAsyncTreeReady = () => { ready += 1; };

  for (let frame = 0; frame < 3; frame++) {
    const mark = gl._state.draws.length;
    renderer.render(params('live', { dimension: 3 }));
    const draws = gl._state.draws.slice(mark);
    assert.deepEqual(draws.map(draw => [draw.first, draw.count]), [[0, pointCount]], 'full detail while building');
  }
  assert.equal(jobs.length, 1, 'one build, not one per frame');
  assert.equal(renderer.spatialIndices.size, 0, 'nothing built on the main thread');

  land(jobs[0]);
  assert.equal(ready, 1, 'the embedder is asked for a frame');
  const tree = renderer.spatialIndices.get(3);
  assert.ok(tree.lodLevels.length > 1);
  renderer.render(params('live', { dimension: 3 }));
  assert.equal(renderer._liveOrder.drawOrder, tree.drawOrder, 'the store adopts the order the tree brings');
});

test('a flat map draws in one order from its first frame on: with level of detail or without, before its tree lands, after it, and off and on again', t => {
  silenceCalculationNotifications(t);
  const pointCount = 20_000;
  const expected = mapDrawOrder(makeCloud(pointCount).positions, 2, DEFAULT_CELL_PRIORITY).indices;
  const ladder = lodLadder(pointCount);
  for (const toggles of [{}, { lod: true }, { frustum: true }, { lod: true, frustum: true }]) {
    const gl = createGl();
    const { renderer } = createRenderer(gl, { ...toggles, pointCount });
    renderer._boundingSphere = renderer._computeBoundingSphere(renderer._positions, 2);
    renderer.onAsyncTreeReady = () => {};
    const { jobs, land } = deferTreeBuilds(renderer);
    const draw = (drawnCells, label) => {
      const mark = gl._state.draws.length;
      renderer.render(params('live', { forceLOD: renderer.useAdaptiveLOD ? 3 : -1 }));
      assert.deepEqual(renderer._liveOrder.drawOrder.indices, expected, label);
      const slots = gl._state.draws.slice(mark).reduce((sum, { count, counts }) => sum + (count ?? counts.reduce((a, b) => a + b)), 0);
      assert.equal(slots, drawnCells, label);
    };
    const levelOr = lod => (lod ? ladder[3] : pointCount);
    draw(levelOr(toggles.lod), 'the first frame, no tree there: a level is drawn at once');
    const { drawOrder } = renderer._liveOrder;
    const asked = jobs.length;
    assert.equal(asked, toggles.lod || toggles.frustum ? 1 : 0);
    if (asked > 0) land(jobs[0]);
    draw(levelOr(toggles.lod), 'the tree landed');
    for (const lod of [true, false, true]) {
      renderer.setAdaptiveLOD(lod);
      draw(levelOr(lod), `level of detail ${lod ? 'on' : 'off'}`);
      if (jobs.length > asked) land(jobs[asked]);
      draw(levelOr(lod), `level of detail ${lod ? 'on' : 'off'}, its tree there`);
    }
    assert.ok(jobs.length <= 1, 'one tree built, whatever is turned on');
    assert.strictEqual(renderer._liveOrder.drawOrder, drawOrder);
    assert.strictEqual(renderer.spatialIndices.get(2).drawOrder, drawOrder, 'the tree reads the order the map is drawn in');
    assert.equal(renderer._permuter.wordWrites[2], 1, 'the store was put in order once');
  }
});

test('a tree whose positions were replaced before it landed is dropped, never installed', t => {
  silenceCalculationNotifications(t);
  const gl = createGl();
  const { renderer } = createRenderer(gl, { frustum: true, pointCount: 3_000 });
  const { jobs, land } = deferTreeBuilds(renderer);
  let ready = 0;
  renderer.onAsyncTreeReady = () => { ready += 1; };
  renderer.render(params('live'));
  assert.equal(jobs.length, 1);
  renderer._positions = renderer._positions.slice();
  land(jobs[0]);
  assert.equal(renderer.spatialIndices.size, 0);
  assert.equal(ready, 0);
  // The new positions get their own build.
  renderer.render(params('live'));
  assert.equal(jobs.length, 2);
  assert.strictEqual(jobs[1].positions, renderer._positions);
});

test('without culling or LOD a store is drawn in its cells\' order from its first frame; a lookup tree brings a 3D one its own, and the view is settled only once that is adopted', t => {
  silenceCalculationNotifications(t);
  // Of a 3D store, cells open by rank are in their order as they are stored.
  for (const [dimension, priority] of [[2, DEFAULT_CELL_PRIORITY], [3, DEFAULT_CELL_PRIORITY], [3, OPEN_ORDER_PRIORITY]]) {
    const gl = createGl();
    const { renderer } = createRenderer(gl, { pointCount: 3_000, dimension });
    renderer._cellPriority = priority;
    const { jobs, land } = deferTreeBuilds(renderer);
    renderer.onAsyncTreeReady = () => {};
    renderer._assertOperational = () => {};
    renderer._presentedViewIds = ['live'];
    const flat = dimension === 2;
    const asStored = priority.seed === null;
    assert.equal(renderer.isPresentedGeometrySettled(), asStored, 'final once it is drawn in its order');
    renderer.render(params('live', { dimension }));
    const first = renderer._liveOrder;
    const own = mapDrawOrder(renderer._positions, dimension, priority);
    assert.deepEqual(first?.drawOrder.indices ?? null, asStored ? null : own.indices);
    assert.deepEqual(renderer.getViewDrawOrder('live'), asStored ? null : own.indices);
    assert.equal(renderer.isPresentedGeometrySettled(), true);

    // A cell lookup's tree (prepareCellPicking), built in a worker.
    void renderer.buildSpatialIndexInBackground('live');
    assert.equal(jobs.length, 1);
    assert.equal(renderer.isPresentedGeometrySettled(), flat, 'a 3D tree being built reorders the store when it lands');
    land(jobs[0]);
    const tree = renderer.spatialIndices.get(dimension);
    assert.ok(tree);
    assert.equal(renderer.isPresentedGeometrySettled(), flat, 'landed, not adopted: the next 3D frame draws another order');
    renderer.render(params('live', { dimension }));
    assert.equal(renderer._liveOrder.drawOrder, tree.drawOrder, 'the store holds the order of the lookup tree');
    assert.equal(renderer.getViewDrawOrder('live'), tree.drawOrder.indices);
    if (flat) assert.strictEqual(renderer._liveOrder, first);
    assert.equal(renderer.isPresentedGeometrySettled(), true);

    // More cells opened in place, and fewer: no tree is asked for them, and they are drawn in their own order too.
    const cloud = makeCloud(6_000, 3, dimension);
    for (const pointCount of [6_000, 2_000]) {
      const positions = cloud.positions.slice(0, pointCount * dimension);
      renderer.resizeLiveCells(positions, cloud.colors.slice(0, pointCount * 4), { dimensionLevel: dimension });
      renderer.render(params('live', { dimension }));
      assert.equal(renderer.isPresentedGeometrySettled(), true, `${dimension}D, ${pointCount} cells: settled`);
      if (!asStored) assert.deepEqual(renderer.getViewDrawOrder('live'), mapDrawOrder(positions, dimension, priority).indices);
    }
    assert.equal(jobs.length, 1, 'no tree was built for them');
  }
});

test('color stores kept for an order are deleted when the order is retired', () => {
  const gl = createGl();
  const { renderer } = createRenderer(gl);
  renderer._liveColorCache = new Map();
  const keptBuffer = gl.createBuffer();
  const otherBuffer = gl.createBuffer();
  const storeOrder = (texture, adopted) => new StoreOrder({
    pointCount: 4,
    target: { indices: new Uint32Array(4), pointCount: 4 },
    adopted,
    base: null,
    baseEnd: adopted,
    map: { texture, plan: null, byteLength: 16 },
    ranked: true,
  });
  const retiredTexture = gl.createTexture();
  // Two steps of one order (one slot map), and an order of another store.
  const step = storeOrder(retiredTexture, 2);
  const retired = new StoreOrder({ ...step, adopted: 4, baseEnd: 4, map: step.map });
  const kept = storeOrder(gl.createTexture(), 4);
  renderer._liveColorCache.set(step, { buffer: keptBuffer, byteLength: 16, source: renderer._colors, lastUsed: 0 });
  renderer._liveColorCache.set(kept, { buffer: otherBuffer, byteLength: 16, source: renderer._colors, lastUsed: 0 });
  assert.equal(renderer.getKeptColorBytes(), 32);

  renderer._retireStoreOrder(retired, null);
  renderer._drainDataRetirements();

  assert.equal(renderer.getKeptColorBytes(), 16, 'only the store for a live order stays kept');
  assert.equal(gl._state.live.buffers.has(keptBuffer), false);
  assert.equal(gl._state.live.buffers.has(otherBuffer), true);
  assert.equal(gl._state.live.textures.has(retiredTexture), false);
});

// ---------------------------------------------------------------------------
// Segmented stores (rendering/high-perf/point-store-segments.js): the same
// slots drawn in the same order, whatever the segment size.
// ---------------------------------------------------------------------------

/** The global slots a frame's draws submit, in submission order. */
function drawnSlots(renderer, draws) {
  const segments = renderer.vao.segments;
  const slots = [];
  for (const draw of draws) {
    const segment = renderer.vao.vaos.indexOf(draw.vao);
    assert.ok(segment >= 0, 'every point draw binds one of the store\'s segment VAOs');
    const base = segments[segment].first;
    const ranges = draw.kind === 'multi'
      ? draw.firsts.map((first, range) => [first, draw.counts[range]])
      : [[draw.first, draw.count]];
    for (const [first, count] of ranges) {
      assert.ok(first + count <= segments[segment].count, 'a draw stays inside its segment');
      for (let slot = first; slot < first + count; slot++) slots.push(base + slot);
    }
  }
  return slots;
}

test('a store in many segments draws the slots one store draws, in the same order, and holds the same bytes', t => {
  silenceCalculationNotifications(t);
  const pointCount = 20_000;
  for (const multiDraw of [false, true]) {
    const runs = [null, 1_000, 4_096].map(segmentPoints => {
      const gl = createGl({ multiDraw });
      const { renderer } = createRenderer(gl, { lod: true, frustum: true, pointCount, maxPointsPerNode: 64, segmentPoints });
      const frames = {};
      for (const [name, forceLOD, mvp] of [
        ['full detail', -1, matrix(0.5)],
        ['full detail, culled', -1, matrix(1.7, 0.3, -0.2)],
        ['reduced level', 5, matrix(0.5)],
        ['reduced level, culled', 5, matrix(1.7, 0.3, -0.2)],
      ]) {
        renderer.useFrustumCulling = name.endsWith('culled');
        renderer.render(params('live', { mvp, forceLOD }));
        const mark = gl._state.draws.length;
        renderer.render(params('live', { mvp, forceLOD }));
        frames[name] = drawnSlots(renderer, gl._state.draws.slice(mark));
      }
      const words = new Uint32Array(pointCount * 2);
      renderer.buffers.positions.read(words);
      const colors = new Uint32Array(pointCount);
      renderer.buffers.colors.read(colors);
      return { frames, words, colors, segments: renderer.buffers.positions.segments.length };
    });
    const [whole, ...split] = runs;
    assert.equal(whole.segments, 1);
    for (const run of split) {
      assert.ok(run.segments > 1);
      for (const [name, slots] of Object.entries(whole.frames)) {
        assert.ok(slots.length > 0, name);
        assert.deepEqual(run.frames[name], slots, `${name}, ${run.segments} segments, multi-draw ${multiDraw}`);
      }
      assert.deepEqual(run.words, whole.words, 'positions gathered into the draw order, bit for bit');
      assert.deepEqual(run.colors, whole.colors, 'colors gathered into the draw order, bit for bit');
    }
  }
});

test('a draw order the store cannot adopt is said once, the view draws full detail, and it is tried again when LOD is toggled', t => {
  silenceCalculationNotifications(t);
  const notifications = getNotificationCenter();
  const errors = [];
  const details = [];
  const previousError = notifications.error;
  notifications.error = (message, options = {}) => { errors.push(String(message)); details.push(options.details); };
  t.after(() => { notifications.error = previousError; });
  const gl = createGl();
  const pointCount = 5_000;
  const { renderer } = createRenderer(gl, { lod: true, pointCount });
  // The GPU refuses the gather once (an allocation it cannot hold).
  const writeWords = renderer._permuter.writeWords;
  let refusals = 1;
  let gathers = 0;
  renderer._permuter.writeWords = (...args) => {
    gathers += 1;
    if (refusals-- > 0) throw new RangeError('GPU permute could not allocate its source texture (WebGL error 0x505).');
    return writeWords(...args);
  };
  for (let frame = 0; frame < 3; frame++) {
    const mark = gl._state.draws.length;
    renderer.render(params('live', { forceLOD: 3 }));
    const draws = gl._state.draws.slice(mark);
    assert.deepEqual(draws.map(draw => [draw.first, draw.count]), [[0, pointCount]], 'full detail, not a silent level');
    assert.equal(renderer.getStats('live').lodLevel, -1);
  }
  assert.equal(gathers, 1, 'not retried every frame');
  assert.equal(errors.length, 1, 'said once');
  // Said for the person, the GPU's own words under Details.
  assert.equal(errors[0], 'Drawing the live view may be slower: the graphics card could not sort its 5,000 cells, so every cell is drawn at full detail. Of cells at one place, the one stored last in the file is seen.');
  assert.match(details[0], /GPU permute could not allocate/);
  renderer._presentedViewIds = ['live'];
  assert.equal(renderer.isPresentedGeometrySettled(), true, 'the view draws its final picture');
  // Memory released since does not retry it (every deletion counts as a
  // release, the failed attempt's own included); toggling LOD does.
  renderer._releaseEpoch = (renderer._releaseEpoch ?? 0) + 1;
  renderer.render(params('live', { forceLOD: 3 }));
  assert.equal(gathers, 1);
  renderer._assertOperational = () => {};
  renderer.setAdaptiveLOD(false);
  renderer.setAdaptiveLOD(true);
  renderer.render(params('live', { forceLOD: 3 }));
  const tree = renderer.spatialIndices.get(2);
  assert.equal(renderer._liveOrder.drawOrder, tree.drawOrder);
  const mark = gl._state.draws.length;
  renderer.render(params('live', { forceLOD: 3 }));
  assert.deepEqual(gl._state.draws.slice(mark).map(draw => [draw.first, draw.count]), [[0, tree.lodLevels[3].pointCount]]);
  assert.equal(errors.length, 1);
});

// ---------------------------------------------------------------------------
// Levels in rank order (rendering/high-perf/lod-levels.js `RankLevels`,
// rendering/high-perf/store-order.js): a store of cells opened in priority
// order draws its levels at once as prefixes, in 3D takes its tree's order
// band by band, and grows or shrinks in place.
// ---------------------------------------------------------------------------

/** A renderer over `pointCount` cells opened in priority order (`OPEN_ORDER_PRIORITY`). */
function createRankRenderer(gl, pointCount, cloud = null, dimension = 2) {
  const { renderer, positions, colors } = createRenderer(gl, {
    lod: true, pointCount, maxPointsPerNode: 64, segmentPoints: 4096, dimension,
  });
  if (cloud !== null) {
    renderer.buffers.positions.write(cloud.positions);
    renderer.buffers.colors.write(cloud.colors);
    renderer._positions = cloud.positions;
    renderer._colors = cloud.colors;
  }
  Object.assign(renderer, {
    _cellPriority: OPEN_ORDER_PRIORITY,
    _boundingSphere: renderer._computeBoundingSphere(renderer._positions, dimension),
    _liveColorCache: new Map(),
    _assertOperational() {},
  });
  return { renderer, positions: cloud?.positions ?? positions, colors: cloud?.colors ?? colors };
}

/** Each slot's source cell must hold that cell's words, in the position and color stores. */
function assertStoreHolds(renderer, label) {
  const order = renderer._liveOrder;
  const n = renderer.pointCount;
  const dimension = renderer.currentDimensionLevel;
  const positions = new Float32Array(n * dimension);
  renderer.buffers.positions.read(positions);
  const colors = new Uint8Array(n * 4);
  renderer.buffers.colors.read(colors);
  for (let slot = 0; slot < n; slot++) {
    const id = order === null ? slot : order.sourceOf(slot);
    if (positions.subarray(slot * dimension, (slot + 1) * dimension).some((value, axis) => value !== renderer._positions[id * dimension + axis])
      || colors[slot * 4] !== renderer._colors[id * 4] || colors[slot * 4 + 1] !== renderer._colors[id * 4 + 1]) {
      assert.fail(`${label}: slot ${slot} does not hold cell ${id}`);
    }
  }
}

/** Whether every ladder prefix of the store holds exactly its own ranks. */
function assertLevelsAreRankPrefixes(renderer, label) {
  const order = renderer._liveOrder;
  for (const count of lodLadder(renderer.pointCount)) {
    const seen = new Uint8Array(count);
    for (let slot = 0; slot < count; slot++) {
      const id = order === null ? slot : order.sourceOf(slot);
      assert.ok(id < count && seen[id] === 0, `${label}: the first ${count} slots hold ranks below ${count}`);
      seen[id] = 1;
    }
  }
}

test('cells in rank order draw every level at once, as a prefix of the store, with nothing built or uploaded', t => {
  silenceCalculationNotifications(t);
  const gl = createGl();
  const pointCount = 30_000;
  const { renderer } = createRankRenderer(gl, pointCount, null, 3);
  // No tree yet (the worker is still building it).
  renderer._requestSpatialIndex = () => {};
  const ladder = lodLadder(pointCount);
  for (const level of [0, 5, ladder.length - 2]) {
    const mark = gl._state.draws.length;
    const uploads = gl._state.calls.length;
    renderer.render(params('live', { forceLOD: level, dimension: 3 }));
    const slots = drawnSlots(renderer, gl._state.draws.slice(mark));
    assert.equal(slots.length, ladder[level]);
    assert.deepEqual([slots[0], slots.at(-1)], [0, ladder[level] - 1]);
    assert.equal(renderer.getStats('live').lodLevel, level);
    assert.equal(renderer._liveOrder, null, 'no permutation');
    assert.deepEqual(uploadsSince(gl, uploads), [], 'nothing gathered or uploaded');
  }
  assert.equal(renderer.getLODLevelCount(3), ladder.length);
  // The level's cells, as consumers read them: the first ranks, named by
  // their count, with nothing built per cell.
  const membership = renderer.getCurrentLodMembership('live', 3);
  assert.equal(membership.count, ladder[ladder.length - 2]);
  assert.equal(membership.admissionLevels, null);
  assert.equal(membership.indices, null);
  assert.equal(lodMembershipAdmits(membership, membership.count - 1), true);
  assert.equal(lodMembershipAdmits(membership, membership.count), false);
  assert.strictEqual(renderer.getCurrentLodMembership('live', 3), membership, 'one record a level');
});

test('a 3D store takes its tree\'s order band by band; every level draws its own cells at every step', t => {
  silenceCalculationNotifications(t);
  const gl = createGl();
  const pointCount = 30_000;
  const { renderer } = createRankRenderer(gl, pointCount, null, 3);
  renderer._ensureLiveColorsInOrder();
  const tree = renderer._getOrBuildSpatialIndexForDimension(3, false);
  assert.equal(tree.drawOrder.ranked, true);
  let steps = 0;
  while (renderer._liveOrder?.drawOrder !== tree.drawOrder) {
    const { order } = renderer._advanceStoreOrder(LIVE_STORE_FOR_TEST, renderer._liveOrder, tree.drawOrder, 1);
    steps += 1;
    assert.equal(renderer._liveColorOrder, order, 'the colors follow each step');
    assertLevelsAreRankPrefixes(renderer, `step ${steps}`);
    assertStoreHolds(renderer, `step ${steps}`);
  }
  assert.equal(steps, tree.drawOrder.bandCount);
  // Then the tree draws, culled, as a store adopted at once would.
  const mark = gl._state.draws.length;
  renderer.useFrustumCulling = true;
  renderer.render(params('live', { forceLOD: 3, mvp: matrix(1.5), dimension: 3 }));
  assert.ok(renderer.getStats('live').frustumCulled);
  assert.ok(gl._state.draws.length > mark);
  // A forced level culled draws at most that level's cells.
  assert.equal(renderer.getStats('live').lodLevel, 3);
  assert.ok(renderer.getStats('live').visiblePoints <= lodLadder(pointCount)[3], String(renderer.getStats('live').visiblePoints));
});

test('a frame moves a bounded number of points of a 3D store; the frames between draw levels by rank', t => {
  silenceCalculationNotifications(t);
  const gl = createGl();
  const { renderer } = createRankRenderer(gl, 30_000, null, 3);
  let asked = 0;
  renderer.onAsyncTreeReady = () => { asked += 1; };
  renderer._frameAdoptionPoints = 0;
  // A frame whose budget is one band: the store moves one band and asks for
  // the next frame.
  renderer._frameAdoptionPoints = STORE_ORDER_BUDGET_FOR_TEST - 1;
  renderer.render(params('live', { forceLOD: 2, dimension: 3 }));
  const order = renderer._liveOrder;
  assert.ok(order !== null && order.complete === false && order.adopted > 0, 'one step taken');
  assert.ok(asked > 0, 'another frame is asked for');
  assert.equal(renderer.getStats('live').lodLevel, 2, 'the level still draws, by rank');
  renderer.beginFrame();
  renderer.render(params('live', { forceLOD: 2, dimension: 3 }));
  assert.equal(renderer._liveOrder.complete, true);
});

/**
 * What holds the deferred check of each band the renderer writes from now on
 * (`writeWordsRange`'s `readAfter`, `deferWebGLErrorCheck`): the check is
 * read only once it answers true.
 */
function holdsOfBandChecks(renderer) {
  const holds = [];
  const write = renderer._permuter.writeWordsRange;
  renderer._permuter.writeWordsRange = (...args) => {
    if (typeof args[6]?.readAfter === 'function') holds.push(args[6].readAfter);
    return write(...args);
  };
  return holds;
}

/** Run frames until the live store holds its tree's order whole. */
function adoptAll(renderer) {
  const dimension = renderer.currentDimensionLevel;
  for (let frame = 0; frame < 100; frame++) {
    renderer.beginFrame();
    renderer.render(params('live', { forceLOD: 1, dimension }));
    const tree = renderer.spatialIndices.get(dimension);
    if (tree && renderer._liveOrder?.drawOrder === tree.drawOrder) return tree;
  }
  throw new Error('the store never took its tree order');
}

for (const dimension of [2, 3]) for (const [from, to] of [[20_000, 30_000], [30_000, 12_345], [30_000, 20_000], [12_345, 30_000]]) {
  test(`${dimension}D cells resized in place ${from} -> ${to}: kept slots are not uploaded, the checks of the bands written before are let be read, and after the next order is adopted the store is a direct open's, byte for byte`, t => {
    silenceCalculationNotifications(t);
    const cloud = makeCloud(Math.max(from, to), 11, dimension);
    const prefix = n => ({ positions: cloud.positions.slice(0, n * dimension), colors: cloud.colors.slice(0, n * 4) });
    const gl = createGl();
    const { renderer } = createRankRenderer(gl, from, prefix(from), dimension);
    const bandChecks = holdsOfBandChecks(renderer);
    adoptAll(renderer);
    const next = prefix(to);
    const mark = gl._state.calls.length;
    const result = renderer.resizeLiveCells(next.positions, next.colors, { dimensionLevel: dimension });
    // The order's bands were written in the frames before; their checks are
    // read once the GPU has run them, which can come after the Apply. The
    // store's order now describes the resized cells and will not be completed
    // by its tree's order (a new tree replaces it), so nothing holds them.
    assert.ok(bandChecks.length > 0, 'the bands were checked later');
    assert.deepEqual(bandChecks.map(readAfter => readAfter()), bandChecks.map(() => true), 'the bands\' checks are let be read');
    const written = gl._state.calls.slice(mark).filter(call => call.kind === 'bufferSubData')
      .reduce((sum, call) => sum + call.bytes, 0);
    const alphaWritten = gl._state.calls.slice(mark).filter(call => call.kind === 'texSubImage2D')
      .reduce((sum, call) => sum + call.data.length, 0);
    assert.equal(written, result.storeBytes);
    assert.equal(alphaWritten, result.alphaBytes, 'the alpha texture, a byte a cell, is made anew');
    if (to > from) {
      assert.deepEqual([result.appended, result.rewritten], [to - from, 0]);
      assert.equal(result.storeBytes, (to - from) * (dimension * 4 + 4), 'only the added cells go up');
    } else {
      assert.equal(result.removed, from - to);
      assert.ok(result.rewritten <= DRAW_BAND_POINTS && result.rewritten < to, 'at most the band of the cut is rewritten');
    }
    assert.equal(renderer.pointCount, to);
    // Drawable at once: every level is its own ranks.
    assertStoreHolds(renderer, 'resized');
    assertLevelsAreRankPrefixes(renderer, 'resized');
    // Every band of one gather pass is taken from the store itself, those
    // still in the earlier tree's order (below a cut, or below the cells
    // added) too: only a band wider than a pass reads page memory.
    const pageBands = [];
    const writeWordsRange = renderer._permuter.writeWordsRange;
    renderer._permuter.writeWordsRange = (target, first, end, source, ...rest) => {
      if (ArrayBuffer.isView(source) && end - first <= 4096) pageBands.push([first, end]);
      return writeWordsRange(target, first, end, source, ...rest);
    };
    adoptAll(renderer);
    renderer._permuter.writeWordsRange = writeWordsRange;
    assert.deepEqual(pageBands, [], 'no band of one pass is gathered from page memory');
    assertStoreHolds(renderer, 'adopted');

    const directGl = createGl();
    const direct = createRankRenderer(directGl, to, prefix(to), dimension).renderer;
    adoptAll(direct);
    assert.deepEqual(renderer._liveOrder.target.indices, direct._liveOrder.target.indices);
    const read = (store, n, bytes) => {
      const out = new Uint8Array(n * bytes);
      store.read(out);
      return out;
    };
    assert.deepEqual(read(renderer.buffers.positions, to, dimension * 4), read(direct.buffers.positions, to, dimension * 4));
    assert.deepEqual(read(renderer.buffers.colors, to, 4), read(direct.buffers.colors, to, 4));
  });
}

test('3D cells resized while their tree builds in the worker cancel that build; mid-adoption, the store stays drawable and the next tree completes it', async t => {
  silenceCalculationNotifications(t);
  class FakeWorker extends EventTarget {
    static made = [];
    constructor() {
      super();
      this.terminated = false;
      FakeWorker.made.push(this);
    }
    postMessage() {}
    terminate() { this.terminated = true; }
  }
  const previousWorker = globalThis.Worker;
  globalThis.Worker = FakeWorker;
  t.after(() => { globalThis.Worker = previousWorker; });
  const cloud = makeCloud(30_000, 5, 3);
  const prefix = n => ({ positions: cloud.positions.slice(0, n * 3), colors: cloud.colors.slice(0, n * 4) });
  const gl = createGl();
  const { renderer } = createRankRenderer(gl, 20_000, prefix(20_000), 3);
  renderer._permuter = createCpuPermuter(gl);
  renderer.beginFrame();
  renderer.render(params('live', { forceLOD: 2, dimension: 3 }));
  await new Promise(resolve => setTimeout(resolve, 0));
  const worker = FakeWorker.made.at(-1);
  assert.ok(worker && !worker.terminated, 'the tree builds in the worker; the frame drew levels by rank');
  assert.equal(renderer.getStats('live').lodLevel, 2);

  // An Apply lands before the tree: the build for the old positions stops.
  const grown = prefix(30_000);
  renderer.resizeLiveCells(grown.positions, grown.colors, { dimensionLevel: 3 });
  assert.equal(worker.terminated, true);
  renderer.beginFrame();
  renderer.render(params('live', { forceLOD: 2, dimension: 3 }));
  assert.equal(renderer.getStats('live').lodLevel, 2, 'levels by rank at once after the Apply');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.ok(FakeWorker.made.at(-1) !== worker && !FakeWorker.made.at(-1).terminated, 'a build for the new positions');

  // A store part way through its order when cells are cut, then the next
  // tree's order: drawable at every point, and a direct open's in the end.
  globalThis.Worker = previousWorker;
  renderer._retireSpatialTreeWorker();
  const tree = renderer._getOrBuildSpatialIndexForDimension(3, false);
  const bandChecks = holdsOfBandChecks(renderer);
  renderer._advanceStoreOrder(LIVE_STORE_FOR_TEST, renderer._liveOrder, tree.drawOrder, 1);
  renderer._advanceStoreOrder(LIVE_STORE_FOR_TEST, renderer._liveOrder, tree.drawOrder, 1);
  assert.equal(renderer._liveOrder.complete, false);
  // The bands' checks wait for the end of the adoption (each read waits for
  // a whole frame of commands in Chromium): the cut ends it.
  assert.ok(bandChecks.length > 0 && bandChecks.every(readAfter => readAfter() === false), 'held while the store takes its order');
  const cut = prefix(17_000);
  renderer.resizeLiveCells(cut.positions, cut.colors, { dimensionLevel: 3 });
  assert.ok(bandChecks.every(readAfter => readAfter() === true), 'let be read once the cut ends the adoption');
  assertStoreHolds(renderer, 'cut mid-adoption');
  assertLevelsAreRankPrefixes(renderer, 'cut mid-adoption');
  adoptAll(renderer);
  const direct = createRankRenderer(createGl(), 17_000, prefix(17_000), 3).renderer;
  adoptAll(direct);
  const read = (store, n, bytes) => {
    const out = new Uint8Array(n * bytes);
    store.read(out);
    return out;
  };
  assert.deepEqual(read(renderer.buffers.positions, 17_000, 12), read(direct.buffers.positions, 17_000, 12));
  assert.deepEqual(read(renderer.buffers.colors, 17_000, 4), read(direct.buffers.colors, 17_000, 4));
});

// How an adoption spread over frames stops short: no later frame takes the order further. `whole`: the store takes another one instead.
const ADOPTION_STOPS = [
  ['its tree dropped by a change of the cell priority, with none needed since', { whole: true }, renderer => {
    renderer.setAdaptiveLOD(false);
    renderer.setCellPriority(DEFAULT_CELL_PRIORITY);
    assert.equal(renderer.spatialIndices.size, 0, 'the tree is dropped');
    return () => renderer.render(params('live', { dimension: 3 }));
  }],
  ['its view no longer shown', { whole: false }, () => () => {}],
  ['a later band refused', { whole: false }, renderer => {
    renderer._permuter.writeWordsRange = () => {
      throw new RangeError('GPU permute could not allocate its source texture (WebGL error 0x505).');
    };
    return () => renderer.render(params('live', { forceLOD: 2, dimension: 3 }));
  }],
];
for (const [stop, { whole }, stopAdoption] of ADOPTION_STOPS) {
  test(`a store part way through its tree's order, ${stop}: the checks of its bands are let be read, its source texture is given back and it stays drawable`, t => {
    silenceCalculationNotifications(t);
    const notifications = getNotificationCenter();
    const { error: previousError } = notifications;
    notifications.error = () => {};
    t.after(() => { notifications.error = previousError; });
    const gl = createGl();
    const { renderer } = createRankRenderer(gl, 30_000, null, 3);
    // One band a frame.
    const frame = draw => {
      renderer.beginFrame();
      renderer._frameAdoptionPoints = STORE_ORDER_BUDGET_FOR_TEST - 1;
      draw();
    };
    let sourceHeld = false;
    renderer._permuter.holdRangeSource = () => { sourceHeld = true; };
    renderer._permuter.releaseRangeSource = () => { sourceHeld = false; };
    const bandChecks = holdsOfBandChecks(renderer);
    for (let drawn = 0; drawn < 2; drawn++) {
      frame(() => renderer.render(params('live', { forceLOD: 2, dimension: 3 })));
      assert.ok(renderer._liveOrder.adopted > 0 && renderer._liveOrder.complete === false, 'part way through the order');
      assert.deepEqual([bandChecks.length > 0, bandChecks.some(readAfter => readAfter()), sourceHeld], [true, false, true], 'held while frames take the order further');
    }
    const draw = stopAdoption(renderer);
    frame(draw);
    assert.equal(renderer._liveOrder.complete, whole);
    if (whole) assert.deepEqual(renderer.getViewDrawOrder('live'), mapDrawOrder(renderer._positions, 3, DEFAULT_CELL_PRIORITY).indices, 'the map\'s own order');
    assert.deepEqual(bandChecks.map(readAfter => readAfter()), bandChecks.map(() => true), 'let be read once a frame took the order no further');
    frame(draw);
    assert.equal(sourceHeld, false, 'the source texture is given back');
    assertStoreHolds(renderer, 'stopped part way');
  });
}

test('a recolor with the same colors in another array sends nothing; the same array rewritten is sent again', t => {
  silenceCalculationNotifications(t);
  const gl = createGl();
  const { renderer, colors } = createRenderer(gl, { pointCount: 5_000 });
  renderer._liveColorCache = new Map();
  renderer.render(params('live'));
  renderer.updateColors(colors.slice());
  assert.equal(renderer._colorsDirty, false, 'equal bytes in a new array: nothing to publish');
  const same = renderer._colors;
  same[0] ^= 1;
  renderer.updateColors(same);
  assert.equal(renderer._colorsDirty, true, 'the same array may have been rewritten: sent again');
  renderer.render(params('live'));
  const changed = renderer._colors.slice();
  changed[4] ^= 1;
  renderer.updateColors(changed);
  assert.equal(renderer._colorsDirty, true);
});

test('a band whose deferred error check fails gives the order up: the store is written again in source order and says so once', t => {
  silenceCalculationNotifications(t);
  const notifications = getNotificationCenter();
  const errors = [];
  const details = [];
  const previousError = notifications.error;
  notifications.error = (message, options = {}) => { errors.push(String(message)); details.push(options.details); };
  t.after(() => { notifications.error = previousError; });
  const gl = createGl();
  const { renderer } = createRankRenderer(gl, 30_000, null, 3);
  renderer._ensureLiveColorsInOrder();
  const tree = renderer._getOrBuildSpatialIndexForDimension(3, false);
  // The renderer hands each band its deferred check's failure handler.
  let onError = null;
  const write = renderer._permuter.writeWordsRange;
  renderer._permuter.writeWordsRange = (...args) => {
    onError = args[6]?.onError ?? onError;
    return write(...args);
  };
  renderer._advanceStoreOrder(LIVE_STORE_FOR_TEST, renderer._liveOrder, tree.drawOrder, 1);
  renderer._advanceStoreOrder(LIVE_STORE_FOR_TEST, renderer._liveOrder, tree.drawOrder, 1);
  assert.equal(typeof onError, 'function', 'every band write is checked, later');
  onError(new Error('GPU permute write of slots [1000, 1250): INVALID_OPERATION'));
  assert.equal(renderer._liveOrder, null);
  assert.equal(renderer._colorsDirty, true);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^Drawing the live view may be slower: the graphics card could not sort its [\d,]+ cells, so cells off screen are drawn too\.$/);
  assert.equal(typeof details[0], 'string');
  renderer.render(params('live', { forceLOD: 2, dimension: 3 }));
  assertStoreHolds(renderer, 'after the failure');
  assert.equal(renderer._liveOrder, null, 'not tried again until LOD or culling is toggled');
});

test('a recolor the GPU could not gather, found in a later frame, is made again once the memory kept for speed is let go; with none kept the store is put in source order, its colors written with no gather', t => {
  silenceCalculationNotifications(t);
  const notifications = getNotificationCenter();
  const errors = [];
  const previousError = notifications.error;
  notifications.error = message => { errors.push(String(message)); };
  t.after(() => { notifications.error = previousError; });
  const gl = createGl();
  const { renderer } = createRenderer(gl, { lod: true, frustum: true, pointCount: 6_000 });
  renderer.render(params('live'));
  const permuter = renderer._permuter;
  const recolor = value => {
    renderer.updateColors(new Uint8Array(6_000 * 4).fill(value));
    renderer.render(params('live'));
  };
  recolor(7);
  const failed = permuter.lastOnError;
  recolor(9);
  // A view kept before the refusal is known takes the store's bytes, whatever they are.
  const kept = ['kept', 'kept, not presented'];
  const bytesOf = id => gl._state.stores.get(renderer.snapshotBuffers.get(id).colorOwner.buffer.segments[0].buffer);
  for (const id of kept) {
    renderer.createSnapshotBuffer(id, renderer._colors, null, renderer._positions, 2, 'live');
    bytesOf(id).fill(0);
  }
  renderer.setPresentedViews(['live', 'kept']);
  const warned = t.mock.method(console, 'warn', () => {});
  const refusal = new Error('GPU permute write of 6,000 points (1 word a point): OUT_OF_MEMORY');
  permuter.lastOnError(refusal);
  renderer.render(params('live'));
  assert.equal(renderer.snapshotBuffers.get('kept, not presented').storesReleased, true, 'the view not shown lets its stores go');
  assert.notEqual(renderer._liveOrder, null);
  assertStoreHolds(renderer, 'made again');
  assert.deepEqual([errors, warned.mock.callCount()], [[], 1]);
  const gathers = permuter.wordWrites[1];
  permuter.lastOnError(refusal);
  renderer.render(params('live'));
  assert.equal(renderer._liveOrder, null);
  assertStoreHolds(renderer, 'after the refused recolor');
  renderer.setPresentedViews(['live', ...kept]);
  for (const id of kept) {
    renderer.renderWithSnapshot(id, params(id));
    assert.ok(bytesOf(id).every(byte => byte === 9), `${id}: written again from the page`);
  }
  // The recolor before it failed too: its order is no store's any more.
  failed(new Error('the same, of the recolor before'));
  recolor(11);
  assertStoreHolds(renderer, 'recolored since');
  assert.equal(permuter.wordWrites[1], gathers, 'written with no gather');
  assert.deepEqual(errors, ['Drawing the live view may be slower: the graphics card could not sort its 6,000 cells, so every cell is drawn at full detail. Of cells at one place, the one stored last in the file is seen.']);
});

test('every CPU reader sees the store as drawn while it takes its order: one rank record throughout, figure export draw order, highlight prefixes', async t => {
  silenceCalculationNotifications(t);
  const gl = createGl();
  const pointCount = 30_000;
  const { renderer } = createRankRenderer(gl, pointCount, null, 3);
  Object.assign(renderer, { _lodSpatialOwnerTokens: new WeakMap() });
  renderer._requestSpatialIndex = () => {};
  const ladder = lodLadder(pointCount);
  // Rank phase: a forced level is the first ranks, read without a tree.
  renderer.render(params('live', { forceLOD: 3, dimension: 3 }));
  assert.equal(renderer.getViewDrawOrder('live'), null, 'source order: figure export draws by cell');
  const membership = renderer.getCurrentLodMembership('live', 3);
  assert.deepEqual(
    [membership.count, membership.admissionLevels, membership.indices],
    [ladder[3], null, null],
    'velocity, edges, picking and highlights read the first cells by count'
  );
  // Part way through the tree's order: the draw order a figure follows is
  // each slot's cell, and the level is still the first slots, the same record.
  delete renderer._requestSpatialIndex;
  const tree = renderer._getOrBuildSpatialIndexForDimension(3, false);
  for (let step = 0; step < 4; step++) {
    renderer._advanceStoreOrder(LIVE_STORE_FOR_TEST, renderer._liveOrder, tree.drawOrder, 1);
    assert.strictEqual(
      renderer._rankLevelsOf(LIVE_STORE_FOR_TEST).getLodMembership(3),
      membership,
      `band ${step}: no record (and nothing per cell) is made per band`
    );
  }
  const partial = renderer._liveOrder;
  assert.equal(partial.complete, false);
  const drawOrder = renderer.getViewDrawOrder('live');
  for (let slot = 0; slot < pointCount; slot += 997) assert.equal(drawOrder[slot], partial.sourceOf(slot));
  assert.deepEqual(Array.from(drawOrder).sort((a, b) => a - b), Array.from({ length: pointCount }, (_, cell) => cell));
  renderer._perViewState.get('live').lastLodLevel = -1;
  // A frame whose adoption budget is spent: the store stays part way.
  renderer.beginFrame();
  renderer._frameAdoptionPoints = STORE_ORDER_BUDGET_FOR_TEST;
  renderer.render(params('live', { forceLOD: 3, dimension: 3 }));
  assert.strictEqual(renderer._liveOrder, partial);
  assert.strictEqual(renderer.getCurrentLodMembership('live', 3), membership);
  // The highlight renderer draws such a level from the store itself.
  const { HighlightRenderer } = await import('../assets/js/rendering/highlight-renderer.js');
  const store = { buffer: renderer.buffers.positions, dimension: 3, positions: renderer._positions, order: partial };
  const slots = HighlightRenderer.prototype._slotStoreFor.call(
    { hpRenderer: { getViewPointStore: () => store } },
    'live', renderer._positions, 3, membership,
  );
  assert.deepEqual([slots.order, slots.slots], [partial, ladder[3]]);
  // Once the store holds the tree's order whole, the tree's own record:
  // still the first cells (a ranked tree), now naming them in draw order.
  while (renderer._liveOrder?.drawOrder !== tree.drawOrder) {
    renderer._advanceStoreOrder(LIVE_STORE_FOR_TEST, renderer._liveOrder, tree.drawOrder, Infinity);
  }
  renderer.beginFrame();
  renderer.render(params('live', { forceLOD: 3, dimension: 3 }));
  const adopted = renderer.getCurrentLodMembership('live', 3);
  assert.notStrictEqual(adopted, membership);
  assert.equal(adopted.admissionLevels, null, 'a ranked tree builds no admission bytes');
  assert.equal(adopted.count, ladder[3]);
  assert.deepEqual(Array.from(adopted.indices), Array.from(tree.drawOrder.indices.subarray(0, ladder[3])));
});

test('a tree built under a priority the cells no longer have is not adopted', t => {
  silenceCalculationNotifications(t);
  const gl = createGl();
  const { renderer, positions } = createRenderer(gl, { pointCount: 6_000, dimension: 3 });
  Object.assign(renderer, { _liveColorCache: new Map(), _assertOperational() {}, _boundingSphere: renderer._computeBoundingSphere(renderer._positions, 3) });
  // The worker answers when told to: a tree under the default priority.
  const builds = [];
  renderer._buildSpatialTreeJob = (pos, dimension, priority, onDone) => builds.push({ pos, dimension, priority, onDone });
  renderer._requestSpatialIndex({ kind: 'live' });
  assert.equal(builds.length, 1);
  // The cells are published in priority order meanwhile.
  renderer.setCellPriority(OPEN_ORDER_PRIORITY);
  // A request now does not join that build.
  renderer._requestSpatialIndex({ kind: 'live' });
  assert.equal(builds.length, 2, 'a build under the cells\' priority is asked for');
  const job = priority => buildSpatialTreeJob({
    positions: positions.slice(), dimensionLevel: 3, maxPointsPerNode: 32, maxDepth: 8, priority,
  });
  builds[0].onDone(job(builds[0].priority));
  assert.equal(renderer.spatialIndices.size, 0, 'the stale tree is dropped when it lands');
  builds[1].onDone(job(builds[1].priority));
  const tree = renderer.spatialIndices.get(3);
  assert.ok(tree && tree.drawOrder.ranked === true, 'the tree built under the cells\' priority is installed, its order by open position');
});

test('cells drawn beneath the others (a field\'s no-value grey) take a pass of their own first, at every level and in culled ranges', t => {
  silenceCalculationNotifications(t);
  const gl = createGl();
  const pointCount = 30_000;
  const { renderer, colors } = createRankRenderer(gl, pointCount);
  renderer._requestSpatialIndex = () => {};
  for (const uniforms of renderer.uniformLocations.values()) uniforms.u_drawPass = 'drawPass';
  const passes = [];
  gl.uniform1i = (location, value) => { if (location === 'drawPass') passes.push(value); };
  const drawsOf = level => {
    passes.length = 0;
    const mark = gl._state.draws.length;
    renderer.beginFrame();
    renderer.render(params('live', { forceLOD: level }));
    return { draws: gl._state.draws.slice(mark), passes: [...passes] };
  };
  const ladder = lodLadder(pointCount);
  // Every cell opaque: one pass.
  for (let cell = 0; cell < pointCount; cell++) colors[cell * 4 + 3] = 255;
  renderer.updateColors(colors);
  const single = drawsOf(ladder.length - 2);
  assert.deepEqual(single.passes, [0]);
  // A sparse field: most cells gray beneath (BENEATH_ALPHA_BYTE), every tenth colored.
  for (let cell = 0; cell < pointCount; cell++) colors[cell * 4 + 3] = cell % 10 === 0 ? 255 : BENEATH_ALPHA_BYTE;
  renderer.updateColors(colors);
  for (const level of [0, 5, ladder.length - 2, -1]) {
    const layered = drawsOf(level);
    assert.deepEqual(layered.passes, [1, 2, 0], `level ${level}: beneath first, then the rest, then reset`);
    const half = layered.draws.length / 2;
    assert.ok(Number.isInteger(half) && half > 0);
    assert.deepEqual(
      layered.draws.slice(half).map(draw => [draw.first, draw.count]),
      layered.draws.slice(0, half).map(draw => [draw.first, draw.count]),
      `level ${level}: both passes draw the same slots`
    );
  }
  // Rewritten in place and opaque again: one pass (the answer is read again).
  for (let cell = 0; cell < pointCount; cell++) colors[cell * 4 + 3] = 255;
  renderer.updateColors(colors);
  assert.deepEqual(drawsOf(2).passes, [0]);
});

test('cells not read are drawn first, then the cells read from their own slot list at every level the list fits, larger', t => {
  silenceCalculationNotifications(t);
  const gl = createGl();
  const pointCount = 30_000;
  const { renderer, colors } = createRankRenderer(gl, pointCount);
  renderer._requestSpatialIndex = () => {};
  for (const uniforms of renderer.uniformLocations.values()) {
    uniforms.u_drawPass = 'drawPass';
    uniforms.u_pointSize = 'pointSize';
  }
  const passes = [];
  const sizes = [];
  gl.uniform1i = (location, value) => { if (location === 'drawPass') passes.push(value); };
  gl.uniform1f = (location, value) => { if (location === 'pointSize') sizes.push(value); };
  const drawsOf = level => {
    passes.length = 0;
    sizes.length = 0;
    const mark = gl._state.draws.length;
    renderer.beginFrame();
    renderer.render(params('live', { forceLOD: level }));
    return { draws: gl._state.draws.slice(mark), passes: [...passes], sizes: [...sizes], layers: renderer.getCurrentPointLayers('live') };
  };
  // A gene sample spread over the ranks: every 15th cell read (2,000), a
  // tenth of those expressing it, every other cell not read.
  const readCells = [];
  for (let cell = 0; cell < pointCount; cell++) {
    const read = cell % 15 === 0;
    colors[cell * 4 + 3] = !read ? UNREAD_ALPHA_BYTE : cell % 150 === 0 ? 255 : BENEATH_ALPHA_BYTE;
    if (read) readCells.push(cell);
  }
  renderer.updateColors(colors);
  const ladder = lodLadder(pointCount);
  const fits = ladder.findIndex(count => count >= readCells.length && count < pointCount);
  assert.ok(fits > 0, 'a reduced level holds more cells than are read');
  for (const level of [fits, -1]) {
    const drawn = drawsOf(level);
    assert.deepEqual(drawn.passes, [3, 1, 2, 0], `level ${level}: not read, then the grey, then the colored, then reset`);
    const elements = drawn.draws.filter(draw => draw.kind === 'elements');
    const arrays = drawn.draws.filter(draw => draw.kind === 'arrays');
    // The cells not read: the level's ranges; each read layer: every read cell by its slot.
    assert.equal(arrays.reduce((sum, draw) => sum + draw.count, 0), renderer._perViewState.get('live').stats.visiblePoints, `level ${level}: the level's own cells`);
    assert.equal(elements.reduce((sum, draw) => sum + draw.count, 0), 2 * readCells.length, `level ${level}: every read cell in each read pass`);
    const list = renderer._liveReadCells;
    const slots = new Uint32Array(gl._state.stores.get(list.buffer).buffer, 0, list.count);
    const order = renderer._liveOrder;
    const segments = renderer.vao.segments;
    const seen = new Set();
    for (let segment = 0; segment < segments.length; segment++) {
      for (let entry = list.starts[segment]; entry < list.starts[segment + 1]; entry++) {
        const slot = segments[segment].first + slots[entry];
        seen.add(order === null ? slot : order.sourceOf(slot));
      }
    }
    assert.deepEqual([...seen].sort((a, b) => a - b), readCells, `level ${level}: the list names exactly the read cells`);
    assert.equal(drawn.layers.readEveryLevel, true);
    assert.ok(drawn.layers.readSizeMultiplier > drawn.layers.sizeMultiplier, 'the read cells are drawn larger');
    assert.equal(drawn.sizes.at(-1), 2 * drawn.layers.readSizeMultiplier, 'the read passes use the read size');
    // A figure draws every cell, whatever the level: its read cells take the pane's full-detail size.
    if (level === -1) {
      const { mvpMatrix, viewportWidth, viewportHeight, pointSize, sizeAttenuation, fov, pointSizeMax, pixelRatio } = params('live');
      assert.equal(figureReadScale({
        positions: renderer._positions, dimension: 2, probes: renderer.getReadProbes(colors), transparency: null,
        renderState: { mvpMatrix, viewportWidth, viewportHeight, pointSize, sizeAttenuation, fov, pointSizeMax, pixelRatio },
      }), drawn.layers.readSizeMultiplier);
    }
  }
  // A level of fewer cells than are read draws its own share of them, by range.
  const coarse = drawsOf(0);
  assert.ok(ladder[0] < readCells.length);
  assert.equal(coarse.draws.filter(draw => draw.kind === 'elements').length, 0);
  assert.deepEqual(coarse.passes, [3, 1, 2, 0]);
  assert.equal(coarse.layers.readEveryLevel, false);
  // Every cell read again: no pass of cells not read, normal sizes.
  for (let cell = 0; cell < pointCount; cell++) colors[cell * 4 + 3] = cell % 10 === 0 ? 255 : BENEATH_ALPHA_BYTE;
  renderer.updateColors(colors);
  const all = drawsOf(-1);
  assert.deepEqual(all.passes, [1, 2, 0]);
  assert.equal(all.layers.readSizeMultiplier, all.layers.sizeMultiplier);
});

test('a growth toward a known target makes its stores and alpha texture once: later steps and cuts only write, with no error read back', t => {
  silenceCalculationNotifications(t);
  const cloud = makeCloud(30_000, 9);
  const prefix = n => ({ positions: cloud.positions.slice(0, n * 2), colors: cloud.colors.slice(0, n * 4) });
  const gl = createGl();
  // One segment holds every cell here (as the default 2^24-slot segments do
  // up to 16.7M cells): a store crossing into a new segment makes that
  // segment once, for the target.
  const { renderer } = createRenderer(gl, { lod: true, pointCount: 20_000, maxPointsPerNode: 64, segmentPoints: 1 << 16 });
  const start = prefix(20_000);
  renderer.buffers.positions.write(start.positions);
  renderer.buffers.colors.write(start.colors);
  Object.assign(renderer, {
    _positions: start.positions,
    _colors: start.colors,
    _cellPriority: OPEN_ORDER_PRIORITY,
    _boundingSphere: renderer._computeBoundingSphere(start.positions, 2),
    _liveColorCache: new Map(),
    _assertOperational() {},
  });
  renderer._requestSpatialIndex = () => {};
  let errorReads = 0;
  const getError = gl.getError;
  gl.getError = () => { errorReads++; return getError(); };
  const allocations = () => gl._state.calls.filter(call => call.kind === 'bufferData' || call.kind === 'texImage2D').length;
  const alphas = n => Uint8Array.from({ length: n }, (_, cell) => (cell % 7 === 0 ? 0 : 1));
  const step = (n, capacity) => {
    const before = { allocations: allocations(), errors: errorReads, uploads: gl._state.calls.length };
    const { positions, colors } = prefix(n);
    const options = { dimensionLevel: 2, alphaValues: alphas(n), ...(capacity === undefined ? {} : { capacity }) };
    renderer.resizeLiveCells(positions, colors, options);
    const uploads = gl._state.calls.slice(before.uploads).filter(call => call.kind === 'texSubImage2D');
    return { allocations: allocations() - before.allocations, errors: errorReads - before.errors, alphaBytes: uploads.reduce((sum, call) => sum + call.data.length, 0) };
  };
  // The first step past what the stores hold makes them for the target.
  const first = step(24_000, 30_000);
  assert.ok(first.allocations > 0);
  assert.equal(renderer.buffers.positions.allocatedByteLength, 30_000 * 8, 'the position store is made for the target');
  assert.equal(renderer.buffers.positions.byteLength, 24_000 * 8, 'and holds the cells shown');
  assert.equal(renderer._colorGpuByteLength, 24_000 * 4, 'the accepted color bytes are the cells shown');
  assert.equal(renderer._alphaTexPlan.itemCount, 24_000);
  assert.ok(renderer._alphaTexPlan.texels >= 30_000, 'the alpha texture is made for the target');
  // A frame draws the cells shown while the stores have room for more: the
  // colors are published into the store (its accepted bytes are the cells').
  const recolored = prefix(24_000).colors.slice();
  for (let cell = 0; cell < 24_000; cell++) recolored[cell * 4] ^= 0xff;
  renderer.updateColors(recolored);
  renderer.beginFrame();
  renderer.render(params('live'));
  assert.equal(renderer._colorsDirty, false, 'the recolor was published');
  // Every later step up to it, and a cut, only writes.
  const second = step(30_000, 30_000);
  assert.deepEqual([second.allocations, second.errors], [0, 0], 'no allocation and no error read back on a step that fits');
  const width = renderer._alphaTexPlan.width;
  assert.ok(second.alphaBytes <= (30_000 - Math.floor(24_000 / width) * width) + width, 'only the rows from the old count on are sent');
  // The colors changed over the kept cells (the recolor above): they go
  // up whole at the next frame.
  renderer.beginFrame();
  renderer.render(params('live'));
  assertStoreHolds(renderer, 'grown to the target');
  const cut = step(17_000);
  assert.deepEqual([cut.allocations, cut.errors], [0, 0], 'a cut keeps every store');
  assert.equal(renderer._alphaTexPlan.itemCount, 17_000);
  assert.equal(renderer._alphaTexPlan.rows, Math.ceil(17_000 / width));
  assertStoreHolds(renderer, 'cut below the target');
  assert.equal(renderer._currentAlphas.length, 17_000);
  // Past the storage, a growth makes it again.
  const past = step(30_000);
  assert.equal(past.alphaBytes > 0, true);
  assertStoreHolds(renderer, 'grown again');
  assert.throws(() => renderer.resizeLiveCells(prefix(20_000).positions, prefix(20_000).colors, { dimensionLevel: 2, capacity: 10 }), { code: 'render-resize-capacity' });
});

test('a store resized toward a capacity makes each segment once, keeps its slots, and a texture plan takes fewer items in place', () => {
  const gl = createGl();
  const allocate = (refusal, run) => run();
  const store = new PointStore(gl, 4);
  const words = n => Uint32Array.from({ length: n }, (_, slot) => slot * 3 + 1);
  store.allocate(10, 4, gl.STATIC_DRAW, allocate, 'test');
  store.write(words(10));
  const madeAt = () => gl._state.calls.filter(call => call.kind === 'bufferData').length;
  const before = madeAt();
  // 10 -> 13 toward 30: the partial segment 2 is made for 4 slots, 3 is new.
  store.resize(13, gl.STATIC_DRAW, allocate, 'test', 30);
  assert.equal(madeAt() - before, 2);
  assert.deepEqual(store.segments.map(segment => [segment.count, segment.capacity]), [[4, 4], [4, 4], [4, 4], [1, 4]]);
  store.write(words(13).subarray(10), 10);
  const segment3 = store.segments[3].buffer;
  // 13 -> 16: inside segment 3's storage, nothing is made.
  const mid = madeAt();
  store.resize(16, gl.STATIC_DRAW, allocate, 'test', 30);
  assert.equal(madeAt() - mid, 0);
  assert.equal(store.segments[3].buffer, segment3);
  store.write(words(16).subarray(13), 13);
  assert.deepEqual(Array.from(store.read(new Uint32Array(16))), Array.from(words(16)));
  // A cut keeps the storage; the byte length counts what is held.
  store.resize(9, gl.STATIC_DRAW, allocate, 'test');
  assert.equal(madeAt() - mid, 0);
  assert.deepEqual(Array.from(store.read(new Uint32Array(9))), Array.from(words(9)));
  assert.equal(store.byteLength, 9 * 4);
  assert.equal(store.allocatedByteLength, (4 + 4 + 4) * 4);
  assert.throws(() => store.resize(12, gl.STATIC_DRAW, allocate, 'test', 11), { code: 'point-store-capacity' });

  const plan = planLinearTexture(30_000, 4096, 256);
  const fewer = resizedLinearPlan(plan, 17_000);
  assert.deepEqual([fewer.width, fewer.widthShift, fewer.rowsPerLayer, fewer.layers, fewer.texels], [plan.width, plan.widthShift, plan.rowsPerLayer, plan.layers, plan.texels]);
  assert.deepEqual([fewer.itemCount, fewer.rows], [17_000, Math.ceil(17_000 / plan.width)]);
  assert.throws(() => resizedLinearPlan(plan, plan.texels + 1), { code: 'linear-texture-capacity' });
});
