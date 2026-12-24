/**
 * A figure's connectivity edges (`components/connectivity-figure.js`): the
 * edges a pane draws, gathered from the figure's own positions as the
 * screen's GPU gather copies them, recorded in the file's provenance, and
 * drawn by the vector strategies as the screen draws them, in the worker
 * and as Blob parts. What the raster looks' point pass submits for them is
 * read in Node (`helpers/raster-in-node.mjs`); its pixels, and the preview's,
 * are `browser/figure-export.spec.mjs`'s.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  figureEdgesOf,
  gatherConnectivityVertices,
  planConnectivityFigure,
  rasterEdgesOf,
  sketchConnectivityFigure,
} from '../assets/js/app/ui/modules/figure-export/components/connectivity-figure.js';
import { pdfOfSvg } from '../assets/js/app/exports/figure/pdf/svg-pdf.js';
import { vectorFileBytes } from '../assets/js/app/exports/figure/vector-size.js';
import { writeSvgEdgeMarkup } from '../assets/js/app/ui/modules/figure-export/renderers/svg-edge-markup.js';
import { renderFigureToSvgBlob } from '../assets/js/app/ui/modules/figure-export/renderers/svg-renderer.js';
import { assertFigureExportPayload } from '../assets/js/app/ui/modules/figure-export/figure-export-contract.js';
import {
  buildProvenanceDescription,
  buildProvenanceJson,
} from '../assets/js/app/ui/modules/figure-export/utils/figure-provenance.js';
import { setFigureExportWorkerFactory } from '../assets/js/app/ui/modules/figure-export/utils/figure-export-worker-client.js';
import { rasterizePointsWebgl } from '../assets/js/app/ui/modules/figure-export/utils/webgl-point-rasterizer.js';
import { UNPLACED_GPU_POSITION } from '../assets/js/rendering/unplaced-positions.js';
import { fogOpacityAt, fogScale } from '../assets/js/rendering/shaders/fog-shaders.js';
import { obliqueRenderState } from './helpers/figure-payloads.mjs';
import { drawUniforms } from './helpers/fake-webgl2.mjs';
import { createInProcessFigureExportWorker } from './helpers/figure-export-worker-in-process.mjs';
import { rasterContexts } from './helpers/raster-in-node.mjs';
import { xmlFaults } from './helpers/xml-well-formed.mjs';

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** Selection records as the edge layer holds them: source, destination, the strength's float32 bits. */
function recordsOf(edges) {
  const records = new Uint32Array(edges.length * 3);
  const strengths = new Float32Array(records.buffer);
  edges.forEach(([source, destination, strength], edge) => {
    records[edge * 3] = source;
    records[edge * 3 + 1] = destination;
    strengths[edge * 3 + 2] = strength;
  });
  return records;
}

/** What the viewer says a pane draws (`viewer.getFigureConnectivityEdges`). */
function shown(edges, overrides = {}) {
  return {
    records: recordsOf(edges),
    shownCount: edges.length,
    visibleCount: edges.length + 1,
    edgeCount: edges.length + 5,
    lineWidth: 1.5,
    color: [77, 77, 77],
    alpha: 0.6,
    ...overrides,
  };
}

function planarRenderState() {
  return {
    antialias: true,
    backdrop: {
      centerY: 0, extentX: 1, extentY: 1, extentZ: 1, flat: true, floorY: -1.12, glowCenterX: 0,
      look: null, pixelRatio: 1, planarity: 1, stageX: 0, stageZ: 0,
    },
    bgColor: Float32Array.from([1, 1, 1]),
    cameraDistance: 3,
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
    modelMatrix: Float32Array.from(IDENTITY),
    mvpMatrix: Float32Array.from(IDENTITY),
    near: 0.01,
    pointSize: 4,
    projectionMatrix: Float32Array.from(IDENTITY),
    shaderQuality: 'full',
    highlightTint: 0,
    ink: null,
    sizeAttenuation: 0,
    viewMatrix: Float32Array.from(IDENTITY),
    viewportHeight: 200,
    viewportWidth: 400,
    coveredLeft: 0,
  };
}

