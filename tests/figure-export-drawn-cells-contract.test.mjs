import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  sourceHasDrawnCells,
} from '../assets/js/app/ui/modules/figure-export/utils/coordinate-mapper.js';
import {
  reducePointsByDensity,
} from '../assets/js/app/ui/modules/figure-export/utils/density-reducer.js';
import { drawnSequence } from '../assets/js/app/ui/modules/figure-export/utils/drawn-cells.js';
import {
  forEachProjectedPoint,
} from '../assets/js/app/ui/modules/figure-export/utils/point-projector.js';
import { writeSvgPointMarkup } from '../assets/js/app/ui/modules/figure-export/renderers/svg-point-markup.js';
import { HIGHLIGHT_CSS } from '../assets/js/app/ui/modules/figure-export/utils/highlight-legend.js';
import { allocateLargeArray } from '../assets/js/utils/large-arrays.js';
import { BENEATH_ALPHA_BYTE, UNREAD_ALPHA_BYTE, colorLayersOf, requireColorAlphaMeaning } from '../assets/js/rendering/alpha-visibility.js';

const figureExportRoot = new URL(
  '../assets/js/app/ui/modules/figure-export/',
  import.meta.url
);

const IDENTITY_MATRIX = Float32Array.from([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1,
]);

const POSITIONS = Float32Array.from([
  -0.75, -0.5, 0,
  -0.25, -0.1, 0,
  0.25, 0.2, 0,
  0.75, 0.6, 0,
]);

const COLORS = Uint8Array.from([
  255, 0, 0, 255,
  0, 255, 0, 255,
  0, 0, 255, 255,
  255, 255, 255, 255,
]);

function renderState() {
  return {
    mvpMatrix: IDENTITY_MATRIX,
    viewMatrix: IDENTITY_MATRIX,
    modelMatrix: IDENTITY_MATRIX,
    projectionMatrix: IDENTITY_MATRIX,
    viewportWidth: 100,
    coveredLeft: 0,
    viewportHeight: 100,
    fov: 1,
    pointSize: 4,
    sizeAttenuation: 1,
    pointSizeMax: 160,
    pixelRatio: 1,
    lightingStrength: 1,
    fogDensity: 0,
    fogColor: Float32Array.from([0, 0, 0]),
    lightDir: Float32Array.from([0, 0, 1]),
    cameraPosition: [0, 0, 2],
    shaderQuality: 'full',
  };
}

test('depth-sorted projection packs only in-crop points before assigning bins', () => {
  const positions = Float32Array.from([
    -0.5, 0, 0,
    0.5, 0, 0,
  ]);
  const colors = Uint8Array.from([
    255, 0, 0, 255,
    0, 255, 0, 255,
  ]);
  const projected = [];

  const result = forEachProjectedPoint({
    positions,
    dimension: 3,
    colors,
    colorAlpha: 'layer',
    pointDiameterViewportPx: 3,
    renderState: renderState(),
    plotRect: { x: 0, y: 0, width: 50, height: 100 },
    crop: {
      enabled: true,
      x: 0.5,
      y: 0,
      width: 0.5,
      height: 1,
    },
    sortByDepth: true,
    onPoint(...point) {
      projected.push(point);
    },
  });

  assert.deepEqual(result, { drawn: 1, skipped: 1 });
  assert.equal(projected.length, 1);
  assert.equal(projected[0][7], 1);
  assert.deepEqual(projected[0].slice(2, 6), [0, 255, 0, 1]);
  assert.ok(
    projected[0].every(Number.isFinite),
    'a cropped depth bin must never expose an uninitialized packed slot'
  );
});

