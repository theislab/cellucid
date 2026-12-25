/**
 * A tissue is shown the way up of its image, at a known length
 * (`data/tissue.js`, `data/display-transform.js`, `rendering/scale-bars.js`,
 * `app/state/managers/tissue.js`).
 *
 * - Which `obsm` arrays are a tissue: by name, or as the person said; what
 *   is set back is as if never said.
 * - Shown half a turn about x: the reader's coordinates, their bounds, an
 *   added stretch of rows and a bound vector field agree, in the plane and in
 *   space, and the transform leads back to the file's coordinates.
 * - The length of a unit is taken only where the file says it.
 * - On a page: the cells, the centroids and the scale bar's length follow a
 *   tissue turned over, a failure leaves all as it was, and other cells of the
 *   same file open the same way up.
 * - The bar is a round length that fits, and no length where the plane is not
 *   seen flat.
 * - A figure asked while a tissue is turned over is of the tissue as it stands
 *   after, or as it stood when the turn fails: its cells, axes and scale bar
 *   of one state.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_TISSUE_SETTINGS, describeTissues, isTissueName, micrometersPerUnit, requireTissueSettings, spotWidth, tissueOf, withTissueArray,
} from '../assets/js/data/tissue.js';
import { displayTransform, shownCoordinate, storedCoordinate } from '../assets/js/data/display-transform.js';
import { followGraphics } from '../assets/js/rendering/graphics-return.js';
import { flatUnitLength, scaleBarOf } from '../assets/js/rendering/scale-bars.js';
import { createFigureExportEngine } from '../assets/js/app/ui/modules/figure-export/figure-export-engine.js';
import { mappingEmbeddingPath, obsmIndexOf } from '../assets/js/data/data-mapping-candidates.js';
import { categorical, dense, group, mapping, minimalAnnData, openReader } from './helpers/anndata-store.mjs';
import { openComputedPage } from './helpers/computed-page.mjs';
import { payloadsOver } from './helpers/embedding-payload.mjs';
import './helpers/figure-export-worker-in-process.mjs';
import { cameraRenderState } from './helpers/figure-payloads.mjs';
import { pickedFolder } from './helpers/mounted-twins.mjs';
import { outcomeOf, staysPending } from './helpers/settles.mjs';

test('an array is a tissue by its name and width, or as the person said', () => {
  for (const key of ['spatial', 'X_spatial', 'X_spatial_coords', 'spatial_sections', 'rna:spatial']) assert.ok(isTissueName(key), key);
  for (const key of ['X_umap', 'X_spatially_aware', 'nonspatial', 'Spatial']) assert.ok(!isTissueName(key), key);

  const shown = (key, width, dimension, said = []) => tissueOf({ key, width, dimension }, said, 0.5);
  assert.deepEqual(shown('spatial', 2, 2), { y: 'down', micrometers: 0.5 });
  assert.deepEqual(shown('spatial', 3, 3), { y: 'down', micrometers: 0.5 });
  assert.equal(shown('spatial', 2, 1), null, 'one axis of it is no picture of a tissue');
  assert.equal(shown('spatial_pca', 30, 2), null, 'factors named after a tissue');
  assert.equal(shown('X_umap', 2, 2), null);
  assert.deepEqual(shown('centers', 2, 2, [{ key: 'centers', tissue: true, y: 'up', micrometers: 2 }]), { y: 'up', micrometers: 2 });
  assert.equal(shown('spatial', 2, 2, [{ key: 'spatial', tissue: false, y: 'down', micrometers: null }]), null);

  // The sections of an array side by side are what the array is, until they are said to be otherwise.
  const said = [{ key: 'centers', tissue: true, y: 'up', micrometers: 2 }, { key: 'spatial', tissue: false, y: 'down', micrometers: null }];
  for (const key of ['centers_sections', 'centers_sections_2']) assert.deepEqual(shown(key, 2, 2, said), { y: 'up', micrometers: 2 }, key);
  assert.deepEqual(shown('X_spatial_sections', 2, 2), { y: 'down', micrometers: 0.5 });
  assert.equal(shown('spatial_sections', 2, 2, said), null);
  assert.equal(shown('X_umap_sections', 2, 2), null);
  const own = withTissueArray({ ...DEFAULT_TISSUE_SETTINGS, arrays: said }, { key: 'centers_sections', width: 2 }, { micrometers: 3 });
  assert.deepEqual(own.arrays.map(each => each.key), ['centers', 'centers_sections', 'spatial']);
  assert.deepEqual(withTissueArray(own, { key: 'centers_sections', width: 2 }, { micrometers: 2 }).arrays, said, 'said as the array says');
});

test('what is said of an array is one entry, and none once it says what the name says', () => {
  const spatial = { key: 'spatial', width: 2 };
  const up = withTissueArray(DEFAULT_TISSUE_SETTINGS, spatial, { y: 'up' });
  assert.deepEqual(up.arrays, [{ key: 'spatial', tissue: true, y: 'up', micrometers: null }]);
  const both = withTissueArray(withTissueArray(up, { key: 'X_umap', width: 2 }, { tissue: true }), spatial, { micrometers: 0.25 });
  assert.deepEqual(both.arrays.map(each => each.key), ['X_umap', 'spatial']);
  assert.deepEqual(both.arrays[1], { key: 'spatial', tissue: true, y: 'up', micrometers: 0.25 });
  // Said to be no tissue, then a tissue again: its way up and its unit are not remembered.
  const off = withTissueArray(both, spatial, { tissue: false });
  assert.deepEqual(withTissueArray(off, spatial, { tissue: true }).arrays.map(each => each.key), ['X_umap']);
  assert.deepEqual(withTissueArray(up, spatial, { y: 'down' }), DEFAULT_TISSUE_SETTINGS);
  assert.equal(describeTissues(up, up).length, 0);
  assert.equal(describeTissues(DEFAULT_TISSUE_SETTINGS, { ...up, scaleBar: false }).length, 2);
  const entry = { key: 'a', tissue: true, y: 'up', micrometers: null };
  for (const broken of [null, {}, { ...up, scaleBar: 1 }, { ...up, arrays: [...up.arrays, ...up.arrays] },
    ...[{ key: 'a' }, { ...entry, y: 'left' }, { ...entry, micrometers: 0 }].map(each => ({ ...up, arrays: [each] }))]) {
    assert.throws(() => requireTissueSettings(broken), { code: 'tissue-settings' }, JSON.stringify(broken));
  }
});

test('a unit has the length the file says, and none where the sections disagree or a diameter is not Space Ranger\'s', () => {
  const visium = { spot_diameter_fullres: 130, fiducial_diameter_fullres: 210, tissue_hires_scalef: 0.1 };
  assert.equal(micrometersPerUnit([visium], { onGrid: false }), 0.5);
  assert.equal(micrometersPerUnit([{ spot_diameter_fullres: 130 }], { onGrid: true }), 0.5);
  assert.equal(micrometersPerUnit([{ spot_diameter_fullres: 1 }], { onGrid: false }), null, 'a diameter other readers write to draw by');
  assert.equal(micrometersPerUnit([{ microns_per_pixel: 0.27, spot_diameter_fullres: 29 }], { onGrid: false }), 0.27);
  assert.equal(micrometersPerUnit([visium, { ...visium, spot_diameter_fullres: 130.5 }], { onGrid: true }), 0.5);
  assert.equal(micrometersPerUnit([visium, { ...visium, spot_diameter_fullres: 180 }], { onGrid: true }), null);
  assert.equal(micrometersPerUnit([visium, {}], { onGrid: true }), null);
  assert.equal(micrometersPerUnit([], { onGrid: true }), null);

  // A spot is as wide, by the same rule.
  assert.equal(spotWidth([visium, { ...visium, spot_diameter_fullres: 130.5 }], { onGrid: false }), 130);
  assert.equal(spotWidth([{ spot_diameter_fullres: 1 }], { onGrid: false }), null);
  assert.equal(spotWidth([{ microns_per_pixel: 0.27, spot_diameter_fullres: 29 }], { onGrid: false }), 29, 'a bin of Visium HD');
  assert.equal(spotWidth([visium, { ...visium, spot_diameter_fullres: 180 }], { onGrid: true }), null);
  assert.equal(spotWidth([{ microns_per_pixel: 0.27 }], { onGrid: true }), null);
  assert.equal(spotWidth([{ fiducial_diameter_fullres: 210 }], { onGrid: false }), 130, 'a fiducial is 105 µm wide where a spot is 65');
  assert.equal(micrometersPerUnit([{ fiducial_diameter_fullres: 210 }], { onGrid: false }), 0.5);
});

test('turned coordinates are the others half a turn about x: rows, bounds, vectors and the way back agree', async () => {
  const cells = 40;
  for (const width of [2, 3]) {
    const values = Float64Array.from({ length: cells * width }, (_, index) => ((index * 7919) % 1000) / 7 + index % width);
    const arrows = Float32Array.from({ length: cells * width }, (_, index) => ((index * 31) % 11) - 5);
    const columns = Array.from({ length: width }, (_, axis) => axis);
    const turnedSign = index => (index % width === 0 ? 1 : -1);
    for (const normalize of [true, false]) {
      const payloads = payloadsOver({ spatial: { values, width }, arrows: { values: arrows, width } });
      const plain = await payloads.embedding('spatial', columns, normalize);
      const turned = await payloads.embedding('spatial', columns, normalize, { turned: true });
      const kept = { positions: Float32Array.from(turned.positions), transform: turned.transform };
      assert.deepEqual(kept.positions, plain.positions.map((value, index) => value * turnedSign(index)), `${width}D, normalized ${normalize}`);
      assert.deepEqual(turned.transform, { ...plain.transform, turned: true });
      const seen = columns.map(axis => kept.positions.filter((_, index) => index % width === axis));
      assert.deepEqual([...turned.bounds.min].slice(0, width), seen.map(axis => Math.min(...axis)));
      assert.deepEqual([...turned.bounds.max].slice(0, width), seen.map(axis => Math.max(...axis)));
      const field = await payloads.vectors('arrows', columns, { key: 'spatial', columns }, normalize, { turned: true });
      const drawn = await payloads.vectors('arrows', columns, { key: 'spatial', columns }, normalize);
      assert.deepEqual(Float32Array.from(field.vectors), Float32Array.from(drawn.vectors, (value, index) => value * turnedSign(index)));
    }
  }
  const transform = displayTransform([4, 5, 6], 2, true);
  assert.deepEqual([0, 1, 2].map(axis => shownCoordinate(10, axis, transform)), [12, -10, -8]);
  assert.deepEqual([0, 1, 2].map(axis => storedCoordinate(shownCoordinate(10, axis, transform), axis, transform)), [10, 10, 10]);
});

const N = 60;
/** Cells of a section: `top` cells in its upper rows (small y), `bottom` cells in its lower. */
function sectionTree({ scalefactors = { spot_diameter_fullres: 130, fiducial_diameter_fullres: 210 } } = {}) {
  const places = Float32Array.from({ length: N * 2 }, (_, index) => {
    const cell = Math.floor(index / 2);
    return index % 2 === 0 ? (cell * 17) % 100 : (cell % 2 === 0 ? 10 : 80) + (cell * 7) % 10;
  });
  const factors = group(Object.fromEntries(Object.entries(scalefactors).map(([key, value]) => [key, dense([value], [], { dtype: '<f8' })])));
  return minimalAnnData({
    nObs: N,
    obs: { half: categorical(Array.from({ length: N }, (_, cell) => cell % 2), ['top', 'bottom']) },
    obsm: mapping({ spatial: dense(places, [N, 2]) }),
    extra: { uns: mapping({ spatial: group({ section: group({ scalefactors: factors }) }) }) },
  });
}

