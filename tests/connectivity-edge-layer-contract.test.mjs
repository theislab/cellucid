/**
 * Connectivity edges keep the graph on the CPU as loaded (its forward
 * adjacency) and send each pane only its K shown edges, one 12-byte
 * record each, with the endpoints' positions read on the GPU from one
 * position texture a geometry (rendering/connectivity-edge-layer.js).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CONNECTIVITY_DEFAULT_VISIBLE_TARGET,
  CONNECTIVITY_RECORD_BYTES,
  createConnectivityEdgeLayer,
  createEdgeQuads,
  EDGES_AS_VERTICES,
} from '../assets/js/rendering/connectivity-edge-layer.js';
import { createConnectivityEdgeOrder } from '../assets/js/rendering/connectivity-edge-selection.js';
import { drawnLineWidth, LINE_QUAD_GLSL } from '../assets/js/rendering/shaders/edge-grid-shaders.js';
import { connectivityEdgesFromPairs, edgeListOf } from './helpers/connectivity-edges.mjs';
import { drawUniforms } from './helpers/fake-webgl2.mjs';
import { glslFloatFunction } from './helpers/glsl-scalar.mjs';
import { viewerInNode } from './helpers/viewer-in-node.mjs';

function createFakeGl() {
  let next = 1;
  const live = { buffers: new Set(), vaos: new Set(), programs: new Set(), textures: new Set(), feedbacks: new Set() };
  const stores = new Map();
  const textures = new Map();
  const bound = { array: null, elements: null, vao: null, texture: null, unit: 0, offsets: [], divisors: [] };
  const calls = { bufferData: 0, bufferSubData: 0, texSubImage3D: 0, draws: [], gathers: [], lastSubData: null };
  const gl = {
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STATIC_DRAW: 0x88e4,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    SHORT: 0x1402,
    UNSIGNED_SHORT: 0x1403,
    UNSIGNED_INT: 0x1405,
    TRIANGLES: 4,
    TRIANGLE_STRIP: 5,
    NO_ERROR: 0,
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    COMPILE_STATUS: 3,
    LINK_STATUS: 4,
    BLEND: 5,
    FUNC_ADD: 6,
    SRC_ALPHA: 7,
    ONE_MINUS_SRC_ALPHA: 8,
    ONE: 9,
    TEXTURE0: 0x84c0,
    TEXTURE_2D_ARRAY: 0x8c1a,
    TEXTURE_BINDING_2D_ARRAY: 0x8c1d,
    ACTIVE_TEXTURE: 0x84e0,
    UNPACK_ALIGNMENT: 0x0cf5,
    PIXEL_UNPACK_BUFFER: 0x88ec,
    PIXEL_UNPACK_BUFFER_BINDING: 0x88ef,
    MAX_TEXTURE_SIZE: 0x0d33,
    MAX_ARRAY_TEXTURE_LAYERS: 0x88ff,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    NEAREST: 0x2600,
    CLAMP_TO_EDGE: 0x812f,
    R32F: 0x822e,
    RG32F: 0x8230,
    RGB32F: 0x8815,
    RED: 0x1903,
    RG: 0x8227,
    RGB: 0x1907,
    createShader: () => ({ id: next++ }),
    shaderSource() {},
    compileShader() {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    deleteShader() {},
    createProgram() {
      const program = { id: next++ };
      live.programs.add(program);
      return program;
    },
    attachShader() {},
    detachShader() {},
    linkProgram() {},
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    deleteProgram(program) { live.programs.delete(program); },
    getUniformLocation: (_program, name) => name,
    getError: () => 0,
    getParameter(name) {
      if (name === gl.MAX_TEXTURE_SIZE) return 64;
      if (name === gl.MAX_ARRAY_TEXTURE_LAYERS) return 256;
      if (name === gl.ACTIVE_TEXTURE) return gl.TEXTURE0 + bound.unit;
      if (name === gl.TEXTURE_BINDING_2D_ARRAY) return bound.texture;
      if (name === gl.UNPACK_ALIGNMENT) return 4;
      return null;
    },
    createBuffer() {
      const buffer = { id: next++ };
      live.buffers.add(buffer);
      return buffer;
    },
    deleteBuffer(buffer) { live.buffers.delete(buffer); stores.delete(buffer); },
    bindBuffer(target, buffer) {
      if (target === gl.ARRAY_BUFFER) bound.array = buffer;
      if (target === gl.ELEMENT_ARRAY_BUFFER) bound.elements = buffer;
    },
    bufferData(target, data) {
      calls.bufferData++;
      stores.set(target === gl.ARRAY_BUFFER ? bound.array : bound.elements, typeof data === 'number' ? new Uint32Array(data / 4) : data.slice());
    },
    bufferSubData(_target, offset, data, srcOffset, length) {
      calls.bufferSubData++;
      stores.get(bound.array).set(data.subarray(srcOffset, srcOffset + length), offset / 4);
      calls.lastSubData = bound.array;
    },
    createVertexArray() {
      const vao = { id: next++ };
      live.vaos.add(vao);
      return vao;
    },
    deleteVertexArray(vao) { live.vaos.delete(vao); },
    bindVertexArray(vao) { bound.vao = vao; },
    enableVertexAttribArray() {},
    vertexAttribPointer(location, _size, _type, _normalized, _stride, offset) { bound.offsets[location] = offset; },
    vertexAttribIPointer() {},
    vertexAttribDivisor(location, divisor) { bound.divisors[location] = divisor; },
    createTexture() {
      const texture = { id: next++ };
      live.textures.add(texture);
      return texture;
    },
    deleteTexture(texture) { live.textures.delete(texture); textures.delete(texture); },
    activeTexture(unit) { bound.unit = unit - gl.TEXTURE0; },
    bindTexture(_target, texture) { bound.texture = texture; },
    texParameteri() {},
    pixelStorei() {},
    texStorage3D(_target, _levels, format, width, height, depth) {
      textures.set(bound.texture, { format, width, height, depth, values: [] });
    },
    createTransformFeedback() { const feedback = { id: next++ }; live.feedbacks.add(feedback); return feedback; },
    deleteTransformFeedback(feedback) { live.feedbacks.delete(feedback); },
    transformFeedbackVaryings(_program, varyings) { calls.varyings = varyings; },
    bindTransformFeedback() {},
    bindBufferRange(_target, _index, buffer, offset, size) { bound.feedbackBuffer = buffer; bound.feedbackBytes = size; },
    bindBufferBase(_target, _index, buffer) { bound.feedbackBuffer = buffer; },
    beginTransformFeedback() { bound.capturing = true; },
    endTransformFeedback() { bound.capturing = false; },
    disable() {},
    drawArrays(_mode, first, count) {
      calls.gathers.push({ vao: bound.vao, first, count, texture: bound.texture, bytes: bound.feedbackBytes });
    },
    texSubImage3D(_target, _level, x, y, layer, width, height, depth, _format, _type, data, offset) {
      calls.texSubImage3D++;
      textures.get(bound.texture).values.push(Array.from(data.subarray(offset, offset + width * height * 3)));
    },
    useProgram() {},
    enable() {},
    blendEquation() {},
    blendFuncSeparate() {},
    uniformMatrix4fv() {},
    uniform1i() {},
    uniform2i() {},
    uniform2f() {},
    uniform1f() {},
    uniform3fv() {},
    drawElements(mode, count, type, offset) {
      assert.deepEqual([mode, type, offset], [gl.TRIANGLES, gl.UNSIGNED_SHORT, 0]);
      calls.draws.push({ vao: bound.vao, as: 'vertices', edges: count / 6, firstEdge: bound.offsets[1] / (4 * 28), divisor: bound.divisors[1] });
    },
    drawArraysInstanced(mode, first, count, instances) {
      assert.deepEqual([mode, first, count], [gl.TRIANGLE_STRIP, 0, 4]);
      calls.draws.push({ vao: bound.vao, as: 'instances', edges: instances, firstEdge: bound.offsets[1] / 28, divisor: bound.divisors[1] });
    },
  };
  return { gl, live, stores, textures, calls };
}

function makeGraph(cellCount, edgeCount, seed = 3) {
  let state = seed;
  const nextRandom = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  };
  const pairs = new Set();
  while (pairs.size < edgeCount) {
    const a = nextRandom() % cellCount;
    const b = nextRandom() % cellCount;
    if (a !== b) pairs.add(Math.min(a, b) * cellCount + Math.max(a, b));
  }
  const sorted = Array.from(pairs).sort((x, y) => x - y);
  return connectivityEdgesFromPairs(
    sorted.map(key => Math.floor(key / cellCount)),
    sorted.map(key => key % cellCount),
    cellCount,
    sorted.map((_key, index) => 1 + (index % 7)),
  );
}

const FRAME = Object.freeze({
  mvpMatrix: new Float32Array(16),
  modelViewMatrix: new Float32Array(16),
  widthPx: 100,
  heightPx: 100,
  lineWidth: 1,
  pixelRatio: 1,
  lineColor: new Float32Array(3),
  lineAlpha: 1,
  fogDensity: 0,
  fogNear: 0,
  fogFar: 1,
});

function setup({ cellCount = 400, edgeCount = 3000, dimension = 3, graph = makeGraph(cellCount, edgeCount) } = {}) {
  const fake = createFakeGl();
  const geometry = {
    positions: Float32Array.from({ length: cellCount * dimension }, (_value, index) => index * 0.5 - 7),
    dimension,
    generation: 1,
  };
  const jobs = [];
  const counts = [];
  const retained = new Set();
  const layer = createConnectivityEdgeLayer({
    gl: fake.gl,
    getViewGeometry: () => geometry,
    retainsPositions: positions => retained.has(positions),
    onVisibleCount: (viewId, stats) => counts.push([viewId, stats.visibleCount]),
    schedule: callback => { jobs.push(callback); return callback; },
    cancel: handle => { const index = jobs.indexOf(handle); if (index >= 0) jobs.splice(index, 1); },
  });
  layer.setGraph(graph);
  layer.addView('live');
  const runJobs = () => { while (jobs.length > 0) jobs.shift()(); };
  return { ...fake, graph, geometry, layer, jobs, runJobs, counts, retained };
}

/** The selection records last uploaded (the gather writes the draw records on the GPU). */
function records(fake) {
  return fake.stores.get(fake.calls.lastSubData);
}