test('density reduction and the drawn-cells pass see every cell the view shows', () => {
  const reduced = reducePointsByDensity({
    positions: POSITIONS,
    dimension: 3,
    renderState: renderState(),
    targetCount: 100,
    gridSize: 32,
    seed: 9,
  });
  assert.deepEqual(Array.from(reduced.index).sort((a, b) => a - b), [0, 1, 2, 3]);

  const drawnIn = (crop, transparency = null) => sourceHasDrawnCells({
    positions: POSITIONS,
    dimension: 3,
    transparency,
    mvpMatrix: IDENTITY_MATRIX,
    viewportWidth: 100,
    coveredLeft: 0,
    viewportHeight: 100,
    crop,
  });
  // Only cell 3 lies in this crop.
  const crop = { enabled: true, x: 0.8, y: 0.1, width: 0.15, height: 0.15 };
  assert.equal(drawnIn(null), true);
  assert.equal(drawnIn(crop), true);
  assert.equal(drawnIn(crop, Uint8Array.of(1, 1, 1, 0)), false);
});

test('optimized reduction and the drawn-cells pass reject the full depth clip volume', () => {
  const positions = Float32Array.from([
    -0.8, -0.4, -1.01,
    0.1, 0.2, 0,
    0.9, 0.7, 1.01,
  ]);
  const colors = new Uint8Array(12);
  colors.fill(255);

  for (const sortByDepth of [false, true]) {
    const projectedIndices = [];
    forEachProjectedPoint({
      positions,
      dimension: 3,
      colors,
      colorAlpha: 'layer',
      drawOrder: null,
      pointDiameterViewportPx: 3,
      renderState: renderState(),
      plotRect: { x: 0, y: 0, width: 100, height: 100 },
      sortByDepth,
      onPoint(_x, _y, _r, _g, _b, _a, _radius, index) {
        projectedIndices.push(index);
      },
    });
    assert.deepEqual(projectedIndices, [1]);
  }

  const reduced = reducePointsByDensity({
    positions,
    dimension: 3,
    drawOrder: null,
    renderState: renderState(),
    targetCount: 10,
    gridSize: 32,
    seed: 29,
  });
  assert.deepEqual(Array.from(reduced.index), [1]);

  // Only the cell inside the depth range is drawn: without it, none is.
  const drawn = (cells) => sourceHasDrawnCells({
    positions: cells,
    dimension: 3,
    mvpMatrix: IDENTITY_MATRIX,
    viewportWidth: 100,
    coveredLeft: 0,
    viewportHeight: 100,
  });
  assert.equal(drawn(positions), true);
  assert.equal(drawn(Float32Array.from([...positions.subarray(0, 3), ...positions.subarray(6, 9)])), false);
});

test('density reduction apportions an exact deterministic 1000-point grid target', () => {
  const side = 40;
  const pointCount = side * side;
  const positions = new Float32Array(pointCount * 3);
  for (let row = 0; row < side; row++) {
    for (let column = 0; column < side; column++) {
      const pointIndex = row * side + column;
      const positionIndex = pointIndex * 3;
      positions[positionIndex] = ((column + 0.5) / side) * 2 - 1;
      positions[positionIndex + 1] = ((row + 0.5) / side) * 2 - 1;
    }
  }

  const options = {
    positions,
    dimension: 3,
    renderState: renderState(),
    targetCount: 1000,
    gridSize: side,
    seed: 20260729,
  };
  const first = reducePointsByDensity(options);
  const second = reducePointsByDensity(options);

  assert.equal(first.index.length, 1000);
  assert.equal(new Set(first.index).size, 1000);
  assert.deepEqual(first.index, second.index);
  assert.equal(
    reducePointsByDensity({ ...options, targetCount: pointCount + 1 }).index.length,
    pointCount
  );
  assert.equal(
    reducePointsByDensity({ ...options, targetCount: 0 }).index.length,
    0
  );
});