/** A one-view SVG payload of `positions` (`dimension` values a cell) drawing `edges`. */
function payload({ positions, dimension, renderState, edges, strategy = 'full-vector', colors = null, highlightArray = null }) {
  const pointCount = positions.length / dimension;
  const highlighted = highlightArray === null ? 0 : highlightArray.reduce((sum, value) => sum + (value > 0 ? 1 : 0), 0);
  const components = ['UMAP 1', 'UMAP 2', 'UMAP 3'].slice(0, dimension);
  const view = {
    cameraState: {
      navigationMode: dimension === 3 ? 'orbit' : 'planar',
      orbit: { radius: 3, targetRadius: 3, theta: 0, phi: Math.PI / 2, target: [0, 0, 0] },
      freefly: { position: [0, 0, 3], yaw: 0, pitch: 0 },
    },
    data: {
      centroidColors: null,
      centroidFlags: { labels: false, points: false },
      centroidLabelTexts: [], centroidLabelCells: [],
      centroidPositions: null,
      colors: colors ?? new Uint8Array(pointCount * 4).fill(200),
      edges,
      paga: null,
      pointCount,
      positions,
      transparency: new Uint8Array(pointCount).fill(1),
      smoke: null,
      tissueImages: null,
      vectorField: null,
    },
    id: 'live',
    label: 'Live',
    name: null,
    renderState,
    scientificState: {
      embedding: { name: 'UMAP', components },
      datasetGeneration: 1, dimensionLevel: dimension, drawOrder: null, fieldKey: null, fieldKind: null, filters: [],
      geometryGeneration: 1, legendModel: null,
      normTransform: { center: [0, 0, 0], scale: 1 }, micrometerLength: null, readScale: 1,
    },
  };
  return {
    dpi: null,
    format: 'svg',
    height: renderState.viewportHeight,
    gridColumns: 1,
    meta: {
      datasetName: 'Graph', exportedAt: '2026-12-21T00:00:00.000Z',
      views: [{
        fieldKey: null, fieldKind: null, filters: [], id: 'live', label: 'Live', name: null, vectorField: null, paga: null,
        edges: edges === null ? null : { drawn: edges.shownCount, visible: edges.visibleCount, total: edges.edgeCount },
        smoke: false,
        tissueImage: null,
      }],
    },
    options: {
      axisLabelFontSizePx: 12, background: 'viewer', backgroundColor: '#ffffff', centroidLabelFontSizePx: 12, crop: null,
      depthSort3d: false, emphasizeSelection: false, fontFamily: 'Arial, sans-serif', fontSizePx: 12,
      height: renderState.viewportHeight, includeAxes: false, includeLegend: false, legendFontSizePx: 12,
      legendPosition: 'right', optimizedTargetCount: strategy === 'optimized-vector' ? 1000 : null, referenceGrid: null, selectionMutedOpacity: 0.15,
      showOrientation: false, sizeOf: 'plot', strategy, tickFontSizePx: 12, title: '', titleFontSizePx: 15,
      width: renderState.viewportWidth, xLabel: '', yLabel: '',
    },
    selection: { highlightArray, pageName: highlightArray === null ? null : 'Page 1', totalCount: highlighted },
    title: '',
    views: [view],
    width: renderState.viewportWidth,
  };
}

/** The `<line>`s of the figure's edge group, as numbers. */
function edgeLines(svg) {
  const group = svg.match(/<g class="cellucid-edges"[^>]*>([\s\S]*?)<\/g>/);
  if (group === null) return null;
  const width = Number(svg.match(/<g class="cellucid-edges"[^>]*stroke-width="([^"]+)"/)[1]);
  const lines = [...group[1].matchAll(/<line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)" (?:stroke-opacity="([^"]+)"|stroke="url\(#([^)]+)\)")\/>/g)]
    .map(([, x1, y1, x2, y2, opacity, gradient]) => ({
      x1: Number(x1), y1: Number(y1), x2: Number(x2), y2: Number(y2),
      opacity: opacity === undefined ? null : Number(opacity), gradient: gradient ?? null,
    }));
  return { width, lines };
}

/** Each edge `planConnectivityFigure` draws, in order. */
function segmentsOf(pane) {
  const segments = [];
  planConnectivityFigure(pane).forEachEdge((x1, y1, x2, y2, a1, a2) => segments.push({ x1, y1, x2, y2, a1, a2 }));
  return segments;
}