const bitsOf = value => new Uint32Array(Float32Array.of(value).buffer)[0];

test('a pane draws exactly the first K edges of the order, each record holding its endpoint cells and strength', () => {
  const fake = setup({ dimension: 2 });
  const { layer, graph } = fake;
  layer.setVisibleTarget(250);
  layer.refresh('live');
  assert.equal(layer.draw('live', FRAME), 250);
  const order = createConnectivityEdgeOrder(graph.nEdges);
  const stored = records(fake);
  for (let index = 0; index < 250; index++) {
    const edge = order.at(index);
    assert.deepEqual(
      Array.from(stored.subarray(index * 3, index * 3 + 3)),
      [edgeListOf(graph).sources[edge], edgeListOf(graph).destinations[edge], bitsOf((1 + (edge % 7)) / 7)],
    );
  }
  assert.deepEqual(fake.calls.draws.map(({ firstEdge, edges }) => [firstEdge, edges]), [[0, 250]]);
  // One gather point an edge, reading the geometry's position texture.
  assert.equal(fake.calls.gathers.at(-1).count, 250);
  assert.equal(fake.calls.gathers.at(-1).bytes, 250 * 4 * 28, 'a draw record of 28 bytes for each corner');
});

test('the corners and indices of a draw call give each edge two triangles over its four corners, and never the index that restarts a primitive', () => {
  const { gl, stores, live } = createFakeGl();
  const quads = createEdgeQuads(gl);
  const corners = stores.get(quads.corners);
  const indices = stores.get(quads.indices);
  const edges = indices.length / 6;
  assert.equal(corners.length, edges * 8);
  assert.ok(indices instanceof Uint16Array);
  // 65,535 restarts the primitive in every WebGL 2 draw of 16-bit indices.
  assert.equal(indices.reduce((most, index) => Math.max(most, index), 0), edges * 4 - 1);
  assert.ok(edges * 4 - 1 < 0xffff);
  for (const edge of [0, 1, edges - 1]) {
    const triangles = Array.from(indices.subarray(edge * 6, edge * 6 + 6));
    assert.ok(triangles.every(index => Math.floor(index / 4) === edge), 'an edge reads its own four vertices');
    const cornersOf = triangles.map(index => Array.from(corners.subarray(index * 2, index * 2 + 2)));
    // Source to destination and side to side, the two sharing one diagonal.
    assert.deepEqual(cornersOf, [[-1, -1], [-1, 1], [1, -1], [1, -1], [-1, 1], [1, 1]]);
  }
  assert.equal(live.buffers.size, 2);
});

