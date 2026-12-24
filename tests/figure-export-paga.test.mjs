/**
 * A figure of a view that draws the PAGA graph draws the plan the screen
 * draws (`components/paga-figure.js`): its nodes at the plan's centroids
 * through the figure's camera, sized in the pane's CSS pixels as on screen,
 * its edges from rim to rim at the screen's opacity byte, a transition's
 * head ending at its target's rim, a hidden group a ring, the nodes back to
 * front, all in the ink of the figure's own paper; SVG, PNG and the preview
 * draw one plan, with a key in the legend or the plot's corner; the payload
 * holds only a plan the overlay draws; and the figure's record of its panels
 * says what it drew. A figure that draws no graph writes nothing of one.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  PAGA_DEFAULT_STYLE,
  PAGA_INK,
  planPagaGraph,
} from '../assets/js/rendering/overlays/paga/paga-plan.js';
import {
  drawCanvasPaga,
  pagaLegendKey,
  pagaProvenance,
  planPagaFigure,
  renderSvgPaga,
} from '../assets/js/app/ui/modules/figure-export/components/paga-figure.js';
import { renderFigureToSvgBlob } from '../assets/js/app/ui/modules/figure-export/renderers/svg-renderer.js';
import { assertFigureExportPayload } from '../assets/js/app/ui/modules/figure-export/figure-export-contract.js';
import { buildProvenanceDescription, buildProvenanceJson } from '../assets/js/app/ui/modules/figure-export/utils/figure-provenance.js';
import { computeFigureLayout, computeGridFigureLayout } from '../assets/js/app/ui/modules/figure-export/utils/layout.js';
import { estimateTextWidth } from '../assets/js/utils/text-measure.js';
import { pagaDrawnText } from '../assets/js/app/exports/figure/overlay-fidelity.js';
import './helpers/figure-export-worker-in-process.mjs';
import { xmlFaults } from './helpers/xml-well-formed.mjs';

const IDENTITY = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const PLOT = Object.freeze({ x: 0, y: 0, width: 400, height: 300 });
const INK = { surface: '#ffffff', surfaceInk: '#111111', frame: '#e5e7eb', halo: '#ffffff', text: '#111111' };

/** A pane of 400 × 300 device pixels at two a CSS pixel, its camera `mvp` (identity: render x, y are NDC). */
function renderState({ mvp = IDENTITY, pixelRatio = 2 } = {}) {
  return {
    antialias: true,
    backdrop: {
      centerY: 0, extentX: 1, extentY: 1, extentZ: 1, flat: true, floorY: -1.12, glowCenterX: 0,
      look: null, pixelRatio: 1, planarity: 1, stageX: 0, stageZ: 0,
    },
    bgColor: Float32Array.from([1, 1, 1]),
    cameraDistance: 3,
    pointSizeMax: 160,
    pixelRatio,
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
    mvpMatrix: new Float32Array(mvp),
    near: 0.01,
    pointSize: 4,
    projectionMatrix: new Float32Array(IDENTITY),
    shaderQuality: 'full',
    highlightTint: 0,
    ink: null,
    sizeAttenuation: 0,
    viewMatrix: new Float32Array(IDENTITY),
    viewportHeight: 300,
    viewportWidth: 400,
    coveredLeft: 0,
  };
}

/** Three groups: Ductal and Ngn3 (equal sizes) joined at weight 1, Beta hidden, a weak edge under the threshold. */
const CATEGORIES = Object.freeze(['Ductal', 'Ngn3 <high>', 'Beta']);
function graph({ edges = 'connectivities', dimension = 2, positions = [[-0.5, 0], [0.5, 0], [0, 0.5]], visibleCounts = [10, 10, 0], style = {} } = {}) {
  const pairs = { a: Uint32Array.from([0, 1, 0]), b: Uint32Array.from([1, 2, 2]), w: Float32Array.from([1, 0.5, 0.005]) };
  const plan = planPagaGraph({
    record: { n: 3, connectivities: pairs, tree: null, transitions: { from: pairs.a, to: pairs.b, w: pairs.w } },
    categories: [...CATEGORIES],
    centroids: CATEGORIES.map((category, index) => ({ category, position: positions[index].slice(0, dimension), n_points: 10 })),
    sizes: null,
    colors: [[220, 40, 40], [40, 170, 60], [60, 80, 220]],
    visibleCounts,
    style: { ...PAGA_DEFAULT_STYLE, edges, opacity: 1, ...style },
    layoutKey: 'X_umap',
    dimension,
  });
  return Object.freeze({ plan, name: 'paga', groups: 'clusters', categories: CATEGORIES });
}

