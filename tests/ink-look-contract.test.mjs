/**
 * The density-ink look, as the viewer and the state drive it
 * (`rendering/high-perf/ink-look.js`, `rendering/ink/ink-weights.js`,
 * `rendering/ink/ink-coloring.js`), on a context that draws nothing
 * (`helpers/viewer-in-node.mjs`): what each frame submits and what the look
 * holds on the GPU. What the ink looks like is the browser spec's question
 * (`tests/browser/ink-look.spec.mjs`); the passes' own arithmetic is
 * `ink-k-rule-contract.test.mjs` and `tests/browser/ink-passes.spec.mjs`.
 *
 * - The mass rule: every pass of every level of detail deposits every cell's
 *   ink once (`weight × points × size²` is the full-detail level's), in the
 *   live pane and a kept one.
 * - A figure draws the pane's passes (`webgl-point-rasterizer.js`, driven by
 *   `helpers/raster-in-node.mjs`): the same weights, points, sizes and mix,
 *   the cells not read at their own weight, over the paper it is given.
 * - The mix follows the view's coloring: a continuous field of the view's
 *   cells mixes its values (its positions read once and kept), any other
 *   coloring its colours; the person's mix chooses for a continuous field.
 * - Entering the look makes its targets and counts them; leaving it deletes
 *   them and every view's positions, and the count is what it was.
 * - A browser that cannot sum into float targets is refused in words, and the
 *   look it had stays.
 * - The state records what coloured each colors array and publishes it with
 *   the colours; the positions it publishes place each cell as its colour does.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { viewerInNode } from './helpers/viewer-in-node.mjs';
import { WEBGL2_CONSTANTS as GL, drawUniforms } from './helpers/fake-webgl2.mjs';
import { rasterContexts } from './helpers/raster-in-node.mjs';
import { rasterizePointsWebgl } from '../assets/js/app/ui/modules/figure-export/utils/webgl-point-rasterizer.js';
import { INK_POINT_UNITS } from '../assets/js/rendering/high-perf/ink-look.js';
import { inkPassWeights } from '../assets/js/rendering/ink/ink-weights.js';
import {
  CATEGORICAL_INK_COLORING,
  NEUTRAL_INK_COLORING,
  inkMixOf,
  requireInkColoring,
} from '../assets/js/rendering/ink/ink-coloring.js';
import { INK_MIXES } from '../assets/js/rendering/ink/ink-shaders.js';
import { inkTargetBytes } from '../assets/js/rendering/ink/ink-pass.js';
import { formatBytes } from '../assets/js/utils/format-units.js';
import { CONTINUOUS_COLORMAPS } from '../assets/js/data/palettes.js';
import { BENEATH_ALPHA_BYTE, UNREAD_ALPHA_BYTE } from '../assets/js/rendering/alpha-visibility.js';
import {
  writeContinuousColors,
  writeContinuousPositions,
} from '../assets/js/app/state/managers/continuous-colors.js';
import { DataStateColorMethods } from '../assets/js/app/state/managers/color-manager.js';
import {
  createNeutralColors,
  inkColoringOf,
  markSnapshotPublishedColors,
  publishInkColoring,
  recordInkColoring,
  writableColors,
} from '../assets/js/app/state/managers/per-cell-array-ownership.js';

const FLOAT_SUMS = ['EXT_color_buffer_float', 'EXT_float_blend'];
const VIRIDIS = CONTINUOUS_COLORMAPS.find(map => map.id === 'viridis');

/** Relative agreement of two doubles computed in different orders. */
const close = (actual, expected, label) => {
  assert.ok(Math.abs(actual - expected) <= 1e-12 * Math.abs(expected), `${label}: ${actual} is not ${expected}`);
};

/**
 * The ink passes of a frame's calls: each `u_inkWeight` set opens one, and
 * the points drawn until the next program is used are its, at the point size
 * they were drawn at.
 */
function inkPasses(calls) {
  const passes = [];
  let size = null;
  let pass = null;
  for (const [name, a, b, c] of calls) {
    if (name === 'useProgram') pass = null;
    if (name === 'uniform1f' && a?.name === 'u_pointSize') size = b;
    if (name === 'uniform1f' && a?.name === 'u_inkWeight') {
      pass = { weight: b, size: null, points: 0 };
      passes.push(pass);
    }
    const points = name === 'drawArrays' && a === GL.POINTS ? c : name === 'drawElements' && a === GL.POINTS ? b : 0;
    if (pass !== null && points > 0) {
      pass.size ??= size;
      assert.equal(pass.size, size, 'one pass draws at one size');
      pass.points += points;
    }
  }
  return passes;
}

