/**
 * `view.picture` takes `source: 'screen'`, the view's pane as the screen
 * shows it (the overlay and a camera path's caption included), and a figure
 * picture taken while an overlay or a caption is on says so: a figure
 * picture leaves them out, so an agent tuning the vector field overlay would
 * do it blind and leave a flow blown to white.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createViewReads } from '../assets/js/app/reads/views.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { beginViewsChange } from '../assets/js/app/state/managers/views-change.js';
import { IDENTITY, figureFrame, keptFrames } from './helpers/picture-frames.mjs';
import { yieldToMacrotask } from '../assets/js/utils/yield-macrotask.js';

// A PNG header saying 640 × 457 (`pngSidesOf` reads the IHDR width and height).
function pngBytes(width, height) {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

/** How many frames the page has drawn. */
let frames = 0;

/**
 * `drawn`: the vector field each panel of the figure draws, as its record of
 * its panels says it (`figure-export-engine.js`: a field only in a panel of
 * an embedding it is bound to), one entry a panel.
 */
/**
 * The live view's pane fills the canvas (CSS 1000 × 500); the sidebar covers
 * its left 300. Three cells, at CSS x 100 (under the sidebar), 500 and 900.
 */
function setUp({ overlayOn = true, drawn: drawnFields = [overlayOn ? 'velocity' : null], caption = null, names = [], panes = [{ viewId: 'live', cssLeft: 0, cssTop: 0, cssWidth: 1000, cssHeight: 500, visibleCssLeft: 300, visibleCssTop: 0, visibleCssWidth: 700, visibleCssHeight: 500 }], uncheckedFrames = 0, arrivesAfter = 0 } = {}) {
  const drawn = [];
  const firstFrame = frames;
  const glcanvas = { width: 2000, height: 1000, getBoundingClientRect: () => ({ width: 1000, height: 500 }) };
  const overlay = { checked: overlayOn };
  const field = { value: 'velocity' };
  const styles = { fontFamily: 'Inter', fontSize: '14px', color: 'rgb(17, 24, 39)', webkitTextStrokeColor: 'rgb(255, 255, 255)' };
  const labelLayer = { firstElementChild: {}, ownerDocument: { defaultView: { getComputedStyle: () => styles } } };
  const documentRef = {
    getElementById: id => ({ glcanvas, 'label-layer': labelLayer, 'velocity-overlay-enabled': overlay, 'velocity-field': field })[id] ?? null,
    createElement: () => {
      const out = { width: 0, height: 0 };
      out.getContext = () => ({
        drawImage: (...args) => { drawn.push(args); drawnAt = frames - firstFrame; },
        measureText: text => ({ width: text.length * 8 }),
        fillRect: () => {},
        strokeText: (...args) => drawn.push(['strokeText', ...args]),
        beginPath() {}, stroke() {},
        moveTo: (...args) => drawn.push(['moveTo', ...args]),
        lineTo: (...args) => drawn.push(['lineTo', ...args]),
        fillText: (...args) => drawn.push(['fillText', ...args]),
      });
      out.toBlob = (done, type) => {
        assert.equal(type, 'image/png');
        done(new Blob([pngBytes(out.width, out.height)]));
      };
      return out;
    },
  };
  const viewer = {
    // Every view shows a layout (a file with no embedding is another test's).
    hasLayout: () => true,
    getPresentedLayout: () => ({ panes }),
    getLiveViewLabel: () => 'cell_type',
    getSnapshotViews: () => [],
    getLiveViewHidden: () => false,
    getViewName: () => null,
    getCentroidLabelSize: () => 11,
    getShowConnectivity: () => false,
    hasConnectivityData: () => false,
    getPresentedSmoke: () => null,
    getPresentedTissueImages: () => null,
    getPresentedCentroidLabels: () => names,
    getPresentedViewState: () => ({ renderState: { mvpMatrix: IDENTITY }, lodMembership: null }),
    // The checks of a frame's targets are read `uncheckedFrames` frames later, and the scene drawn again after.
    getFrameScheduleState: () => ({ deferredWebGLChecks: { labels: frames - firstFrame <= uncheckedFrames ? ['scene target'] : [] } }),
    // What the view is to show already is drawn whole in frame `arrivesAfter`.
    getArrivingIn: () => frames - firstFrame < arrivesAfter ? 'backdrop-fade' : null,
    withBorrowedViewData: (viewId, read) => read({
      positions: Float32Array.of(-0.8, 0, 0, 0, 0.8, 0), transparency: Uint8Array.of(1, 1, 1), geometryGeneration: 1, dimensionLevel: 2,
    }),
  };
  const state = {
    pointCount: 3, getActiveViewId: () => 'live', getDatasetGeneration: () => 1,
    cellIdentity: { originalValues: positions => ({ cells: [...positions] }) },
  };
  const boxes = keptFrames({ state, viewer });
  let figureCalls = 0;
  let drawnAt = null;
  const metadata = { views: drawnFields.map((vectorField, at) => ({ id: at === 0 ? 'live' : `v${at}`, vectorField, paga: null })) };
  const getFigureExport = () => ({
    renderFigure: async () => {
      figureCalls++;
      return { blob: new Blob([pngBytes(700, 500)]), plot: { width: 600, height: 480 }, frame: figureFrame({ width: 600, height: 480 }), metadata };
    },
    renderExportPicture: async () => {
      figureCalls++;
      return { blob: new Blob([pngBytes(700, 500)]), notes: [], plot: null, asked: { width: 700 }, dpi: 300, metadata };
    },
  });
  // The camera path's interface says which caption is on screen.
  const reads = createViewReads({ state, viewer, documentRef, getFigureExport, shownCaption: () => caption, boxes });
  return { reads, boxes, drawn, glcanvas, figureCalls: () => figureCalls, drawnAt: () => drawnAt };
}