function figureOf(options = {}, paper = { background: 'white', backgroundColor: '#ffffff' }, state = renderState(), leastLine = undefined) {
  return planPagaFigure({ graph: graph(options), renderState: state, plotRect: PLOT, crop: null, leastLine, ...paper });
}

test('nodes sit at their centroids through the camera, sized in the pane\'s CSS pixels; edges run rim to rim at the screen\'s opacity byte', () => {
  const figure = figureOf();
  const { plan } = graph();
  // Identity camera: render (-0.5, 0) is viewport (100, 150); the plot is the viewport, one unit a device pixel.
  const [ductal, ngn3, beta] = figure.nodes;
  assert.deepEqual([ductal.x, ductal.y, ngn3.x, ngn3.y], [100, 150, 300, 150]);
  assert.equal(beta.y, 75);
  // Two device pixels a CSS pixel: a node of the plan's 18 px radius is 36 plot units, its outline 2.5.
  assert.equal(ductal.radius, plan.nodes[0].radiusPx * 2);
  assert.equal(ductal.stroke, 1.25 * 2);
  assert.equal(ductal.fill, 'rgb(220,40,40)');
  assert.equal(ductal.strokeColor, `rgb(${PAGA_INK.light.join(',')})`, 'the outline is the paper\'s ink');
  // The edge of weight 1: from Ductal's rim to Ngn3's, 6 CSS px wide, opaque.
  const [edge] = figure.edges.filter(each => each.from === 'Ductal' && each.to === 'Ngn3 <high>');
  assert.deepEqual([edge.x0, edge.y0, edge.x1, edge.y1], [100 + ductal.radius, 150, 300 - ngn3.radius, 150]);
  assert.equal(edge.width, plan.edges[0].widthPx * 2);
  assert.equal(edge.opacity, 1);
  // The edge under the threshold is not in the plan, so not in the figure; the one to the hidden group is at half
  // opacity, as its byte on screen.
  assert.equal(figure.edges.length, 2);
  const toHidden = figure.edges.find(each => each.to === 'Beta');
  assert.equal(toHidden.opacity, Math.round(plan.edges[1].alpha * 255) / 255);
  assert.notEqual(toHidden.opacity, plan.edges[1].alpha, 'the byte, not the float');
  // The hidden group: a ring of its color between ink lines, nothing inside.
  assert.equal(beta.hollow, true);
  assert.equal(beta.fill, null);
  assert.equal(beta.strokeColor, 'rgb(60,80,220)');
  assert.equal(beta.haloColor, `rgb(${PAGA_INK.light.join(',')})`);
  // A line is never thinner than one pixel of the pane, as the screen draws it.
  const thin = figureOf({ style: { edgeWidth: 0.25 } });
  assert.ok(thin.edges.every(each => each.width >= 1));
  // A figure sixteen times smaller than its pane draws each size as the exact product, its lines fractions of a
  // pixel; the preview's least line holds every line to it (a node's radius, larger, is its own), the rim holding
  // the outline.
  const small = { ...renderState(), viewportWidth: 6400, viewportHeight: 4800 };
  const linesOf = drawn => [...drawn.edges.map(each => each.width), ...drawn.nodes.flatMap(node => (node.hollow ? [node.stroke, node.halo] : [node.stroke]))];
  const exact = figureOf({}, undefined, small);
  assert.deepEqual(exact.nodes.map(node => node.stroke), plan.nodes.map(node => (node.hollow ? 2.5 : 1.25) / 8));
  assert.ok(linesOf(exact).every(width => width < 1));
  const onePixel = figureOf({}, undefined, small, 1);
  assert.deepEqual(new Set(linesOf(onePixel)), new Set([1]));
  assert.deepEqual(onePixel.nodes.map(node => node.radius), plan.nodes.map(node => node.radiusPx / 8));
  const threePixels = figureOf({}, undefined, small, 3);
  assert.deepEqual(new Set(linesOf(threePixels)), new Set([3]));
  assert.ok(threePixels.nodes.every(node => node.radius === 3));
});