/**
 * The mixes a frame drew its panes in: the `u_inkMix` of the ink's point
 * program (the program that weighs points, `u_inkWeight`), not the resolve's.
 */
function paneMixes(calls) {
  const pointPrograms = new Set(
    calls.filter(([name, at]) => name === 'uniform1f' && at?.name === 'u_inkWeight').map(([, at]) => at.program),
  );
  return calls
    .filter(([name, at]) => name === 'uniform1i' && at?.name === 'u_inkMix' && pointPrograms.has(at.program))
    .map(([, , mix]) => mix);
}

function drawFrame(harness) {
  const from = harness.context.calls.length;
  harness.frame();
  return harness.context.calls.slice(from);
}

const gpuBytes = viewer => viewer.getRendererStats('live').gpuMemoryMB * 1024 * 1024;

/** The textures and framebuffers the context holds. */
function heldTargets(context) {
  let count = 0;
  for (const handle of context.live) if (handle.kind === 'Texture' || handle.kind === 'Framebuffer') count += 1;
  return count;
}

/** A continuous coloring of `cells` cells whose reads are counted. */
function countedColoring(cells, at = index => (index % 17) / 16) {
  const reads = { count: 0 };
  const coloring = {
    field: 'continuous',
    cells,
    colorMap: VIRIDIS.colors,
    readValues() {
      reads.count += 1;
      return Float32Array.from({ length: cells }, (_, index) => at(index));
    },
  };
  return { coloring, reads };
}

test('every level of detail deposits every cell\'s ink once, in the live pane and a kept one', async t => {
  const harness = await viewerInNode(t, { extensions: FLOAT_SUMS });
  const { viewer } = harness;
  const cells = 60_000;
  harness.publishCells(cells, 3);
  harness.keepView();
  viewer.setViewLayout('grid', 'live');
  viewer.setAdaptiveLOD(true);
  viewer.setShaderQuality('ink');
  viewer.start();
  while (harness.frame() > 0);
  const levels = viewer.getLODLevelCount('live');
  assert.ok(levels > 3, 'the cloud has levels of detail');
  // Full detail: every cell drawn at its own size and weight.
  viewer.setForceLOD(levels - 1);
  const full = inkPasses(drawFrame(harness));
  assert.equal(full.length, 2, 'one pass a pane');
  for (const pass of full) {
    assert.equal(pass.weight, 1);
    assert.equal(pass.points, cells);
  }
  const mass = cells * full[0].size ** 2;
  for (let level = -1; level < levels; level++) {
    viewer.setForceLOD(level);
    const passes = inkPasses(drawFrame(harness));
    assert.equal(passes.length, 2, `level ${level}: one pass a pane`);
    for (const pass of passes) close(pass.weight * pass.points * pass.size ** 2, mass, `level ${level}`);
    if (level >= 0 && level < levels - 1) assert.ok(passes[0].points < cells, `level ${level} draws fewer points`);
  }
});

