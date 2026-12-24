/**
 * A figure that draws highlighted cells says so in its legend.
 *
 * Screen, figure and export alike draw the active highlight page's cells over
 * the coloring in the highlight's color. A reader of an exported figure who
 * never saw the app would read the cyan highlight of the germ cells over a
 * gene's viridis as "the cells with high NANOS3" if the legend had no entry
 * for that color. So the legend of every panel that draws highlighted cells
 * carries an entry for them — the highlight's color, the page's name and its
 * cell count — in the PNG and the SVG alike, and the layout sizes the legend
 * with it. The cells a figure draws gray because they have no value are the
 * same: no category and no place of the color bar has their color, so the
 * legend has an entry for them.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  drawCanvasLegend,
  planLegend,
  renderSvgLegend,
  resolveSharedGridLegend,
} from '../assets/js/app/ui/modules/figure-export/components/legend-builder.js';
import {
  computeFigureLayout,
  computeGridFigureLayout,
  computeSingleViewLayout,
} from '../assets/js/app/ui/modules/figure-export/utils/layout.js';
import {
  HIGHLIGHT_CSS,
  emphasizedLegendModel,
  figureHighlightLegend,
  highlightLegendEntry,
} from '../assets/js/app/ui/modules/figure-export/utils/highlight-legend.js';
import { drawnLegendModel, drawsMissing } from '../assets/js/app/ui/modules/figure-export/utils/drawn-legend.js';
import { cellLayerColors } from '../assets/js/rendering/read-cell-layer.js';
import { HIGHLIGHT_COLOR } from '../assets/js/rendering/shaders/high-perf-shaders.js';
import { renderFigureToSvgBlob } from '../assets/js/app/ui/modules/figure-export/renderers/svg-renderer.js';
import { assertFigureExportPayload } from '../assets/js/app/ui/modules/figure-export/figure-export-contract.js';
import { estimateTextWidth } from '../assets/js/utils/text-measure.js';
import './helpers/figure-export-worker-in-process.mjs';
import { colorsOf, visibleOf } from './helpers/category-state.mjs';

const IDENTITY = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

const ENTRY = highlightLegendEntry({ pageName: 'Germ cells', cellCount: 1234 });

function categoryLegend() {
  return {
    kind: 'category',
    categories: ['Alpha', 'Beta'],
    order: [0, 1],
    colors: colorsOf([[1, 0, 0], [0, 1, 0]]),
    visible: visibleOf([true, true]),
    picker: [[1, 0, 0], [0, 1, 0]],
    counts: null,
  };
}

function colorBar() {
  return { kind: 'continuous', colorbar: { min: 0, max: 7.5 }, colorStops: ['#440154', '#fde725'], stats: { min: 0, max: 7.5 } };
}

/** The swatch and label of every entry an SVG legend writes. */
function svgEntries(svg) {
  return [...svg.matchAll(/<rect x="([^"]+)" y="([^"]+)" width="10" height="10" fill="([^"]+)"[^>]*\/><text x="([^"]+)" y="([^"]+)"[^>]*>([^<]*)<\/text>/g)]
    .map(([, x, y, fill, textX, textY, label]) => ({ x: Number(x), y: Number(y), fill, textX: Number(textX), textY: Number(textY), label }));
}

/** Canvas2D recorder for a legend: filled swatches and texts. */
function recordingContext() {
  const record = { filled: [], texts: [] };
  const ctx = {
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, font: '', textAlign: 'left', textBaseline: 'alphabetic',
    save() {}, restore() {}, strokeRect() {},
    fillRect(x, y, w, h) { record.filled.push({ x, y, w, h, fill: ctx.fillStyle }); },
    fillText(text, x, y) { record.texts.push({ text, x, y }); },
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    setTransform() {},
  };
  return { ctx, record };
}

