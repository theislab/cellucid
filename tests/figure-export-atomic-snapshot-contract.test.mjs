import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { beginViewsChange } from '../assets/js/app/state/managers/views-change.js';
import {
  assertFigureExportPayload,
} from '../assets/js/app/ui/modules/figure-export/figure-export-contract.js';
import {
  createFigureExportEngine,
  reportFigureExportFailure,
} from '../assets/js/app/ui/modules/figure-export/figure-export-engine.js';
import {
  renderFigureToSvgBlob,
} from '../assets/js/app/ui/modules/figure-export/renderers/svg-renderer.js';
import './helpers/figure-export-worker-in-process.mjs';

const IDENTITY = Float32Array.from([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1,
]);

function cameraState() {
  return {
    navigationMode: 'orbit',
    orbit: {
      radius: 3,
      targetRadius: 3,
      theta: 0,
      phi: Math.PI / 2,
      target: [0, 0, 0],
    },
    freefly: {
      position: [0, 0, 3],
      yaw: 0,
      pitch: 0,
    },
  };
}

function renderState() {
  return {
    antialias: true,
    backdrop: {
      centerY: 0,
      extentX: 1,
      extentY: 1,
      extentZ: 1,
      flat: false,
      floorY: -1.12,
      glowCenterX: 0,
      look: null,
      pixelRatio: 1,
      planarity: 0,
      stageX: 0,
      stageZ: 0,
    },
    bgColor: Float32Array.from([1, 1, 1]),
    cameraDistance: 3,
    // The sprite cap (rendering/point-sprite.js).
    pointSizeMax: 160,
    pixelRatio: 1,
    cameraPosition: [0, 0, 3],
    far: 100,
    fogColor: Float32Array.from([1, 1, 1]),
    fogDensity: 0,
    fogFar: 3.5,
    fogNear: 2.5,
    fov: Math.PI / 4,
    lightDir: Float32Array.from([0, 0, 1]),
    lightingStrength: 1,
    modelMatrix: new Float32Array(IDENTITY),
    mvpMatrix: new Float32Array(IDENTITY),
    near: 0.01,
    pointSize: 4,
    projectionMatrix: new Float32Array(IDENTITY),
    shaderQuality: 'full',
    highlightTint: 0,
    ink: null,
    sizeAttenuation: 1,
    viewMatrix: new Float32Array(IDENTITY),
    viewportHeight: 100,
    viewportWidth: 100,
    coveredLeft: 0,
  };
}

function payload({
  positions = Float32Array.from([0, 0, 0]),
  transparency = Uint8Array.from([1]),
} = {}) {
  const pointCount = positions.length / 3;
  const colors = new Uint8Array(pointCount * 4);
  colors.fill(255);
  return {
    dpi: null,
    format: 'svg',
    height: 100,
    gridColumns: 1,
    meta: {
      views: [{
        fieldKey: null,
        fieldKind: null,
        filters: [],
        id: 'live',
        label: 'Live',
        name: null,
        vectorField: null,
        paga: null,
        edges: null,
        smoke: false,
        tissueImage: null,
      }],
    },
    options: {
      axisLabelFontSizePx: 12,
      background: 'viewer',
      backgroundColor: '#ffffff',
      centroidLabelFontSizePx: 12,
      crop: null,
      depthSort3d: false,
      emphasizeSelection: false,
      fontFamily: 'Arial, sans-serif',
      fontSizePx: 12,
      height: 100,
      includeAxes: true,
      includeLegend: false,
      legendFontSizePx: 12,
      legendPosition: 'right',
      optimizedTargetCount: null,
      referenceGrid: null,
      selectionMutedOpacity: 0.15,
      showOrientation: true,
      sizeOf: 'plot',
      strategy: 'full-vector',
      tickFontSizePx: 12,
      title: '',
      titleFontSizePx: 15,
      width: 100,
      xLabel: 'X',
      yLabel: 'Y',
    },
    selection: {
      highlightArray: null,
      pageName: null,
      totalCount: 0,
    },
    title: '',
    views: [{
      cameraState: cameraState(),
      data: {
        centroidColors: null,
        centroidFlags: { labels: false, points: false },
        vectorField: null,
        paga: null,
        edges: null,
        smoke: null,
        tissueImages: null,
        centroidLabelTexts: [], centroidLabelCells: [],
        centroidPositions: null,
        colors,
        pointCount,
        positions,
        transparency,
      },
      id: 'live',
      label: 'Live',
      name: null,
      renderState: renderState(),
      scientificState: {
        embedding: { name: 'UMAP', components: ['UMAP 1', 'UMAP 2', 'UMAP 3'] },
        datasetGeneration: 7,
        dimensionLevel: 3,
        fieldKey: null,
        fieldKind: null,
        filters: [],
        geometryGeneration: 11,
        legendModel: null,
        drawOrder: null,
        readScale: 1,
        normTransform: {
          center: [0, 0, 0],
          scale: 1,
        },
        micrometerLength: null,
      },
    }],
    width: 100,
  };
}