test('an edge\'s draw record is held for each corner until a pane shows more edges than are drawn as vertices, once past it, and a camera move gathers neither again', () => {
  const nEdges = EDGES_AS_VERTICES + 20_000;
  const nCells = 2000;
  // Every edge ends at the last cell: a graph this long is not built pair by pair.
  const forwardOffsets = Uint32Array.from({ length: nCells + 1 }, (_value, cell) => Math.min(nEdges, cell * Math.ceil(nEdges / (nCells - 1))));
  const fake = setup({ graph: { nCells, nEdges, forwardOffsets, partners: new Uint32Array(nEdges).fill(nCells - 1), strengths: new Float32Array(nEdges).fill(1), maxWeight: 1 }, cellCount: nCells });
  const { layer, calls } = fake;
  const shows = target => {
    layer.setVisibleTarget(target);
    layer.refresh('live');
    for (const list of [calls.draws, calls.gathers]) list.length = 0;
    assert.equal(layer.draw('live', FRAME), target);
    assert.equal(layer.draw('live', FRAME), target);
    assert.equal(calls.gathers.length, 1, 'the second frame reads what the first gathered');
    assert.equal(calls.gathers[0].count, target);
    const frame = calls.draws.slice(0, calls.draws.length / 2);
    assert.deepEqual(calls.draws.slice(frame.length), frame);
    return { frame, recordBytes: calls.gathers[0].bytes / target, gpuBytes: layer.describeMemory().panes[0].gpuBytes };
  };
  const vertices = shows(EDGES_AS_VERTICES);
  assert.equal(vertices.recordBytes, 4 * 28);
  // Every edge once: each call starts where the last one ended.
  let next = 0;
  for (const { as, firstEdge, edges, divisor } of vertices.frame) {
    assert.deepEqual([as, firstEdge, divisor], ['vertices', next, 0]);
    next += edges;
  }
  assert.equal(next, EDGES_AS_VERTICES);
  assert.equal(vertices.gpuBytes, EDGES_AS_VERTICES * 124);
  const instances = shows(nEdges);
  assert.equal(instances.recordBytes, 28);
  assert.deepEqual(instances.frame.map(({ as, firstEdge, edges, divisor }) => [as, firstEdge, edges, divisor]), [['instances', 0, nEdges, 1]]);
  // The room for the vertices stays: the next filter may show few enough again.
  assert.equal(instances.gpuBytes, nEdges * 12 + EDGES_AS_VERTICES * 4 * 28);
  assert.equal(shows(1000).recordBytes, 4 * 28);
});