const previous = { requestAnimationFrame: globalThis.requestAnimationFrame, document: globalThis.document };
/** The page, which draws frames while it is visible. */
const pageShown = Object.assign(new EventTarget(), { visibilityState: 'visible' });
/** What the page runs in its next frame. */
let inFrame = [];
function drawFrame() {
  if (pageShown.visibilityState !== 'visible') return;
  frames += 1;
  for (const callback of inFrame.splice(0)) callback();
}
test.before(() => {
  globalThis.requestAnimationFrame = callback => { if (inFrame.push(callback) === 1) setTimeout(drawFrame, 0); };
  globalThis.document = pageShown;
});
test.after(() => { Object.assign(globalThis, previous); });

test('source "screen" is the view\'s pane of the canvas after a frame, fitted into the box asked for', async () => {
  const { reads, drawn, glcanvas, figureCalls } = setUp();
  const out = await reads.picture({ source: 'screen', width: 640, height: 480, legend: false }, { signal: new AbortController().signal });
  // The pane right of the sidebar (CSS 300..1000 of 1000) on a canvas of two pixels per CSS pixel.
  assert.deepEqual(drawn, [[glcanvas, 600, 0, 1400, 1000, 0, 0, 640, 457]]);
  assert.equal(out.width, 640);
  assert.equal(out.height, 457);
  assert.deepEqual(out.plot, { width: 640, height: 457 });
  assert.equal(out.view, 'View 1');
  assert.deepEqual(out.notes, []);
  assert.equal(figureCalls(), 0);
  assert.equal(typeof out.png, 'string');
});