test('figure-export payload owns every asynchronous renderer input', () => {
  const exact = payload();
  assert.equal(assertFigureExportPayload(exact), exact);

  const missingScientificState = structuredClone(exact);
  delete missingScientificState.views[0].scientificState;
  assert.throws(
    () => assertFigureExportPayload(missingScientificState),
    { code: 'record-keys' }
  );

  const missingFog = payload();
  delete missingFog.views[0].renderState.fogNear;
  assert.throws(
    () => assertFigureExportPayload(missingFog),
    { code: 'record-keys' }
  );

  const wrongHighlightOwner = payload();
  wrongHighlightOwner.selection = {
    highlightArray: new Uint8Array(2),
    pageName: 'Page 1',
    totalCount: 1,
  };
  assert.throws(
    () => assertFigureExportPayload(wrongHighlightOwner),
    { code: 'figure-bytes-length' }
  );
});

test('a pane\'s backdrop look travels in the payload, exact or refused', () => {
  const withLook = (look) => {
    const value = payload();
    value.views[0].renderState.backdrop.look = look;
    return value;
  };
  const size = 4;
  const atelier = {
    ambient: 0,
    id: 'atelier',
    shadow: { packed: new Uint16Array(size * size * 2), size, window: [0, 0, 2] },
    time: 0,
    tints: [[1, 1, 1], [0.8, 1.1, 1], [1.2, 0.9, 0.7]],
  };
  const exact = withLook(atelier);
  assert.equal(assertFigureExportPayload(exact), exact);
  assert.equal(assertFigureExportPayload(withLook({ ...atelier, id: 'nebula', shadow: null })).views.length, 1);
  assert.throws(() => assertFigureExportPayload(withLook({ ...atelier, id: 'sepia' })), { code: 'figure-background-id' });
  assert.throws(() => assertFigureExportPayload(withLook({ ...atelier, tints: [[1, 1, 1]] })), { code: 'figure-background-tints' });
  assert.throws(
    () => assertFigureExportPayload(withLook({ ...atelier, shadow: { ...atelier.shadow, packed: new Uint16Array(3) } })),
    { code: 'figure-shadow-map' }
  );
  assert.throws(() => assertFigureExportPayload(withLook({ ...atelier, ambient: 2 })), { code: 'figure-background-ambient' });
  const missing = payload();
  delete missing.views[0].renderState.backdrop.look;
  assert.throws(() => assertFigureExportPayload(missing), { code: 'record-keys' });
});

test('all-filtered SVG export is deterministic and does not fail axes', async () => {
  const exact = payload({ transparency: Uint8Array.from([0]) });
  const blob = await renderFigureToSvgBlob({
    payload: exact,
    signal: new AbortController().signal,
  });
  assert.equal(blob.type, 'image/svg+xml');
  const svg = await blob.text();
  assert.match(svg, /No visible cells/);
  assert.doesNotMatch(svg, /<circle /);
});

function exactPngRequest(signal) {
  return {
    axisLabelFontSizePx: 12,
    background: 'viewer',
    backgroundColor: '#ffffff',
    centroidLabelFontSizePx: 12,
    crop: null,
    depthSort3d: false,
    dpi: 300,
    emphasizeSelection: false,
    exportAllViews: false,
    fontFamily: 'Arial, sans-serif',
    fontSizePx: 12,
    format: 'png',
    height: 100,
    includeAxes: true,
    includeLegend: false,
    legendFontSizePx: 12,
    legendPosition: 'right',
    optimizedTargetCount: null,
    referenceGrid: null,
    selectionMutedOpacity: 0.15,
    showOrientation: true,
    sizeOf: 'plot',
    signal,
    strategy: null,
    tickFontSizePx: 12,
    title: '',
    titleFontSizePx: 15,
    width: 100,
    xLabel: 'X',
    yLabel: 'Y',
  };
}