test('the entry names the page and its cells in the color the figure draws them', () => {
  assert.deepEqual(ENTRY, { label: 'Highlighted: Germ cells (1,234 cells)', color: HIGHLIGHT_CSS });
  // One color for the screen, the raster, the vector rings and the legend.
  assert.equal(HIGHLIGHT_CSS, `rgb(${HIGHLIGHT_COLOR.map(channel => Math.round(channel * 255)).join(', ')})`);
  assert.equal(highlightLegendEntry({ pageName: '  ', cellCount: 1 }).label, 'Highlighted (1 cell)');
  assert.equal(highlightLegendEntry({ pageName: 'Page 1', cellCount: 0 }), null);
});

test('every kind of legend lists the highlight in one more row, the same in PNG and SVG', () => {
  for (const [kind, model] of [['category', categoryLegend()], ['continuous', colorBar()], ['highlight alone', null]]) {
    for (const placement of ['beside', 'below']) {
      const options = { model, fieldKey: model === null ? null : 'cluster', fontPx: 14, measureText: estimateTextWidth, placement, extentPx: 400 };
      const plan = planLegend({ ...options, highlight: ENTRY });
      const label = `${kind}, ${placement}`;
      assert.ok(plan.highlight !== null, `${label}: planned`);
      if (model !== null) {
        const bare = planLegend(options);
        assert.ok(plan.height > bare.height, `${label}: the box holds the row`);
        assert.ok(plan.highlight.top >= bare.height - 8, `${label}: under everything else`);
      }
      assert.ok(plan.width >= 16 + 10 + 6 + estimateTextWidth(ENTRY.label, 14), `${label}: as wide as the entry`);
      const legendRect = { x: 40.5, y: 20, width: plan.width, height: plan.height };
      const { svg } = renderSvgLegend({ legendRect, legendPlan: plan, model });
      const written = svgEntries(svg).find(entry => entry.label === ENTRY.label);
      assert.ok(written, `${label}: the SVG writes it`);
      assert.equal(written.fill, HIGHLIGHT_CSS);
      assert.ok(written.y + 10 <= legendRect.y + legendRect.height && written.textY <= legendRect.y + legendRect.height, `${label}: inside the box`);
      const { ctx, record } = recordingContext();
      drawCanvasLegend({ ctx, legendRect, legendPlan: plan, model });
      const swatch = record.filled.find(rect => rect.fill === HIGHLIGHT_CSS);
      const text = record.texts.find(each => each.text === ENTRY.label);
      assert.deepEqual([swatch.x, swatch.y], [written.x, written.y], `${label}: the PNG's swatch where the SVG's is`);
      assert.deepEqual([text.x, text.y], [written.textX, written.textY], `${label}: the PNG's label where the SVG's is`);
    }
  }
  // Beside a plot, the entries leave the highlight's row free.
  const many = { ...categoryLegend(), categories: Array.from({ length: 40 }, (_, i) => `Type ${i}`), order: Array.from({ length: 40 }, (_, i) => i), colors: new Uint8Array(120), visible: null };
  const plan = planLegend({ model: many, fieldKey: 'cluster', fontPx: 12, measureText: estimateTextWidth, placement: 'beside', extentPx: 300, highlight: ENTRY });
  assert.ok(plan.height <= 300, `${plan.height} px beside a 300 px plot`);
});

