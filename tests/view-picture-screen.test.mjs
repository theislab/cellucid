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

// A PNG header saying 640 × 457 (`pngSidesOf` reads the IHDR width and height).
function pngBytes(width, height) {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

/**
 * `drawn`: the vector field each panel of the figure draws, as its record of
 * its panels says it (`figure-export-engine.js`: a field only in a panel of
 * an embedding it is bound to), one entry a panel.
 */
function setUp({ overlayOn = true, drawn: drawnFields = [overlayOn ? 'velocity' : null], caption = null, panes = [{ viewId: 'live', visibleCssLeft: 300, visibleCssTop: 0, visibleCssWidth: 700, visibleCssHeight: 500 }] } = {}) {
  const drawn = [];
  const glcanvas = { width: 2000, height: 1000, getBoundingClientRect: () => ({ width: 1000, height: 500 }) };
  const overlay = { checked: overlayOn };
  const field = { value: 'velocity' };
  const documentRef = {
    getElementById: id => ({ glcanvas, 'velocity-overlay-enabled': overlay, 'velocity-field': field })[id] ?? null,
    createElement: () => {
      const out = { width: 0, height: 0 };
      out.getContext = () => ({
        drawImage: (...args) => drawn.push(args),
        measureText: text => ({ width: text.length * 8 }),
        fillRect: () => {},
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
    getShowConnectivity: () => false,
    hasConnectivityData: () => false,
  };
  const state = { pointCount: 3696, getActiveViewId: () => 'live' };
  let figureCalls = 0;
  const metadata = { views: drawnFields.map((vectorField, at) => ({ id: at === 0 ? 'live' : `v${at}`, vectorField, paga: null })) };
  const getFigureExport = () => ({
    renderFigure: async () => {
      figureCalls++;
      return { blob: new Blob([pngBytes(700, 500)]), plot: { width: 600, height: 480 }, metadata };
    },
    renderExportPicture: async () => {
      figureCalls++;
      return { blob: new Blob([pngBytes(700, 500)]), notes: [], plot: null, asked: { width: 700 }, dpi: 300, metadata };
    },
  });
  // The camera path's interface says which caption is on screen.
  const reads = createViewReads({ state, viewer, documentRef, getFigureExport, shownCaption: () => caption });
  return { reads, drawn, glcanvas, figureCalls: () => figureCalls };
}

const previousFrame = globalThis.requestAnimationFrame;
test.before(() => { globalThis.requestAnimationFrame = callback => setTimeout(callback, 0); });
test.after(() => { globalThis.requestAnimationFrame = previousFrame; });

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

test('a camera path\'s caption on screen is drawn on a screen picture and named; a figure picture says it leaves it out', async () => {
  const { reads, drawn } = setUp({ caption: 'Beta cells' });
  const screen = await reads.picture({ source: 'screen', width: 640, height: 480, legend: false }, { signal: new AbortController().signal });
  assert.deepEqual(drawn.filter(call => call[0] === 'fillText').map(call => call[1]), ['Beta cells']);
  assert.deepEqual(screen.notes, ['The camera path is playing; its caption "Beta cells" is drawn as on screen.']);
  const figure = await reads.picture({ width: 640, height: 480, legend: true }, {});
  assert.match(figure.notes.join('\n'), /caption "Beta cells" on screen; a figure leaves captions out/);
  assert.throws(() => createViewReads({ state: {}, viewer: {}, documentRef: null, getFigureExport: () => null }), /caption on screen/);
});

test('a view not on screen is refused with what to do', async () => {
  const hidden = setUp({ panes: [] });
  await assert.rejects(
    hidden.reads.picture({ source: 'screen', width: 640, height: 480, legend: false }, {}),
    /not on the screen now.*source "figure"/,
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

test('the catalog offers the screen picture', () => {
  const action = getActionCatalog().get('view.picture');
  assert.deepEqual(action.params.properties.source.enum, ['figure', 'screen', 'export']);
  assert.equal(action.params.properties.source.default, 'figure');
});
