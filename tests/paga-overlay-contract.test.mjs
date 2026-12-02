/**
 * The PAGA overlay (`rendering/overlays/paga/paga-overlay.js`) on the real
 * viewer in Node (`helpers/viewer-in-node.mjs`):
 *
 * - a view's plan is drawn as one instanced draw of its edges, then one of
 *   its nodes, with no depth test and the depth test on again after; the
 *   records hold the plan's positions, each edge trimmed by its nodes'
 *   radii, its width, head and the ink at its opacity; the nodes their
 *   looks (`pagaNodeDisc`);
 * - a frame makes no array; the records are uploaded when the plan or the
 *   ink changes, and in 3-D the nodes again, back to front, when the camera
 *   moves, never otherwise;
 * - a view draws its plan only while it shows the plan's layout; each view
 *   draws its own;
 * - another background re-inks it; another dataset, a kept view that goes
 *   and `null` take the plans away; a lost context brings it back from the
 *   plans kept;
 * - a draw that fails turns it off, is reported to the failure handler
 *   (the page's controls), and leaves the rest of
 *   the frame drawn; set again, it is drawn again;
 * - only plans `planPagaGraph` made are taken.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { viewerInNode } from './helpers/viewer-in-node.mjs';
import {
  PAGA_DEFAULT_STYLE, PAGA_INK, createPagaNodeOrder, orderPagaNodes, pagaInk, pagaNodeDisc, planPagaGraph,
} from '../assets/js/rendering/overlays/paga/paga-plan.js';
import { PAGA_EDGE_INSTANCE_BYTES } from '../assets/js/rendering/overlays/paga/paga-edge-program.js';
import { DISC_INSTANCE_BYTES } from '../assets/js/rendering/overlays/shared/disc-program.js';

const CATEGORIES = ['a', 'b', 'c', 'd'];

/** A plan of four groups at fixed centroids of `layoutKey`, joined in a path, with `options` over the defaults. */
function planOf({ layoutKey = 'X_umap', dimension = 2, visibleCounts = null, style = {} } = {}) {
  const positions = [[-0.5, -0.5, 0.25], [0.5, -0.5, -0.25], [0.5, 0.5, 0.5], [-0.5, 0.5, -0.5]];
  return planPagaGraph({
    record: {
      n: 4,
      connectivities: { a: Uint32Array.from([0, 1, 2]), b: Uint32Array.from([1, 2, 3]), w: Float32Array.from([1, 0.5, 0.25]) },
      tree: null,
      transitions: { from: Uint32Array.from([0, 1]), to: Uint32Array.from([1, 2]), w: Float32Array.from([0.8, 0.4]) },
    },
    categories: CATEGORIES,
    centroids: CATEGORIES.map((category, group) => ({ category, position: positions[group].slice(0, dimension), n_points: 10 * (group + 1) })),
    sizes: null,
    colors: [[250, 0, 0], [0, 250, 0], [0, 0, 250], [250, 250, 0]],
    visibleCounts,
    style: { ...PAGA_DEFAULT_STYLE, ...style },
    layoutKey,
    dimension,
  });
}

async function viewerWithCells(t, dimension = 2) {
  const harness = await viewerInNode(t);
  harness.publishCells(200, dimension);
  harness.viewer.start();
  for (let frame = 0; frame < 3; frame++) harness.frame(16);
  return harness;
}

/** Draws of the program whose vertex shader has `marker` in it, since draw `from`. */
const drawsOf = (harness, from, marker) => harness.context.draws.slice(from).filter(draw => (
  harness.context.programSources(draw.program).some(source => source.includes(marker))
));
const edgeDraws = (harness, from) => drawsOf(harness, from, 'a_trim');
const nodeDraws = (harness, from) => drawsOf(harness, from, 'a_shape;\nlayout(location = 3) in vec4 a_fill');

/** The buffer a draw reads its instances from (attribute 1). */
function instanceBuffer(harness, draw) {
  return harness.context.attributeState(draw.vertexArray).pointers.find(([location]) => location === 1)[1].buffer;
}

