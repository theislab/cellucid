/**
 * A frame that draws the same scene again does only what changed: an
 * unchanged pane renormalizes no frustum and collects no leaves, the viewer
 * asks the renderer for no stats record, a grid scissors once a frame, the
 * page's titles and labels are written only when what they show moved, every
 * pane of a frame pulses its highlights to one clock, and a kept view's
 * centroids go up once. Driven on the real viewer (`helpers/viewer-in-node.mjs`).
 * That a frame makes no array is `render-hot-path-allocation-contract`'s.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  HighPerfRenderer,
} from '../assets/js/rendering/high-perf-renderer.js';
import { HighlightTools } from '../assets/js/rendering/highlight-tools.js';
import {
  centroidSnapshotBufferOwnsData,
} from '../assets/js/rendering/centroid-points.js';
import { estimateTextWidth } from '../assets/js/utils/text-measure.js';
import { viewerInNode } from './helpers/viewer-in-node.mjs';
import { WEBGL2_CONSTANTS as GL } from './helpers/fake-webgl2.mjs';

/** Count the calls of a prototype's method for the rest of the test. */
function counting(t, prototype, method) {
  const own = prototype[method];
  assert.equal(typeof own, 'function', `${method} is a method`);
  const counted = { calls: 0, results: [], args: [], owner: null };
  prototype[method] = function (...args) {
    counted.calls += 1;
    counted.args.push(args);
    counted.owner = this;
    const result = Reflect.apply(own, this, args);
    counted.results.push(result);
    return result;
  };
  t.after(() => { prototype[method] = own; });
  return counted;
}

/** Run frames until the loop asks for none. */
function settle(harness) {
  for (let frame = 0; frame < 100 && harness.frame() > 0; frame++);
  assert.equal(harness.frames.size, 0, 'the loop settles');
}

/** Turn the orbit camera of the focused view by `radians`. */
function turn(viewer, radians) {
  const state = viewer.getCameraState();
  state.orbit.theta += radians;
  viewer.setCameraState(state);
}

function identityMatrix() {
  return Float64Array.from([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ]);
}

function bounds(overrides = {}) {
  return {
    minX: -1,
    maxX: 1,
    minY: -1,
    maxY: 1,
    minZ: -1,
    maxZ: 1,
    ...overrides,
  };
}

function frustumViewState() {
  return {
    frustumPlanes: Array.from(
      { length: 6 },
      () => new Float32Array(4),
    ),
    lastDimensionLevel: undefined,
    lastFrustumBounds: null,
    lastFrustumMVP: null,
  };
}

test('frustum preparation extracts planes only when exact matrix, dimension, or bounds change', () => {
  const renderer = Object.create(HighPerfRenderer.prototype);
  let extractions = 0;
  renderer.extractFrustumPlanes = (_mvp, planes) => {
    extractions += 1;
    return planes;
  };

  const viewState = frustumViewState();
  const matrix = identityMatrix();
  const exactBounds = bounds();

  assert.equal(
    renderer._prepareFrustumCache(
      matrix,
      viewState,
      3,
      exactBounds,
    ),
    true,
  );
  assert.equal(extractions, 1);

  assert.equal(
    renderer._prepareFrustumCache(
      matrix,
      viewState,
      3,
      exactBounds,
    ),
    false,
  );
  assert.equal(
    extractions,
    1,
    'an unchanged pane must not renormalize six frustum planes',
  );

  const changedMatrix = identityMatrix();
  changedMatrix[12] = Number.EPSILON;
  assert.equal(
    renderer._prepareFrustumCache(
      changedMatrix,
      viewState,
      3,
      exactBounds,
    ),
    true,
  );
  assert.equal(extractions, 2);

  assert.equal(
    renderer._prepareFrustumCache(
      changedMatrix,
      viewState,
      3,
      bounds({ maxX: 2 }),
    ),
    true,
  );
  assert.equal(
    extractions,
    3,
    'snapshot bounds are part of exact frustum admission',
  );
});