/** One panel of an export payload: a flat 2-D view seen planar, or a 3-D one. */
function makeView({ id, legendModel = null, transparency = [1, 1], dimension = 2, highlightTint = 0 }) {
  return {
    cameraState: {
      navigationMode: dimension === 3 ? 'orbit' : 'planar',
      orbit: { radius: 3, targetRadius: 3, theta: 0, phi: Math.PI / 2, target: [0, 0, 0] },
      freefly: { position: [0, 0, 3], yaw: 0, pitch: 0 },
    },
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
      colors: Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 255]),
      pointCount: 2,
      positions: new Float32Array(2 * dimension),
      transparency: Uint8Array.from(transparency),
    },
    id,
    label: id,
    name: null,
    renderState: {
      antialias: true,
      backdrop: { centerY: 0, extentX: 1, extentY: 1, extentZ: 1, flat: false, floorY: -1.12, glowCenterX: 0, look: null, pixelRatio: 1, planarity: 0, stageX: 0, stageZ: 0 },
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
      modelMatrix: new Float32Array(IDENTITY),
      mvpMatrix: new Float32Array(IDENTITY),
      near: 0.01,
      pointSize: 4,
      projectionMatrix: new Float32Array(IDENTITY),
      shaderQuality: 'full',
      highlightTint,
      ink: null,
      sizeAttenuation: 1,
      viewMatrix: Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -3, 1]),
      viewportHeight: 240,
      viewportWidth: 320,
      coveredLeft: 0,
    },
    scientificState: {
      embedding: { name: 'UMAP', components: ['UMAP 1', 'UMAP 2', 'UMAP 3'].slice(0, dimension) },
      datasetGeneration: 7,
      dimensionLevel: dimension,
      fieldKey: legendModel === null ? null : 'cluster',
      fieldKind: legendModel === null ? null : 'category',
      filters: [],
      geometryGeneration: 11,
      legendModel,
      drawOrder: null,
      readScale: 1,
      normTransform: { center: [0, 0, 0], scale: 1 }, micrometerLength: null,
    },
  };
}

function payload(views, { highlighted = true, includeLegend = true, legendPosition = 'right' } = {}) {
  return {
    dpi: null,
    format: 'svg',
    height: 300,
    gridColumns: views.length,
    meta: {
      views: views.map(view => ({
        fieldKey: view.scientificState.fieldKey, fieldKind: view.scientificState.fieldKind,
        filters: [], id: view.id, label: view.label, name: view.name, vectorField: null, paga: null, edges: null, smoke: false, tissueImage: null,
      })),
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
      height: 300,
      includeAxes: true,
      includeLegend,
      legendFontSizePx: 12,
      legendPosition,
      optimizedTargetCount: null,
      referenceGrid: null,
      selectionMutedOpacity: 0.15,
      showOrientation: false,
      sizeOf: 'plot',
      strategy: 'full-vector',
      tickFontSizePx: 12,
      title: '',
      titleFontSizePx: 15,
      width: 400,
      xLabel: 'UMAP 1',
      yLabel: 'UMAP 2',
    },
    // The second cell is on the page "Germ cells".
    selection: highlighted
      ? { highlightArray: Uint8Array.from([0, 255]), pageName: 'Germ cells', totalCount: 1 }
      : { highlightArray: null, pageName: null, totalCount: 0 },
    title: '',
    views,
    width: 400,
  };
}

const GERM = 'Highlighted: Germ cells (1 cell)';

test('a single-view figure with highlighted cells lists them in its legend, PNG and SVG alike', async () => {
  for (const legendModel of [categoryLegend(), null]) {
    const exact = payload([makeView({ id: 'live', legendModel })]);
    assertFigureExportPayload(exact);
    const { single } = computeFigureLayout(exact);
    assert.equal(single.legendPlan.highlight.label, GERM);
    if (legendModel === null) assert.equal(single.legendPlan.kind, 'other', 'a view colored by no field: a legend of the highlight alone');
    // The legend's room is part of the figure, clear of the plot and its axes.
    assert.ok(single.legendRect.x >= single.plotRect.x + single.plotRect.width + single.axes.margins.right);
    assert.ok(single.legendRect.x + single.legendRect.width <= single.totalWidth);
    const svg = await (await renderFigureToSvgBlob({ payload: exact })).text();
    const entry = svgEntries(svg).find(each => each.label === GERM);
    assert.ok(entry, 'the SVG legend lists the highlighted cells');
    assert.equal(entry.fill, HIGHLIGHT_CSS);
  }

  // No highlighted cell, no entry; Legend off, none either.
  const none = await (await renderFigureToSvgBlob({ payload: payload([makeView({ id: 'live', legendModel: categoryLegend() })], { highlighted: false }) })).text();
  assert.doesNotMatch(none, /Highlighted/);
  const off = payload([makeView({ id: 'live', legendModel: categoryLegend() })], { includeLegend: false });
  assert.equal(computeFigureLayout(off).single.legendRect, null);
  assert.doesNotMatch(await (await renderFigureToSvgBlob({ payload: off })).text(), /Highlighted/);
  // A highlighted cell the view does not draw (filtered out) draws nothing to explain.
  const hidden = payload([makeView({ id: 'live', legendModel: categoryLegend(), transparency: [1, 0] })]);
  assert.equal(figureHighlightLegend(hidden), null);
  assert.equal(computeFigureLayout(hidden).single.legendPlan.highlight, null);
});