test('the ink is the figure\'s paper\'s: dark on white and on a transparent figure, light on black', () => {
  const dark = `rgb(${PAGA_INK.light.join(',')})`;
  const light = `rgb(${PAGA_INK.dark.join(',')})`;
  assert.equal(figureOf({}, { background: 'white', backgroundColor: '#ffffff' }).ink, dark);
  assert.equal(figureOf({}, { background: 'transparent', backgroundColor: '#000000' }).ink, dark);
  assert.equal(figureOf({}, { background: 'viewer', backgroundColor: '#000000' }).ink, light);
  assert.equal(figureOf({}, { background: 'custom', backgroundColor: '#101820' }).nodes[0].strokeColor, light);
});

test('a transition\'s head ends at its target\'s rim; an edge between overlapping nodes, or to a node behind the camera, is not drawn', () => {
  const figure = figureOf({ edges: 'transitions' });
  const arrow = figure.edges.find(each => each.from === 'Ductal');
  const target = figure.nodes[1];
  assert.equal(arrow.arrow, true);
  assert.deepEqual(arrow.head.slice(0, 2), [target.x - target.radius, 150], 'the tip at the rim');
  const { plan } = graph({ edges: 'transitions' });
  assert.equal(arrow.x1, target.x - target.radius - plan.edges[0].headLengthPx * 2, 'the line ends where the head begins');
  // The two nodes overlap on the plot: no edge between them.
  assert.equal(figureOf({ positions: [[-0.05, 0], [0.05, 0], [0, 0.5]] }).edges.filter(each => each.to === 'Ngn3 <high>').length, 0);
  // A camera that puts Ngn3 behind it (w < 0 for x > 0.25): its node and its edges go.
  const behind = Float32Array.from(IDENTITY);
  behind[3] = -4;
  const cut = figureOf({}, undefined, renderState({ mvp: behind }));
  assert.deepEqual(cut.nodes.map(node => node.group).sort(), ['Beta', 'Ductal']);
  assert.ok(cut.edges.every(each => each.from !== 'Ngn3 <high>' && each.to !== 'Ngn3 <high>'));
});

test('in 3-D the nodes are drawn back to front under the figure\'s camera, as the screen orders them', () => {
  // The identity camera: a node's depth is its z, the farthest drawn first.
  const near = [0, 0, -0.5];
  const far = [0, 0, 0.5];
  const middle = [0.5, 0.5, 0];
  for (const [positions, order] of [
    [[near, far, middle], ['Ngn3 <high>', 'Beta', 'Ductal']],
    [[far, near, middle], ['Ductal', 'Beta', 'Ngn3 <high>']],
  ]) {
    const figure = planPagaFigure({
      graph: graph({ dimension: 3, positions, visibleCounts: null }),
      renderState: renderState(), plotRect: PLOT, crop: null, background: 'white', backgroundColor: '#ffffff',
    });
    assert.deepEqual(figure.nodes.map(node => node.group), order);
  }
});

test('SVG names every node and edge it draws by its groups, the plan\'s sets exactly; canvas draws the same shapes', () => {
  const figure = figureOf({ edges: 'transitions' });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg">${renderSvgPaga(figure, { plotRect: PLOT, ink: INK, fontFamily: 'Arial', fontSizePx: 12, inPlotKey: true })}</svg>`;
  assert.deepEqual(xmlFaults(svg), []);
  const unescape = text => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const groups = [...svg.matchAll(/data-group="([^"]*)"/g)].map(match => unescape(match[1]));
  const edges = [...svg.matchAll(/data-edge="([^"]*)"/g)].map(match => unescape(match[1]));
  const { plan } = graph({ edges: 'transitions' });
  assert.deepEqual(groups.sort(), plan.nodes.map(node => CATEGORIES[node.group]).sort());
  assert.deepEqual(edges.sort(), plan.edges.map(edge => `${CATEGORIES[plan.nodes[edge.a].group]} → ${CATEGORIES[plan.nodes[edge.b].group]}`).sort());
  // The hidden node is a ring: no fill.
  assert.match(svg, /<g data-group="Beta"><circle [^>]*fill="none"[^>]*\/><circle [^>]*fill="none" stroke="rgb\(60,80,220\)"/);
  assert.match(svg, /<g class="cellucid-paga-key"[^>]*>.*PAGA graph: paga of clusters, transitions ≥ 0\.01<\/text>/);
  // Canvas: one head an arrow, one arc a filled node, two a hollow one, two in the key.
  const calls = [];
  const ctx = new Proxy({ measureText: text => ({ width: text.length * 6 }) }, {
    get: (target, key) => target[key] ?? ((...args) => calls.push([key, args])),
    set: () => true,
  });
  drawCanvasPaga(ctx, figure, { plotRect: PLOT, ink: INK, fontFamily: 'Arial', fontSizePx: 12, inPlotKey: true });
  assert.equal(calls.filter(([key]) => key === 'closePath').length, figure.edges.length);
  assert.equal(calls.filter(([key]) => key === 'arc').length, figure.nodes.length + 1 + 2);
  assert.deepEqual(calls.filter(([key]) => key === 'clip').length, 1, 'cut to the plot');
});