test('density reduction cannot sample away visible highlighted points', () => {
  const pointCount = 100;
  const positions = new Float32Array(pointCount * 3);
  for (let pointIndex = 0; pointIndex < pointCount; pointIndex++) {
    const positionIndex = pointIndex * 3;
    positions[positionIndex] =
      ((pointIndex % 10) + 0.5) / 5 - 1;
    positions[positionIndex + 1] =
      (Math.floor(pointIndex / 10) + 0.5) / 5 - 1;
  }
  const highlightArray = new Uint8Array(pointCount);
  const highlightedIndices = [97, 98, 99];
  for (const pointIndex of highlightedIndices) {
    highlightArray[pointIndex] = 255;
  }

  const reduced = reducePointsByDensity({
    positions,
    dimension: 3,
    highlightArray,
    highlightedIndices,
    renderState: renderState(),
    targetCount: 10,
    gridSize: 32,
    seed: 41,
  });
  const selected = new Set(reduced.index);

  assert.equal(reduced.index.length, 10);
  for (const pointIndex of highlightedIndices) {
    assert.equal(
      selected.has(pointIndex),
      true,
      `highlighted point ${pointIndex} must survive reduction`
    );
  }
});

test('highlight overflow uses one exact deterministic density-bounded budget', () => {
  const pointCount = 40;
  const positions = new Float32Array(pointCount * 3);
  const highlightArray = new Uint8Array(pointCount);
  highlightArray.fill(255, 0, 20);
  for (let pointIndex = 0; pointIndex < pointCount; pointIndex++) {
    const positionIndex = pointIndex * 3;
    positions[positionIndex] =
      ((pointIndex % 8) + 0.5) / 4 - 1;
    positions[positionIndex + 1] =
      (Math.floor(pointIndex / 8) + 0.5) / 2.5 - 1;
  }
  const options = {
    positions,
    dimension: 3,
    highlightArray,
    highlightedIndices: Array.from({ length: 20 }, (_, index) => index),
    renderState: renderState(),
    targetCount: 7,
    gridSize: 32,
    seed: 73,
  };

  const first = reducePointsByDensity(options);
  const second = reducePointsByDensity(options);
  assert.equal(first.index.length, 7);
  assert.deepEqual(first.index, second.index);
  assert.equal(
    Array.from(first.index).every(
      pointIndex => highlightArray[pointIndex] >= 3
    ),
    true
  );
});

test('fast density preview preserves only renderer-visible sparse highlights outside its stride', () => {
  const pointCount = 1000;
  const positions = new Float32Array(pointCount * 3);
  const highlightArray = new Uint8Array(pointCount);
  const transparency = new Float32Array(pointCount);
  transparency.fill(1);
  for (let pointIndex = 0; pointIndex < pointCount; pointIndex++) {
    const positionIndex = pointIndex * 3;
    positions[positionIndex] =
      ((pointIndex % 25) + 0.5) / 12.5 - 1;
    positions[positionIndex + 1] =
      (Math.floor(pointIndex / 25) + 0.5) / 20 - 1;
  }
  highlightArray[996] = 255;
  highlightArray[997] = 255;
  highlightArray[998] = 255;
  highlightArray[999] = 255;
  transparency[997] = 0;
  positions[999 * 3 + 2] = 2;

  const reduced = reducePointsByDensity({
    positions,
    dimension: 3,
    transparency,
    highlightArray,
    highlightedIndices: [996, 997, 998, 999],
    renderState: renderState(),
    targetCount: 10,
    gridSize: 32,
    maxScanPoints: 10,
    seed: 97,
  });

  assert.equal(reduced.index.length, 10);
  assert.equal(Array.from(reduced.index).includes(996), true);
  assert.equal(Array.from(reduced.index).includes(997), false);
  assert.equal(Array.from(reduced.index).includes(998), true);
  assert.equal(Array.from(reduced.index).includes(999), false);
});