test('the reader takes the unit from the scale factors, and rows read later stand as the first', async () => {
  const { reader } = await openReader(sectionTree());
  assert.equal((await reader.readTissue()).micrometers, 0.5);
  const { reader: silent } = await openReader(minimalAnnData({ nObs: 3 }));
  assert.equal((await silent.readTissue()).micrometers, null);
  // Rows read later (an opening grown in place) stand as the cells already read do.
  const whole = (await reader.readEmbedding('spatial', [0, 1], true, { turned: true })).positions.slice();
  const grown = await reader.readEmbedding('spatial', [0, 1], true, { turned: true, rows: [10, 20] });
  assert.deepEqual(Float32Array.from(grown.positions), whole.slice(20, 40));
});

/** A page showing the section, its positions read through its adapter. */
async function openSection(t, options = {}) {
  const page = await openComputedPage(t, { source: pickedFolder(sectionTree(options), 'section.zarr'), cellSubset: { mode: 'all' } });
  const { manager, state } = page;
  let { adapter } = page;
  manager.loadLayout = async layoutKey => {
    const layout = manager.getLayout(layoutKey);
    const { key, columns } = layout.provenance;
    const path = mappingEmbeddingPath(obsmIndexOf(adapter.getMappingCandidates(), key), [...columns]);
    const { positions, transform } = await adapter.getEmbeddingPayload(path, layout.dimension);
    manager.loadedTransformCache.set(layoutKey, transform);
    return positions;
  };
  state.setTissueSource(() => adapter);
  state.positionsArray = await manager.getPositions('opening');
  state.positionsDimension = 2;
  return { ...page, read(next) { adapter = next; } };
}

