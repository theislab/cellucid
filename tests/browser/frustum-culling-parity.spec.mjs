/**
 * Frustum culling only skips work: a culled frame is the unculled frame.
 *
 * Points are stored in the draw order of their tree, and a culled frame draws
 * ranges of that storage in storage order, so it blends translucent points in
 * exactly the order the unculled frame does. (The store adopts its tree's
 * order once, when the tree first exists; from then on the order is the same
 * with culling on or off, which is what this compares.)
 */

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { loadSyntheticDataset } from './helpers/synthetic-dataset.mjs';

const FIXTURE_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}` +
  '&dataset=current-ui&acceptance=frustum-culling-parity-ci';
// Large enough that the spatial index splits the cloud into many leaves.
const POINT_COUNT = 60_000;

test('a culled frame draws exactly the pixels of an unculled one', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.goto(FIXTURE_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await loadSyntheticDataset(page, { pointCount: POINT_COUNT, pattern: 'atlas' });

  const result = await page.evaluate(async ([pointCount, timeout]) => {
    const { untilSamePixels, readViewerPixels, rendererOf } = await import('/tests/browser/helpers/settled-frame.mjs');
    const viewer = window._cellucidViewer;
    const gl = viewer.getGLContext();
    const frames = count => new Promise(resolve => {
      const step = () => (count-- <= 0 ? resolve() : requestAnimationFrame(step));
      requestAnimationFrame(step);
    });
    // Pixels are compared only once nothing is still animating: a backdrop
    // crossfade (a 3-D dataset replacing a 2-D one moves the studio surface
    // from dots to floor) would otherwise differ between the two captures.
    const settled = async () => {
      // Settled, not merely still: a frame still owed (a draw order that
      // waits its turn to be adopted, one a frame) asks for another frame
      // without an animation, and a capture taken before it compares a
      // pane drawn in its previous order. Frame by frame, as long as the
      // renderer takes: the test's timeout is the fence.
      while (!viewer.getFrameScheduleState().settled) await frames(1);
    };
    const capture = async culling => {
      viewer.setAdaptiveLOD(false);
      viewer.setFrustumCulling(culling);
      viewer.setPointSize(6);
      // Each change asks for its frame: the scene is not settled until the
      // frames showing them are drawn.
      await settled();
      return readViewerPixels(viewer);
    };
    // A scattered hidden/shown pattern makes any culling path that reads the
    // wrong point's transparency visible in the pixels.
    viewer.updateTransparency(
      Uint8Array.from({ length: pointCount }, (_, index) => (index % 3 === 0 ? 0 : 1))
    );
    // Build the tree and let the store adopt its order first. The tree is
    // built in a worker, so it lands whenever it lands: a frame drawn before
    // the store adopted its order overlaps translucent points in another
    // order, and comparing it with one drawn after measures the adoption,
    // not culling. Culling runs only on an adopted order, so wait for it
    // (the store asks for its own frames once the tree lands), as long as
    // the worker takes: a count of frames runs out on a slow runner, and a
    // clock is the same guess in other units.
    await capture(true);
    const adopted = () => viewer.getHPRenderer().getStats('live').frustumCulled === true
      && viewer.isPresentedGeometrySettled();
    while (!adopted()) await frames(1);
    await settled();
    // Unculled, then culled. While the two differ both are drawn again,
    // until they are the same bytes or the suite's bound runs out
    // (`untilSamePixels`): a software renderer may run a program's first draws on
    // other code than its later ones.
    const { verdict, report } = await untilSamePixels({
      draw: async () => [await capture(false), await capture(true)],
      width: gl.drawingBufferWidth,
      timeout,
      renderer: rendererOf(gl),
      label: 'culled vs unculled',
    });
    const stats = viewer.getHPRenderer().getStats('live');
    return { lit: report.lit, verdict, culled: stats.frustumCulled === true };
  }, [POINT_COUNT, test.info().config.metadata.expectTimeoutMs]);

  expect(result.culled).toBe(true);
  expect(result.lit).toBeGreaterThan(1_000);
  // Same points, same camera, culled or not: the same pixels.
  expect(result.verdict).toBeNull();
});