test('failed frustum extraction cannot publish cache keys', () => {
  const renderer = Object.create(HighPerfRenderer.prototype);
  const viewState = frustumViewState();
  const acceptedMatrix = identityMatrix();
  const acceptedBounds = bounds();
  renderer.extractFrustumPlanes = (_mvp, planes) => planes;
  renderer._prepareFrustumCache(
    acceptedMatrix,
    viewState,
    2,
    acceptedBounds,
  );

  const acceptedMatrixOwner = viewState.lastFrustumMVP;
  const acceptedBoundsOwner = viewState.lastFrustumBounds;
  const changedMatrix = identityMatrix();
  changedMatrix[0] = 2;
  renderer.extractFrustumPlanes = () => {
    throw new Error('injected extraction failure');
  };

  assert.throws(
    () => renderer._prepareFrustumCache(
      changedMatrix,
      viewState,
      3,
      bounds({ minZ: -2 }),
    ),
    /injected extraction failure/,
  );
  assert.strictEqual(viewState.lastFrustumMVP, acceptedMatrixOwner);
  assert.strictEqual(viewState.lastFrustumBounds, acceptedBoundsOwner);
  assert.equal(viewState.lastDimensionLevel, 2);
  assert.deepEqual(
    Array.from(viewState.lastFrustumMVP),
    Array.from(acceptedMatrix),
  );
});


test('a pane redrawn with its camera unchanged renormalizes no frustum and collects no leaves, live or kept', async t => {
  const extracted = counting(t, HighPerfRenderer.prototype, 'extractFrustumPlanes');
  const collected = counting(t, HighPerfRenderer.prototype, '_collectVisibleLeafRuns');
  const harness = await viewerInNode(t);
  const { viewer } = harness;
  harness.publishCells(20_000, 3);
  viewer.setFrustumCulling(true);
  harness.keepView();
  viewer.setViewLayout('grid', 'live');
  viewer.start();
  // Near enough that a part of the cells is out of the picture.
  const near = viewer.getCameraState();
  near.orbit.radius *= 0.2;
  near.orbit.targetRadius = near.orbit.radius;
  viewer.setCameraState(near);
  settle(harness);
  assert.ok(collected.calls > 0, 'the culled panes collected their leaves');
  const frames = extracted.calls;
  const leaves = collected.calls;
  // Both panes draw again (a new point size), their cameras as they were.
  for (const size of [3, 4, 5]) {
    viewer.setPointSize(size);
    harness.frame();
  }
  assert.equal(extracted.calls, frames, 'no frustum is renormalized for an unchanged camera');
  assert.equal(collected.calls, leaves, 'no leaf is collected again');
  // The cameras are linked: a turn moves both panes, which look at one
  // embedding from one place, so the leaves are collected once for the two
  // and each draws the ranges it would have found.
  assert.equal(viewer.getCamerasLocked(), true);
  const culls = () => [...extracted.owner._perViewState.values()].map(({ cull }) => ({
    cull, runs: [...cull.runs.subarray(0, cull.runCount * 2)], starts: [...cull.starts.subarray(0, cull.rangeCount)], counts: [...cull.counts.subarray(0, cull.rangeCount)],
  }));
  turn(viewer, 0.2);
  harness.frame();
  assert.equal(collected.calls, leaves + 1);
  assert.equal(extracted.calls, frames + 2);
  const linked = culls();
  assert.equal(linked.length, 2);
  assert.ok(linked[0].starts.length > 0, 'the panes draw culled ranges');
  assert.deepEqual({ ...linked[1], cull: null }, { ...linked[0], cull: null });
  // Unlinked, the focused pane's camera alone turns: it alone collects
  // again, and the other keeps the ranges it had.
  viewer.setCamerasLocked(false);
  settle(harness);
  const unlinkedLeaves = collected.calls;
  const unlinkedFrames = extracted.calls;
  turn(viewer, 0.2);
  harness.frame();
  assert.equal(collected.calls, unlinkedLeaves + 1);
  const unlinked = culls();
  assert.equal(unlinked.filter((view, index) => JSON.stringify(view.starts) !== JSON.stringify(linked[index].starts)).length, 1, 'one pane alone draws other ranges');
  assert.equal(extracted.calls, unlinkedFrames + 1);
});