/** Uploads to each buffer: [bytes copied as uploaded] per buffer, in order. */
function uploadsByBuffer(harness) {
  const { gl, calls } = harness;
  const uploads = new Map();
  let bound = null;
  for (const [name, ...args] of calls) {
    if (name === 'bindBuffer' && args[0] === gl.ARRAY_BUFFER) bound = args[1];
    if ((name === 'bufferData' || name === 'bufferSubData') && args[0] === gl.ARRAY_BUFFER && bound !== null) {
      const data = name === 'bufferData' ? args[1] : args[2];
      if (!(data instanceof Uint8Array)) continue;
      if (!uploads.has(bound)) uploads.set(bound, []);
      uploads.get(bound).push(args[4]);
    }
  }
  return uploads;
}

/** The records a draw's instance buffer holds, as written on the CPU: floats and bytes. */
function recordsOf(harness, draw, recordBytes) {
  const buffer = instanceBuffer(harness, draw);
  const { gl, calls } = harness;
  let bound = null;
  let bytes = null;
  for (const [name, ...args] of calls) {
    if (name === 'bindBuffer' && args[0] === gl.ARRAY_BUFFER) bound = args[1];
    if (bound === buffer && (name === 'bufferData' || name === 'bufferSubData') && (args[1] instanceof Uint8Array || args[2] instanceof Uint8Array)) {
      bytes = name === 'bufferData' ? args[1] : args[2];
    }
  }
  const count = draw.args[3];
  const copy = bytes.slice(0, count * recordBytes);
  return { count, floats: new Float32Array(copy.buffer), bytes: copy };
}

test('a view\'s plan is drawn as its edges and then its nodes, with no depth test, from records of the plan', async t => {
  const harness = await viewerWithCells(t);
  const { viewer, gl } = harness;
  const plan = planOf({ visibleCounts: [10, 20, 0, 40] });
  const ink = pagaInk(viewer.getRenderState().bgColor);
  const from = harness.context.draws.length;
  viewer.setPagaOverlay(new Map([['live', plan]]));
  harness.frame(16);
  const [edges] = edgeDraws(harness, from);
  const [nodes] = nodeDraws(harness, from);
  assert.ok(edges && nodes, 'one edge draw and one node draw');
  assert.equal(edgeDraws(harness, from).length, 1);
  assert.equal(nodeDraws(harness, from).length, 1);
  assert.ok(harness.context.draws.indexOf(edges) < harness.context.draws.indexOf(nodes), 'edges before nodes');
  for (const draw of [edges, nodes]) assert.equal(draw.depthTest, false);
  assert.equal(gl.isEnabled(gl.DEPTH_TEST), true, 'the depth test is on again after the graph');
  assert.deepEqual(edges.args, [gl.TRIANGLES, 0, 9, 3], 'nine corners an edge: the quad and the head');

  // The edges: from and to the nodes' centres, trimmed by their radii, in the ink at their opacity.
  const edgeRecords = recordsOf(harness, edges, PAGA_EDGE_INSTANCE_BYTES);
  for (let index = 0; index < plan.edges.length; index++) {
    const edge = plan.edges[index];
    const at = index * PAGA_EDGE_INSTANCE_BYTES / 4;
    const a = plan.nodes[edge.a];
    const b = plan.nodes[edge.b];
    assert.deepEqual(Array.from(edgeRecords.floats.subarray(at, at + 11)), [
      ...a.position, ...b.position, a.radiusPx, b.radiusPx, edge.widthPx, 0, 0,
    ].map(Math.fround));
    const color = edgeRecords.bytes.subarray(index * PAGA_EDGE_INSTANCE_BYTES + 44, index * PAGA_EDGE_INSTANCE_BYTES + 48);
    assert.deepEqual(Array.from(color), [...ink, Math.round(edge.alpha * 255)]);
  }
  // The nodes: in the plan's order in 2-D, each its look.
  const nodeRecords = recordsOf(harness, nodes, DISC_INSTANCE_BYTES);
  assert.equal(nodeRecords.count, 4);
  for (let index = 0; index < 4; index++) {
    const node = plan.nodes[index];
    const look = pagaNodeDisc(node, ink);
    const at = index * DISC_INSTANCE_BYTES / 4;
    assert.deepEqual(Array.from(nodeRecords.floats.subarray(at, at + 6)), [...node.position, look.radius, look.stroke, look.halo].map(Math.fround));
    const byteAt = index * DISC_INSTANCE_BYTES + 24;
    assert.deepEqual(Array.from(nodeRecords.bytes.subarray(byteAt, byteAt + 12)), [...look.fill, ...look.strokeColor, ...look.haloColor]);
  }

  // Arrows carry their heads.
  viewer.setPagaOverlay(new Map([['live', planOf({ style: { edges: 'transitions' } })]]));
  const arrowsFrom = harness.context.draws.length;
  harness.frame(16);
  const [arrows] = edgeDraws(harness, arrowsFrom);
  const arrowRecords = recordsOf(harness, arrows, PAGA_EDGE_INSTANCE_BYTES);
  assert.equal(arrowRecords.count, 2);
  assert.ok(arrowRecords.floats[9] > 0 && arrowRecords.floats[10] > 0, 'a head\'s length and half width');
});