test('a grid lists the highlight in the legend of each panel that draws it, and its layout holds it', async () => {
  // Panels that disagree: their own legends, the entry where the panel draws highlighted cells.
  const own = payload([
    makeView({ id: 'a', legendModel: categoryLegend() }),
    makeView({ id: 'b', legendModel: colorBar(), transparency: [1, 0] }),
  ]);
  assert.deepEqual(figureHighlightLegend(own).panels, [true, false]);
  for (const legendPosition of ['right', 'bottom']) {
    own.options.legendPosition = legendPosition;
    const { grid } = computeFigureLayout(own);
    assert.equal(grid.sharedLegend, null);
    assert.equal(grid.panes[0].legendPlan.highlight.label, GERM);
    assert.equal(grid.panes[1].legendPlan.highlight, null);
    for (const pane of grid.panes) {
      const legend = pane.legendRect;
      const plot = pane.plotRect;
      const clear = legend.x >= plot.x + plot.width + (pane.axes?.margins.right ?? 0)
        || legend.y >= plot.y + plot.height + (pane.axes?.margins.bottom ?? 0);
      assert.ok(clear, `${legendPosition}: the legend clear of its plot and axes`);
      assert.equal(legend.height, pane.legendPlan.height);
    }
  }
  const svg = await (await renderFigureToSvgBlob({ payload: own })).text();
  assert.equal(svgEntries(svg).filter(entry => entry.label === GERM).length, 1);

  // Panels that agree: one shared legend carries the entry once.
  const agreed = payload([makeView({ id: 'a', legendModel: categoryLegend() }), makeView({ id: 'b', legendModel: categoryLegend() })]);
  const shared = computeFigureLayout(agreed).grid;
  assert.equal(shared.sharedLegendPlan.highlight.label, GERM);
  assert.equal(svgEntries(await (await renderFigureToSvgBlob({ payload: agreed })).text()).filter(entry => entry.label === GERM).length, 1);

  // Panels colored by no field: one shared legend of the highlight alone.
  const uncolored = payload([makeView({ id: 'a' }), makeView({ id: 'b', dimension: 3 })]);
  const bare = computeFigureLayout(uncolored).grid;
  assert.ok(bare.sharedLegendRect !== null);
  assert.equal(bare.sharedLegendPlan.kind, 'other');
  assert.equal(bare.sharedLegendPlan.highlight.label, GERM);
  assert.ok(bare.panes.every(pane => pane.legendRect === null));
  assert.equal(svgEntries(await (await renderFigureToSvgBlob({ payload: uncolored })).text()).filter(entry => entry.label === GERM).length, 1);

  // The composed grid accounts for the entry: the legends grow, nothing overlaps.
  const views = [0, 1].map(() => ({ scientificState: { fieldKey: 'cluster', legendModel: categoryLegend() } }));
  const without = computeGridFigureLayout({ columns: views.length <= 3 ? views.length : Math.ceil(Math.sqrt(views.length)),  width: 900, height: 500, views, plotAspects: [1.6, 1.6], panelAxes: [null, null], fontSize: 12, measureText: estimateTextWidth });
  const withEntry = computeGridFigureLayout({ columns: views.length <= 3 ? views.length : Math.ceil(Math.sqrt(views.length)), 
    width: 900, height: 500, views, plotAspects: [1.6, 1.6], panelAxes: [null, null], fontSize: 12, measureText: estimateTextWidth,
    legendHighlight: { entry: ENTRY, panels: [true, true] },
  });
  assert.ok(withEntry.sharedLegendPlan.height > without.sharedLegendPlan.height);
  assert.ok(withEntry.sharedLegendRect.width >= 16 + 16 + estimateTextWidth(ENTRY.label, 12));
  assert.throws(
    () => computeGridFigureLayout({ columns: views.length <= 3 ? views.length : Math.ceil(Math.sqrt(views.length)),  width: 900, height: 500, views, plotAspects: [1.6, 1.6], panelAxes: [null, null], fontSize: 12, legendHighlight: { entry: ENTRY, panels: [true] } }),
    { code: 'figure-grid-highlighted' }
  );
});