test('the positions texture holds the pane geometry bit for bit, one texel a cell', () => {
  const fake = setup({ cellCount: 150, edgeCount: 600, dimension: 3 });
  const { layer, geometry } = fake;
  layer.refresh('live');
  layer.draw('live', FRAME);
  assert.equal(fake.textures.size, 1);
  const [texture] = fake.textures.values();
  assert.equal(texture.format, fake.gl.RGB32F);
  // 150 cells in rows of 64 texels: two full rows, then the partial last row.
  assert.deepEqual([texture.width, texture.height, texture.depth], [64, 3, 1]);
  assert.deepEqual(texture.values.flat(), Array.from(geometry.positions));
});

test('GPU memory is K records a pane plus one position texture a geometry; a camera move uploads and gathers nothing', () => {
  const fake = setup({ cellCount: 2000, edgeCount: 20_000 });
  const { layer } = fake;
  layer.setVisibleTarget(1000);
  layer.refresh('live');
  layer.draw('live', FRAME);
  assert.equal(CONNECTIVITY_RECORD_BYTES, 12);
  const memory = layer.describeMemory();
  // 12 bytes of selection record and four draw records of 28 an edge.
  assert.equal(memory.panes[0].gpuBytes, 1000 * 124);
  assert.equal(memory.positionTextureBytes, 64 * 32 * 3 * 4);
  assert.equal(memory.gpuBytes, 1000 * 124 + memory.positionTextureBytes);
  const before = { ...fake.calls, draws: fake.calls.draws.length, gathers: fake.calls.gathers.length };
  layer.draw('live', FRAME);
  layer.draw('live', FRAME);
  assert.equal(fake.calls.bufferData, before.bufferData);
  assert.equal(fake.calls.bufferSubData, before.bufferSubData);
  assert.equal(fake.calls.texSubImage3D, before.texSubImage3D);
  assert.equal(fake.calls.gathers.length, before.gathers);
});