test('a figure draws the pane\'s ink passes: its weights, points, sizes and mix, the unread at their own weight', async t => {
  const harness = await viewerInNode(t, { extensions: FLOAT_SUMS });
  const { viewer } = harness;
  const cells = 3000;
  const { positions } = harness.publishCells(cells, 3);
  viewer.setAdaptiveLOD(false);
  viewer.setShaderQuality('ink');
  const live = countedColoring(cells);
  viewer.setInkColoring('live', live.coloring);
  viewer.setInkStrength(1.5);
  viewer.start();
  while (harness.frame() > 0);
  viewer.setInkStrength(2);
  const screen = drawFrame(harness);
  const { renderState } = viewer.getPresentedViewState('live');
  const ink = {
    strength: viewer.getInkStrength(),
    mix: viewer.getInkMix(),
    colorMap: live.coloring.colorMap.map(stop => [...stop]),
    values: live.coloring.readValues(),
    neutral: false,
    sizeMultiplier: 1,
    readSizeMultiplier: 1,
  };
  const figure = ({ colors, pointLayers = null, paper = null, look = ink, overlayPoints = null }) => {
    const from = rasterContexts.at(-1)?.calls.length ?? 0;
    rasterizePointsWebgl({
      positions,
      dimension: 3,
      colors,
      renderState: { ...renderState, antialias: false, ink: look },
      outputWidthPx: renderState.viewportWidth,
      outputHeightPx: renderState.viewportHeight,
      viewRect01: { x: 0, y: 0, width: 1, height: 1 },
      pointSizePx: renderState.pointSize,
      pointLayers,
      paper,
      overlayPoints,
    }).close();
    return rasterContexts.at(-1).calls.slice(from);
  };

  // Every cell read: the pane's one pass, drawn the same.
  const drawn = figure({ colors: viewer.getColors(), paper: [1, 1, 1] });
  assert.deepEqual(inkPasses(drawn), inkPasses(screen));
  assert.deepEqual(paneMixes(drawn), [INK_MIXES.values]);
  assert.deepEqual(paneMixes(drawn), paneMixes(screen));
  const [points] = drawUniforms({ calls: drawn }).filter(draw => draw.values.has('u_inkWeight'));
  assert.deepEqual(points.values.get('u_valueTex'), [INK_POINT_UNITS.values]);
  assert.deepEqual(points.values.get('u_alphaTex'), [INK_POINT_UNITS.alpha]);
  // Over the paper it is given, else over nothing.
  const clears = calls => calls.filter(([name]) => name === 'clearColor').map(([, ...rgba]) => rgba);
  assert.deepEqual(clears(drawn)[0], [1, 1, 1, 1]);
  assert.deepEqual(clears(figure({ colors: viewer.getColors() }))[0], [0, 0, 0, 0]);
  // The centroids over the ink, by the screen's centroid program, at its size.
  const centroids = drawUniforms({ calls: figure({
    colors: viewer.getColors(),
    overlayPoints: { positions: Float32Array.from([0, 0, 0, 0.5, 0.5, 0]), colors: new Uint8Array(8).fill(255), pointSizePx: 16 },
  }) }).filter(draw => draw.values.has('u_viewMatrix'));
  assert.equal(centroids.length, 1, 'one centroid pass');
  assert.deepEqual(centroids[0].values.get('u_pointSize'), [16]);
  assert.ok(centroids[0].values.has('u_mvpMatrix') && centroids[0].values.has('u_sizeAttenuation'));

  // A quarter of the cells not read, drawn twice the size of the cells read
  // apart: each layer at the weight that makes it stand for every cell.
  const layered = new Uint8Array(viewer.getColors());
  for (let cell = 0; cell < cells; cell += 4) layered[cell * 4 + 3] = UNREAD_ALPHA_BYTE;
  const background = [1, 1, 1];
  const pointLayers = { readScale: 2, readEveryLevel: false, unreadColor: [0.9, 0.9, 0.9], zeroColor: [0.8, 0.8, 0.8] };
  const passes = inkPasses(figure({ colors: layered, pointLayers, paper: background, look: { ...ink, readSizeMultiplier: 2 } }));
  const unread = cells / 4;
  const weights = inkPassWeights({
    cells, drawn: cells, sizeMultiplier: 1, readCells: cells - unread, readDrawn: cells - unread, readSizeMultiplier: 2,
  });
  assert.deepEqual(
    passes.map(pass => [pass.weight, pass.points]),
    [[weights.lower, unread], [weights.read, cells - unread]],
    'the unread cells first, then the read',
  );
  assert.equal(passes[1].size, 2 * passes[0].size);
  assert.deepEqual(harness.reported, []);
});

