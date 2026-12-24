/**
 * The image of a tissue in a figure (`components/tissue-image-figure.js`):
 * the figure carries what the view shows, its record says so and cannot say
 * otherwise, and a plot asks the viewer for the image at the plot's own
 * pixels, drawn again when the browser resets the graphics that draw it. That
 * the image lies under the cells it belongs to, on the screen and
 * in both formats, is `browser/tissue-section.spec.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { drawPlotTissueImages, figureTissueImagesOf } from '../assets/js/app/ui/modules/figure-export/components/tissue-image-figure.js';
import { assertFigureExportPayload } from '../assets/js/app/ui/modules/figure-export/figure-export-contract.js';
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
  globalThis.createImageBitmap = async image => image;
});
test.after(() => Object.assign(globalThis, previous));

/** The images of a viewer that shows some at half strength, and the stills asked of it; `drawing` runs with each. */
function shownImages({ strength = 0.5, maxSide = 4096, drawing = () => {} } = {}) {
  const asked = [];
  const shown = { strength, images: [] };
  const images = figureTissueImagesOf({
    getPresentedTissueImages: () => ({ shown, maxSide, tone: [0.44, 0.3, 0.44] }),
    drawTissueStill: async (of, still) => {
      asked.push({ of, ...still });
      drawing(asked.length);
      return new Uint8Array(still.width * still.height * 4).fill(128);
    },
  }, 'live');
  return { asked, images, shown };
}

/** `gridPayload` showing `images`, as the engine publishes it. */
function tissuePayload(images, said = images?.strength ?? null) {
  const payload = gridPayload({ referenceGrid: null });
  payload.views[0].data.tissueImages = images;
  payload.meta.views[0].tissueImage = said;
  return payload;
}

test('a figure carries the images its view shows, and its record says how strong they are drawn', () => {
  assert.equal(figureTissueImagesOf({ getPresentedTissueImages: () => null }, 'live'), null);
  const payload = tissuePayload(shownImages().images);
  assert.doesNotThrow(() => assertFigureExportPayload(payload));
  assert.match(buildProvenanceDescription(payload.meta), /Tissue image under the cells at 50%/);
  assert.equal(JSON.parse(buildProvenanceJson(payload.meta, payload, 'svg')).views[0].tissueImage, 0.5);

  const none = tissuePayload(null);
  assert.doesNotThrow(() => assertFigureExportPayload(none));
  assert.doesNotMatch(buildProvenanceDescription(none.meta), /Tissue/);
  assert.equal('tissueImage' in JSON.parse(buildProvenanceJson(none.meta, none, 'svg')).views[0], false);

  assert.throws(() => assertFigureExportPayload(tissuePayload(shownImages().images, null)), { code: 'provenance-tissue-image' });
  const whole = { strength: 1, maxSide: 10, tone: null, draw() {} };
  assert.doesNotThrow(() => assertFigureExportPayload(tissuePayload(whole)), 'an image not read yet has no color');
  for (const broken of [{ strength: 0 }, { maxSide: 0 }, { draw: null }, { tone: [0, 0] }, { tone: [0, 0, 2] }]) {
    assert.throws(() => assertFigureExportPayload(tissuePayload({ ...whole, ...broken })), { code: 'figure-tissue-images' });
  }
});

test('a plot has the images at its own pixels, and past the device\'s largest picture as near them as it goes', async () => {
  const source = { x: 0, y: 0, width: 400, height: 200, viewportWidth: 400, viewportHeight: 200 };
  const renderState = { mvpMatrix: new Float32Array(16) };
  const { asked, images, shown } = shownImages({ maxSide: 1000 });
  const signal = new AbortController().signal;
  const whole = await drawPlotTissueImages({ images, renderState, source, deviceWidth: 800, deviceHeight: 400, signal });
  const reduced = await drawPlotTissueImages({ images, renderState, source, deviceWidth: 4000, deviceHeight: 2000, signal });
  assert.deepEqual(asked.map(({ width, height }) => [width, height]), [[800, 400], [1000, 500]]);
  assert.deepEqual([whole.exact, reduced.exact], [true, false]);
  assert.equal(asked[0].of, shown);
  assert.deepEqual(asked[0].ndcTransform, [1, 1, 0, 0]);
  assert.equal(asked[0].signal, signal, 'a figure stopped stops the reading of its images');
  assert.deepEqual([whole.raster.width, reduced.raster.width], [800, 1000]);
});

test('images whose graphics are reset while they are drawn are drawn again once they are back, and their figure can be stopped meanwhile', async t => {
  const context = { lost: false };
  const graphics = followGraphics(() => context.lost);
  t.after(() => graphics.end());
  const lose = () => {
    context.lost = true;
    throw Object.assign(new Error('The graphics were reset.'), { code: 'webgl-context-lost' });
  };
  const source = { x: 0, y: 0, width: 400, height: 200, viewportWidth: 400, viewportHeight: 200 };
  const plot = { renderState: { mvpMatrix: new Float32Array(16) }, source, deviceWidth: 800, deviceHeight: 400 };

  const { asked, images } = shownImages({ drawing: time => { if (time === 1) lose(); } });
  const drawn = drawPlotTissueImages({ ...plot, images, signal: new AbortController().signal });
  assert.equal(await staysPending(drawn), true);
  assert.equal(asked.length, 1, 'nothing is asked of graphics that are away');
  context.lost = false;
  graphics.back();
  assert.deepEqual([(await drawn).raster.width, asked.length], [800, 2]);

  const stop = new AbortController();
  const stopped = drawPlotTissueImages({ ...plot, images: shownImages({ drawing: lose }).images, signal: stop.signal });
  assert.equal(await staysPending(stopped), true);
  stop.abort(new DOMException('stopped', 'AbortError'));
  await assert.rejects(stopped, error => error === stop.signal.reason);

  // Not to come back: the figure fails, and says why.
  const failing = shownImages({ drawing: lose });
  const failed = drawPlotTissueImages({ ...plot, images: failing.images, signal: null });
  assert.equal(await staysPending(failed), true);
  graphics.gone();
  await assert.rejects(failed);
  assert.equal(failing.asked.length, 0);
});