test('the names the screen shows on the plot are drawn on its picture where they stand, each over its line, page elements though they are', async () => {
  // CSS 650, 250 is the middle of the pane right of the sidebar (300..1000 × 0..500), pictured at half its size.
  const { reads, drawn } = setUp({ names: [
    { text: 'NK cells', x: 650, y: 250, line: null },
    { text: 'pDC', x: 650, y: 290, line: { from: { x: 640, y: 330 }, to: { x: 648, y: 298 } } },
  ] });
  await reads.picture({ source: 'screen', width: 350, height: 250, legend: false }, { signal: new AbortController().signal });
  assert.deepEqual(drawn.slice(1), [
    ['moveTo', 170, 165], ['lineTo', 174, 149],
    ['strokeText', 'NK cells', 175, 125], ['fillText', 'NK cells', 175, 125], ['strokeText', 'pDC', 175, 145], ['fillText', 'pDC', 175, 145],
  ]);
});

test('a frame drawn while what the views show changes is not pictured: the first one after the change is', async () => {
  const { reads, drawnAt } = setUp();
  const { requestAnimationFrame } = globalThis;
  let end = beginViewsChange();
  // The change under way ends in a task of its own; another begins and ends within the first frame waited for.
  setTimeout(() => {
    end();
    end = beginViewsChange();
    globalThis.requestAnimationFrame = callback => requestAnimationFrame(() => {
      globalThis.requestAnimationFrame = requestAnimationFrame;
      callback();
      beginViewsChange()();
    });
    end();
  }, 0);
  await reads.picture({ source: 'screen', width: 640, height: 480, legend: false }, { signal: new AbortController().signal });
  assert.equal(drawnAt(), 2);
});

test('a frame whose targets are still unchecked is not pictured: the one drawn after its checks are read is', async () => {
  const picture = async uncheckedFrames => {
    const screen = setUp({ uncheckedFrames });
    await screen.reads.picture({ source: 'screen', width: 640, height: 480, legend: false }, { signal: new AbortController().signal });
    return screen.drawnAt();
  };
  assert.equal(await picture(0), 1, 'an ordinary picture is of the next frame');
  assert.equal(await picture(2), 4, 'read at the third frame, drawn again at the fourth');
  // Its caller stopping it ends the wait.
  const stop = new AbortController();
  const { reads, drawnAt } = setUp({ uncheckedFrames: Infinity });
  const waiting = reads.picture({ source: 'screen', width: 640, height: 480, legend: false }, { signal: stop.signal });
  setTimeout(() => stop.abort(), 5);
  await assert.rejects(waiting, { name: 'AbortError' });
  assert.equal(drawnAt(), null);
});

test('what the view is to show already is pictured once its frames have brought it', async () => {
  const { reads, drawnAt } = setUp({ arrivesAfter: 4 });
  await reads.picture({ source: 'screen', width: 640, height: 480, legend: false }, { signal: new AbortController().signal });
  assert.equal(drawnAt(), 4);
});

test('a picture of the screen is refused, with what to do, where the browser draws nothing of the page: from the start, or while it waits', async () => {
  const refused = { name: 'ActionRefused', code: 'viewer-draws-nothing', message: /source "figure"/ };
  const picture = () => setUp({ arrivesAfter: 1000 }).reads.picture({ source: 'screen', width: 640, height: 480, legend: false }, { signal: new AbortController().signal });
  const hide = () => {
    pageShown.visibilityState = 'hidden';
    pageShown.dispatchEvent(new Event('visibilitychange'));
  };
  try {
    const before = frames;
    const waiting = picture();
    while (frames < before + 2) await yieldToMacrotask();
    hide();
    await assert.rejects(waiting, refused);
    await assert.rejects(picture(), refused);
  } finally {
    // Shown again, the page draws the frame that waited.
    pageShown.visibilityState = 'visible';
    drawFrame();
  }
});