test('cells read stand for every cell while some are not read, and the read share is theirs', () => {
  // Every cell read: one weight, the level's.
  assert.deepEqual(
    inkPassWeights({ cells: 1000, drawn: 250, sizeMultiplier: 2, readCells: 1000, readDrawn: 250, readSizeMultiplier: 2 }),
    { lower: 1, read: 1, readShare: 1 },
  );
  // A quarter read, drawn from their own list at twice the level's size.
  const weights = inkPassWeights({ cells: 1000, drawn: 500, sizeMultiplier: 1.5, readCells: 250, readDrawn: 250, readSizeMultiplier: 3 });
  close(weights.lower * 500 * 1.5 ** 2, 1000, 'the cells not read');
  close(weights.read * 250 * 3 ** 2, 1000, 'the cells read');
  assert.equal(weights.readShare, 0.25);
  // None read: the level's weight, and a share of none.
  assert.deepEqual(
    inkPassWeights({ cells: 8, drawn: 8, sizeMultiplier: 1, readCells: 0, readDrawn: 0, readSizeMultiplier: 1 }),
    { lower: 1, read: 1, readShare: 0 },
  );
  for (const wrong of [
    { cells: 0, drawn: 1 },
    { cells: 10, drawn: 11 },
    { cells: 10, drawn: 0 },
    { cells: 10, drawn: 5, readCells: 11 },
    { cells: 10, drawn: 5, sizeMultiplier: 0 },
    { cells: 10, drawn: 5, readCells: 5, readDrawn: 0 },
  ]) {
    assert.throws(
      () => inkPassWeights({ sizeMultiplier: 1, readCells: wrong.cells, readDrawn: 1, readSizeMultiplier: 1, ...wrong }),
      RangeError,
      JSON.stringify(wrong),
    );
  }
});

test('a continuous field of the view\'s cells mixes its values, read once; any other coloring mixes colours', async t => {
  const harness = await viewerInNode(t, { extensions: FLOAT_SUMS });
  const { viewer } = harness;
  const cells = 5000;
  harness.publishCells(cells, 3);
  const kept = harness.keepView();
  viewer.setViewLayout('grid', 'live');
  viewer.setShaderQuality('ink');
  viewer.start();
  harness.frame();
  const colours = INK_MIXES.colors;
  const values = INK_MIXES.values;
  assert.deepEqual(paneMixes(drawFrame(harness)), [colours, colours], 'no coloring published: colours');

  const live = countedColoring(cells);
  viewer.setInkColoring('live', live.coloring);
  assert.equal(viewer.getInkMix(), 'values', 'values by default');
  assert.deepEqual(paneMixes(drawFrame(harness)), [values, colours]);
  // Drawn again (a new strength): the positions are read once and kept.
  viewer.setInkStrength(2);
  assert.deepEqual(paneMixes(drawFrame(harness)), [values, colours]);
  assert.equal(live.reads.count, 1, 'the positions are read once and kept');
  // The same record published again (with each of the view's colours)
  // changes nothing: no pane is drawn again, and the positions are kept.
  while (harness.frame() > 0);
  viewer.setInkColoring('live', requireInkColoring(viewer.getInkColoring('live')));
  const from = harness.context.calls.length;
  for (let frame = 0; frame < 4; frame++) harness.frame();
  assert.deepEqual(inkPasses(harness.context.calls.slice(from)), []);
  viewer.setInkStrength(1);
  drawFrame(harness);
  assert.equal(live.reads.count, 1);

  // The person's mix: colours, then values again, from the positions kept.
  viewer.setInkMix('colors');
  assert.deepEqual(paneMixes(drawFrame(harness)), [colours, colours]);
  viewer.setInkMix('values');
  assert.deepEqual(paneMixes(drawFrame(harness)), [values, colours]);
  assert.equal(live.reads.count, 1);

  // A kept view's own coloring; a categorical one and one of other cells mix colours.
  const keptColoring = countedColoring(cells, index => index / cells);
  viewer.setInkColoring(kept, keptColoring.coloring);
  assert.deepEqual(paneMixes(drawFrame(harness)), [values, values]);
  viewer.setInkColoring('live', CATEGORICAL_INK_COLORING);
  assert.deepEqual(paneMixes(drawFrame(harness)), [colours, values]);
  const stale = countedColoring(cells + 1);
  viewer.setInkColoring('live', stale.coloring);
  assert.deepEqual(paneMixes(drawFrame(harness)), [colours, values]);
  assert.equal(stale.reads.count, 0, 'a coloring of other cells is never read');
  assert.equal(inkMixOf(stale.coloring, 'values', cells), 'colors');
  assert.deepEqual(harness.reported, []);
});