test('a frame makes no array and uploads nothing new; in 3-D a turned camera orders the nodes back to front again', async t => {
  const flat = await viewerWithCells(t);
  flat.viewer.setPagaOverlay(new Map([['live', planOf()]]));
  flat.frame(16);
  const uploadsBefore = [...uploadsByBuffer(flat).values()].flat().length;
  const drawsBefore = flat.context.draws.length;
  const turn = viewer => () => {
    const camera = viewer.getCameraState();
    viewer.setCameraState({ ...camera, orbit: { ...camera.orbit, theta: camera.orbit.theta + 0.3 } });
  };
  const made = flat.framesMake(4, turn(flat.viewer));
  assert.equal(edgeDraws(flat, drawsBefore).length, 4, 'drawn in each frame');
  const madeByGraph = Object.values(made).flatMap(sites => Object.keys(sites)).filter(site => site.includes('overlays/paga') || site.includes('overlays/shared'));
  assert.deepEqual(madeByGraph, []);
  assert.equal([...uploadsByBuffer(flat).values()].flat().length, uploadsBefore, 'a 2-D view uploads nothing as its camera turns');

  const deep = await viewerWithCells(t, 3);
  const plan = planOf({ dimension: 3 });
  deep.viewer.setPagaOverlay(new Map([['live', plan]]));
  deep.frame(16);
  const edgeBuffer = instanceBuffer(deep, edgeDraws(deep, 0).at(-1));
  const nodeBuffer = instanceBuffer(deep, nodeDraws(deep, 0).at(-1));
  const edgeUploads = uploadsByBuffer(deep).get(edgeBuffer).length;
  const nodeUploads = uploadsByBuffer(deep).get(nodeBuffer).length;
  const from = deep.context.draws.length;
  const deepMade = deep.framesMake(3, turn(deep.viewer));
  assert.deepEqual(Object.values(deepMade).flatMap(sites => Object.keys(sites)).filter(site => site.includes('overlays/paga') || site.includes('overlays/shared')), []);
  assert.equal(uploadsByBuffer(deep).get(edgeBuffer).length, edgeUploads, 'the edges are not uploaded again');
  assert.equal(uploadsByBuffer(deep).get(nodeBuffer).length, nodeUploads + 3, 'the nodes are, once a turn');
  // The nodes drawn last are back to front under the camera drawn with.
  const last = nodeDraws(deep, from).at(-1);
  const records = recordsOf(deep, last, DISC_INSTANCE_BYTES);
  const mvp = deep.viewer.getViewRenderState('live', null).mvpMatrix;
  const order = orderPagaNodes(plan, mvp, createPagaNodeOrder(4));
  for (let index = 0; index < 4; index++) {
    const at = index * DISC_INSTANCE_BYTES / 4;
    assert.deepEqual(Array.from(records.floats.subarray(at, at + 3)), plan.nodes[order[index]].position.map(Math.fround));
  }
  assert.notDeepEqual(Array.from(order.subarray(0, 4)), [0, 1, 2, 3], 'the camera puts them out of the plan\'s order');
  // A camera that does not move uploads nothing.
  const still = uploadsByBuffer(deep).get(nodeBuffer).length;
  deep.viewer.setPagaOverlay(new Map([['live', plan]]));
  deep.frame(16);
  deep.frame(16);
  assert.equal(uploadsByBuffer(deep).get(nodeBuffer).length, still);
});