test('preview invalidation stays scan-capped and only current ownership commits', async () => {
  const source = await readFile(
    new URL(
      'figure-export-ui.js',
      figureExportRoot
    ),
    'utf8'
  );
  const listenerStart = source.indexOf(
    'const subscribePreviewInvalidation ='
  );
  const listenerEnd = source.indexOf('  const nameEl =', listenerStart);
  assert.notEqual(listenerStart, -1);
  assert.notEqual(listenerEnd, -1);
  const listenerSource = source.slice(listenerStart, listenerEnd);
  for (const eventName of [
    'field:changed',
    'visibility:changed',
    'highlight:changed',
    'view:representation-changed',
    'view:changed',
    'page:changed',
  ]) {
    assert.match(listenerSource, new RegExp(`['"]${eventName}['"]`));
  }
  assert.match(listenerSource, /invalidatePreviewSamples\(\)/);
  assert.match(
    listenerSource,
    /viewer\.onPresentedViewStateChanged/
  );
  assert.match(
    listenerSource,
    /rebuildDelayMs:\s*PREVIEW_PRESENTATION_SETTLE_MS/
  );
  assert.match(
    listenerSource,
    /event\?\.reason === 'camera-changing'[\s\S]*rebuild: false/
  );
  assert.match(
    listenerSource,
    /event\?\.reason === 'camera-settled'[\s\S]*invalidatePreviewSamples\(\)/
  );

  const builderStart = source.indexOf(
    'async function buildPreviewSample('
  );
  const builderEnd = source.indexOf(
    '  function schedulePreviewDraw()',
    builderStart
  );
  assert.notEqual(builderStart, -1);
  assert.notEqual(builderEnd, -1);
  const builderSource = source.slice(builderStart, builderEnd);
  assert.match(
    builderSource,
    /const maxScanPoints = PREVIEW_MAX_SCAN_POINTS;/
  );
  assert.doesNotMatch(
    builderSource,
    /maxScanPoints\s*=\s*fastSample\s*\?[^:]+:\s*null/
  );
  assert.match(builderSource, /viewer\.withBorrowedViewData\(/);
  assert.match(builderSource, /previewEpochFence\.accepts\(/);
  assert.equal(
    (
      builderSource.match(
        /token !== previewBuildToken/g
      ) ?? []
    ).length,
    2
  );
  assert.match(builderSource, /return true;\s*\n  \}/);
  assert.match(
    builderSource,
    /candidate\.reduced\.scannedSourceCount/
  );
  assert.match(
    builderSource,
    /candidate\.reduced\.candidateSourceCount/
  );
  assert.doesNotMatch(
    builderSource,
    /visibleCount\s*>=\s*PREVIEW_AUTOBUILD_THRESHOLD/
  );
});

test('points are packed in the pane\'s draw order', async () => {
  const rasterizerSource = await readFile(
    new URL('utils/webgl-point-rasterizer.js', figureExportRoot),
    'utf8'
  );
  const start = rasterizerSource.indexOf('function packBuffers(');
  const end = rasterizerSource.indexOf('/**\n * Render a point cloud', start);
  const packBuffers = new Function(
    'drawnSequence',
    'allocateLargeArray',
    'requireColorAlphaMeaning',
    'BENEATH_ALPHA_BYTE',
    'UNREAD_ALPHA_BYTE',
    `${rasterizerSource.slice(start, end)}
     return packBuffers;`
  )(drawnSequence, allocateLargeArray, requireColorAlphaMeaning, BENEATH_ALPHA_BYTE, UNREAD_ALPHA_BYTE);
  const pack = (drawOrder) => packBuffers({
    positions: POSITIONS,
    dimension: 3,
    colors: COLORS,
    colorAlpha: 'layer',
    transparency: null,
    drawOrder,
    highlightArray: null,
    emphasizeSelection: false,
    selectionMutedOpacity: 0.15,
    alphaThreshold: 0.01,
  });
  const order = Uint32Array.from([3, 1, 0, 2]);
  const fullDetail = pack(order);
  const expected = [];
  for (const index of order) expected.push(...POSITIONS.slice(index * 3, index * 3 + 3));
  assert.deepEqual(Array.from(fullDetail.positions), expected);
  // Source order without a draw order.
  assert.deepEqual(Array.from(pack(null).positions), Array.from(POSITIONS));
  assert.equal(drawnSequence(null), null);
  assert.equal(drawnSequence(order), order);
});

test('a figure draws cells beneath the others (a field\'s no-value grey) first, each group in the pane\'s order', () => {
  const colors = new Uint8Array(6 * 4).fill(255);
  assert.equal(drawnSequence(null, colors), null, 'every cell opaque: the sequence as it is');
  // Cells 1 and 4 are gray, beneath.
  colors[1 * 4 + 3] = BENEATH_ALPHA_BYTE;
  colors[4 * 4 + 3] = BENEATH_ALPHA_BYTE;
  assert.equal(colorLayersOf(colors).layered, true);
  assert.equal(colorLayersOf(new Uint8Array(new ArrayBuffer(25), 1, 24).fill(255)).layered, false, 'unaligned colors read bytewise');
  assert.deepEqual(Array.from(drawnSequence(null, colors)), [1, 4, 0, 2, 3, 5]);
  const drawOrder = Uint32Array.of(5, 4, 3, 2, 1, 0);
  assert.deepEqual(Array.from(drawnSequence(drawOrder, colors)), [4, 1, 5, 3, 2, 0]);
});

/**
 * What a vector figure paints of a few cells that overlap, each a plot unit
 * right of the one before it.
 *
 * @returns {Promise<{painted: string[], centroids: string}>} `painted`, first to last: `cell n` or `highlight n`
 */
async function paintedBy(strategy, { depths = null, layers, highlighted, drawOrder, centroids = null }) {
  const n = layers.length;
  const dimension = depths === null ? 2 : 3;
  const positions = new Float32Array(n * dimension);
  const colors = new Uint8Array(n * 4);
  const highlightArray = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    // Beside each other by less than a dot, so each mark says whose it is.
    positions[i * dimension] = i * 0.02;
    if (depths !== null) positions[i * dimension + 2] = depths[i];
    colors.set([i, 0, 0, layers[i]], i * 4);
  }
  for (const i of highlighted) highlightArray[i] = 255;
  const state = { ...renderState(), sizeAttenuation: 0, highlightTint: 0, bgColor: Float32Array.of(1, 1, 1) };
  const written = writeSvgPointMarkup({
    strategy,
    positions,
    dimension,
    colors,
    transparency: null,
    drawOrder,
    renderState: state,
    fogRenderState: state,
    highlightArray,
    emphasizeSelection: false,
    selectionMutedOpacity: 0.15,
    plotRect: { x: 0, y: 0, width: 100, height: 100 },
    crop: null,
    pointDiameterViewportPx: 8,
    sortByDepth: depths !== null,
    targetCount: n,
    seed: 1,
    pointLayers: { unreadColor: [0, 0, 0], zeroColor: [0, 0, 0], readScale: 1 },
    centroids,
  });
  const painted = [];
  for (const [circle, x] of (await written.cells.text()).matchAll(/<circle cx="([\d.]+)"[^>]*>/g)) {
    const cell = Math.round(Number(x) - 50);
    if (circle.includes(`fill="${HIGHLIGHT_CSS.replaceAll(' ', '')}"`)) painted.push(`highlight ${cell}`);
    else if (!circle.includes('fill="none"')) painted.push(`cell ${cell}`);
  }
  return { painted, centroids: await written.centroids.text() };
}