test('the look\'s targets and positions are made on entering it, counted, and deleted on leaving it', async t => {
  const harness = await viewerInNode(t, { extensions: FLOAT_SUMS });
  const { viewer, context } = harness;
  const cells = 5000;
  harness.publishCells(cells, 3);
  viewer.start();
  harness.frame();
  const bytesBefore = gpuBytes(viewer);
  const targetsBefore = heldTargets(context);

  viewer.setShaderQuality('ink');
  const { drawingBufferWidth: width, drawingBufferHeight: height } = context.gl;
  const frameBytes = inkTargetBytes(width, height);
  const entered = gpuBytes(viewer);
  assert.equal(entered - bytesBefore, frameBytes, 'the targets are counted on entering, as many bytes as they hold');
  assert.ok(frameBytes > width * height * 24, 'with their blocks and the blocks\' levels');
  harness.frame();
  assert.equal(gpuBytes(viewer), entered, 'a frame of the same size makes nothing');

  const { coloring } = countedColoring(cells);
  viewer.setInkColoring('live', coloring);
  harness.frame();
  const withValues = gpuBytes(viewer);
  // One float a cell, and the colour map's stops (RGBA32F) the resolve reads.
  assert.ok(withValues - entered >= cells * 4 + VIRIDIS.colors.length * 16, 'the positions and the map are counted when drawn');
  viewer.setInkColoring('live', CATEGORICAL_INK_COLORING);
  assert.ok(gpuBytes(viewer) <= withValues - cells * 4, 'a coloring replaced deletes its positions');

  viewer.setInkColoring('live', coloring);
  harness.frame();
  viewer.setShaderQuality('full');
  harness.frame();
  assert.equal(gpuBytes(viewer), bytesBefore, 'leaving the look gives back every byte it held');
  assert.equal(heldTargets(context), targetsBefore, 'and every texture and framebuffer');
  // Entering again makes them again.
  viewer.setShaderQuality('ink');
  harness.frame();
  assert.ok(gpuBytes(viewer) - bytesBefore >= frameBytes);
  assert.deepEqual(harness.reported, []);
});

test('a GPU that cannot hold the targets is refused in words naming the bytes they hold, and keeps its look', async t => {
  const harness = await viewerInNode(t, { extensions: FLOAT_SUMS });
  const { viewer, context } = harness;
  harness.publishCells(1000, 3);
  viewer.start();
  harness.frame();
  const { drawingBufferWidth: width, drawingBufferHeight: height } = context.gl;
  const targets = heldTargets(context);
  context.gl.getError = () => GL.OUT_OF_MEMORY;
  assert.throws(() => viewer.setShaderQuality('ink'), error => error instanceof RangeError
    && error.message.includes(`${width}×${height}`) && error.message.includes(formatBytes(inkTargetBytes(width, height))));
  context.gl.getError = () => GL.NO_ERROR;
  assert.equal(heldTargets(context), targets, 'nothing is left behind');
  assert.equal(inkPasses(drawFrame(harness)).length, 0, 'the look it had draws on');
});

test('a browser that cannot sum into float targets is refused the look in words, and keeps its own', async t => {
  for (const extensions of [[], ['EXT_color_buffer_float']]) {
    const harness = await viewerInNode(t, { extensions });
    const { viewer, context } = harness;
    harness.publishCells(1000, 3);
    viewer.start();
    harness.frame();
    const targets = heldTargets(context);
    const missing = extensions.length === 0 ? 'EXT_color_buffer_float' : 'EXT_float_blend';
    assert.throws(() => viewer.setShaderQuality('ink'), error => error instanceof RangeError && error.message.includes(missing));
    assert.equal(heldTargets(context), targets, 'nothing is left behind');
    const calls = drawFrame(harness);
    assert.equal(inkPasses(calls).length, 0, 'the look it had draws on');
    assert.ok(calls.some(([name, mode]) => name === 'drawArrays' && mode === GL.POINTS));
  }
});

test('a context lost while the look is on drops it without a call, and the page reports nothing', async t => {
  const harness = await viewerInNode(t, { extensions: FLOAT_SUMS });
  const { viewer, canvas } = harness;
  harness.publishCells(2000, 3);
  viewer.setShaderQuality('ink');
  viewer.setInkColoring('live', countedColoring(2000).coloring);
  viewer.start();
  harness.frame();
  canvas.dispatchEvent({ type: 'webglcontextlost', preventDefault() {} });
  const from = harness.context.calls.length;
  harness.frame();
  assert.equal(inkPasses(harness.context.calls.slice(from)).length, 0);
  viewer.dispose();
  assert.deepEqual(harness.reported, []);
});

