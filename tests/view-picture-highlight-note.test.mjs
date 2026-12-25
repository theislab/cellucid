/**
 * A screen picture says what it draws over the coloring: an agent that
 * highlighted cells, then colored by NANOS3 and read its screen picture, must
 * not take the highlight's cyan, drawn over the gene's viridis, for "the
 * bright cyan patches are the cells with high NANOS3". Any picture says when
 * Level of detail left cells out of it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createViewReads } from '../assets/js/app/reads/views.js';
import { SCREEN_FRAME_VIEWER, figureFrame, keptFrames } from './helpers/picture-frames.mjs';

function pngBytes(width, height) {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

const CELLS = 219731;
/** A highlight of the first `cells` cells, and what the view draws from: every cell shown and placed unless given. */
const highlightOf = cells => new Uint8Array(CELLS).fill(255, 0, cells);
const drawnFrom = ({ transparency = new Uint8Array(CELLS).fill(1), positions = new Float32Array(CELLS * 2), lodMembership = null } = {}) =>
  (viewId, read) => read({ geometryGeneration: 1, dimensionLevel: 2, transparency, positions, lodMembership });

function screenReads({ page, cells, smoke = null, level = null, drawn = {} }) {
  const glcanvas = { width: 1000, height: 500, getBoundingClientRect: () => ({ width: 1000, height: 500 }) };
  const documentRef = {
    getElementById: id => (id === 'glcanvas' ? glcanvas : null),
    createElement: () => {
      const out = { width: 0, height: 0 };
      out.getContext = () => ({ drawImage: () => {} });
      out.toBlob = done => done(new Blob([pngBytes(out.width, out.height)]));
      return out;
    },
  };
  const viewer = {
    // Every view shows a layout (a file with no embedding is another test's).
    hasLayout: () => true,
    getPresentedLayout: () => ({ panes: [{ viewId: 'live', cssLeft: 0, cssTop: 0, cssWidth: 1000, cssHeight: 500, visibleCssLeft: 0, visibleCssTop: 0, visibleCssWidth: 1000, visibleCssHeight: 500 }] }),
    getLiveViewLabel: () => 'NANOS3', getSnapshotViews: () => [], getLiveViewHidden: () => false, getViewName: () => null,
    getShowConnectivity: () => false, hasConnectivityData: () => false, getPresentedCentroidLabels: () => [], getPresentedSmoke: () => smoke, getPresentedTissueImages: () => null,
    ...SCREEN_FRAME_VIEWER,
    getPresentedViewState: viewId => ({ ...SCREEN_FRAME_VIEWER.getPresentedViewState(viewId), lodMembership: level }),
    withBorrowedViewData: drawnFrom(drawn),
  };
  const state = {
    pointCount: CELLS, highlightArray: highlightOf(cells), getActiveViewId: () => 'live', getDatasetGeneration: () => 1,
    getActivePage: () => page, getHighlightedCellCountForPage: () => cells,
  };
  return createViewReads({ state, viewer, documentRef, getFigureExport: () => null, shownCaption: () => null, boxes: keptFrames() });
}

const previous = { requestAnimationFrame: globalThis.requestAnimationFrame, document: globalThis.document };
test.before(() => {
  globalThis.requestAnimationFrame = callback => setTimeout(callback, 0);
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
});
test.after(() => { Object.assign(globalThis, previous); });

test('a screen picture says the highlighted cells are drawn in the highlight\'s color, not the coloring\'s', async () => {
  const reads = screenReads({ page: { id: 'p2', name: 'Germ cells' }, cells: 10993 });
  const out = await reads.picture({ source: 'screen', width: 800, height: 600, legend: false }, { signal: new AbortController().signal });
  assert.deepEqual(out.notes, ['The 10,993 cells highlighted on page "Germ cells" are drawn over the coloring in the highlight\'s color: their color there is the highlight\'s, not the coloring\'s.']);
  const one = await screenReads({ page: { id: 'p2', name: 'One' }, cells: 1 }).picture({ source: 'screen', width: 800, height: 600, legend: false }, {});
  assert.match(one.notes[0], /^The 1 cell highlighted on page "One" is drawn/);
});

test('a screen picture says which highlighted cells its view does not draw, and why', async () => {
  const page = { id: 'p2', name: 'QC' };
  const noteOf = async drawn => (await screenReads({ page, cells: 1322, drawn }).picture({ source: 'screen', width: 800, height: 600, legend: false }, {})).notes;
  // A map computed on the kept cells gives the flagged ones no place: none of them is in the picture.
  const positions = new Float32Array(CELLS * 2).fill(NaN, 0, 1322 * 2);
  assert.deepEqual(await noteOf({ positions }), ['Of the 1,322 cells highlighted on page "QC", View 1 draws none (1,322 have no place in its embedding).']);
  const transparency = new Uint8Array(CELLS).fill(1).fill(0, 1000, 1322);
  assert.deepEqual(await noteOf({ transparency }), ['Of the 1,322 cells highlighted on page "QC", View 1 draws 1,000 (322 are hidden by its filters), over the coloring in the highlight\'s color: their color there is the highlight\'s, not the coloring\'s.']);
  assert.deepEqual(await noteOf({ positions: new Float32Array(CELLS * 2).fill(NaN, 0, 2), transparency }), ['Of the 1,322 cells highlighted on page "QC", View 1 draws 999 (1 has no place in its embedding, 322 are hidden by its filters), over the coloring in the highlight\'s color: their color there is the highlight\'s, not the coloring\'s.']);
});

