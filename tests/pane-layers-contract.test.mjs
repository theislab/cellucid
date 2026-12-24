/**
 * What is drawn over what in a pane (`rendering/pane-layers.js`), on the real
 * viewer in Node (`helpers/viewer-in-node.mjs`) and in the point pass of a
 * figure (`helpers/raster-in-node.mjs`):
 *
 * - every frame of the screen draws a pane's layers in the one order: drawn
 *   whole, over a kept base while only the highlights pulse, and under its
 *   rings; in the live view and in a kept one; and highlights that fail keep
 *   none of the layers over them from being drawn;
 * - a figure's point pass draws its layers in the same order, and gives what
 *   it draws above a layer the page draws as a raster of its own, tested
 *   against the depth of the cells below it; the image of a tissue, below
 *   every cell, is the page's.
 *
 * That the pixels stand so is `browser/paga-overlay.spec.mjs`'s.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { connectivityEdgesFromPairs } from './helpers/connectivity-edges.mjs';
import { viewerInNode } from './helpers/viewer-in-node.mjs';
import { rasterContexts } from './helpers/raster-in-node.mjs';
import { rasterizePointsWebgl } from '../assets/js/app/ui/modules/figure-export/utils/webgl-point-rasterizer.js';
import { HighlightTools } from '../assets/js/rendering/highlight-tools.js';
import { FIGURE_LAYERS, PANE_LAYERS } from '../assets/js/rendering/pane-layers.js';
import { COMPOSITE_FS } from '../assets/js/rendering/overlays/velocity/velocity-shaders.js';
import { PAGA_DEFAULT_STYLE, planPagaGraph } from '../assets/js/rendering/overlays/paga/paga-plan.js';
import { CENTROID_VS } from '../assets/js/rendering/shaders/centroid-shaders.js';
import { EDGE_LINE_VS_SOURCE } from '../assets/js/rendering/shaders/edge-grid-shaders.js';
import { HP_VS_FULL, HP_VS_HIGHLIGHT } from '../assets/js/rendering/shaders/high-perf-shaders.js';
import { ORBIT_ANCHOR_VS } from '../assets/js/rendering/shaders/orbit-anchor-shaders.js';
import { TISSUE_IMAGE_VS } from '../assets/js/rendering/shaders/tissue-image-shaders.js';

const CELLS = 400;
const LAYOUT = 'X_umap';
const GROUPS = ['a', 'b', 'c', 'd'];

/** The layer a draw belongs to, by its program's shaders; null for one that is no layer's (a backdrop, a gather). */
function layerOf(context, draw) {
  const sources = context.programSources(draw.program);
  if (sources.includes(TISSUE_IMAGE_VS)) return 'tissue-image';
  if (sources.includes(HP_VS_FULL)) return 'cells';
  if (sources.includes(HP_VS_HIGHLIGHT)) return 'highlights';
  if (sources.includes(EDGE_LINE_VS_SOURCE)) return 'edges';
  if (sources.includes(COMPOSITE_FS)) return 'vector-field';
  if (sources.some(source => source.includes('a_trim'))) return 'paga';
  // The graph's nodes and the marker are discs of one program: four nodes, or a ring and a dot.
  if (sources.some(source => source.includes('a_shape'))) return draw.args[3] === GROUPS.length ? 'paga' : 'cell-marker';
  if (sources.includes(CENTROID_VS)) return 'centroids';
  if (sources.includes(ORBIT_ANCHOR_VS)) return 'orbit-anchor';
  return null;
}

/** The layers `draws` draw, in order, each once for the draws it takes in a row. */
function layersDrawn(context, draws) {
  const layers = [];
  for (const draw of draws) {
    const layer = layerOf(context, draw);
    if (layer !== null && layers.at(-1) !== layer) layers.push(layer);
  }
  return layers;
}