test('pre-aborted export rejects before snapshotting any live owner', async () => {
  let stateReads = 0;
  let viewerReads = 0;
  const state = new Proxy({}, {
    get() {
      stateReads += 1;
      throw new Error('state must not be read after pre-abort');
    },
  });
  const viewer = new Proxy({}, {
    get() {
      viewerReads += 1;
      throw new Error('viewer must not be read after pre-abort');
    },
  });
  const engine = createFigureExportEngine({ state, viewer, pagaOverlay: { planFor: async () => null } });
  const controller = new AbortController();
  const reason = new DOMException('fixture teardown', 'AbortError');
  controller.abort(reason);

  await assert.rejects(
    engine.exportFigure(exactPngRequest(controller.signal)),
    (error) => error === reason
  );
  assert.equal(stateReads, 0);
  assert.equal(viewerReads, 0);
});

/**
 * A page of one cell and three views: the live one and two kept. `shown` is
 * what a test changes while a figure is made: the focus, the dataset's
 * generation, the kept views, the geometry the views present. `borrowing`
 * hears each view's arrays taken.
 */
function threeViews(borrowing = () => {}) {
  const shown = {
    focus: 'live', generation: 7, geometry: 11, position: 0, mode: 'grid',
    kept: [{ id: 'snapshot-1', label: 'Snapshot 1' }, { id: 'snapshot-2', label: 'Snapshot 2' }],
  };
  const colors = Uint8Array.from([255, 255, 255, 255]);
  const transparency = Uint8Array.from([1]);
  const presented = {
    cameraState: cameraState(),
    dimensionLevel: 3,
    get geometryGeneration() {
      return shown.geometry;
    },
    drawOrder: null,
    renderState: renderState(),
  };
  const state = {
    dimensionManager: {
      getNormTransform() {
        return { center: [0, 0, 0], scale: 1 };
      },
      getLayout() {
        return { label: 'X_umap_3d', dimension: 3, provenance: { key: 'X_umap_3d', columns: null } };
      },
    },
    representationNameOf() {
      return 'UMAP';
    },
    componentNamesOf() {
      return ['UMAP 1', 'UMAP 2', 'UMAP 3'];
    },
    getActiveViewId() {
      return shown.focus;
    },
    getDatasetGeneration() {
      return shown.generation;
    },
    getFieldForView() {
      return null;
    },
    getFilterSummaryForView() {
      return [];
    },
    getCentroidsForView() {
      return { positions: null, colors: null, labels: [] };
    },
    getActivePage() {
      return null;
    },
    getHighlightedCellCount() {
      return 0;
    },
    getLegendModel() {
      return null;
    },
    coloringOnBackground: () => null,
    getTotalHighlightedCellCount() {
      return 0;
    },
    getViewDimensionLevel() {
      return 3;
    },
    getViewLayoutKey() {
      return '3d';
    },
    pointCount: 1,
  };
  const viewer = {
    getCentroidFlags() {
      return { labels: false, points: false };
    },
    getAntialiasing() {
      return true;
    },
    getLiveViewLabel() {
      return 'Live';
    },
    getViewName() {
      return null;
    },
    getPointCount() {
      return 1;
    },
    getPresentedViewState() {
      return presented;
    },
    getSnapshotViews() {
      return shown.kept;
    },
    getViewLayout() {
      return { liveViewHidden: false, mode: shown.mode };
    },
    getRestingLayout() {
      return { gridMultiview: true, cols: 2 };
    },
    getFigureConnectivityEdges() {
      return null;
    },
    getPresentedSmoke() {
      return null;
    },
    isBackdropBehind: () => false,
    getPresentedTissueImages() {
      return null;
    },
    getPresentedScaleBarLength() {
      return null;
    },
    withBorrowedViewData(viewId, callback) {
      borrowing(viewId);
      return callback({
        colors,
        dimensionLevel: 3,
        geometryGeneration: shown.geometry,
        drawOrder: null,
        pointCount: 1,
        positions: Float32Array.of(shown.position, 0, 0),
        readProbes: null,
        transparency,
      });
    },
  };
  return { shown, state, viewer };
}