test('a picture of the smoke cloud says it is a cloud, in which no highlighted cell is marked', async () => {
  const reads = screenReads({ page: { id: 'p2', name: 'Germ cells' }, cells: 10993, smoke: {} });
  const out = await reads.picture({ source: 'screen', width: 800, height: 600, legend: false }, { signal: new AbortController().signal });
  assert.equal(out.notes.length, 1);
  assert.match(out.notes[0], /smoke cloud.*highlighted cells are not marked/);
});

test('a figure picture and an export picture say it too: the figure draws the highlight as the screen does', async () => {
  const figureExport = {
    renderFigure: async () => ({ blob: new Blob([pngBytes(700, 500)]), plot: { width: 600, height: 480 }, frame: figureFrame({ width: 600, height: 480 }) }),
    renderExportPicture: async () => ({ blob: new Blob([pngBytes(700, 500)]), notes: [], plot: { width: 600, height: 480 }, frame: figureFrame({ width: 600, height: 480 }), asked: { width: 700 }, dpi: 300, metadata: { views: [{ id: 'live', vectorField: null, paga: null, edges: null }] } }),
  };
  const state = { pointCount: 10, highlightArray: Uint8Array.of(255, 255, 255, 255, 255, 255, 255, 0, 0, 0), getActiveViewId: () => 'live', getActivePage: () => ({ id: 'p2', name: 'Germ cells' }), getHighlightedCellCountForPage: () => 7 };
  const viewer = { hasLayout: () => true, getLiveViewLabel: () => 'x', getSnapshotViews: () => [], getLiveViewHidden: () => false, getViewName: () => null, getCentroidLabelSize: () => 11, getShowConnectivity: () => false, hasConnectivityData: () => false, getPresentedCentroidLabels: () => [], getPresentedSmoke: () => null, getPresentedTissueImages: () => null, getPresentedViewState: () => ({ lodMembership: { admittedCount: 2, pointCount: 10 } }), withBorrowedViewData: (viewId, read) => read({ dimensionLevel: 2, transparency: new Uint8Array(10).fill(1), positions: new Float32Array(20), lodMembership: { indices: Uint32Array.of(3, 9) } }) };
  const documentRef = { getElementById: () => null, createElement: () => ({ getContext: () => ({ drawImage: () => {} }), toBlob: done => done(new Blob([pngBytes(1, 1)])) }) };
  const reads = createViewReads({ state, viewer, documentRef, getFigureExport: () => figureExport, shownCaption: () => null, boxes: keptFrames() });
  const previousBitmap = globalThis.createImageBitmap;
  globalThis.createImageBitmap = async () => ({ width: 700, height: 500, close() {} });
  try {
    const figure = await reads.picture({ width: 640, height: 480, legend: true }, { signal: new AbortController().signal });
    // Level of detail leaves cells off the screen, never out of a figure.
    assert.ok(!figure.notes.some(note => /Level of detail/.test(note)));
    assert.match(figure.notes.at(-1), /^The 7 cells highlighted on page "Germ cells" are drawn over the coloring/);
    const exported = await reads.picture({ source: 'export', width: 1000, height: 1000, legend: true }, { signal: new AbortController().signal });
    assert.ok(!exported.notes.some(note => /Level of detail/.test(note)));
    assert.match(exported.notes.at(-1), /^The 7 cells highlighted on page "Germ cells"/);
  } finally {
    globalThis.createImageBitmap = previousBitmap;
  }
});

test('a screen picture says how many cells Level of detail left out', async () => {
  const reads = screenReads({ page: null, cells: 0, level: { admittedCount: 1562, pointCount: 11769 } });
  const out = await reads.picture({ source: 'screen', width: 800, height: 600, legend: false }, {});
  assert.deepEqual(out.notes, ['Level of detail is on: the screen draws 1,562 of the 11,769 cells. A figure (source "figure") draws every cell.']);
});

test('nothing highlighted, nothing said', async () => {
  for (const reads of [screenReads({ page: { id: 'p1', name: 'Page 1' }, cells: 0 }), screenReads({ page: null, cells: 0 })]) {
    const out = await reads.picture({ source: 'screen', width: 800, height: 600, legend: false }, {});
    assert.deepEqual(out.notes, []);
  }
});