/** The real viewer with every layer a still pane can show, and with `antialiasing`. */
async function paneOfEveryLayer(t, { antialiasing, field }) {
  const harness = await viewerInNode(t, { extensions: ['EXT_color_buffer_float', 'OES_texture_float_linear'] });
  const { viewer } = harness;
  harness.publishCells(CELLS, 3);
  harness.publishCentroids(GROUPS.length);
  viewer.setAntialiasing(antialiasing);
  viewer.setShowCentroidPoints(true, 'live');
  harness.highlightEvery(5);
  const sources = Array.from({ length: CELLS - 1 }, (_value, cell) => cell);
  viewer.setupEdgesV2(connectivityEdgesFromPairs(sources, sources.map(cell => cell + 1), CELLS));
  viewer.setShowConnectivity(true);
  viewer.setEdgeVisibleTarget(CELLS - 1);
  if (field) {
    viewer.setVectorFieldData('velocity', LAYOUT, {
      cellCount: CELLS, components: 3, maxMagnitude: 0.02, vectors: new Float32Array(CELLS * 3).fill(0.01),
    });
    viewer.setActiveVectorField('velocity');
    viewer.setVectorFieldOverlayEnabled(true);
  }
  const plan = planPagaGraph({
    record: {
      n: GROUPS.length,
      connectivities: { a: Uint32Array.of(0, 1, 2), b: Uint32Array.of(1, 2, 3), w: Float32Array.of(1, 0.5, 0.25) },
      tree: null,
      transitions: null,
    },
    categories: GROUPS,
    centroids: GROUPS.map((category, group) => ({ category, position: [group / 4 - 0.4, 0.1 * group, 0], n_points: 100 })),
    sizes: null,
    colors: GROUPS.map((_category, group) => [60 * group, 0, 0]),
    visibleCounts: null,
    style: { ...PAGA_DEFAULT_STYLE },
    layoutKey: LAYOUT,
    dimension: 3,
  });
  // An image of four by four pixels over the whole plane.
  const level = { width: 4, height: 4, perUnit: 1, tile: [4, 4], read: async () => new Uint8Array(4 * 4 * 4).fill(200) };
  viewer.setTissueImages(new Map([[LAYOUT, { images: [{ levels: [level], corner: [-1, 1], unit: [0.5, -0.5] }], strength: 1 }]]));
  const kept = harness.keepView();
  viewer.setViewLayout('grid', 'live');
  viewer.setPagaOverlay(new Map([['live', plan], [kept, plan]]));
  viewer.setCellMarker('form', 17);
  viewer.start();
  const frame = async () => {
    const from = harness.context.draws.length;
    harness.frame(100);
    await harness.tasks();
    return harness.context.draws.slice(from);
  };
  for (let count = 0; count < 40; count++) await frame();
  /** The next frame that draws: after a slow one the viewer leaves a frame to the page (`rendering/frame-rest.js`). */
  const drawnFrame = async () => {
    let draws = [];
    for (let tries = 0; draws.length === 0 && tries < 20; tries++) draws = await frame();
    return draws;
  };
  return { harness, viewer, drawnFrame };
}

/** `layers` as the one order has them. */
const inOrder = layers => PANE_LAYERS.filter(layer => layers.includes(layer));

test('a pane draws its layers in the one order: whole, over its kept base, and under its rings', async t => {
  for (const { label, antialiasing, field, count, upper } of [
    { label: 'the field flowing with antialiasing, so every frame is whole', antialiasing: true, field: true, count: null, upper: false },
    { label: 'the field flowing over the kept base', antialiasing: false, field: true, count: 'basesReused', upper: true },
    { label: 'the pulse over the kept base', antialiasing: false, field: false, count: 'basesReused', upper: true },
    { label: 'under the rings', antialiasing: true, field: false, count: 'panesMasked', upper: false },
  ]) {
    await t.test(label, async (st) => {
      const { harness, viewer, drawnFrame } = await paneOfEveryLayer(st, { antialiasing, field });
      const before = viewer.getBaseLayerStats();
      const draws = await drawnFrame();
      if (count !== null) assert.ok(viewer.getBaseLayerStats()[count] > before[count], 'the frame is of the kind asked for');
      const drawn = layersDrawn(harness.context, draws);
      // Two panes: the live one, then the kept one.
      const lowest = upper ? 'highlights' : 'tissue-image';
      const second = drawn.indexOf(lowest, 1);
      assert.ok(second > 0, `two panes: ${drawn}`);
      const [live, kept] = [drawn.slice(0, second), drawn.slice(second)];
      const expected = PANE_LAYERS.filter(layer => layer !== 'projectiles'
        && (field || layer !== 'vector-field') && (!upper || !['tissue-image', 'cells'].includes(layer)));
      assert.deepEqual(live, expected);
      // Each into the framebuffer the pane is finished in, whatever targets an overlay draws through on its way.
      const over = draws.filter(draw => !['tissue-image', 'cells', null].includes(layerOf(harness.context, draw)));
      assert.equal(new Set(over.map(draw => draw.framebuffer)).size, 1);
      assert.deepEqual(kept, inOrder(kept), 'the kept view');
      for (const layer of ['highlights', 'edges', 'paga']) assert.ok(kept.includes(layer), `the kept view draws its ${layer}`);
    });
  }
});