test('the figure gathers each edge drawn as the screen\'s GPU gather writes it, bit for bit', () => {
  // Cell 2 is not placed by its embedding (NaN, the readers' mark).
  const positions = Float32Array.from([0.1, 0.2, -0.3, 0.4, NaN, NaN, 0.7, -0.8]);
  const strength = Math.fround(1 / 3);
  const records = recordsOf([[0, 1, 1], [3, 0, strength], [1, 2, 0.5]]);
  const vertices = gatherConnectivityVertices(records, positions, 2);
  const unplaced = Math.fround(UNPLACED_GPU_POSITION);
  const edges = [
    [positions[0], positions[1], 0, positions[2], positions[3], 0, 1],
    [positions[6], positions[7], 0, positions[0], positions[1], 0, strength],
    // An unplaced cell is the stand-in its position texture holds, in the axes it has; missing axes are 0.
    [positions[2], positions[3], 0, unplaced, unplaced, 0, 0.5],
  ];
  // Each of an edge's four corners reads the whole of it.
  assert.deepEqual(Array.from(vertices), edges.flatMap(edge => [edge, edge, edge, edge].flat()));
  // The strength's bits, not a value recomputed from them.
  assert.equal(new Uint32Array(vertices.buffer)[4 * 7 + 6], records[5]);
  // A record naming a cell the positions do not hold is refused, not drawn somewhere.
  const unknown = recordsOf([[0, 1, 1], [0, 9, 1]]);
  assert.throws(() => gatherConnectivityVertices(unknown, positions, 2), { code: 'figure-edges-cell' });
  const drawnTo = { edges: figureEdgesOf(shown([[0, 9, 1]])), positions, dimension: 2, renderState: planarRenderState(), plotRect: { x: 0, y: 0, width: 400, height: 200 } };
  assert.throws(() => planConnectivityFigure(drawnTo).forEachEdge(() => {}), { code: 'figure-edges-cell' });
  assert.throws(() => gatherConnectivityVertices(records.subarray(1), positions, 2), { code: 'figure-edges-records' });
  assert.throws(() => gatherConnectivityVertices(records, positions, 3), { code: 'figure-edges-positions' });
});