/** The mean shown y of the cells of the section's upper and lower rows. */
function heights(positions) {
  const sums = [0, 0];
  for (let cell = 0; cell < N; cell++) sums[cell % 2] += positions[cell * 2 + 1];
  return sums.map(sum => sum / (N / 2));
}

test('on a page the upper rows of a section stand above, and everything follows one turned over', async t => {
  const { state, manager, client } = await openSection(t);
  let [upper, lower] = heights(state.positionsArray);
  assert.ok(upper > lower, 'the section stands as its image does');

  assert.deepEqual(state.getViewTissue('live'), { key: 'spatial', y: 'down', micrometers: null });
  assert.equal(state.getScaleBarLengths().size, 0, 'no length is claimed before the file is asked');
  const told = [];
  state.on('tissue:changed', () => told.push(state.getScaleBarLengths().get('opening') ?? null));
  // The graphics are reset while the file is asked: what it says is told once the plot can show it.
  const context = { lost: true };
  const graphics = followGraphics(() => context.lost);
  t.after(() => graphics.end());
  const asked = state.readTissue('spatial');
  await staysPending(asked);
  assert.deepEqual(told, []);
  context.lost = false;
  graphics.back();
  await asked;
  await state.readTissue('spatial');
  assert.deepEqual(told, [manager.getNormTransform('opening').scale / 0.5]);
  assert.equal(state.getSpotWidth(), manager.getNormTransform('opening').scale * 130, 'a spot is as wide as the file says');

  const [half] = state.obsData.fields;
  half._normalizedLayouts = new Set(['opening']);
  half.centroidsByLayout = new Map([['opening', [{ category: 'top', position: [0, 1], n_points: 30 }]]]);

  await state.setTissueSettings({ arrays: [{ key: 'spatial', tissue: true, y: 'up', micrometers: 4 }], scaleBar: true, image: 1 });
  [upper, lower] = heights(state.positionsArray);
  assert.ok(upper < lower, 'the view shows the section turned over');
  assert.equal(manager.getNormTransform('opening').turned, undefined);
  assert.equal(half.centroidsByLayout.has('opening'), false, 'the centroids of the section as it stood are let go');
  assert.equal(state.getScaleBarLengths().get('opening'), manager.getNormTransform('opening').scale / 4);

  // A read that fails leaves the settings and the view as they were.
  const { readEmbedding } = client;
  let fail = true;
  client.readEmbedding = (...args) => (fail ? Promise.reject(new Error('the disk is gone')) : readEmbedding.apply(client, args));
  const before = state.getTissueSettings();
  const shown = state.positionsArray;
  const turning = state.setTissueSettings(DEFAULT_TISSUE_SETTINGS);
  client.readEmbedding = (...args) => { const failing = fail; fail = false; return failing ? Promise.reject(new Error('the disk is gone')) : readEmbedding.apply(client, args); };
  await assert.rejects(turning, /the disk is gone/);
  assert.deepEqual(state.getTissueSettings(), before);
  assert.deepEqual(heights(state.positionsArray), heights(shown));

  await state.setTissueSettings({ ...DEFAULT_TISSUE_SETTINGS, scaleBar: false });
  assert.equal(state.getScaleBarLengths().size, 0);
});