test('a view draws its plan only while it shows the plan\'s layout; each view draws its own', async t => {
  const harness = await viewerWithCells(t);
  const { viewer } = harness;
  let from = harness.context.draws.length;
  viewer.setPagaOverlay(new Map([['live', planOf({ layoutKey: 'X_tsne' })]]));
  harness.frame(16);
  assert.equal(edgeDraws(harness, from).length + nodeDraws(harness, from).length, 0, 'the live view shows X_umap');
  viewer.setPagaOverlay(new Map([['live', planOf({ dimension: 3 })]]));
  from = harness.context.draws.length;
  harness.frame(16);
  assert.equal(nodeDraws(harness, from).length, 0, 'the live view is 2-D');

  const kept = harness.keepView('Kept');
  const hidden = planOf({ visibleCounts: [0, 0, 0, 0] });
  viewer.setPagaOverlay(new Map([['live', planOf()], [kept, hidden]]));
  from = harness.context.draws.length;
  harness.frame(16);
  const nodes = nodeDraws(harness, from);
  assert.equal(nodes.length, 2, 'both views');
  assert.notEqual(instanceBuffer(harness, nodes[0]), instanceBuffer(harness, nodes[1]), 'each from its own records');
  const keptRecords = recordsOf(harness, nodes[1], DISC_INSTANCE_BYTES);
  assert.deepEqual(Array.from(keptRecords.bytes.subarray(24, 28)), [0, 0, 0, 0], 'the kept view hides every group: hollow');

  // The kept view goes, and its plan with it.
  viewer.removeSnapshotView(kept);
  from = harness.context.draws.length;
  harness.frame(16);
  assert.equal(nodeDraws(harness, from).length, 1);
});

test('another background re-inks the graph; another dataset and null take the plans away; a lost context brings it back', async t => {
  const harness = await viewerWithCells(t);
  const { viewer, canvas } = harness;
  viewer.setPagaOverlay(new Map([['live', planOf()]]));
  harness.frame(16);
  let from = harness.context.draws.length;
  viewer.setBackground('black');
  harness.frame(16);
  let [edges] = edgeDraws(harness, from);
  assert.deepEqual(Array.from(recordsOf(harness, edges, PAGA_EDGE_INSTANCE_BYTES).bytes.subarray(44, 47)), [...PAGA_INK.dark]);
  viewer.setBackground('white');
  from = harness.context.draws.length;
  harness.frame(16);
  [edges] = edgeDraws(harness, from);
  assert.deepEqual(Array.from(recordsOf(harness, edges, PAGA_EDGE_INSTANCE_BYTES).bytes.subarray(44, 47)), [...PAGA_INK.light]);

  canvas.dispatchEvent({ type: 'webglcontextlost', preventDefault() {} });
  canvas.dispatchEvent({ type: 'webglcontextrestored', preventDefault() {} });
  from = harness.context.draws.length;
  for (let frame = 0; frame < 3; frame++) harness.frame(16);
  [edges] = edgeDraws(harness, from);
  assert.ok(edges, 'drawn on the restored context');
  assert.deepEqual(Array.from(recordsOf(harness, edges, PAGA_EDGE_INSTANCE_BYTES).bytes.subarray(44, 47)), [...PAGA_INK.light], 'in the ink of the background kept');

  viewer.setPagaOverlay(null);
  from = harness.context.draws.length;
  harness.frame(16);
  assert.equal(edgeDraws(harness, from).length, 0);

  viewer.setPagaOverlay(new Map([['live', planOf()]]));
  const payload = harness.publishCells(200, 2);
  from = harness.context.draws.length;
  harness.frame(16);
  assert.equal(edgeDraws(harness, from).length, 0, 'another dataset dropped the plans');
  // Cells cut in place keep them until the page plans again.
  viewer.setPagaOverlay(new Map([['live', planOf()]]));
  viewer.resizeLiveCells({
    ...payload,
    positions: payload.positions.slice(0, 100 * 2),
    colors: payload.colors.slice(0, 100 * 4),
    transparency: payload.transparency.slice(0, 100),
    pointCount: 100,
  });
  from = harness.context.draws.length;
  harness.frame(16);
  assert.equal(edgeDraws(harness, from).length, 1);
});