test('a screen picture is numbered; a box drawn on it holds the cells the pane showed there, none from under the sidebar', async () => {
  const { reads, boxes } = setUp();
  const out = await reads.picture({ source: 'screen', width: 640, height: 480, legend: false }, { signal: new AbortController().signal });
  assert.equal(out.picture, 1);
  // The picture is the pane right of the sidebar (CSS 300 to 1000): the cells at 500 and 900, not the one at 100.
  assert.deepEqual([...await boxes.cellsIn({ picture: out.picture, left: 0, top: 0, right: 1, bottom: 1 })], [1, 2]);
  // Its left half is CSS 300 to 650.
  assert.deepEqual([...await boxes.cellsIn({ picture: out.picture, left: 0, top: 0, right: 0.5, bottom: 1 })], [1]);
  const figure = await reads.picture({ width: 640, height: 480, legend: true }, {});
  assert.equal(figure.picture, 2, 'every picture of one view has a number of its own');
});

test('a camera path\'s caption on screen is drawn on a screen picture and named; a figure picture says it leaves it out', async () => {
  const { reads, drawn } = setUp({ caption: 'Beta cells' });
  const screen = await reads.picture({ source: 'screen', width: 640, height: 480, legend: false }, { signal: new AbortController().signal });
  assert.deepEqual(drawn.filter(call => call[0] === 'fillText').map(call => call[1]), ['Beta cells']);
  assert.deepEqual(screen.notes, ['The camera path is playing; its caption "Beta cells" is drawn as on screen.']);
  const figure = await reads.picture({ width: 640, height: 480, legend: true }, {});
  assert.match(figure.notes.join('\n'), /caption "Beta cells" on screen; a figure leaves captions out/);
  assert.throws(() => createViewReads({ state: {}, viewer: {}, documentRef: null, getFigureExport: () => null }), { code: 'view-reads-caption' });
});

test('a view not on screen is refused with what to do', async () => {
  const hidden = setUp({ panes: [] });
  await assert.rejects(
    hidden.reads.picture({ source: 'screen', width: 640, height: 480, legend: false }, {}),
    { code: 'view-not-on-screen' },
  );
});

test('a figure picture that draws the flow says it is drawn as arrows, and how to see the particles; one that draws none says nothing of it', async () => {
  const { reads, figureCalls } = setUp({ overlayOn: true });
  const out = await reads.picture({ width: 640, height: 480, legend: true }, {});
  assert.equal(figureCalls(), 1);
  assert.doesNotMatch(out.notes.join('\n'), /not exported/);
  assert.match(out.notes.join('\n'), /The vector field velocity is drawn as arrows on a grid.*source "screen" shows its moving particles/);
  const off = setUp({ overlayOn: false });
  const plain = await off.reads.picture({ width: 640, height: 480, legend: true }, {});
  assert.doesNotMatch(plain.notes.join('\n'), /source "screen"/);
  // The overlay is on, and the view shows an embedding the field is not bound to: the figure draws no arrows there
  // (nor does the screen), so the picture says none.
  const unbound = setUp({ overlayOn: true, drawn: [null] });
  const elsewhere = await unbound.reads.picture({ width: 640, height: 480, legend: true }, {});
  assert.doesNotMatch(elsewhere.notes.join('\n'), /vector field/);
});

test('an export picture says the flow is drawn as arrows once, where any of its panels draws it', async () => {
  const previousBitmap = globalThis.createImageBitmap;
  globalThis.createImageBitmap = async () => ({ width: 700, height: 500, close() {} });
  try {
    const both = await setUp({ drawn: ['velocity', null, 'velocity'] }).reads.picture({ source: 'export', width: 1000, height: 1000, legend: true }, {});
    assert.equal(both.notes.filter(note => /The vector field velocity is drawn as arrows/.test(note)).length, 1);
    const none = await setUp({ drawn: [null, null] }).reads.picture({ source: 'export', width: 1000, height: 1000, legend: true }, {});
    assert.doesNotMatch(none.notes.join('\n'), /vector field/);
  } finally {
    globalThis.createImageBitmap = previousBitmap;
  }
});

test('the catalog offers the screen picture and the figure page\'s', () => {
  const action = getActionCatalog().get('view.picture');
  assert.deepEqual(action.params.properties.source.enum, ['figure', 'screen', 'export', 'page']);
  assert.equal(action.params.properties.source.default, 'figure');
});