test('reentrant abort in one grid snapshot fences every later borrowed owner', async () => {
  const controller = new AbortController();
  const reason = new DOMException('reentrant fixture teardown', 'AbortError');
  const borrowedCalls = [];
  const { state, viewer } = threeViews(viewId => {
    borrowedCalls.push(viewId);
    if (viewId === 'live') controller.abort(reason);
  });

  const engine = createFigureExportEngine({ state, viewer, pagaOverlay: { planFor: async () => null } });
  await assert.rejects(
    engine.exportFigure({
      ...exactPngRequest(controller.signal),
      exportAllViews: true,
    }),
    (error) => error === reason
  );
  assert.deepEqual(borrowedCalls, ['live']);
});

test('a figure is of one state of the views: what was read of another is read again, and the view is the one it was asked for', async () => {
  /** A figure of the page while `meanwhile` runs with the first readings of the PAGA graph; `asks`: the views asked, in order. */
  const figureOf = async (request, ...meanwhile) => {
    const page = threeViews();
    const asks = [];
    const planFor = async viewId => {
      asks.push(viewId);
      const { geometry } = page.shown;
      await Promise.resolve();
      meanwhile.shift()?.(page.shown);
      // Read of cells that moved meanwhile, it fails; the views it was read of are gone.
      if (geometry !== page.shown.geometry) throw new Error('read of cells that have moved');
      return null;
    };
    const engine = createFigureExportEngine({ ...page, pagaOverlay: { planFor } });
    const { metadata, frame } = await engine.renderFigure({
      ...exactPngRequest(new AbortController().signal), format: 'svg', dpi: null, strategy: 'full-vector', ...request,
    });
    return { asks, metadata, frame };
  };

  // The cells moved while the graph was read, twice: it is read again until it is of the cells taken.
  const moved = shown => { shown.geometry += 1; shown.position += 0.25; };
  const { asks, frame } = await figureOf({}, moved, moved);
  assert.deepEqual(asks, ['live', 'live', 'live']);
  assert.equal(frame.geometryGeneration, 13);

  // Another view in focus meanwhile: the figure is of the one it was asked for.
  const focused = await figureOf({}, shown => { shown.focus = 'snapshot-1'; });
  assert.deepEqual([focused.asks, focused.frame.viewId], [['live'], 'live']);

  // A grid's view closed meanwhile is not in the figure.
  const grid = await figureOf({ exportAllViews: true }, shown => { shown.kept = shown.kept.slice(1); });
  assert.deepEqual(grid.metadata.views.map(view => view.id), ['live', 'snapshot-2']);

  // The smoke cloud is not copied: one that changed before it was drawn is taken again, with the cells it is of now.
  const { shown, state, viewer } = threeViews();
  Object.assign(shown, { mode: 'single' });
  const clouds = [];
  viewer.getPresentedSmoke = () => ({ maxSide: 4096, geometry: shown.geometry });
  viewer.drawSmokeStill = ({ smoke, width, height }) => {
    clouds.push(smoke.geometry);
    if (clouds.length === 1) moved(shown);
    if (smoke.geometry !== shown.geometry) throw Object.assign(new Error('another cloud'), { code: 'smoke-still-outdated' });
    return new Uint8Array(width * height * 4);
  };
  // Its cells changed a moment ago: it is built again at once, not in the frame it was put off to.
  let built = 0;
  const end = beginViewsChange(() => { built += 1; end(); });
  const engine = createFigureExportEngine({ state, viewer, pagaOverlay: { planFor: async () => null } });
  const kept = { ImageData: globalThis.ImageData, createImageBitmap: globalThis.createImageBitmap };
  Object.assign(globalThis, {
    ImageData: class { constructor(width, height) { Object.assign(this, { width, height, data: new Uint8ClampedArray(width * height * 4) }); } },
    createImageBitmap: async ({ width, height }) => ({ width, height, close() {} }),
  });
  try {
    await engine.figurePlotPoints('live', {
      deviceWidth: 40, deviceHeight: 30, crop: null, background: 'white', backgroundColor: '#ffffff', referenceGrid: null,
      emphasizeSelection: false, selectionMutedOpacity: 0.15, includeCentroidPoints: false, pageLayers: [],
    });
  } finally {
    Object.assign(globalThis, kept);
  }
  assert.deepEqual([clouds, built], [[11, 12], 1]);

  // The background's shadow and tints are still those of other cells: the figure waits until they are of these.
  let looks = 0;
  const behind = threeViews();
  behind.viewer.isBackdropBehind = viewId => { looks += 1; return viewId === 'live' && looks < 4; };
  await createFigureExportEngine({ ...behind, pagaOverlay: { planFor: async () => null } }).renderFigure({
    ...exactPngRequest(new AbortController().signal), format: 'svg', dpi: null, strategy: 'full-vector',
  });
  assert.equal(looks, 4);

  // What failed for a reason of its own is not tried again.
  await assert.rejects(figureOf({}, () => { throw new Error('its own failure'); }), /its own failure/);
});

