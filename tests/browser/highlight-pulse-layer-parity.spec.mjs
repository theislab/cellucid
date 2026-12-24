/**
 * What moves over the cells (the highlight pulse, a flow) draws only the
 * layers over them.
 *
 * In Full quality highlights pulse, and a pulse frame does not draw the
 * whole pane, every point included. While they pulse, each pane's base layer
 * (backdrop, grid, points) is kept and reused
 * (`rendering/base-layer-cache.js`): a frame that only moves the pulse draws
 * the highlights and every layer over them (`rendering/pane-layers.js`; here a
 * PAGA graph, the centroids and the orbit anchor) over a copy of the
 * kept base. Such a frame must be the frame drawn whole, pixel for pixel: the
 * pulse is pinned to one phase, and the same frame is captured drawn whole and
 * drawn over the kept base, in one view and in a grid of two; then the same
 * under a vector field, held to the one picture reduced motion draws of it.
 *
 * With antialiasing on the scene target keeps every sample between frames,
 * and a pulse frame draws again only the samples the rings cover, which the
 * ring pass of the frame before marked in the stencil
 * (`rendering/pulse-sample-mask.js`). The pulse is pinned to one phase, then
 * moved to another without touching the base, and the frame drawn that way
 * must be the frame drawn whole at the second phase, pixel for pixel.
 */

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { loadSyntheticDataset } from './helpers/synthetic-dataset.mjs';