test('a filter re-selects the first K visible edges; the visible count is reported once known', () => {
  const fake = setup();
  const { layer, graph, runJobs, counts } = fake;
  layer.setVisibleTarget(100);
  const transparency = Uint8Array.from({ length: graph.nCells }, (_value, cell) => (cell % 3 === 0 ? 0 : 1));
  layer.publishVisibility('live', { transparency, lodMembership: null });
  const stats = layer.refresh('live');
  assert.equal(stats.current, true);
  const order = createConnectivityEdgeOrder(graph.nEdges);
  let visible = 0;
  const shown = [];
  for (let rank = 0; rank < graph.nEdges; rank++) {
    const edge = order.at(rank);
    if (transparency[edgeListOf(graph).sources[edge]] && transparency[edgeListOf(graph).destinations[edge]]) {
      visible++;
      if (shown.length < 100) shown.push(edge);
    }
  }
  assert.equal(stats.shownCount, shown.length);
  layer.draw('live', FRAME);
  const stored = records(fake);
  shown.forEach((edge, index) => {
    assert.equal(stored[index * 3], edgeListOf(graph).sources[edge]);
    assert.equal(stored[index * 3 + 1], edgeListOf(graph).destinations[edge]);
  });
  assert.ok(stats.visibleCount === null || stats.visibleCount === visible);
  assert.deepEqual(counts, [], 'the count is reported off the interactive path');
  runJobs();
  assert.deepEqual(counts, [['live', visible]]);
  assert.equal(layer.getStats('live').visibleCount, visible);
});

test('a figure\'s edges are those between every visible cell, whatever the pane\'s level of detail, which goes on drawing its own', () => {
  const { layer, graph } = setup();
  layer.setVisibleTarget(100);
  const transparency = Uint8Array.from({ length: graph.nCells }, (_value, cell) => (cell % 3 === 0 ? 0 : 1));
  const edgesOf = ({ records, shownCount, visibleCount, edgeCount }) => ({ records: Array.from(records), shownCount, visibleCount, edgeCount });
  layer.publishVisibility('live', { transparency, lodMembership: null });
  layer.refresh('live');
  const { records, shownCount } = edgesOf(layer.figureEdges('live'));
  const { sources, destinations } = edgeListOf(graph);
  const visible = sources.reduce((count, source, edge) => count + (transparency[source] & transparency[destinations[edge]]), 0);

  // A reduced level draws the first 60 cells, and so other edges.
  const count = 60;
  const lodMembership = Object.freeze({
    admissionLevels: null, count, dimensionLevel: 3, generationToken: Object.freeze({}), indices: null, lodLevel: 0, pointCount: graph.nCells,
  });
  layer.publishVisibility('live', { transparency, lodMembership });
  const pane = layer.refresh('live');
  assert.ok(pane.shownCount < shownCount);
  assert.deepEqual(edgesOf(layer.figureEdges('live')), { records, shownCount, visibleCount: visible, edgeCount: graph.nEdges });
  assert.equal(layer.figureEdges('live', { counted: false }).visibleCount, null);
  assert.equal(layer.draw('live', FRAME), pane.shownCount, 'the pane draws its level\'s edges still');
});