test('a vector figure of a flat view paints every cell in the pane\'s order and layers, then every highlight', async () => {
  // Cell 1 has no value (beneath), cell 4 is of a small group on top.
  const view = {
    layers: [255, BENEATH_ALPHA_BYTE, 255, 255, 252],
    highlighted: [0, 4, 1],
    drawOrder: Uint32Array.of(4, 3, 2, 1, 0),
  };
  for (const strategy of ['full-vector', 'optimized-vector']) {
    const { painted } = await paintedBy(strategy, view);
    assert.deepEqual(painted, [
      'cell 1', 'cell 3', 'cell 2', 'cell 0', 'cell 4',
      'highlight 4', 'highlight 1', 'highlight 0',
    ], strategy);
  }
});

test('a vector figure of a 3-D view paints cells and highlights by depth, and cuts a centroid where a nearer cell lies', async () => {
  const view = {
    // -1 near, 1 far: the identity projection. Cell 3 is not read.
    depths: [0.5, -0.5, 0, -0.9, 0.8],
    layers: [255, 255, 255, UNREAD_ALPHA_BYTE, 255],
    highlighted: [0, 1],
    drawOrder: null,
    centroids: {
      // One between the cells, one nearer than all but the unread one, one far from every cell.
      positions: Float32Array.of(0, 0, 0.1, 0.02, 0, -0.8, 0.9, 0.9, 0.9),
      colors: Uint8Array.of(10, 0, 0, 255, 20, 0, 0, 255, 30, 0, 0, 255),
      pointDiameterViewportPx: 12,
      outline: '#111111',
      idPrefix: 'centroid',
    },
  };
  for (const strategy of ['full-vector', 'optimized-vector']) {
    const { painted, centroids } = await paintedBy(strategy, view);
    assert.deepEqual(painted, ['cell 3', 'cell 4', 'cell 0', 'highlight 0', 'cell 2', 'cell 1', 'highlight 1'], strategy);
    const masks = [...centroids.matchAll(/<mask id="([^"]+)"[^>]*>(.*?)<\/mask>/g)];
    assert.equal(masks.length, 1, `${strategy}: one centroid has cells before it`);
    // Cells 2 and 1 lie before it: not cells 0 and 4 behind it, not the unread cell.
    assert.deepEqual([...masks[0][2].matchAll(/<circle cx="([\d.]+)"/g)].map(match => Number(match[1])), [52, 51], strategy);
    const discs = [...centroids.replace(/<mask.*?<\/mask>/g, '').matchAll(/fill="rgb\((\d+),0,0\)"[^>]*?(mask="url\(#([^)]+)\)")?\/>/g)];
    assert.deepEqual(discs.map(disc => Number(disc[1])), [30, 10, 20], `${strategy}: the far centroid first`);
    assert.deepEqual(discs.map(disc => disc[3]), [undefined, masks[0][1], undefined], strategy);
  }
});