/** Figures of the page's view, as its viewer presents it: the cells and the bar's length it was last given. */
function figuresOf(t, { state, client }) {
  const generations = new Map();
  let bar = state.getScaleBarLengths();
  state.on('tissue:changed', () => { bar = state.getScaleBarLengths(); });
  const camera = cameraRenderState([0, 0, 3]);
  const presented = () => {
    const positions = state.positionsArray;
    if (!generations.has(positions)) generations.set(positions, generations.size + 1);
    return {
      cameraState: { navigationMode: 'orbit', orbit: { radius: 3, targetRadius: 3, theta: 0, phi: Math.PI / 2, target: [0, 0, 0] }, freefly: { position: [0, 0, 3], yaw: 0, pitch: 0 } },
      dimensionLevel: 2, geometryGeneration: generations.get(positions), lodMembership: null, drawOrder: null, lodSizeMultiplier: 1,
      pointLayers: { readSizeMultiplier: 1, readEveryLevel: true }, renderState: camera,
    };
  };
  const viewer = {
    getAntialiasing: () => true, getCentroidFlags: () => ({ points: false, labels: false }), getLiveViewLabel: () => 'Live', getPointCount: () => N,
    getPresentedScaleBarLength: () => bar.get('opening') ?? null, getPresentedSmoke: () => null, getPresentedTissueImages: () => null, isBackdropBehind: () => false,
    getPresentedViewState: presented, getFigureConnectivityEdges: () => null, getSnapshotViews: () => [], getViewLayout: () => ({ mode: 'grid', liveViewHidden: false }),
    getViewName: () => null,
    withBorrowedViewData: (_viewId, read) => read({
      positions: state.positionsArray, colors: state.colorsArray, transparency: state.categoryTransparency, readProbes: null, pointCount: N, ...presented(),
    }),
  };
  const engine = createFigureExportEngine({ state, viewer, pagaOverlay: { planFor: async () => null } });
  /** The figure as an SVG, without when it was made. */
  const figure = async (signal = new AbortController().signal) => {
    const { blob } = await engine.renderFigure({
      axisLabelFontSizePx: 12, background: 'white', backgroundColor: '#ffffff', centroidLabelFontSizePx: 12, crop: null, depthSort3d: false, dpi: null,
      emphasizeSelection: false, exportAllViews: false, fontFamily: 'Arial, sans-serif', fontSizePx: 12, format: 'svg', height: 240, includeAxes: true,
      includeLegend: false, legendFontSizePx: 12, legendPosition: 'right', optimizedTargetCount: null, referenceGrid: null, selectionMutedOpacity: 0.15,
      showOrientation: true, sizeOf: 'plot', signal, strategy: 'full-vector', tickFontSizePx: 12, title: '', titleFontSizePx: 15, width: 320, xLabel: 'X', yLabel: 'Y',
    });
    return (await blob.text()).replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'now');
  };
  /** Hold the readings of coordinates that begin from now on; the answer lets them go, or fails them. */
  const hold = () => {
    const { readEmbedding } = client;
    const { promise, resolve } = Promise.withResolvers();
    client.readEmbedding = async (...args) => {
      const error = await promise;
      if (error) throw error;
      return readEmbedding.apply(client, args);
    };
    return error => { client.readEmbedding = readEmbedding; resolve(error); };
  };
  t.after(() => generations.clear());
  return { figure, hold };
}