test('a vector file\'s size is said by the marks a figure draws: every cell shown and the edges between them, fading in 3-D', () => {
  const { shown, state, viewer } = threeViews();
  Object.assign(state, {
    getFilteredCountForView: viewId => ({ shown: viewId === 'live' ? 900 : 40, total: 1000 }),
    getTotalHighlightedCellCount: () => 30,
    getHighlightedCellCount: () => 25,
  });
  viewer.getFigureConnectivityEdges = viewId => (viewId === 'live' ? { shownCount: 1200 } : null);
  const engine = createFigureExportEngine({ state, viewer, pagaOverlay: { planFor: async () => null } });
  const live = { cells: 900, highlighted: 25, edges: 0, fadingEdges: 1200 };
  const kept = { cells: 40, highlighted: 25, edges: 0, fadingEdges: 0 };
  assert.deepEqual(engine.figureMarkCounts({ exportAllViews: true }), [live, kept, kept]);
  shown.focus = 'snapshot-1';
  assert.deepEqual(engine.figureMarkCounts({ exportAllViews: false }), [kept]);
});

test('figure-export failures publish one exact visible terminal outcome', () => {
  const calls = [];
  const notifications = {
    fail(id, message, options) {
      calls.push(['fail', id, message, options]);
    },
    error(message, options) {
      calls.push(['error', message, options]);
    },
  };
  const failure = new Error('snapshot rejected');
  const originalConsoleError = console.error;
  const consoleCalls = [];
  console.error = (...args) => {
    consoleCalls.push(args);
  };
  try {
    assert.equal(
      reportFigureExportFailure(failure, {
        notifications,
        notificationId: 'figure-owner',
      }),
      failure
    );
    assert.equal(
      reportFigureExportFailure(failure, {
        notifications: {
          fail() {
            throw new Error('duplicate failure notification');
          },
          error() {
            throw new Error('duplicate error notification');
          },
        },
        notificationId: 'different-owner',
      }),
      failure
    );
  } finally {
    console.error = originalConsoleError;
  }

  // The export's own card says it, once; no second card repeats it.
  assert.deepEqual(calls, [
    ['fail', 'figure-owner', 'Snapshot rejected', {}],
  ]);
  assert.equal(consoleCalls.length, 1);
  assert.equal(consoleCalls[0][0], '[FigureExport] Export failed:');
  assert.equal(consoleCalls[0][1], failure);
});

test('engine snapshots before its first await and renderers consume payload only', async () => {
  const root = new URL(
    '../assets/js/app/ui/modules/figure-export/',
    import.meta.url
  );
  const [engine, rasterizer] = await Promise.all([
    readFile(new URL('figure-export-engine.js', root), 'utf8'),
    readFile(new URL('utils/webgl-point-rasterizer.js', root), 'utf8'),
  ]);

  assert.match(engine, /withBorrowedViewData\(vid,/);
  assert.match(engine, /cloneTypedOwner\(\s*borrowed\.positions,/);
  assert.match(engine, /cloneTypedOwner\(\s*borrowed\.colors,/);
  assert.match(engine, /cloneTypedOwner\(\s*borrowed\.transparency,/);
  assert.match(engine, /renderFigureToSvgBlob\(\{\s*payload,\s*signal\s*\}\)/);
  assert.match(engine, /renderFigureToPngBlob\(\{\s*payload,\s*signal\s*\}\)/);
  assert.match(
    engine,
    /assertFigureExportSingleRequest\(options\)[\s\S]*catch \(error\) \{[\s\S]*reportFigureExportFailure\(error\)/
  );
  assert.match(
    engine,
    /assertFigureExportBatchRequest\(options\)[\s\S]*catch \(error\) \{[\s\S]*reportFigureExportFailure\(error\)/
  );
  assert.ok(
    engine.indexOf('const payloadBase = {') <
      engine.indexOf("import('./renderers/"),
    'the complete owned payload must precede every asynchronous boundary'
  );
  assert.match(rasterizer, /const fogNear = renderState\.fogNear/);
  assert.match(rasterizer, /const fogFar = renderState\.fogFar/);
});