test('a centroid\'s alpha byte is its opacity, a cell\'s its layer: each consumer names which', () => {
  const project = (colorAlpha, colors) => {
    const seen = [];
    forEachProjectedPoint({
      positions: POSITIONS.subarray(0, 9),
      dimension: 3,
      colors,
      colorAlpha,
      pointDiameterViewportPx: 3,
      renderState: renderState(),
      plotRect: { x: 0, y: 0, width: 100, height: 100 },
      onPoint: (x, y, r, g, b, a, radius, index) => seen.push([index, Number(a.toFixed(4))]),
    });
    return seen;
  };
  // Centroids: hidden (0), translucent (180), opaque; never layered.
  const markers = Uint8Array.from([10, 10, 10, 0, 20, 20, 20, 180, 30, 30, 30, 255]);
  assert.deepEqual(project('opacity', markers), [[1, Number((180 / 255).toFixed(4))], [2, 1]]);
  // Cells: 254 is drawn beneath, first, and every cell is shown.
  const cells = Uint8Array.from([10, 10, 10, 255, 20, 20, 20, BENEATH_ALPHA_BYTE, 30, 30, 30, 255]);
  assert.deepEqual(project('layer', cells), [[1, 1], [0, 1], [2, 1]]);
  assert.throws(() => project(undefined, cells), { code: 'alpha-meaning' });
  assert.equal(requireColorAlphaMeaning('opacity', 'x'), 'opacity');
});