test('an SVG draws its cells in the pane\'s tint toward the figure\'s paper; an emphasized figure mutes the other cells instead', async () => {
  /** The fills of the SVG's circles: the red cell's, the green (highlighted) cell's, then its highlight's. */
  const fills = async ({ highlightTint, paper = null, emphasizeSelection = false }) => {
    const exact = payload([makeView({ id: 'live', highlightTint })]);
    if (paper !== null) Object.assign(exact.options, { background: 'custom', backgroundColor: paper });
    exact.options.emphasizeSelection = emphasizeSelection;
    assertFigureExportPayload(exact);
    const svg = await (await renderFigureToSvgBlob({ payload: exact })).text();
    return [...svg.matchAll(/<circle [^>]*fill="(rgb\([^"]+\))"/g)].map(match => match[1]).slice(0, 2);
  };
  assert.deepEqual(await fills({ highlightTint: 0 }), ['rgb(255,0,0)', 'rgb(0,255,0)']);
  // Three quarters of the way to the viewer's white, each channel rounded as a byte is.
  assert.deepEqual(await fills({ highlightTint: 0.75 }), ['rgb(255,191,191)', 'rgb(191,255,191)']);
  // Toward the figure's own paper.
  assert.deepEqual(await fills({ highlightTint: 0.75, paper: '#000000' }), ['rgb(64,0,0)', 'rgb(0,64,0)']);
  assert.deepEqual(await fills({ highlightTint: 0.75, emphasizeSelection: true }), ['rgb(160,160,160)', 'rgb(0,255,0)']);
  const exact = payload([makeView({ id: 'live', highlightTint: 1.5 })]);
  assert.throws(() => assertFigureExportPayload(exact), { code: 'figure-highlight-tint' });
});