test('a figure carries, checks and records the edges its view draws', () => {
  const positions = Float32Array.from([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5]);
  // The layer's buffer is as long as its capacity: the figure owns a copy of the records drawn.
  const layer = recordsOf([[0, 1, 1], [1, 2, 0.5], [2, 0, 1]]);
  const edges = figureEdgesOf(shown([[0, 1, 1], [1, 2, 0.5]], { records: layer }));
  assert.deepEqual(edges.records, layer.subarray(0, 6));
  assert.notEqual(edges.records.buffer, layer.buffer);
  const drawn = payload({ positions, dimension: 2, renderState: planarRenderState(), edges });
  assert.doesNotThrow(() => assertFigureExportPayload(drawn));
  assert.doesNotThrow(() => assertFigureExportPayload(payload({ positions, dimension: 2, renderState: planarRenderState(), edges: null })));
  // The records are exact: one selection record an edge drawn, a line of positive width, color bytes.
  for (const [broken, code] of [
    [{ ...edges, records: edges.records.subarray(3) }, 'figure-edges-records'],
    [{ ...edges, lineWidth: 0 }, 'figure-edges-line'],
    [{ ...edges, color: [77, 77, 256] }, 'figure-edges-color'],
    [{ ...edges, visibleCount: 1 }, 'figure-edges-visible-count'],
    [{ ...edges, shownCount: 0 }, 'figure-edges-count'],
    [{ ...edges, extra: true }, 'figure-edges-record'],
    [[edges], 'figure-edges-record'],
  ]) {
    assert.throws(() => assertFigureExportPayload(payload({ positions, dimension: 2, renderState: planarRenderState(), edges: broken })), { code });
  }
  // The provenance names them exactly: a figure that draws edges and says it draws none, or says another count, is refused.
  const unsaid = payload({ positions, dimension: 2, renderState: planarRenderState(), edges });
  unsaid.meta.views[0].edges = null;
  assert.throws(() => assertFigureExportPayload(unsaid), { code: 'provenance-edges' });
  const miscounted = payload({ positions, dimension: 2, renderState: planarRenderState(), edges });
  miscounted.meta.views[0].edges = { drawn: 2, visible: 2, total: 7 };
  assert.throws(() => assertFigureExportPayload(miscounted), { code: 'provenance-edges' });
  // Both the description and the JSON a reader finds in the file say what is drawn.
  assert.match(buildProvenanceDescription(drawn.meta), /Connectivity edges: 2 of 3 visible edges/);
  assert.deepEqual(JSON.parse(buildProvenanceJson(drawn.meta, drawn, 'svg')).views[0].edges, { drawn: 2, visible: 3, total: 7 });
  const all = payload({ positions, dimension: 2, renderState: planarRenderState(), edges: { ...edges, visibleCount: 2 } });
  all.meta.views[0].edges.visible = 2;
  assert.match(buildProvenanceDescription(all.meta), /Connectivity edges: all 2 visible edges/);
  const counting = payload({ positions, dimension: 2, renderState: planarRenderState(), edges: { ...edges, visibleCount: null } });
  counting.meta.views[0].edges.visible = null;
  assert.match(buildProvenanceDescription(counting.meta), /Connectivity edges: 2 edges of the graph's 7/);
  const none = payload({ positions, dimension: 2, renderState: planarRenderState(), edges: null });
  assert.doesNotMatch(buildProvenanceDescription(none.meta), /Connectivity/);
  assert.equal('edges' in JSON.parse(buildProvenanceJson(none.meta, none, 'svg')).views[0], false);
});

test('a vector SVG draws each edge of a 2-D view where the screen does, as wide and as opaque, over the cells', async () => {
  // Cells at the corners of the view's middle; cell 3 is not placed.
  const positions = Float32Array.from([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, NaN, NaN]);
  const edges = figureEdgesOf(shown([[0, 1, 1], [1, 2, 0.5], [2, 3, 1]], { lineWidth: 3 }));
  for (const strategy of ['full-vector', 'optimized-vector']) {
    const svg = await (await renderFigureToSvgBlob({ payload: payload({ positions, dimension: 2, renderState: planarRenderState(), edges, strategy }) })).text();
    assert.deepEqual(xmlFaults(svg), [], strategy);
    const drawn = edgeLines(svg);
    assert.notEqual(drawn, null, `${strategy}: the edges are drawn`);
    // The pane fills the plot (`createPlotPlacement`): `scale` plot units a pixel of the pane.
    const [plotX, plotY, plotWidth] = svg.match(/<clipPath id="clip_single"><rect x="([^"]+)" y="([^"]+)" width="([^"]+)"/).slice(1).map(Number);
    const scale = plotWidth / 400;
    const written = value => Math.round(value * 1000) / 1000;
    const at = (x, y) => [written(plotX + (x * 0.5 + 0.5) * 400 * scale), written(plotY + (-y * 0.5 + 0.5) * 200 * scale)];
    assert.equal(drawn.width, written(3 * scale), `${strategy}: as wide as the screen's quad`);
    // The edge to the unplaced cell is not drawn; the others, in the order drawn, at alpha × strength.
    assert.deepEqual(drawn.lines, [
      { x1: at(-0.5, -0.5)[0], y1: at(-0.5, -0.5)[1], x2: at(0.5, -0.5)[0], y2: at(0.5, -0.5)[1], opacity: 0.6, gradient: null },
      { x1: at(0.5, -0.5)[0], y1: at(0.5, -0.5)[1], x2: at(0.5, 0.5)[0], y2: at(0.5, 0.5)[1], opacity: 0.3, gradient: null },
    ], strategy);
    // Over the cells, under nothing of theirs: the group follows the circles.
    assert.ok(svg.lastIndexOf('<circle') < svg.indexOf('<g class="cellucid-edges"'), `${strategy}: drawn over the cells`);
    assert.match(svg, /<g class="cellucid-edges" fill="none" stroke="rgb\(77,77,77\)"/);
  }
  // The line's width counts CSS pixels: a pane on a 2× screen (its 400 drawn
  // pixels 200 CSS pixels wide) draws it over twice as many of its pixels,
  // and a line thinner than a pixel of the pane one pixel wide, as the
  // screen's quad is.
  const widthOn = async (pixelRatio, lineWidth) => {
    const renderState = { ...planarRenderState(), pixelRatio };
    renderState.backdrop = { ...renderState.backdrop, pixelRatio };
    const lined = figureEdgesOf(shown([[0, 1, 1]], { lineWidth }));
    const svg = await (await renderFigureToSvgBlob({ payload: payload({ positions, dimension: 2, renderState, edges: lined }) })).text();
    const plotWidth = Number(svg.match(/<clipPath id="clip_single"><rect x="[^"]+" y="[^"]+" width="([^"]+)"/)[1]);
    return [edgeLines(svg).width, plotWidth / 400];
  };
  for (const [pixelRatio, lineWidth, drawnPixels] of [[1, 3, 3], [2, 3, 6], [2, 1.5, 3], [1, 0.25, 1], [2, 0.25, 1]]) {
    const [width, scale] = await widthOn(pixelRatio, lineWidth);
    assert.equal(width, Math.round(drawnPixels * scale * 1000) / 1000, JSON.stringify({ pixelRatio, lineWidth }));
  }
  // No edges, no group.
  const plain = await (await renderFigureToSvgBlob({ payload: payload({ positions, dimension: 2, renderState: planarRenderState(), edges: null }) })).text();
  assert.equal(edgeLines(plain), null);
});