test('the viewer asks the renderer for no stats record while it draws its panes', async t => {
  const stats = counting(t, HighPerfRenderer.prototype, 'getStats');
  const live = counting(t, HighPerfRenderer.prototype, 'render');
  const kept = counting(t, HighPerfRenderer.prototype, 'renderWithSnapshot');
  const harness = await viewerInNode(t);
  const { viewer } = harness;
  harness.publishCells(2000, 3);
  harness.keepView();
  viewer.setViewLayout('grid', 'live');
  viewer.start();
  for (const size of [2, 3, 4]) {
    viewer.setPointSize(size);
    harness.frame();
  }
  assert.ok(live.calls > 0 && kept.calls > 0, 'both kinds of pane were drawn');
  assert.equal(stats.calls, 0, 'no detached stats record is made');
  assert.deepEqual(new Set([...live.results, ...kept.results]), new Set([undefined]));
});

test('a grid frame turns the scissor test on once and off once, whatever its panes', async t => {
  const harness = await viewerInNode(t);
  const { viewer, context } = harness;
  harness.publishCells(2000, 3);
  harness.keepView();
  harness.keepView('Second');
  viewer.setViewLayout('grid', 'live');
  viewer.start();
  harness.frame();
  for (const size of [2, 3]) {
    viewer.setPointSize(size);
    const from = context.calls.length;
    const drawsFrom = context.draws.length;
    harness.frame();
    const frame = context.calls.slice(from);
    const scissor = name => frame.filter(([call, capability]) => call === name && capability === GL.SCISSOR_TEST).length;
    assert.equal(scissor('enable'), 1);
    assert.equal(scissor('disable'), 1);
    // Every pane's draws are scissored to their own pane: three of them.
    const panes = new Set(context.draws.slice(drawsFrom).map(draw => draw.scissor?.join(',')));
    assert.equal(panes.has(undefined), false, 'nothing a grid draws is outside its pane');
    assert.equal(panes.size, 3);
  }
});

test('titles and centroid labels are written to the page only when what they show moved', async t => {
  const harness = await viewerInNode(t);
  const { viewer, styleWrites, viewTitleLayer } = harness;
  harness.publishCells(2000, 3);
  harness.keepView();
  viewer.setViewLayout('grid', 'live');
  const labels = [0.1, -0.2, 0.3].map(x => ({ el: document.createElement('div'), position: [x, 0.05, 0] }));
  viewer.setCentroidLabels(labels, 'live');
  viewer.setShowCentroidLabels(true, 'live');
  viewer.start();
  settle(harness);
  // What was written since `from`, named by the element it went to.
  const written = from => styleWrites.slice(from).map(([element, property, value]) => {
    const label = labels.findIndex(candidate => candidate.el === element);
    const owner = label >= 0 ? `label ${label}` : viewTitleLayer.contains(element) ? 'a title' : element.tagName;
    return `${owner} ${property}=${value}`;
  });
  const shown = labels.filter(label => label.el.style.display === 'block');
  assert.ok(shown.length > 0, 'a label is shown');
  // What a picture of the screen draws: the labels shown, each where its element stands.
  labels.forEach((label, at) => { label.el.textContent = `type ${at}`; });
  assert.deepEqual(viewer.getPresentedCentroidLabels('live').map(({ text, x, y }) => [text, `${x}px`, `${y}px`]),
    shown.map(({ el }) => [el.textContent, el.style.left, el.style.top]));
  assert.ok(viewTitleLayer.children.length > 0, 'the grid titles its panes');
  // The scene draws again with nothing a title or a label shows moved.
  const before = styleWrites.length;
  for (const size of [2, 3, 4]) {
    viewer.setPointSize(size);
    harness.frame();
  }
  assert.deepEqual(written(before), [], 'an unchanged frame writes nothing to the page');
  // The camera turns: the labels shown move, and nothing else is written.
  const turned = styleWrites.length;
  turn(viewer, 0.3);
  harness.frame();
  const moved = written(turned);
  assert.ok(moved.length > 0);
  for (const write of moved) assert.match(write, /^label \d (left|top|display)=/);
  // Turned back and drawn twice at rest: written once, then not again.
  turn(viewer, -0.3);
  harness.frame();
  const rest = styleWrites.length;
  viewer.setPointSize(5);
  harness.frame();
  assert.deepEqual(written(rest), []);
  viewer.setShowCentroidLabels(false, 'live');
  assert.deepEqual(viewer.getPresentedCentroidLabels('live'), []);
});