test('a figure that emphasizes its highlight lists the gray of every other cell, and the colors only where they are seen', () => {
  // Alpha, Beta and Gamma colored; the highlight on one Alpha cell and one Beta cell, the Beta one filtered out.
  const model = {
    kind: 'category',
    categories: ['Alpha', 'Beta', 'Gamma'],
    order: [0, 1, 2],
    colors: colorsOf([[1, 0, 0], [0, 1, 0], [0, 0, 1]]),
    visible: visibleOf([true, true, true]),
    picker: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    counts: { available: [2, 1, 1] },
  };
  const cells = {
    colors: Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 0, 0, 255]),
    transparency: Float32Array.of(1, 0, 1, 1),
    highlightArray: Uint8Array.of(255, 255, 0, 0),
  };
  /** The legend's entries, as the SVG and the PNG write them. */
  const written = (legendModel, placement) => {
    const plan = planLegend({ model: legendModel, fieldKey: 'cell_type', fontPx: 14, measureText: estimateTextWidth, placement, extentPx: 400, highlight: ENTRY });
    const legendRect = { x: 0, y: 0, width: plan.width, height: plan.height };
    const svg = svgEntries(renderSvgLegend({ legendRect, legendPlan: plan, model: legendModel }).svg).map(({ label, fill }) => [label, fill]);
    const { ctx, record } = recordingContext();
    drawCanvasLegend({ ctx, legendRect, legendPlan: plan, model: legendModel });
    return { svg, png: record.texts.map(text => text.text).filter(text => text !== 'cell_type') };
  };
  // A point look draws every highlighted cell under the highlight's disc: no category's color is seen.
  const points = emphasizedLegendModel(model, { ...cells, highlightedColorsShown: false });
  // The density ink's haze keeps the colors of the highlighted cells drawn (Alpha's), never a color drawn nowhere.
  const ink = emphasizedLegendModel(model, { ...cells, highlightedColorsShown: true });
  for (const placement of ['beside', 'below']) {
    const muted = ['Other cells', 'rgb(160,160,160)'];
    const highlight = [ENTRY.label, HIGHLIGHT_CSS];
    assert.deepEqual(written(points, placement).svg, [muted, highlight], placement);
    assert.deepEqual(written(points, placement).png, ['Other cells', ENTRY.label], `${placement}: the PNG's legend`);
    assert.deepEqual(written(ink, placement).svg, [['Alpha', 'rgb(255,0,0)'], muted, highlight], `${placement}, ink`);
    assert.deepEqual(written(ink, placement).png, ['Alpha', 'Other cells', ENTRY.label], `${placement}, ink: the PNG's legend`);
  }
  // Unticked with the filter off, a highlighted cell is seen in gray, and so is its type listed.
  const gray = { ...cells, colors: Uint8Array.from([128, 128, 128, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 0, 0, 255]) };
  const off = emphasizedLegendModel({ ...model, visible: visibleOf([false, true, true]), filterOn: false }, { ...gray, highlightedColorsShown: true });
  assert.deepEqual(written(off, 'beside').svg.slice(0, 2), [['Alpha', 'rgb(128, 128, 128)'], ['Other cells', 'rgb(160,160,160)']]);
  // A color bar is kept where its colors are seen, and gives way to the gray where they are not.
  assert.deepEqual(emphasizedLegendModel(colorBar(), { ...cells, highlightedColorsShown: true }), colorBar());
  assert.deepEqual(emphasizedLegendModel(colorBar(), { ...cells, highlightedColorsShown: false }).categories, ['Other cells']);
  assert.equal(emphasizedLegendModel(null, { ...cells, highlightedColorsShown: false }), null);
  // Every drawn cell highlighted: no other cell, no gray entry; nothing else seen, no legend but the highlight's.
  const all = { ...cells, highlightArray: Uint8Array.of(255, 255, 255, 255) };
  assert.deepEqual(emphasizedLegendModel(model, { ...all, highlightedColorsShown: true }).categories, ['Alpha', 'Beta', 'Gamma']);
  assert.equal(emphasizedLegendModel(model, { ...all, highlightedColorsShown: false }), null);
});