test('in a fogged 3-D view an edge fades between its ends as the screen fades it', async () => {
  const renderState = obliqueRenderState();
  // One edge from near the camera to far behind the origin, one across at one depth.
  const positions = Float32Array.from([0.8, 0.8, 0.8, -0.8, -0.8, -0.8, 0.5, -0.5, 0, -0.5, 0.5, 0]);
  const edges = figureEdgesOf(shown([[0, 1, 1], [2, 3, 1]]));
  const svg = await (await renderFigureToSvgBlob({ payload: payload({ positions, dimension: 3, renderState, edges }) })).text();
  assert.deepEqual(xmlFaults(svg), []);
  const { lines } = edgeLines(svg);
  assert.equal(lines.length, 2);
  // The screen's opacity at each end: alpha × strength × fog of that end's distance from the eye.
  const eye = renderState.cameraPosition;
  const scale = fogScale(renderState.fogDensity, renderState.fogNear, renderState.fogFar);
  const opacityAt = point => {
    const distance = Math.hypot(point[0] - eye[0], point[1] - eye[1], point[2] - eye[2]);
    return 0.6 * fogOpacityAt(2 ** (-scale * Math.max(distance - renderState.fogNear, 0)));
  };
  const [fading, level] = segmentsOf({ edges, positions, dimension: 3, renderState, plotRect: { x: 0, y: 0, width: 320, height: 240 } });
  assert.ok(Math.abs(fading.a1 - opacityAt([0.8, 0.8, 0.8])) < 1e-6);
  assert.ok(Math.abs(fading.a2 - opacityAt([-0.8, -0.8, -0.8])) < 1e-6);
  assert.ok(fading.a1 > fading.a2 + 0.05, 'the far end is fainter');
  // The fading edge strokes a two-stop gradient between its ends' opacities; the level one is plain.
  assert.equal(lines[0].opacity, null);
  const gradient = svg.match(new RegExp(`<linearGradient id="${lines[0].gradient}" gradientUnits="userSpaceOnUse"[^>]*>(.*?)</linearGradient>`));
  assert.notEqual(gradient, null);
  const stops = [...gradient[1].matchAll(/stop-opacity="([^"]+)"/g)].map(([, value]) => Number(value));
  assert.deepEqual(stops, [fading.a1, fading.a2].map(value => Math.round(value * 10000) / 10000));
  assert.equal(lines[1].gradient, null);
  assert.equal(lines[1].opacity, Math.round(level.a1 * 10000) / 10000);
});

