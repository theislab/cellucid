/**
 * A kept view draws a reduced level exactly as the live view draws it.
 *
 * Both draw the level's prefix of the geometry's stored draw order (the
 * snapshot from its own color store, gathered into the same order), so a
 * snapshot of the live view, at the same reduced level and camera, must
 * produce the live view's pixels byte for byte -- with and without frustum
 * culling, and with translucent points, whose blend order would expose any
 * change in draw order. No path draws through an element buffer.
 */

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { loadSyntheticDataset } from './helpers/synthetic-dataset.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';

const FIXTURE_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}` +
  '&dataset=current-ui&acceptance=snapshot-compact-lod-parity-ci';
// Large enough that the spatial index builds a deep ladder of reduced levels.
const POINT_COUNT = 60_000;
const REDUCED_LEVEL = 6;

test('a snapshot draws a reduced LOD level with the live view pixels and no element-buffer gather', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.goto(FIXTURE_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  await loadSyntheticDataset(page, { pointCount: POINT_COUNT, pattern: 'atlas' });
  await page.locator('#split-keep-view-btn').click();
  await expect
    .poll(() => page.evaluate(
      () => window._cellucidViewer.getSnapshotViews().length,
    ))
    .toBe(1);

  const result = await page.evaluate(async ({ pointCount, level, timeout }) => {
    const { untilSame, readViewerPixels, rendererOf } = await import('/tests/browser/helpers/settled-frame.mjs');
    const { comparePixels, pixelParityVerdict } = await import('/tests/browser/helpers/pixel-parity.mjs');
    const viewer = window._cellucidViewer;
    const gl = viewer.getGLContext();
    const snapshotId = viewer.getSnapshotViews()[0].id;
    const frames = count => new Promise(resolve => {
      const step = () => (count-- <= 0 ? resolve() : requestAnimationFrame(step));
      requestAnimationFrame(step);
    });
    const draws = { arrays: 0, elements: 0 };
    const drawArrays = gl.drawArrays;
    const drawElements = gl.drawElements;
    // Point draws only: the grid and other overlays draw other primitives.
    gl.drawArrays = function countedDrawArrays(...args) {
      if (args[0] === gl.POINTS) draws.arrays += 1;
      return drawArrays.apply(this, args);
    };
    gl.drawElements = function countedDrawElements(...args) {
      if (args[0] === gl.POINTS) draws.elements += 1;
      return drawElements.apply(this, args);
    };

    // A scattered per-point visibility pattern makes any wrong source-order
    // alpha lookup visible in the pixels (a wrong index hides or shows a
    // different point). Both views receive the same alpha, and the same camera.
    const alpha = new Uint8Array(pointCount);
    for (let index = 0; index < pointCount; index++) {
      alpha[index] = (((index * 2654435761) >>> 0) % 1000) < 700 ? 1 : 0;
    }
    viewer.updateTransparency(alpha);
    viewer.updateSnapshotAttributes(snapshotId, { transparency: alpha });
    viewer.setPointSize(6);
    viewer.setAdaptiveLOD(true);
    viewer.setForceLOD(level);

    // Pixels are compared only once nothing is still animating: a backdrop
    // crossfade (a 3-D dataset replacing a 2-D one moves the studio surface
    // from dots to floor) would otherwise differ between the two captures.
    const settled = async () => {
      // Settled, not merely still: a frame still owed (a draw order that
      // waits its turn to be adopted, one a frame) asks for another frame
      // without an animation, and a capture taken before it compares a
      // pane drawn in its previous order. And drawn from its final geometry:
      // a level is drawn by rank before its tree has landed from the worker,
      // and the tree's order overlaps fogged points otherwise, which no frame
      // owes until it lands. Frame by frame, as long as the renderer takes:
      // the test's timeout is the fence.
      while (!(viewer.getFrameScheduleState().settled && viewer.isPresentedGeometrySettled())) await frames(1);
    };
    // The snapshot takes the live camera only once the live camera is final:
    // publishing the synthetic dataset starts a zoom that eases toward its
    // target over frames, and a copy taken mid-ease (seconds of frames on a
    // slow renderer, microseconds on hardware) gives the two views cameras
    // that differ in the last digits and a handful of edge pixels.
    await settled();
    viewer.setViewCameraState(snapshotId, viewer.getViewCameraState('live'));
    const cameraOf = viewId => JSON.stringify(viewer.getViewCameraState(viewId));
    if (cameraOf(snapshotId) !== cameraOf('live')) {
      throw new Error(`The snapshot did not take the live camera: ${cameraOf(snapshotId)} vs ${cameraOf('live')}`);
    }
    const capture = async (viewId, culling) => {
      viewer.setFrustumCulling(culling);
      viewer.setViewLayout('single', viewId);
      await frames(4);
      // A capture is of the forced level: until there are levels a view draws
      // full detail (level -1).
      while (viewer.getRendererStats(viewId).lodLevel !== level) await frames(1);
      await settled();
      draws.arrays = 0;
      draws.elements = 0;
      // One more invalidated frame, counted alone.
      viewer.setPointSize(6);
      await frames(1);
      const counted = { ...draws };
      const width = gl.drawingBufferWidth;
      await settled();
      const pixels = readViewerPixels(viewer);
      const stats = viewer.getRendererStats(viewId);
      return {
        camera: cameraOf(viewId),
        counted,
        lodLevel: stats.lodLevel,
        pixels,
        visiblePoints: stats.visiblePoints,
        width,
      };
    };
    // The live view, then the kept view. While the two differ both are drawn
    // again, until they are the same bytes or the suite's bound runs out
    // (`untilSame`): a software renderer may run a program's first draws on other code
    // than its later ones. A failure says how many pixels differ, by how
    // much, and where the first few are: whether whole points moved (a
    // camera or order difference) or only edges of points changed.
    const out = {};
    for (const culling of [false, true]) {
      const mode = culling ? 'culled' : 'direct';
      let report = null;
      const { verdict, captures } = await untilSame({
        draw: async () => {
          const live = await capture('live', culling);
          return { live, snapshot: await capture(snapshotId, culling) };
        },
        compare: ({ live, snapshot }) => pixelParityVerdict(report = comparePixels(live.pixels, snapshot.pixels, live.width), mode),
        timeout,
        renderer: rendererOf(gl),
      });
      const { live, snapshot } = captures;
      out[mode] = {
        verdict,
        lit: report.lit,
        camerasMatch: live.camera === snapshot.camera,
        cameras: live.camera === snapshot.camera ? null : { live: live.camera, snapshot: snapshot.camera },
        liveLod: live.lodLevel,
        liveVisible: live.visiblePoints,
        snapshotDraws: snapshot.counted,
        snapshotLod: snapshot.lodLevel,
        snapshotVisible: snapshot.visiblePoints,
      };
    }
    gl.drawArrays = drawArrays;
    gl.drawElements = drawElements;
    return out;
  }, { pointCount: POINT_COUNT, level: REDUCED_LEVEL, timeout: test.info().config.metadata.expectTimeoutMs });

  for (const mode of ['direct', 'culled']) {
    const outcome = result[mode];
    expect(outcome.liveLod).toBe(REDUCED_LEVEL);
    expect(outcome.snapshotLod).toBe(REDUCED_LEVEL);
    expect(outcome.snapshotVisible).toBe(outcome.liveVisible);
    expect(outcome.liveVisible).toBeLessThan(POINT_COUNT);
    expect(outcome.lit).toBeGreaterThan(1_000);
    // The two views were drawn with the same camera, to the digit.
    expect(outcome.camerasMatch, `${mode}: ${JSON.stringify(outcome.cameras)}`).toBe(true);
    // Same data, same camera, same order: the same pixels.
    expect(outcome.verdict).toBeNull();
  }
  // Without culling a reduced level is one sequential draw of the stored
  // prefix: the snapshot issues no indexed point draw at all.
  expect(result.direct.snapshotDraws.elements).toBe(0);
  expect(result.direct.snapshotDraws.arrays).toBeGreaterThan(0);
});