/** A one-view SVG payload of the plan's 2-D view, the graph `paga` drawn or null. */
function payload({ paga, includeLegend = false }) {
  const positions = Float32Array.from([-0.5, 0, 0.5, 0, 0, 0.5]);
  const pointCount = 3;
  return {
    dpi: null,
    format: 'svg',
    height: 300,
    gridColumns: 1,
    meta: {
      datasetName: 'Pancreas', exportedAt: '2026-11-24T00:00:00.000Z',
      views: [{ fieldKey: null, fieldKind: null, filters: [], id: 'live', label: 'Live', name: null, vectorField: null, paga: paga === null ? null : pagaProvenance(paga), edges: null, smoke: false, tissueImage: null }],
    },
    options: {
      axisLabelFontSizePx: 12, background: 'white', backgroundColor: '#ffffff', centroidLabelFontSizePx: 12, crop: null,
      depthSort3d: false, emphasizeSelection: false, fontFamily: 'Arial, sans-serif', fontSizePx: 12, height: 300,
      includeAxes: false, includeLegend, legendFontSizePx: 12, legendPosition: 'right', optimizedTargetCount: null,
      referenceGrid: null, selectionMutedOpacity: 0.15, showOrientation: false, sizeOf: 'plot', strategy: 'full-vector', tickFontSizePx: 12,
      title: '', titleFontSizePx: 15, width: 400, xLabel: 'X', yLabel: 'Y',
    },
    selection: { highlightArray: null, pageName: null, totalCount: 0 },
    title: '',
    views: [{
      cameraState: { navigationMode: 'planar', orbit: { radius: 3, targetRadius: 3, theta: 0, phi: Math.PI / 2, target: [0, 0, 0] }, freefly: { position: [0, 0, 3], yaw: 0, pitch: 0 } },
      data: {
        centroidColors: null, centroidFlags: { labels: false, points: false }, centroidLabelTexts: [], centroidLabelCells: [], centroidPositions: null,
        colors: new Uint8Array(pointCount * 4).fill(200), pointCount, positions, transparency: new Uint8Array(pointCount).fill(1),
        vectorField: null, paga, edges: null, smoke: null, tissueImages: null,
      },
      id: 'live',
      label: 'Live',
      name: null,
      renderState: renderState(),
      scientificState: {
        embedding: { name: 'UMAP', components: ['UMAP 1', 'UMAP 2'] },
        datasetGeneration: 1, dimensionLevel: 2, drawOrder: null, fieldKey: null, fieldKind: null, filters: [],
        geometryGeneration: 1, legendModel: null,
        normTransform: { center: [0, 0, 0], scale: 1 }, micrometerLength: null, readScale: 1,
      },
    }],
    width: 400,
  };
}

test('the payload holds only a plan the overlay draws, of the view\'s dimension, and its record says what the panel draws', () => {
  assert.doesNotThrow(() => assertFigureExportPayload(payload({ paga: graph() })));
  assert.doesNotThrow(() => assertFigureExportPayload(payload({ paga: null })));
  const copied = payload({ paga: { ...graph(), plan: { ...graph().plan } } });
  assert.throws(() => assertFigureExportPayload(copied), { code: 'figure-groups-plan' });
  const flat = payload({ paga: graph({ dimension: 3, positions: [[0, 0, 0], [0.5, 0, 0], [0, 0.5, 0]] }) });
  assert.throws(() => assertFigureExportPayload(flat), { code: 'figure-groups-dimension' });
  const unsaid = payload({ paga: graph() });
  unsaid.meta.views[0].paga = null;
  assert.throws(() => assertFigureExportPayload(unsaid), { code: 'figure-view-groups' });
  const wrong = payload({ paga: graph() });
  wrong.meta.views[0].paga = { ...wrong.meta.views[0].paga, drawnEdges: 7 };
  assert.throws(() => assertFigureExportPayload(wrong), { code: 'figure-view-groups' });
});