test('highlights that cannot be brought up to date or drawn are said, and the layers over them are drawn', async t => {
  for (const [failing, rings] of [['syncHighlightBufferForLod', true], ['drawHighlights', false]]) {
    await t.test(failing, async (st) => {
      const { harness, viewer, drawnFrame } = await paneOfEveryLayer(st, { antialiasing: false, field: false });
      const said = [];
      viewer.setHighlightRenderFailureHandler((error, viewId) => said.push([error.message, viewId]));
      const own = HighlightTools.prototype[failing];
      HighlightTools.prototype[failing] = () => { throw new Error(`${failing} failed`); };
      st.after(() => { HighlightTools.prototype[failing] = own; });
      // A frame drawn whole: another cell marked changes the scene.
      viewer.setCellMarker('form', 18);
      const drawn = layersDrawn(harness.context, await drawnFrame());
      const live = drawn.slice(0, drawn.indexOf('tissue-image', 1));
      assert.deepEqual(live, PANE_LAYERS.filter(layer => layer !== 'projectiles' && layer !== 'vector-field' && (rings || layer !== 'highlights')));
      assert.ok(said.some(([message, viewId]) => message === `${failing} failed` && viewId === 'live'), `said: ${JSON.stringify(said)}`);
    });
  }
});

const IDENTITY = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);

/** A figure's point pass with every layer it draws. */
function pointPass(options) {
  return rasterizePointsWebgl({
    positions: Float32Array.of(-0.5, 0, 0, 0.5, 0, 0),
    dimension: 3,
    colors: new Uint8Array(8).fill(255),
    highlightArray: Uint8Array.of(255, 0),
    overlayPoints: { positions: Float32Array.of(0, 0, 0), colors: Uint8Array.of(0, 0, 255, 255), pointSizePx: 8 },
    edges: { records: Uint32Array.of(0, 1, 0x3f800000), lineWidth: 1, color: [0, 0, 0], alpha: 1 },
    outputWidthPx: 32,
    outputHeightPx: 32,
    viewRect01: { x: 0, y: 0, width: 1, height: 1 },
    pointSizePx: 4,
    paper: [1, 1, 1],
    ...options,
    renderState: {
      antialias: false, bgColor: [1, 1, 1], cameraPosition: [0, 0, 3], fogColor: [1, 1, 1], fogDensity: 0, fogFar: 3.5, fogNear: 2.5,
      fov: 1, lightDir: [0, 0, 1], lightingStrength: 0, modelMatrix: IDENTITY, mvpMatrix: IDENTITY, pointSize: 4,
      pointSizeMax: 160, pixelRatio: 1, projectionMatrix: IDENTITY, shaderQuality: 'full', highlightTint: 0, ink: null,
      sizeAttenuation: 0, viewMatrix: IDENTITY, viewportHeight: 32, viewportWidth: 32, ...options.renderState,
    },
  });
}

test('a figure\'s point pass draws its layers in the same order, parted where the page draws one between them', () => {
  const own = FIGURE_LAYERS.filter(layer => !['tissue-image', 'vector-field', 'paga'].includes(layer));
  for (const antialias of [false, true]) {
    for (const { pageLayers, rasters } of [
      { pageLayers: [], rasters: ['cells'] },
      { pageLayers: ['vector-field'], rasters: ['cells', 'centroids'] },
      { pageLayers: ['vector-field', 'paga'], rasters: ['cells', 'centroids'] },
    ]) {
      const label = `${antialias ? 'multisampled' : 'single-sampled'}, the page draws ${pageLayers.join(' and ') || 'nothing'}`;
      const from = { draws: rasterContexts[0]?.draws.length ?? 0, calls: rasterContexts[0]?.calls.length ?? 0 };
      const drawn = pointPass({ pageLayers, renderState: { antialias } });
      const [context] = rasterContexts;
      assert.deepEqual(drawn.map(({ layer }) => layer), rasters, label);
      assert.deepEqual(layersDrawn(context, context.draws.slice(from.draws)), own, label);
      // The depth is cleared once: what lies above is tested against the cells.
      const { gl } = context;
      const clears = context.calls.slice(from.calls).filter(([name]) => name === 'clear').map(([, mask]) => mask);
      assert.deepEqual(clears, [gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, ...rasters.slice(1).map(() => gl.COLOR_BUFFER_BIT)], label);
    }
  }
  // Nothing above the page's layer: one raster.
  assert.deepEqual(pointPass({ pageLayers: ['paga'], overlayPoints: null }).map(({ layer }) => layer), ['cells']);
});