test('a figure asked while a section is turned over is of the section after it, or as it stood when the turn fails', async t => {
  const page = await openSection(t);
  const { state } = page;
  await state.readTissue('spatial');
  const { figure, hold } = figuresOf(t, page);
  const turned = { arrays: [{ key: 'spatial', tissue: true, y: 'up', micrometers: 4 }], scaleBar: true, image: 1 };
  const standing = await figure();
  assert.match(standing, /<circle /);

  // Turned over, once the coordinates are read.
  let release = hold();
  let turning = state.setTissueSettings(turned);
  let asked = figure();
  assert.equal(await staysPending(asked), true, 'the figure waits for the turn');
  release();
  await turning;
  const over = await asked;
  assert.notEqual(over, standing);
  assert.equal(over, await figure(), 'the figure is of the section turned over: its cells, its axes and its bar');

  // The turn fails: the section stands as it stood.
  release = hold();
  turning = outcomeOf(state.setTissueSettings(DEFAULT_TISSUE_SETTINGS));
  asked = figure();
  assert.equal(await staysPending(asked), true);
  release(new Error('the disk is gone'));
  assert.match((await turning).error.message, /the disk is gone/);
  assert.equal(await asked, over);

  // A figure stopped meanwhile ends at once, and the turn goes on.
  release = hold();
  turning = state.setTissueSettings(DEFAULT_TISSUE_SETTINGS);
  const stop = new AbortController();
  asked = outcomeOf(figure(stop.signal));
  assert.equal(await staysPending(asked), true);
  stop.abort(new DOMException('stopped', 'AbortError'));
  assert.equal((await asked).error, stop.signal.reason);
  release();
  await turning;
  assert.equal(await figure(), standing);
});