test('a vector file\'s size is said before it is made: never less than it is, and not far more', async () => {
  const count = 6000;
  let seed = 11;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  // Pairs of cells that lie near each other, as a graph's neighbors do.
  const positionsIn = dimension => {
    const positions = new Float32Array(count * dimension);
    for (let cell = 0; cell < count; cell += 1) {
      for (let axis = 0; axis < dimension; axis += 1) {
        positions[cell * dimension + axis] = cell % 2 === 0 ? random() * 1.2 - 0.6 : positions[(cell - 1) * dimension + axis] + random() * 0.1 - 0.05;
      }
    }
    return positions;
  };
  const colors = Uint8Array.from({ length: count * 4 }, (_, at) => (at % 4 === 3 ? 255 : Math.floor(random() * 256)));
  const pairs = figureEdgesOf(shown(Array.from({ length: count / 2 }, (_, pair) => [pair * 2, pair * 2 + 1, 1 - (pair % 5) / 10])));
  const fonts = new URL('../assets/external/liberation-fonts-2.1.5/LiberationSans-Regular.ttf', import.meta.url);
  for (const [name, dimension, edges, strategy, highlighted] of [
    ['cells', 2, null, 'full-vector', 0], ['cells of a 3-D view', 3, null, 'full-vector', 0], ['highlighted cells of a 3-D view', 3, null, 'full-vector', count],
    ['edges', 2, pairs, 'full-vector', 0], ['fading edges', 3, pairs, 'full-vector', 0], ['fewer cells', 2, null, 'optimized-vector', 0],
  ]) {
    const drawn = payload({ positions: positionsIn(dimension), dimension, renderState: dimension === 3 ? obliqueRenderState() : planarRenderState(), edges, strategy, colors, highlightArray: highlighted === 0 ? null : new Uint8Array(count).fill(255) });
    const svg = await renderFigureToSvgBlob({ payload: drawn });
    const { file } = await pdfOfSvg([await svg.text()], { faceOf: async () => new Uint8Array(await readFile(fonts)), pictureOf: () => { throw new Error('no run needs a picture'); }, software: 'Cellucid' });
    const views = [{ cells: count, highlighted, edges: dimension === 2 && edges !== null ? count / 2 : 0, fadingEdges: dimension === 3 && edges !== null ? count / 2 : 0 }];
    const rest = vectorFileBytes('svg', { strategy, keep: 0 }, []);
    for (const [kind, { size }] of [['svg', svg], ['pdf', file]]) {
      const said = vectorFileBytes(kind, { strategy, keep: 1000 }, views);
      assert.ok(size <= said, `${name}, ${kind}: ${size} bytes, said ${said}`);
      assert.ok(size >= (said - rest) / 2, `${name}, ${kind}: ${size} bytes, said ${said} with ${rest} for the rest`);
    }
  }
  // One picture of the cells is as large as its content makes it.
  assert.equal(vectorFileBytes('pdf', { strategy: 'hybrid', keep: 2000 }, [{ cells: count, highlighted: 0, edges: 0, fadingEdges: 0 }]), null);
});

test('a vector figure\'s edges are written in the worker, in the Blob parts of one string\'s bytes, and stop with the export', async () => {
  const cells = 300;
  const positions = Float32Array.from({ length: cells * 3 }, (_, at) => (((at * 7919) % 2000) / 1000 - 1) * 0.6);
  // Enough edges, half of them fading, for several markup pieces of a megabyte.
  const edges = figureEdgesOf(shown(Array.from({ length: 20_000 }, (_, edge) => [edge % cells, (edge * 31 + 1) % cells, 1 - (edge % 5) / 10])));
  const renderState = obliqueRenderState();
  const drawn = payload({ positions, dimension: 3, renderState, edges });
  const worker = createInProcessFigureExportWorker();
  setFigureExportWorkerFactory(() => worker);
  try {
    const svg = await (await renderFigureToSvgBlob({ payload: drawn })).text();
    const [request, ...more] = worker.requests.filter(({ op }) => op === 'svgEdgeMarkup');
    assert.ok(request !== undefined && more.length === 0, 'the worker writes the panel\'s edges, once');
    const [x, y, width, height] = svg.match(/<clipPath id="clip_single"><rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/).slice(1).map(Number);
    // The same markup, written here as one string.
    const written = (value, decimals) => String(Math.round(value * 10 ** decimals) / 10 ** decimals);
    const pane = { edges, positions, dimension: 3, renderState, plotRect: { x, y, width, height } };
    const gradients = [];
    const lines = [];
    segmentsOf(pane).forEach(({ x1, y1, x2, y2, a1, a2 }, index) => {
      const ends = `x1="${written(x1, 3)}" y1="${written(y1, 3)}" x2="${written(x2, 3)}" y2="${written(y2, 3)}"`;
      const [from, to] = [written(a1, 4), written(a2, 4)];
      if (from === to) {
        lines.push(`<line ${ends} stroke-opacity="${from}"/>`);
        return;
      }
      gradients.push(`<linearGradient id="edges_single_${index}" gradientUnits="userSpaceOnUse" ${ends}>`
        + `<stop offset="0" stop-color="rgb(77,77,77)" stop-opacity="${from}"/><stop offset="1" stop-color="rgb(77,77,77)" stop-opacity="${to}"/></linearGradient>`);
      lines.push(`<line ${ends} stroke="url(#edges_single_${index})"/>`);
    });
    assert.ok(gradients.length > 0 && lines.join('').length > 1024 * 1024, 'the fixture spans several markup pieces');
    const markup = `<g class="cellucid-edges" fill="none" stroke="rgb(77,77,77)" stroke-width="${written(planConnectivityFigure(pane).width, 3)}" stroke-linecap="butt">`
      + `<defs>${gradients.join('')}</defs>${lines.join('')}</g>`;
    assert.ok(svg.includes(markup), 'the bytes of the whole markup at once');
    // No edge drawn, no group: every edge ends at a cell the embedding does not place.
    assert.equal((await writeSvgEdgeMarkup({ ...pane, edges: figureEdgesOf(shown([[0, 1, 1]])), positions: new Float32Array(6).fill(NaN), idPrefix: 'edges_0' }).text()), '');

    // Stopped while the worker writes them: the export ends there, and its file is never put together.
    const controller = new AbortController();
    const post = worker.postMessage;
    worker.postMessage = (message, transfer) => {
      post(message, transfer);
      if (message.op === 'svgEdgeMarkup') controller.abort(new DOMException('The export was canceled.', 'AbortError'));
    };
    await assert.rejects(renderFigureToSvgBlob({ payload: drawn, signal: controller.signal }), { name: 'AbortError' });
    assert.equal(controller.signal.aborted, true, 'the export asked the worker for its edges');
  } finally {
    setFigureExportWorkerFactory(() => createInProcessFigureExportWorker());
  }
});