test('names over groups near each other stand apart once the picture rests, keep their places beside their cells while the camera moves, and one without room comes back', async t => {
  const harness = await viewerInNode(t);
  const { viewer } = harness;
  harness.publishCells(2000, 3);
  const groups = [['MAIT cells', 0, 300], ['Classical monocytes', 0.01, 900], ['CD14 monocytes', 0.02, 800], ['pDC', -0.3, 10]];
  const labels = groups.map(([name, x, cells]) => {
    const el = document.createElement('div');
    el.textContent = name;
    return { el, position: [x, x, 0], cells };
  });
  viewer.setCentroidLabels(labels, 'live');
  viewer.setShowCentroidLabels(true, 'live');
  viewer.start();
  settle(harness);
  const shown = () => new Map(viewer.getPresentedCentroidLabels('live').map(({ text, x, y, line }) => {
    const half = estimateTextWidth(text, viewer.getCentroidLabelSize()) / 2;
    const tall = viewer.getCentroidLabelSize() / 2;
    return [text, { x, y, line, left: x - half, right: x + half, top: y - tall, bottom: y + tall }];
  }));
  const overlapping = names => [...names].flatMap(([a, one], index) => [...names].slice(index + 1)
    .filter(([, other]) => one.right > other.left && other.right > one.left && one.bottom > other.top && other.bottom > one.top).map(([b]) => `${a} on ${b}`));
  const rested = shown();
  assert.equal(rested.size, 4);
  assert.deepEqual(overlapping(rested), []);
  // What a name's element shows is what is said of it: its place, and a line inside it where it stands away.
  for (const { el } of labels) {
    const { x, y, line } = rested.get(el.textContent);
    assert.deepEqual([el.style.left, el.style.top], [`${x}px`, `${y}px`]);
    assert.equal(el.children.some(child => child.className === 'centroid-label-line' && child.style.display === 'block'), line !== null);
  }
  // The camera moves: every name goes with its cells, as far from them as it was.
  const between = names => ['MAIT cells', 'CD14 monocytes'].map(name => names.get(name).y - names.get('Classical monocytes').y);
  turn(viewer, 0.02);
  harness.frame();
  const moving = shown();
  assert.notEqual(moving.get('pDC').x, rested.get('pDC').x, 'the camera moved');
  for (const [at, gap] of between(moving).entries()) assert.ok(Math.abs(gap - between(rested)[at]) < 1, 'no name jumps');
  // A name whose cells come to lie a little on the other side of a larger group's keeps the side it stands on.
  const [small, large] = labels;
  const sides = [0.035, -0.035, 0.035].map(up => {
    viewer.setCentroidLabels([{ ...small, position: [0.01, 0.01 + up, 0] }, large], 'live');
    settle(harness);
    return shown().get('MAIT cells').y < shown().get('Classical monocytes').y;
  });
  assert.equal(new Set(sides).size, 1, `above: ${sides}`);
  viewer.setCentroidLabels(labels, 'live');
  // Far larger names have no room for all; the largest groups keep theirs, and all are back at the first size.
  viewer.setCentroidLabelSize(40);
  settle(harness);
  assert.deepEqual(overlapping(shown()), []);
  viewer.setCentroidLabelSize(11);
  settle(harness);
  assert.equal(shown().size, 4);
  assert.deepEqual(overlapping(shown()), []);
});