const FIXTURE_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}` +
  '&dataset=current-ui&acceptance=highlight-pulse-layer-parity-ci';
const POINT_COUNT = 40_000;

async function loadAtlas(page) {
  await page.goto(FIXTURE_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await loadSyntheticDataset(page, { pointCount: POINT_COUNT, pattern: 'atlas' });
}

/** Show a PAGA graph in every view: it lies over the highlights, so every pulse frame draws it. */
function showGraph(page) {
  return page.evaluate(async () => {
    const { PAGA_DEFAULT_STYLE, planPagaGraph } = await import('/assets/js/rendering/overlays/paga/paga-plan.js');
    const viewer = window._cellucidViewer;
    const groups = ['a', 'b', 'c'];
    const places = [[-0.4, -0.2, 0.1], [0.4, -0.1, 0], [0, 0.4, -0.1]];
    viewer.setPagaOverlay(new Map(['live', ...viewer.getSnapshotViews().map(view => view.id)].map(viewId => {
      const dimension = viewer.getViewDimension(viewId);
      return [viewId, planPagaGraph({
        record: {
          n: groups.length,
          connectivities: { a: Uint32Array.of(0, 1), b: Uint32Array.of(1, 2), w: Float32Array.of(1, 1) },
          tree: null,
          transitions: null,
        },
        categories: groups,
        centroids: groups.map((category, group) => ({ category, position: places[group].slice(0, dimension), n_points: 50 })),
        sizes: null,
        colors: [[220, 40, 40], [40, 170, 60], [60, 80, 220]],
        visibleCounts: null,
        style: PAGA_DEFAULT_STYLE,
        layoutKey: viewer.getViewLayoutKey(viewId),
        dimension,
      })];
    })));
  });
}

/**
 * Show a vector field in every view. With reduced motion a flow is one still
 * picture; once it is drawn, the overlays say that they move, as a flowing
 * field does, so that frame after frame draws the same picture.
 */
async function showFlow(page) {
  await page.evaluate(pointCount => {
    const viewer = window._cellucidViewer;
    const vectors = new Float32Array(pointCount * 3);
    for (let cell = 0; cell < pointCount; cell++) {
      vectors[cell * 3] = 0.02 * Math.sin(cell);
      vectors[cell * 3 + 1] = 0.02 * Math.cos(cell);
    }
    viewer.setVectorFieldData('flow', viewer.getViewLayoutKey('live'), {
      vectors, components: 3, cellCount: pointCount, maxMagnitude: 0.02,
    });
    viewer.setActiveVectorField('flow');
    viewer.setVectorFieldOverlayEnabled(true);
  }, POINT_COUNT);
  await expect.poll(() => page.evaluate(() => {
    const { animationCause, invalidated } = window._cellucidViewer.getFrameScheduleState();
    return { drawn: window._cellucidViewer.isVectorFieldDrawnIn('live'), animationCause, invalidated };
  })).toEqual({ drawn: true, animationCause: null, invalidated: false });
  await page.evaluate(async () => {
    const { OverlayManager } = await import('/assets/js/rendering/overlays/overlay-manager.js');
    OverlayManager.prototype.needsContinuousFrames = () => true;
  });
}

/**
 * 'pulse' once a pulse frame has been drawn, only the pulse is left, no
 * change still owes a frame (the cause of the last frame drawn alone says
 * nothing of that) and every pane's geometry is presented; otherwise what is
 * still under way, so a poll that times out names it.
 */
function onlyThePulseLeft(page) {
  return page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const schedule = viewer.getFrameScheduleState();
    const presented = viewer.isPresentedGeometrySettled();
    return schedule.lastCause === 'highlight' && schedule.animationCause === 'highlight' && !schedule.invalidated && presented
      ? 'pulse'
      : `${schedule.lastCause}/${schedule.animationCause}${schedule.invalidated ? '/invalidated' : ''}${presented ? '' : '/presenting'}`;
  });
}

/** Capture the frame drawn whole, then over the kept base, at one pulse phase. */
function compareLayers(page, label) {
  return page.evaluate(async ([name, timeout]) => {
    const { untilSamePixels, rendererOf } = await import('/tests/browser/helpers/settled-frame.mjs');
    const viewer = window._cellucidViewer;
    const gl = viewer.getGLContext();
    const frames = count => new Promise(resolve => {
      const step = () => (count-- <= 0 ? resolve() : requestAnimationFrame(step));
      requestAnimationFrame(step);
    });
    // Frames until the change made is drawn: the viewer clears its
    // invalidation when it draws the frame that shows it.
    const drawn = async () => {
      do {
        await frames(1);
      } while (viewer.getFrameScheduleState().invalidated);
    };
    const capture = async caching => {
      viewer.setBaseLayerCaching(caching);
      if (caching) {
        // Frames until a pulse frame has reused the base (pulse-only frames
        // are paced: ambient-frame-pacing.js); then the next one is captured.
        // As many animation frames as that takes: on a slow renderer the
        // pulse's frames are far apart, and a count of animation frames runs
        // out before them, leaving a frame that has reused nothing.
        const startReused = viewer.getBaseLayerStats().basesReused;
        do {
          await frames(1);
        } while (viewer.getBaseLayerStats().basesReused < startReused + 3);
      } else {
        await drawn();
      }
      const width = gl.drawingBufferWidth;
      const height = gl.drawingBufferHeight;
      const pixels = new Uint8Array(width * height * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return { pixels, width };
    };
    // While the two differ both are drawn again, until they are the same
    // bytes or the suite's bound runs out (`untilSamePixels`): a software renderer may
    // run a program's first draws on other code than its later ones.
    let before = null;
    let after = null;
    const { verdict, report } = await untilSamePixels({
      draw: async () => {
        const whole = await capture(false);
        before = viewer.getBaseLayerStats();
        const layered = await capture(true);
        after = viewer.getBaseLayerStats();
        return [whole.pixels, layered.pixels];
      },
      width: gl.drawingBufferWidth,
      timeout,
      renderer: rendererOf(gl),
      label: name,
    });
    return {
      lit: report.lit,
      verdict,
      reused: after.basesReused - before.basesReused,
      drawn: after.basesDrawn - before.basesDrawn,
    };
  }, [label, test.info().config.metadata.expectTimeoutMs]);
}

test('a pulse frame over the kept base is the frame drawn whole', async ({ page }) => {
  test.setTimeout(300_000);
  await loadAtlas(page);
  await test.step('nothing is kept while highlights do not pulse', async () => {
    const stats = await page.evaluate(async () => {
      const viewer = window._cellucidViewer;
      const frames = count => new Promise(resolve => {
        const step = () => (count-- <= 0 ? resolve() : requestAnimationFrame(step));
        requestAnimationFrame(step);
      });
      const start = viewer.getBaseLayerStats();
      viewer.setPointSize(5);
      // Frames until the change made is drawn: the viewer clears its
      // invalidation when it draws the frame that shows it.
      do {
        await frames(1);
      } while (viewer.getFrameScheduleState().invalidated);
      return { start, still: viewer.getBaseLayerStats() };
    });
    expect(stats.still.basesDrawn).toBe(stats.start.basesDrawn);
  });
  await page.evaluate(pointCount => {
    const viewer = window._cellucidViewer;
    const state = window._cellucidState;
    // The kept base serves single-sampled frames (base-layer-cache.js).
    viewer.setAntialiasing(false);
    viewer.setAdaptiveLOD(false);
    viewer.setHighlightAnimationTime(12.375);
    const cells = new Uint32Array(Math.floor(pointCount / 13));
    for (let i = 0; i < cells.length; i++) cells[i] = i * 13;
    state.addHighlightDirect({ type: 'annotation', label: 'pulse', cellIndices: cells });
  }, POINT_COUNT);
  await showGraph(page);
  await expect.poll(() => onlyThePulseLeft(page)).toBe('pulse');

  const single = await compareLayers(page, 'one view: kept base vs whole frame');
  expect(single.drawn).toBeGreaterThanOrEqual(1);
  expect(single.reused).toBeGreaterThanOrEqual(3);
  expect(single.lit).toBeGreaterThan(1_000);
  expect(single.verdict).toBeNull();

  // A grid of two views: each pane keeps its own base.
  await page.evaluate(() => document.getElementById('split-keep-view-btn').click());
  await expect.poll(() => page.evaluate(() => window._cellucidViewer.getSnapshotViews().length)).toBe(1);
  await showGraph(page);
  await expect.poll(() => onlyThePulseLeft(page)).toBe('pulse');
  const grid = await compareLayers(page, 'grid: kept bases vs whole frame');
  expect(grid.drawn).toBeGreaterThanOrEqual(2);
  expect(grid.reused).toBeGreaterThanOrEqual(3);
  expect(grid.verdict).toBeNull();

  // A flow over the still cells, without the pulse (reduced motion stops it).
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await showFlow(page);
  const flow = await compareLayers(page, 'a flow: kept bases vs whole frame');
  expect(flow.reused).toBeGreaterThanOrEqual(3);
  expect(flow.verdict).toBeNull();
});

/**
 * With antialiasing on: the frame drawn whole at `phase`, against the frame
 * drawn under the rings after the pulse moved from `from` to `phase`.
 */
function compareMaskedSamples(page, from, phase, label) {
  return page.evaluate(async ({ from, phase, label: name, timeout }) => {
    const { untilSamePixels, rendererOf } = await import('/tests/browser/helpers/settled-frame.mjs');
    const viewer = window._cellucidViewer;
    const gl = viewer.getGLContext();
    const frames = count => new Promise(resolve => {
      const step = () => (count-- <= 0 ? resolve() : requestAnimationFrame(step));
      requestAnimationFrame(step);
    });
    // Frames until the change made is drawn: the viewer clears its
    // invalidation when it draws the frame that shows it.
    const drawn = async () => {
      do {
        await frames(1);
      } while (viewer.getFrameScheduleState().invalidated);
    };
    // Frames until `count` more panes were drawn under their rings (pulse-only
    // frames are paced: ambient-frame-pacing.js).
    // As many animation frames as that takes: a count of them runs out on a
    // slow renderer and the frame read is not one drawn under its rings.
    const maskedFrames = async count => {
      const start = viewer.getBaseLayerStats().panesMasked;
      do {
        await frames(1);
      } while (viewer.getBaseLayerStats().panesMasked < start + count);
    };
    const read = () => {
      const width = gl.drawingBufferWidth;
      const height = gl.drawingBufferHeight;
      const pixels = new Uint8Array(width * height * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return { pixels, width };
    };
    // While the two differ both are drawn again, until they are the same
    // bytes or the suite's bound runs out (`untilSamePixels`): a software renderer may
    // run a program's first draws on other code than its later ones.
    let before = null;
    let after = null;
    const { verdict, report } = await untilSamePixels({
      draw: async () => {
        viewer.setHighlightAnimationTime(phase);
        viewer.setBaseLayerCaching(false);
        await drawn();
        const whole = read();
        before = viewer.getBaseLayerStats();
        // Caching on draws one whole frame (the change invalidates it), then
        // frames under the rings: at `from`, and then at `phase`.
        viewer.setHighlightAnimationTime(from);
        viewer.setBaseLayerCaching(true);
        await maskedFrames(3);
        viewer.setHighlightAnimationTime(phase);
        await maskedFrames(3);
        const masked = read();
        after = viewer.getBaseLayerStats();
        return [whole.pixels, masked.pixels];
      },
      width: gl.drawingBufferWidth,
      timeout,
      renderer: rendererOf(gl),
      label: name,
    });
    return {
      lit: report.lit,
      verdict,
      masked: after.panesMasked - before.panesMasked,
      basesDrawn: after.basesDrawn - before.basesDrawn,
      multisampled: viewer.getAntialiasing(),
    };
  }, { from, phase, label, timeout: test.info().config.metadata.expectTimeoutMs });
}

test('an antialiased pulse frame drawn only under its rings is the frame drawn whole', async ({ page }) => {
  test.setTimeout(300_000);
  await loadAtlas(page);
  const available = await page.evaluate(() => window._cellucidViewer.isAntialiasingAvailable());
  test.skip(!available, 'This device cannot multisample.');
  await page.evaluate(pointCount => {
    const viewer = window._cellucidViewer;
    const state = window._cellucidState;
    viewer.setAntialiasing(true);
    viewer.setAdaptiveLOD(false);
    viewer.setHighlightAnimationTime(12.375);
    const cells = new Uint32Array(Math.floor(pointCount / 13));
    for (let i = 0; i < cells.length; i++) cells[i] = i * 13;
    state.addHighlightDirect({ type: 'annotation', label: 'pulse', cellIndices: cells });
  }, POINT_COUNT);
  await showGraph(page);
  await expect.poll(() => onlyThePulseLeft(page)).toBe('pulse');

  // Two phases far apart in the glow (0.83 and 0.15 of full).
  const single = await compareMaskedSamples(page, 11.6, 12.375, 'one view: under the rings vs whole');
  expect(single.multisampled).toBe(true);
  expect(single.basesDrawn).toBe(0);
  expect(single.masked).toBeGreaterThanOrEqual(6);
  expect(single.lit).toBeGreaterThan(1_000);
  expect(single.verdict).toBeNull();

  // A grid of two views: each pane is marked and drawn on its own.
  await page.evaluate(() => document.getElementById('split-keep-view-btn').click());
  await expect.poll(() => page.evaluate(() => window._cellucidViewer.getSnapshotViews().length)).toBe(1);
  await showGraph(page);
  await expect.poll(() => onlyThePulseLeft(page)).toBe('pulse');
  const grid = await compareMaskedSamples(page, 11.6, 12.375, 'grid: under the rings vs whole');
  expect(grid.masked).toBeGreaterThanOrEqual(6);
  expect(grid.verdict).toBeNull();
});
