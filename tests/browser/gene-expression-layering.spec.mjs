import { expect, test } from './helpers/test.mjs';

import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { loadSyntheticDataset } from './helpers/synthetic-dataset.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { pageRenderer, untilSame } from './helpers/settled-frame.mjs';

/**
 * The layers of a field's colors, each drawn over the ones below it at every
 * level of detail, culled or not. A gene's cells that do not express it are the neutral no-value gray
 * (`writeContinuousColors`, alpha byte BENEATH_ALPHA_BYTE), and they are
 * drawn beneath the expressing cells (`HighPerfRenderer`, two passes over the
 * same points): in 2D by blending order, in 3D at every depth tie. Held
 * against a reference that draws the expressing cells alone: every pixel a
 * red expressing cell paints there it also paints with the gray cells drawn,
 * at full detail and at every forced level of detail, culled or not. With
 * Small groups on top a categorical field's groups are layers too
 * (`RAISED_ALPHA_BYTE` and below, `high-perf/grouped-cell-index.js`): every
 * pixel a group paints with the larger ones hidden, it paints with them shown.
 */

const POINT_COUNT = 1_000_000;
/**
 * A layer's cells: every `every`-th one a layer above it does not hold; the last holds the rest. Each layer lacks a
 * channel that every layer under it has (red has no green, yellow no blue), so a pixel shows it, or one over it, where
 * that channel is dark: a dot's soft edge and its shaded rim are no brighter there over a lower layer than over the
 * white page.
 */
const GENE = [
  { every: 97, rgb: [230, 20, 20], byte: 255 },
  { every: 1, rgb: [200, 200, 200], byte: 254 },
];
const GROUPS = [
  { every: 97, rgb: [230, 20, 20], byte: 251 },
  { every: 7, rgb: [230, 230, 20], byte: 252 },
  { every: 1, rgb: [220, 220, 220], byte: 255 },
];
/** Wide enough that a cell overlaps its neighbors: at the size a dataset opens with, most cells are a pixel of their own. */
const POINT_SIZE = 5;

async function open(page) {
  await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  await loadSyntheticDataset(page, { pointCount: POINT_COUNT, pattern: 'atlas' });
}

/**
 * Publish the layout and the sparse gene's colors. 2D: the view is made a 2D
 * view (`setViewEmbedding`), drawn without depth. 3D: a flat sheet facing the
 * camera (the orbit looks down -z), so every overlap is a depth tie; on a
 * sheet seen at an angle, an overlap is a real difference in depth, which the
 * nearer cell wins whatever its color.
 */
function publish(page, dimension, layers) {
  return page.evaluate(({ dimension, layers, pointSize }) => {
    const viewer = window._cellucidViewer;
    viewer.setAntialiasing(false);
    viewer.setPointSize(pointSize);
    // White, so that a gray cell beneath a red cell's soft edge can only make the pixel redder: the grid's lines
    // are darker than a gray cell, and the edge over one would be counted as covered.
    viewer.setBackground('white');
    const source = viewer.getPositions();
    const sourceDimension = viewer.getViewDimension('live');
    const n = source.length / sourceDimension;
    const positions = new Float32Array(n * dimension);
    for (let cell = 0; cell < n; cell++) {
      positions[cell * dimension] = source[cell * sourceDimension];
      positions[cell * dimension + 1] = source[cell * sourceDimension + 1];
      // 3D: a flat sheet, so every overlap is a depth tie.
      if (dimension === 3) positions[cell * dimension + 2] = 0;
    }
    viewer.updatePositions(positions, dimension);
    viewer.setViewEmbedding('live', { dimension, layoutKey: `layering-${dimension}d` });
    if (dimension === 3) {
      const camera = viewer.getViewCameraState('live');
      viewer.setViewCameraState('live', {
        ...camera,
        navigationMode: 'orbit',
        orbit: { ...camera.orbit, theta: Math.PI / 2, phi: Math.PI / 2 },
      });
    }
    const colors = new Uint8Array(n * 4);
    const layerOf = new Uint8Array(n);
    for (let cell = 0; cell < n; cell++) {
      layerOf[cell] = layers.findIndex(({ every }) => cell % every === 0);
      const { rgb, byte } = layers[layerOf[cell]];
      colors.set([...rgb, byte], cell * 4);
    }
    window.__layering = { layerOf, n };
    viewer.updateColors(colors);
  }, { dimension, layers, pointSize: POINT_SIZE });
}