test('a figure that draws a cell without a value lists "Missing" in its gray, for a category and a number alike', () => {
  // Four cells: the second and the fourth have no value.
  const category = { kind: 'category', codes: Uint8Array.of(0, 255, 1, 255) };
  const number = { kind: 'continuous', values: Float32Array.of(1, NaN, 2, NaN) };
  const sparse = { kind: 'continuous', values: { length: 4, indices: Uint32Array.of(0, 1, 2, 3), values: Float32Array.of(1, NaN, 2, NaN), readRows: 4 } };
  const layered = layers => Uint8Array.from(layers.flatMap(layer => [9, 9, 9, layer]));
  const cells = { colors: layered([255, 254, 255, 254]), transparency: Uint8Array.of(1, 1, 1, 1), emphasized: null, highlightedColorsShown: true };
  for (const field of [category, number, sparse]) {
    assert.equal(drawsMissing(field, cells), true);
    assert.equal(drawsMissing(field, { ...cells, transparency: Uint8Array.of(1, 0, 1, 0) }), false, 'filtered away');
    assert.equal(drawsMissing(field, { ...cells, colors: layered([255, 253, 255, 253]) }), false, 'not read yet, which the note says');
    // Of an emphasized figure, a cell under its highlight where that look shows its color; no other keeps its own.
    assert.equal(drawsMissing(field, { ...cells, emphasized: Uint8Array.of(0, 255, 0, 0) }), true);
    assert.equal(drawsMissing(field, { ...cells, emphasized: Uint8Array.of(255, 0, 0, 0) }), false);
    assert.equal(drawsMissing(field, { ...cells, emphasized: Uint8Array.of(0, 255, 0, 0), highlightedColorsShown: false }), false);
  }
  assert.equal(drawsMissing({ kind: 'continuous', values: Float32Array.of(1, 0, 2, 0) }, cells), false, 'a gray 0 is a value');

  const white = [1, 1, 1];
  for (const [model, listed] of [[categoryLegend(), ['Alpha', 'Beta']], [colorBar(), []]]) {
    assert.deepEqual(drawnLegendModel(model, cells, { missing: false, ground: white }), model);
    const drawn = drawnLegendModel(model, cells, { missing: true, ground: white });
    for (const placement of ['beside', 'below']) {
      const options = { fieldKey: 'cluster', fontPx: 14, measureText: estimateTextWidth, placement, extentPx: 400, highlight: ENTRY };
      const plan = planLegend({ model: drawn, ...options });
      assert.ok(plan.height > planLegend({ model, ...options }).height, 'the box holds the row');
      const legendRect = { x: 0, y: 0, width: plan.width, height: plan.height };
      const entries = svgEntries(renderSvgLegend({ legendRect, legendPlan: plan, model: drawn }).svg);
      assert.deepEqual(entries.map(entry => entry.label), [...listed, 'Missing', ENTRY.label]);
      const row = entries.at(-2);
      assert.equal(row.fill, 'rgb(226, 226, 226)');
      const { ctx, record } = recordingContext();
      drawCanvasLegend({ ctx, legendRect, legendPlan: plan, model: drawn });
      const swatch = record.filled.find(rect => rect.fill === row.fill);
      const text = record.texts.find(each => each.text === 'Missing');
      assert.deepEqual([swatch.x, swatch.y, text.x, text.y], [row.x, row.y, row.textX, row.textY], 'the PNG\'s where the SVG\'s is');
      assert.throws(() => renderSvgLegend({ legendRect, legendPlan: planLegend({ model, ...options }), model: drawn }), { code: 'legend-missing' });
    }
    // One legend for two panels though one of them draws no such cell.
    for (const pair of [[model, drawn], [drawn, model]]) {
      const shared = resolveSharedGridLegend(pair.map(legendModel => ({ scientificState: { fieldKey: 'cluster', legendModel } })));
      assert.deepEqual(shared.model.missing, drawn.missing);
    }
  }
  // The gray is made from the paper, as the cells' is.
  assert.equal(drawnLegendModel(colorBar(), cells, { missing: true, ground: [0, 0, 0] }).missing.color, `rgb(${cellLayerColors([0, 0, 0]).zero.join(', ')})`);
});

test('the payload names the highlight page whose cells it draws', () => {
  const view = makeView({ id: 'live' });
  const exact = payload([view]);
  assertFigureExportPayload(exact);
  assert.throws(() => assertFigureExportPayload({ ...exact, selection: { ...exact.selection, pageName: null } }), { code: 'figure-highlight-page' });
  const none = payload([view], { highlighted: false });
  assertFigureExportPayload(none);
  assert.throws(() => assertFigureExportPayload({ ...none, selection: { ...none.selection, pageName: 'Page 1' } }), { code: 'figure-highlight-page-absent' });
  // The single-view layout of the preview takes the same entry.
  const layout = computeSingleViewLayout({ width: 400, height: 300, plotAspect: 4 / 3, legendHighlight: ENTRY, measureText: estimateTextWidth });
  assert.equal(layout.legendPlan.highlight.label, ENTRY.label);
});