test('a figure asked while the graphics are reset under a turn is of the section after it, once they are back', async t => {
  const page = await openSection(t);
  const { state } = page;
  await state.readTissue('spatial');
  const { figure } = figuresOf(t, page);
  const context = { lost: false };
  const graphics = followGraphics(() => context.lost);
  t.after(() => graphics.end());

  context.lost = true;
  const turning = state.setTissueSettings({ arrays: [{ key: 'spatial', tissue: true, y: 'up', micrometers: 4 }], scaleBar: true, image: 1 });
  assert.equal(await staysPending(turning), true, 'the plot shows nothing new without its graphics');
  const asked = figure();
  assert.equal(await staysPending(asked), true);
  context.lost = false;
  graphics.back();
  await turning;
  assert.equal(await asked, await figure());

  // Known not to come back, they are waited for no more: the cells are drawn without them.
  context.lost = true;
  const last = figure();
  assert.equal(await staysPending(last), true);
  graphics.gone();
  assert.match(await last, /<circle /);
  assert.match(await figure(), /<circle /, 'nor by the next figure');
});

test('a bar is the longest round length that fits, and none where the plane is not seen flat', () => {
  for (const [pixelsPerMicrometer, room, text, length] of [
    [0.2, 100, '500 µm', 100], [0.19, 100, '500 µm', 95], [0.21, 100, '200 µm', 42], [0.01, 100, '10 mm', 100], [3, 100, '20 µm', 60],
    [250, 100, '200 nm', 50], [1, 1000, '1 mm', 1000], [1e-5, 100, '10 m', 100],
  ]) {
    const bar = scaleBarOf(pixelsPerMicrometer, room);
    assert.equal(bar.text, text, `${pixelsPerMicrometer} px a µm in ${room} px`);
    assert.ok(Math.abs(bar.length - length) < 1e-9, `${bar.length}`);
  }
  for (const pixels of [0, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(scaleBarOf(pixels, 100), null);
  // A camera over the plane at distance 2, a pane of 400 × 200 with a field of view of 90 degrees: 50 px a unit.
  const mvp = Float32Array.from([0.5, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, 1.9, 2]);
  assert.equal(flatUnitLength(mvp, 400, 200), 50);
  const tilted = Float32Array.from(mvp);
  tilted[7] = 0.1;
  assert.equal(flatUnitLength(tilted, 400, 200), 0);
});