test('the positions a continuous field publishes place each cell where its colour is on the map', () => {
  // Values whose places on the map are exact binary fractions, so the colour
  // of a place in float32 is the colour of the place itself.
  const dense = Float32Array.from([0, 0.5, 1, 2, 3.5, NaN, 8, -1, 9, 4, 4, 6]);
  const sparse = { length: 12, indices: Uint32Array.from([1, 4, 7]), values: Float32Array.from([2, 6, 8]), readRows: 9 };
  const cases = [
    ['linear', dense, { min: 0, max: 8, scale: 'linear' }],
    ['a floor at 0', dense, { min: 0, max: 8, scale: 'linear', neutralAtOrBelow: 0 }],
    ['cells not read', dense, { min: 0, max: 8, scale: 'linear', readRows: 7 }],
    ['log', Float32Array.from([1, 10, 100, 0, -2, NaN, 1000, 0.1]), { min: 1, max: 100, scale: 'log' }],
    ['sparse', sparse, { min: 0, max: 8, scale: 'linear' }],
    ['a constant field', Float32Array.from([3, 3, 3]), { min: 3, max: 3, scale: 'linear' }],
  ];
  for (const [label, column, domain] of cases) {
    const cells = column.length;
    const colors = new Uint8Array(cells * 4);
    const positions = new Float32Array(cells);
    writeContinuousColors(colors, column, domain, VIRIDIS);
    writeContinuousPositions(positions, column, domain);
    let coloured = 0;
    for (let cell = 0; cell < cells; cell++) {
      const t = positions[cell];
      assert.ok(t >= 0 && t <= 1, `${label}: cell ${cell} is on the map`);
      const layer = colors[cell * 4 + 3];
      if (layer === BENEATH_ALPHA_BYTE || layer === UNREAD_ALPHA_BYTE) {
        assert.equal(t, 0, `${label}: a grey cell's place is never read`);
        continue;
      }
      coloured += 1;
      const rgb = VIRIDIS.sample(t).map(channel => Math.round(channel * 255));
      assert.deepEqual([...colors.subarray(cell * 4, cell * 4 + 3)], rgb, `${label}: cell ${cell}`);
    }
    assert.ok(coloured > 0, `${label} colours some cells`);
  }
  assert.throws(() => writeContinuousPositions(new Float32Array(2), dense, { min: 0, max: 8, scale: 'linear' }), TypeError);
});

test('the state records what coloured each colors array and publishes it with the colours', () => {
  const cells = 6;
  const values = Float32Array.from([0, 2, 4, NaN, 8, 6]);
  const domain = { min: 0, max: 8, scale: 'linear' };
  const state = {
    pointCount: cells,
    activeFieldSource: 'obs',
    colorsArray: createNeutralColors(cells),
    getContinuousColorDomain: () => domain,
    _zeroGrayApplies: () => false,
    _isGeneField: () => false,
  };
  assert.equal(inkColoringOf(state.colorsArray), NEUTRAL_INK_COLORING, 'neutral colours: no field');

  DataStateColorMethods.prototype.updateColorsContinuous.call(state, { _colormapId: 'viridis', values });
  const coloring = inkColoringOf(state.colorsArray);
  assert.equal(coloring.field, 'continuous');
  assert.equal(coloring.cells, cells);
  assert.deepEqual(coloring.colorMap, VIRIDIS.colors);
  const expected = new Float32Array(cells);
  writeContinuousPositions(expected, values, domain);
  assert.deepEqual(coloring.readValues(), expected);
  assert.equal(requireInkColoring(coloring), coloring, 'one record keeps one identity');

  // A view kept from these colours shares them; the next write copies them
  // and the copy carries the record until its writer records its own.
  const shared = state.colorsArray;
  markSnapshotPublishedColors(shared);
  const copy = writableColors(state);
  assert.notEqual(copy, shared);
  assert.equal(inkColoringOf(copy), coloring);
  recordInkColoring(copy, CATEGORICAL_INK_COLORING);
  assert.equal(inkColoringOf(copy), CATEGORICAL_INK_COLORING);
  assert.equal(inkColoringOf(shared), coloring, 'the kept view\'s record is its own');
  // Colours no writer recorded (a session's view, given whole) mix colours.
  assert.equal(inkColoringOf(new Uint8Array(cells * 4)), CATEGORICAL_INK_COLORING);

  const published = [];
  publishInkColoring({ setInkColoring: (viewId, record) => published.push([viewId, record]) }, 'snapshot-1', shared);
  assert.deepEqual(published, [['snapshot-1', coloring]]);
});