test('a newer visibility supersedes a running count; every cell visible counts without a pass', () => {
  const fake = setup();
  const { layer, graph, runJobs, counts, jobs } = fake;
  runJobs();
  layer.setVisibleTarget(10);
  layer.publishVisibility('live', {
    transparency: Uint8Array.from({ length: graph.nCells }, (_value, cell) => cell % 2), lodMembership: null,
  });
  layer.refresh('live');
  assert.equal(jobs.length, 1);
  layer.publishVisibility('live', {
    transparency: new Uint8Array(graph.nCells).fill(1), lodMembership: null,
  });
  assert.equal(jobs.length, 0, 'the superseded count is cancelled');
  assert.equal(layer.refresh('live').visibleCount, graph.nEdges);
  runJobs();
  assert.deepEqual(counts, [['live', graph.nEdges]]);
});

test('a geometry change uploads the new positions once and no records, and gathers again; the selection is kept', () => {
  const fake = setup();
  const { layer, geometry, retained } = fake;
  layer.setVisibleTarget(50);
  layer.refresh('live');
  layer.draw('live', FRAME);
  const uploads = fake.calls.bufferSubData;
  const first = geometry.positions;
  const [firstTexture] = fake.textures.keys();
  retained.add(first);
  geometry.positions = geometry.positions.map(value => value * 2);
  geometry.generation = 2;
  layer.draw('live', FRAME);
  assert.equal(fake.calls.bufferSubData, uploads, 'selection records do not depend on positions');
  assert.equal(fake.textures.size, 2, 'the first texture stays while the renderer holds its geometry');
  const second = [...fake.textures.keys()].find(texture => texture !== firstTexture);
  assert.equal(fake.calls.gathers.at(-1).texture, second);
  assert.deepEqual(fake.textures.get(second).values.flat(), Array.from(geometry.positions));
  // Back to the first positions: nothing is uploaded.
  const textureUploads = fake.calls.texSubImage3D;
  geometry.positions = first;
  layer.draw('live', FRAME);
  assert.equal(fake.calls.texSubImage3D, textureUploads);
  assert.equal(fake.calls.gathers.at(-1).texture, firstTexture);
  // Once the renderer lets go of a geometry no pane draws, its texture goes.
  retained.delete(first);
  geometry.positions = first.map(value => value * 3);
  layer.draw('live', FRAME);
  assert.equal(fake.textures.has(firstTexture), false);
  assert.equal(fake.textures.has(second), false);
  assert.equal(fake.textures.size, 1);
});

test('panes are independent; deleting a pane or clearing frees its GPU objects', () => {
  const fake = setup();
  const { layer } = fake;
  layer.addView('snap_1');
  layer.setVisibleTarget(20);
  layer.refresh('live');
  layer.refresh('snap_1');
  layer.draw('live', FRAME);
  layer.draw('snap_1', FRAME);
  assert.equal(fake.live.vaos.size, 4, 'a gather and a draw vertex array a pane');
  assert.equal(fake.live.textures.size, 1, 'panes over one geometry share its texture');
  layer.deleteView('snap_1');
  assert.equal(fake.live.vaos.size, 2);
  assert.equal(fake.live.textures.size, 1);
  layer.clear();
  assert.equal(fake.live.vaos.size, 0);
  assert.equal(fake.live.textures.size, 0);
  assert.equal(layer.hasGraph(), false);
  layer.dispose();
  assert.equal(fake.live.buffers.size, 0);
  assert.equal(fake.live.programs.size, 0);
  assert.equal(fake.live.feedbacks.size, 0);
});

test('the graph is kept as the reader worker built it: its forward adjacency, never rewritten', () => {
  const fake = setup({ edgeCount: 5000 });
  const { layer, graph, jobs } = fake;
  const partnersBefore = graph.partners.slice();
  const strengthsBefore = graph.strengths.slice();
  const offsetsBefore = graph.forwardOffsets.slice();
  // No background ordering: nothing is scheduled by publishing a graph.
  assert.equal(jobs.length, 0);
  layer.setVisibleTarget(5000);
  layer.refresh('live');
  layer.draw('live', FRAME);
  assert.deepEqual(graph.partners, partnersBefore, 'the partners are never rewritten');
  assert.deepEqual(graph.strengths, strengthsBefore, 'the strengths are never rewritten');
  assert.deepEqual(graph.forwardOffsets, offsetsBefore, 'the offsets are never rewritten');
  const memory = layer.describeMemory();
  // A partner and a strength an edge (as the builder sized them), one offset
  // a cell, and the source of every 128th edge.
  assert.equal(
    memory.graphBytes,
    graph.partners.byteLength + graph.strengths.byteLength + (graph.nCells + 1) * 4 + (Math.ceil(graph.nEdges / 128) + 1) * 4,
  );
  assert.ok(graph.partners.byteLength + graph.strengths.byteLength <= graph.nEdges * 8 + 8 * graph.nCells);
  // The selection's buffers grow with K, never with the graph.
  assert.ok(memory.selectionBytes <= 5000 * 16 + (1 << 14) + 4096 * 4 * 4);
});