test('the point pass draws the edges as wide as the pane does at its scale, and one thinner than a pixel as much fainter', () => {
  const identity = Float32Array.from(IDENTITY);
  const edges = rasterEdgesOf(figureEdgesOf(shown([[0, 1, 1], [1, 2, 0.5]], { lineWidth: 1.5 })));
  const drawnAt = (outputPx, pixelRatio) => {
    const from = rasterContexts.at(-1)?.calls.length ?? 0;
    rasterizePointsWebgl({
      positions: Float32Array.from([-0.5, 0, 0, 0.5, 0, 0, 0, 0.5, 0]),
      dimension: 3,
      colors: new Uint8Array(12).fill(200),
      renderState: { ...planarRenderState(), mvpMatrix: identity, viewportWidth: 200, viewportHeight: 200, pixelRatio },
      outputWidthPx: outputPx,
      outputHeightPx: outputPx,
      viewRect01: { x: 0, y: 0, width: 1, height: 1 },
      pointSizePx: 4,
      edges,
    })[0].raster.close();
    const [pass, ...more] = drawUniforms(rasterContexts.at(-1), from).filter(draw => draw.values.has('u_lineAlpha'));
    assert.ok(pass !== undefined && more.length === 0, 'the edges are one draw');
    return [pass.values.get('u_lineWidth')[0], pass.values.get('u_lineAlpha')[0]];
  };
  // The pane's size and above: its line, its opacity.
  assert.deepEqual(drawnAt(200, 1), [1.5, 0.6]);
  assert.deepEqual(drawnAt(400, 2), [6, 0.6]);
  // Half its size: 0.75 px, which the shader draws one pixel wide.
  const [width, alpha] = drawnAt(100, 1);
  assert.equal(width, 0.75);
  assert.ok(Math.abs(alpha - 0.6 * 0.75) < 1e-12, `the line's weight is kept: ${alpha}`);
});

test('the preview sketches the edges one path an opacity, no line thinner than asked', () => {
  const positions = Float32Array.from([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, NaN, NaN]);
  const edges = figureEdgesOf(shown([[0, 1, 1], [1, 2, 0.5], [2, 3, 1], [2, 0, 1], [0, 2, 0]]));
  const strokes = [];
  let path = 0;
  const ctx = {
    save() {}, restore() {}, moveTo() {}, beginPath() { path = 0; }, lineTo() { path += 1; },
    stroke() { strokes.push([ctx.strokeStyle, ctx.lineWidth, path]); },
  };
  const pane = { edges, positions, dimension: 2, renderState: planarRenderState(), plotRect: { x: 0, y: 0, width: 200, height: 100 } };
  sketchConnectivityFigure(ctx, pane, { leastWidth: 1 });
  // 1.5 px of the pane is 0.75 here; the edge to the unplaced cell and the one of no strength are not drawn.
  assert.deepEqual(strokes, [[`rgba(77,77,77,${77 / 255})`, 1, 1], [`rgba(77,77,77,${153 / 255})`, 1, 2]]);
  strokes.length = 0;
  sketchConnectivityFigure(ctx, pane, { leastWidth: 0.5 });
  assert.deepEqual(strokes.map(([, width]) => width), [0.75, 0.75]);
});