test('every pane of a frame pulses its highlights to the one frame clock', async t => {
  const drawn = counting(t, HighlightTools.prototype, 'drawHighlights');
  // The clock moves on every read, as it does while a frame runs.
  const harness = await viewerInNode(t, { tick: 0.25 });
  const { viewer, context } = harness;
  harness.publishCells(2000, 3);
  harness.highlightEvery(9);
  harness.keepView();
  harness.keepView('Second');
  viewer.setViewLayout('grid', 'live');
  viewer.start();
  harness.frame();
  for (let frame = 0; frame < 3; frame++) {
    const from = drawn.calls;
    const callsFrom = context.calls.length;
    viewer.setPointSize(2 + frame);
    harness.frame();
    const times = drawn.args.slice(from).map(([, time]) => time);
    assert.equal(times.length, 3, 'each of the three panes draws its highlights');
    assert.equal(new Set(times).size, 1, 'one time for every pane of the frame');
    // What reaches the GPU is that one time's pulse phase, in every pane.
    const phases = context.calls.slice(callsFrom)
      .filter(([name, location]) => name === 'uniform1f' && location?.name === 'u_time')
      .map(([, , value]) => value);
    assert.equal(phases.length, 3);
    assert.equal(new Set(phases).size, 1);
    assert.notEqual(phases[0], 0, 'the rings pulse');
  }
  // A pinned pulse phase is the time of every pane.
  viewer.setHighlightAnimationTime(12.5);
  const from = drawn.calls;
  viewer.setPointSize(9);
  harness.frame();
  assert.deepEqual(drawn.args.slice(from).map(([, time]) => time), [12.5, 12.5, 12.5]);
});

test('a kept view\'s centroids go up once, and again only when their positions or colors are replaced', async t => {
  const harness = await viewerInNode(t);
  const { viewer, context } = harness;
  harness.publishCells(500, 3);
  const centroidPositions = new Float32Array([0, 0, 0, 0.5, 0.5, 0.5]);
  const centroidColors = new Uint8Array(8).fill(180);
  const colors = new Uint8Array(viewer.getColors());
  viewer.setShowCentroidPoints(true, 'live');
  viewer.setShowCentroidLabels(true, 'live');
  const { id } = viewer.createSnapshotView({
    cameraState: viewer.getViewCameraState('live'),
    centroidColors,
    centroidPositions,
    colors,
    dimensionLevel: 3,
    fieldKey: 'cluster',
    fieldKind: 'category',
    label: 'Kept',
    meta: { filtersText: [] },
    sourceViewId: 'live',
    transparency: new Uint8Array(500).fill(1),
  });
  assert.deepEqual(viewer.getCentroidFlags(id), { points: true, labels: true }, 'a kept view shows the centroids and names its source shows');
  viewer.setShowCentroidLabels(false, id);
  assert.deepEqual(viewer.getCentroidFlags('live'), { points: true, labels: true }, 'and has them of its own from then on');
  viewer.setViewLayout('grid', 'live');
  viewer.start();
  harness.frame();
  // A frame that changes nothing but the point size uploads nothing at all.
  const uploads = from => context.calls.slice(from).filter(([name]) => name === 'bufferData' || name === 'bufferSubData').length;
  const steady = context.calls.length;
  for (const size of [2, 3, 4]) {
    viewer.setPointSize(size);
    harness.frame();
  }
  assert.equal(uploads(steady), 0, 'an unchanged kept view uploads no centroid');
  // Colors of the same values, replaced (with the same positions): another
  // publication, uploaded once.
  const replaced = context.calls.length;
  viewer.updateSnapshotAttributes(id, { centroidPositions, centroidColors: new Uint8Array(centroidColors) });
  for (const size of [5, 6, 7]) {
    viewer.setPointSize(size);
    harness.frame();
  }
  assert.ok(uploads(replaced) > 0, 'the replaced colors go up');
  const after = context.calls.length;
  for (const size of [8, 9]) {
    viewer.setPointSize(size);
    harness.frame();
  }
  assert.equal(uploads(after), 0, 'and only once');
});

test('a kept centroid buffer is the one published: replaced positions or colors are another publication', () => {
  const positions = new Float32Array(6);
  const colors = new Uint8Array(8);
  const accepted = {
    positionsOwner: positions,
    colorsOwner: colors,
    count: 2,
  };

  assert.equal(
    centroidSnapshotBufferOwnsData(
      accepted,
      positions,
      colors,
    ),
    true,
  );
  assert.equal(
    centroidSnapshotBufferOwnsData(
      accepted,
      new Float32Array(positions),
      colors,
    ),
    false,
    'equal-value position replacement is a distinct publication',
  );
  assert.equal(
    centroidSnapshotBufferOwnsData(
      accepted,
      positions,
      new Uint8Array(colors),
    ),
    false,
    'color-only replacement must invalidate the VAO certificate',
  );
});