test('an SVG export draws the graph and says so in its provenance; one without writes nothing of a graph', async () => {
  const drawn = payload({ paga: graph() });
  const svg = await (await renderFigureToSvgBlob({ payload: drawn })).text();
  assert.deepEqual(xmlFaults(svg), []);
  assert.match(svg, /<g class="cellucid-paga">/);
  assert.match(svg, /<g class="cellucid-paga-key"/, 'no legend: the key in the plot');
  assert.equal(pagaDrawnText(drawn.meta.views[0].paga), 'The PAGA graph paga of clusters is drawn as on screen: 3 groups, 2 edges ≥ 0.01.');
  assert.match(buildProvenanceDescription(drawn.meta), /PAGA graph: paga of clusters \(3 groups, 2 edges ≥ 0\.01\)/);
  assert.deepEqual(JSON.parse(buildProvenanceJson(drawn.meta, drawn, 'svg')).views[0].paga, {
    name: 'paga', groups: 'clusters', edges: 'connectivities', threshold: 0.01, nodes: 3, drawnEdges: 2,
  });
  const none = payload({ paga: null });
  const bare = await (await renderFigureToSvgBlob({ payload: none })).text();
  assert.doesNotMatch(bare, /cellucid-paga|PAGA/);
  assert.equal('paga' in JSON.parse(buildProvenanceJson(none.meta, none, 'svg')).views[0], false, 'no record of a graph not drawn');
  // One edge counted in the singular.
  assert.match(pagaDrawnText({ ...pagaProvenance(graph()), drawnEdges: 1, edges: 'transitions' }), /, 1 transition ≥ 0\.01\.$/);
});

test('with the legend on, the key is a row of the legend; a grid shares one key every panel draws the same of', async () => {
  const legended = payload({ paga: graph(), includeLegend: true });
  const { single } = computeFigureLayout(legended);
  assert.equal(single.pagaKeyInLegend, true);
  assert.equal(single.legendPlan.pagaKey.label, pagaLegendKey(graph()).label);
  assert.ok(single.legendPlan.pagaKey.top + 14 <= single.legendPlan.height, 'the box holds the row');
  const svg = await (await renderFigureToSvgBlob({ payload: legended })).text();
  assert.doesNotMatch(svg, /cellucid-paga-key/, 'no key in the plot');
  assert.equal((svg.match(/PAGA graph: paga of clusters, edges ≥ 0\.01/g) ?? []).length, 1);
  assert.equal(computeFigureLayout(payload({ paga: graph() })).single.pagaKeyInLegend, false);
  // A grid: one key for panels that draw the same graph, each its own when they differ.
  const key = pagaLegendKey(graph());
  const other = pagaLegendKey(graph({ style: { threshold: 0.2 } }));
  const views = [{ scientificState: { fieldKey: null, legendModel: null } }, { scientificState: { fieldKey: null, legendModel: null } }];
  const laid = keys => computeGridFigureLayout({
    width: 900, height: 600, columns: 2, views, plotAspects: [1.4, 1.4], panelAxes: [null, null], fontSize: 12,
    legendPagaKeys: keys, measureText: estimateTextWidth,
  });
  const same = laid([key, key]);
  assert.equal(same.sharedLegendPlan.pagaKey.label, key.label);
  assert.deepEqual(same.panes.map(pane => pane.pagaKeyInLegend), [true, true]);
  const differ = laid([key, other]);
  assert.equal(differ.sharedLegendPlan, null);
  assert.deepEqual(differ.panes.map(pane => pane.legendPlan.pagaKey.label), [key.label, other.label]);
  assert.deepEqual(laid([key, null]).panes.map(pane => pane.pagaKeyInLegend), [true, false]);
});
