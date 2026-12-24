/**
 * A figure of the volumetric smoke cloud (`components/smoke-figure.js`): the
 * view shows one cloud in place of its points, so the figure holds the cloud
 * the viewer draws again at the plot's pixels, none of what the screen does
 * not draw with it, and a record that says so. What the still itself is (the
 * screen's pixels) is `browser/figure-export.spec.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { figureSmokeOf, whileSmokeHolds } from '../assets/js/app/ui/modules/figure-export/components/smoke-figure.js';
import { stillImage } from '../assets/js/app/ui/modules/figure-export/utils/still-image.js';
import { assertFigureExportPayload } from '../assets/js/app/ui/modules/figure-export/figure-export-contract.js';
import { requestPlotPoints, requestPlotPointsAlone } from '../assets/js/app/ui/modules/figure-export/renderers/plot-points.js';
import { buildProvenanceDescription, buildProvenanceJson } from '../assets/js/app/ui/modules/figure-export/utils/figure-provenance.js';
import { followGraphics } from '../assets/js/rendering/graphics-return.js';
import { gridPayload } from './helpers/figure-payloads.mjs';
import { staysPending } from './helpers/settles.mjs';

class NodeImageData {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.data = new Uint8ClampedArray(width * height * 4);
  }
}
const previous = { ImageData: globalThis.ImageData, createImageBitmap: globalThis.createImageBitmap };
test.before(() => {
  globalThis.ImageData = NodeImageData;
  globalThis.createImageBitmap = async image => ({ width: image.width, height: image.height, image, closed: false, close() { this.closed = true; } });
});
test.after(() => Object.assign(globalThis, previous));

/** The cloud of a viewer that shows one, and the stills asked of it; `drawing` runs with each. */
function shownCloud({ maxSide = 4096, drawing = () => {} } = {}) {
  const asked = [];
  const viewer = {
    getPresentedSmoke: () => ({ maxSide, time: 3 }),
    drawSmokeStill: (still) => {
      asked.push(still);
      drawing(asked.length);
      return new Uint8Array(still.width * still.height * 4).fill(255);
    },
  };
  return { asked, cloud: figureSmokeOf(viewer) };
}

/** `gridPayload` showing `smoke`, as the engine publishes it. */
function smokePayload(smoke, changes = {}) {
  const payload = gridPayload({ referenceGrid: null, strategy: 'hybrid' });
  Object.assign(payload.views[0].data, { smoke, ...changes });
  payload.meta.views[0].smoke = smoke !== null;
  return payload;
}

test('a figure of the cloud carries it alone, says so, and is no set of circles', () => {
  assert.equal(figureSmokeOf({ getPresentedSmoke: () => null }), null, 'a view of points');
  const { cloud } = shownCloud();
  const payload = smokePayload(cloud);
  assert.doesNotThrow(() => assertFigureExportPayload(payload));
  // Nothing the screen does not draw with the cloud.
  assert.throws(() => assertFigureExportPayload(smokePayload(cloud, { centroidFlags: { labels: false, points: true } })), { code: 'figure-smoke-alone' });
  assert.doesNotThrow(() => assertFigureExportPayload(smokePayload(cloud, { centroidFlags: { labels: true, points: false } })), 'its centroid labels stay');
  assert.throws(() => assertFigureExportPayload(smokePayload({ maxSide: 0, draw() {} })), { code: 'figure-smoke' });
  for (const strategy of ['full-vector', 'optimized-vector']) {
    const circles = smokePayload(cloud);
    circles.options.strategy = strategy;
    circles.options.optimizedTargetCount = strategy === 'optimized-vector' ? 1000 : null;
    assert.throws(() => assertFigureExportPayload(circles), { code: 'figure-smoke-strategy' }, strategy);
  }
  // The record says what the panel is drawn as, and cannot say otherwise.
  const unsaid = smokePayload(cloud);
  unsaid.meta.views[0].smoke = false;
  assert.throws(() => assertFigureExportPayload(unsaid), { code: 'provenance-smoke' });
  assert.match(buildProvenanceDescription(payload.meta), /Drawn as a volumetric smoke cloud/);
  assert.match(JSON.parse(buildProvenanceJson(payload.meta, payload, 'svg')).views[0].drawnAs, /smoke cloud/);
  const points = smokePayload(null);
  assert.doesNotMatch(buildProvenanceDescription(points.meta), /smoke/);
  assert.equal('drawnAs' in JSON.parse(buildProvenanceJson(points.meta, points, 'svg')).views[0], false);
});