test('plans set again unchanged, or none after none, ask for no frame; a change asks for one', async t => {
  const harness = await viewerWithCells(t);
  const { viewer } = harness;
  /** Run the frames asked for until the page asks for none. */
  const rest = () => {
    for (let turn = 0; turn < 20 && harness.frames.size > 0; turn++) harness.frame(16);
    assert.equal(harness.frames.size, 0, 'the page comes to rest');
  };
  rest();
  // None after none, before the overlay exists and after it does.
  viewer.setPagaOverlay(null);
  assert.equal(harness.frames.size, 0, 'none after none, before any plan');
  const plan = planOf();
  viewer.setPagaOverlay(new Map([['live', plan]]));
  assert.ok(harness.frames.size > 0, 'a plan shown asks for a frame');
  rest();
  viewer.setPagaOverlay(new Map([['live', plan]]));
  assert.equal(harness.frames.size, 0, 'the same plan again: no frame');
  viewer.setPagaOverlay(new Map([['live', planOf()]]));
  assert.ok(harness.frames.size > 0, 'another plan asks for a frame');
  rest();
  viewer.setPagaOverlay(null);
  assert.ok(harness.frames.size > 0, 'the graph taken away asks for a frame');
  rest();
  viewer.setPagaOverlay(null);
  viewer.setPagaOverlay(new Map());
  assert.equal(harness.frames.size, 0, 'none after none, with the overlay made: no frame');
  // The cell marker likewise: a cell marked again, or unmarked again, asks for none.
  viewer.setCellMarker('root', 3);
  assert.ok(harness.frames.size > 0);
  rest();
  viewer.setCellMarker('root', 3);
  assert.equal(harness.frames.size, 0, 'the same cell marked again: no frame');
  viewer.setCellMarker('root', null);
  rest();
  viewer.setCellMarker('root', null);
  assert.equal(harness.frames.size, 0, 'no mark taken away again: no frame');
});

test('a draw that fails turns the graph off and is reported to its handler, and the frame is drawn; set again, it is drawn again; only plans are taken', async t => {
  const harness = await viewerWithCells(t);
  const { viewer, gl } = harness;
  const heard = [];
  viewer.setPagaOverlayFailureHandler(error => heard.push(error.message));
  viewer.setPagaOverlay(new Map([['live', planOf()]]));
  const draw = gl.drawArraysInstanced;
  gl.drawArraysInstanced = function (mode, first, count, instances) {
    if (count === 9) throw new Error('planted draw failure');
    return draw.call(this, mode, first, count, instances);
  };
  let from = harness.context.draws.length;
  harness.frame(16);
  gl.drawArraysInstanced = draw;
  assert.deepEqual(heard, ['planted draw failure']);
  assert.ok(harness.context.draws.slice(from).length > 0, 'the cells were drawn');
  assert.equal(gl.isEnabled(gl.DEPTH_TEST), true, 'the depth test is on again');
  assert.equal(harness.context.boundVertexArray(), null);
  from = harness.context.draws.length;
  harness.frame(16);
  assert.equal(edgeDraws(harness, from).length, 0, 'off until set again');
  viewer.setPagaOverlay(new Map([['live', planOf()]]));
  from = harness.context.draws.length;
  harness.frame(16);
  assert.equal(edgeDraws(harness, from).length, 1);

  const plan = planOf();
  assert.throws(() => viewer.setPagaOverlay(new Map([['live', { ...plan }]])), TypeError);
  assert.throws(() => viewer.setPagaOverlay([['live', plan]]), TypeError);
  assert.throws(() => viewer.setPagaOverlay(new Map([['', plan]])), TypeError);
});