test('a new graph shows the default K, and a pane draws on its first frame without a refresh', () => {
  const fake = setup({ edgeCount: 3000 });
  const { layer } = fake;
  assert.equal(CONNECTIVITY_DEFAULT_VISIBLE_TARGET, 250_000);
  // Never refreshed: the first draw selects min(edges, the default).
  assert.equal(layer.draw('live', FRAME), 3000);
  layer.addView('snap_1');
  assert.equal(layer.draw('snap_1', FRAME), 3000);
});

/** `lineHalfWidth` of LINE_QUAD_GLSL, the half width every line program draws, run on its two inputs. */
const glslLineHalfWidth = glslFloatFunction(LINE_QUAD_GLSL, 'lineHalfWidth');

test('an edge is as wide in CSS pixels on a 2× screen as on a 1× one, and never under one drawn pixel', async t => {
  /** The width the viewer's edge draw is given and draws, in CSS pixels, for each line width set. */
  const drawnCss = async (pixelRatio, widths) => {
    const harness = await viewerInNode(t, { width: 400, height: 300 });
    const { viewer, canvas } = harness;
    window.devicePixelRatio = pixelRatio;
    harness.resize(400, 300);
    harness.publishCells(64, 2);
    const sources = Array.from({ length: 63 }, (_, cell) => cell);
    viewer.setupEdgesV2(connectivityEdgesFromPairs(sources, sources.map(cell => cell + 1), 64));
    viewer.setShowConnectivity(true);
    viewer.start();
    harness.frame();
    const css = [];
    for (const width of widths) {
      viewer.setConnectivityLineWidth(width);
      const from = harness.calls.length;
      harness.frame();
      const edgeDraws = drawUniforms(harness.context, from).filter(draw => draw.values.has('u_lineWidth'));
      assert.equal(edgeDraws.length, 1, `${pixelRatio}×, width ${width}: one edge draw`);
      const [lineWidth] = edgeDraws[0].values.get('u_lineWidth');
      const [ratio] = edgeDraws[0].values.get('u_pixelRatio');
      assert.equal(canvas.width, 400 * pixelRatio, `${pixelRatio}×: the drawing buffer`);
      css.push((2 * glslLineHalfWidth(lineWidth, ratio)) / (canvas.width / canvas.clientWidth));
    }
    return css;
  };
  const widths = [1, 1.5, 3, 10];
  const [one, two] = [await drawnCss(1, widths), await drawnCss(2, widths)];
  assert.deepEqual(one, widths);
  assert.deepEqual(two, widths, 'a 2× screen draws each line twice as many drawn pixels wide');
  // Under a drawn pixel a line is one drawn pixel wide: a CSS pixel on a 1× screen, half of one on a 2× screen.
  assert.deepEqual([...await drawnCss(1, [0.25]), ...await drawnCss(2, [0.25])], [1, 0.5]);
  // A figure's vector line is the quad the shader draws (`drawnLineWidth`).
  for (const pixelRatio of [1, 2, 1.5]) {
    for (const width of [0.1, 0.25, 0.5, 1, 1.5, 3, 10]) {
      assert.equal(drawnLineWidth(width, pixelRatio), 2 * glslLineHalfWidth(width, pixelRatio), JSON.stringify({ width, pixelRatio }));
    }
  }
});

test('an edge draw without the pane\'s pixel ratio is refused', () => {
  const { layer } = setup({ edgeCount: 10 });
  for (const pixelRatio of [undefined, 0, -1, Number.NaN, Infinity]) {
    assert.throws(() => layer.draw('live', { ...FRAME, pixelRatio }), { code: 'render-pixel-ratio' }, String(pixelRatio));
  }
});