test('a plot of the cloud is the viewer\'s own still at the plot\'s pixels, over the figure\'s paper', async () => {
  const session = { request: async name => { throw new Error(`the cloud is drawn by the viewer, not by ${name}`); } };
  const draw = (cloud, changes = {}) => requestPlotPoints(session, {
    view: smokePayload(cloud).views[0], deviceWidth: 400, deviceHeight: 300, gpuPointSizeMax: 256, crop: null,
    background: 'custom', backgroundColor: '#ffffff', referenceGrid: null, highlightArray: null, emphasizeSelection: false,
    selectionMutedOpacity: 0.15, includeCentroidPoints: false, pageLayers: [], ...changes,
  });
  const { asked, cloud } = shownCloud();
  const whole = await draw(cloud);
  const sizes = ({ rasters }) => rasters.map(({ layer, raster }) => [layer, raster.width, raster.height]);
  assert.deepEqual([sizes(whole), whole.exact], [[['cells', 400, 300]], true]);
  const [{ smoke, paper, ...still }] = asked;
  assert.deepEqual(still, { width: 400, height: 300, ndcTransform: [1, 1, 0, 0] });
  assert.equal(smoke.time, 3, 'the cloud on screen when the figure was taken');
  assert.deepEqual(Array.from(paper), [1, 1, 1]);
  // A crop marches its part of the pane; what lies beneath, or no paper at all, shows through.
  await draw(cloud, { crop: { enabled: true, x: 0.5, y: 0, width: 0.5, height: 0.5 }, background: 'transparent' });
  assert.deepEqual(asked[1].ndcTransform, [0.5, 0.5, 0.5, 0.5]);
  assert.equal(asked[1].paper, null);
  // Past the largest target of the GPU the still keeps the plot's shape, to be scaled up to it.
  const small = shownCloud({ maxSide: 200 });
  const scaled = await draw(small.cloud);
  assert.deepEqual([sizes(scaled), scaled.exact], [[['cells', 200, 150]], false]);
  // An export stopped while the cloud was drawn closes what it was given.
  const stopped = new AbortController();
  let raster = null;
  const bitmap = globalThis.createImageBitmap;
  globalThis.createImageBitmap = async (image) => {
    raster = await bitmap(image);
    stopped.abort();
    return raster;
  };
  try {
    await assert.rejects(draw(cloud, { signal: stopped.signal }), { name: 'AbortError' });
  } finally {
    globalThis.createImageBitmap = bitmap;
  }
  assert.equal(raster.closed, true);
});

test('the preview\'s cloud is drawn in the turn it is asked for, before a setting can change it', async () => {
  const { asked, cloud } = shownCloud();
  const drawn = requestPlotPointsAlone({
    view: smokePayload(cloud).views[0], deviceWidth: 40, deviceHeight: 30, crop: null, background: 'white',
    backgroundColor: '#ffffff', referenceGrid: null, highlightArray: null, emphasizeSelection: false,
    selectionMutedOpacity: 0.15, includeCentroidPoints: false, pageLayers: [], signal: null,
  });
  assert.equal(asked.length, 1, 'no worker is asked for anything first');
  assert.equal((await drawn).exact, true);
});

test('a cloud that changed while its figure was made is taken again, and one whose graphics were reset is drawn once they are back', async t => {
  const fails = code => { throw Object.assign(new Error('no such cloud now'), { code }); };
  const draw = (cloud, signal = null) => requestPlotPointsAlone({
    view: smokePayload(cloud).views[0], deviceWidth: 40, deviceHeight: 30, crop: null, background: 'white',
    backgroundColor: '#ffffff', referenceGrid: null, highlightArray: null, emphasizeSelection: false,
    selectionMutedOpacity: 0.15, includeCentroidPoints: false, pageLayers: [], signal,
  });
  // Another filter: the cloud taken is gone, then its noise is made again, then it holds.
  const clouds = ['smoke-still-outdated', 'smoke-not-ready', null].map(code => shownCloud({ drawing: () => { if (code !== null) fails(code); } }));
  const taken = [];
  assert.equal((await whileSmokeHolds(() => { taken.push(clouds[taken.length]); return draw(taken.at(-1).cloud); })).exact, true);
  assert.equal(taken.length, 3);
  await assert.rejects(whileSmokeHolds(() => draw(shownCloud({ drawing: () => fails('smoke-still-target') }).cloud)), { code: 'smoke-still-target' });

  const context = { lost: false };
  const graphics = followGraphics(() => context.lost);
  t.after(() => graphics.end());
  const lost = shownCloud({ drawing: time => { if (time === 1) { context.lost = true; fails('webgl-context-lost'); } } });
  const drawn = draw(lost.cloud);
  assert.equal(await staysPending(drawn), true);
  context.lost = false;
  graphics.back();
  assert.equal((await drawn).exact, true);
  assert.equal(lost.asked.length, 2);
});

test('a still becomes an image: rows from the top, straight color, opaque over a paper', () => {
  // Two rows from the bottom: half-covered red below, nothing and full blue above.
  const still = Uint8Array.of(
    64, 0, 0, 128, 1, 1, 1, 1,
    0, 0, 0, 0, 0, 0, 255, 255
  );
  assert.deepEqual(Array.from(stillImage(still, 2, 2, false).data), [
    0, 0, 0, 0, 0, 0, 255, 255,
    128, 0, 0, 128, 255, 255, 255, 1,
  ]);
  // Over a paper the bytes are the picture's own.
  assert.deepEqual(Array.from(stillImage(Uint8Array.of(9, 8, 7, 254), 1, 1, true).data), [9, 8, 7, 255]);
  // Straight color goes back to the same premultiplied byte when the browser composites it.
  for (let alpha = 1; alpha <= 255; alpha++) {
    for (let value = 0; value <= alpha; value++) {
      const [straight] = stillImage(Uint8Array.of(value, 0, 0, alpha), 1, 1, false).data;
      if (Math.round((straight * alpha) / 255) !== value) assert.fail(`${value} at alpha ${alpha} became ${straight}`);
    }
  }
});