async function settled(page) {
  // A frame drawn after the change, then nothing left to draw.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect.poll(() => page.evaluate(() => {
    const viewer = window._cellucidViewer;
    return viewer.getFrameScheduleState().settled && viewer.isPresentedGeometrySettled();
  }), { timeout: 120_000 }).toBe(true);
}

/** Pixels where a cell of a layer, or of one over it, shows: the channel that layer lacks is dark, and red is not. */
function pixelsOf(page, lacks) {
  return page.evaluate(lacks => {
    const gl = window._cellucidViewer.getGLContext();
    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    const pixels = new Uint8Array(width * height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const shown = [];
    for (let at = 0; at < pixels.length; at += 4) {
      if (pixels[at + lacks] < 90 && pixels[at] > pixels[at + lacks] + 10) shown.push(at >> 2);
    }
    return shown;
  }, lacks);
}

/** Show the cells of the first `count` layers alone (the reference), or every cell. */
function showLayers(page, count) {
  return page.evaluate(count => {
    const { n, layerOf } = window.__layering;
    const visible = new Uint8Array(n);
    for (let cell = 0; cell < n; cell++) visible[cell] = layerOf[cell] < count ? 1 : 0;
    window._cellucidViewer.updateTransparency(visible);
  }, count);
}

const CASES = [
  { title: 'a sparse gene\'s expressing cells are drawn above its grey cells', layers: GENE, upper: [{ color: 'red', lacks: 1 }] },
  { title: 'with small groups on top each group is drawn above every larger one', layers: GROUPS, upper: [{ color: 'red', lacks: 1 }, { color: 'yellow', lacks: 2 }] },
];
for (const { title, layers, upper } of CASES) for (const dimension of [2, 3]) {
  test(`${dimension}D: ${title}, at every level of detail`, async ({ page }) => {
    test.setTimeout(600_000);
    await open(page);
    await publish(page, dimension, layers);
    await settled(page);
    // The camera the new layout settled on, pinned for every capture (a
    // camera that still moved between two captures would shift the cells).
    const camera = await page.evaluate(() => JSON.stringify(window._cellucidViewer.getViewCameraState('live')));
    const cameraNow = () => page.evaluate(() => JSON.stringify(window._cellucidViewer.getViewCameraState('live')));
    const levels = await page.evaluate(() => window._cellucidViewer.getLODLevelCount());
    const renderer = await pageRenderer(page);
    const states = [
      { lod: false, culling: false, level: -1 },
      { lod: true, culling: true, level: 0 },
      { lod: true, culling: false, level: Math.floor(levels / 2) },
      { lod: true, culling: true, level: levels - 1 },
    ];
    for (const state of states) {
      await page.evaluate(({ lod, culling, level }) => {
        const viewer = window._cellucidViewer;
        viewer.setAdaptiveLOD(lod);
        viewer.setFrustumCulling(culling);
        if (lod) viewer.setForceLOD(level);
      }, state);
      await page.evaluate(camera => window._cellucidViewer.setViewCameraState('live', JSON.parse(camera)), camera);
      for (const [layer, { color, lacks }] of upper.entries()) {
        const label = `${dimension}D, ${color}, ${JSON.stringify(state)}`;
        // The reference (this layer and those over it alone) and the layered
        // frame are the two sides of one change (the lower layers shown),
        // both drawn again each round on a software renderer until they
        // agree (`helpers/settled-frame.mjs`).
        const { verdict, captures } = await untilSame({
          draw: async () => {
            await showLayers(page, layer + 1);
            await settled(page);
            const referenceCamera = await cameraNow();
            const reference = await pixelsOf(page, lacks);
            await showLayers(page, layers.length);
            await settled(page);
            const layered = new Set(await pixelsOf(page, lacks));
            return { reference, referenceCamera, layeredCamera: await cameraNow(), covered: reference.filter(pixel => !layered.has(pixel)).length };
          },
          compare: ({ reference, covered }) => (covered === 0 ? null : `${label}: ${covered} of ${reference.length} ${color} pixels covered from below`),
          timeout: test.info().config.metadata.expectTimeoutMs,
          renderer,
        });
        expect(captures.layeredCamera, `${label}: the camera moved between the captures`).toBe(captures.referenceCamera);
        // Not vacuous: full detail shows every cell of the layer (about
        // 10,000 of the red); the coarsest level about 10 of its 1,000
        // cells, drawn larger.
        expect(captures.reference.length, label).toBeGreaterThan(state.level === -1 ? 500 : 20);
        expect(verdict).toBeNull();
      }
    }
  });
}
