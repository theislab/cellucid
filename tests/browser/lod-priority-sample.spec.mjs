/**
 * Levels of detail draw a uniform random sample of the cells.
 *
 * Every reduced level admits cells in their priority order
 * (`data/cell-priority.js`), so the cells a level draws are exactly the first
 * cells of that order, and they cover the cloud and its colors in the
 * proportions all cells do, within sampling error. At full detail the level
 * draws every cell, in the same stored order as with LOD off, so the two
 * frames are the same picture.
 */

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { loadSyntheticDataset } from './helpers/synthetic-dataset.mjs';

const FIXTURE_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}` +
  '&dataset=current-ui&acceptance=lod-priority-sample-ci';
const POINT_COUNT = 200_000;
const LEVELS = [0, 4, 9, 14];

test('every reduced level is the priority prefix and draws the population; full detail is the LOD-off frame', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.goto(FIXTURE_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await loadSyntheticDataset(page, { pointCount: POINT_COUNT, pattern: 'atlas' });

  const result = await page.evaluate(async ({ pointCount, levels, timeout }) => {
    const { untilSamePixels, readViewerPixels, rendererOf } = await import('/tests/browser/helpers/settled-frame.mjs');
    const { buildPriorityOrder } = await import('/assets/js/data/cell-priority.js');
    const viewer = window._cellucidViewer;
    const state = window._cellucidState;
    const renderer = viewer.getHPRenderer();
    const gl = viewer.getGLContext();
    const frames = count => new Promise(resolve => {
      const step = () => (count-- <= 0 ? resolve() : requestAnimationFrame(step));
      requestAnimationFrame(step);
    });
    // Frame by frame, as long as the renderer takes: the test's timeout is the fence.
    const settled = async () => {
      while (!viewer.getFrameScheduleState().settled) await frames(1);
    };
    const capture = async () => {
      await frames(4);
      await settled();
      return readViewerPixels(viewer);
    };
    viewer.setFrustumCulling(false);
    viewer.setAdaptiveLOD(true);
    const dimension = state.positionsDimension;
    // The levels are built in a worker: as long as it takes.
    while (!(renderer.spatialIndices.get(dimension)?.lodLevels.length > 0)) await frames(1);
    const index = renderer.spatialIndices.get(dimension);

    // What each level should hold, and what the whole cloud holds: an 8 x 8
    // grid over the first two axes, and six color buckets.
    const positions = state.positionsArray;
    const colors = state.colorsArray;
    let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
    for (let cell = 0; cell < pointCount; cell++) {
      const x = positions[cell * dimension];
      const y = positions[cell * dimension + 1];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    const boxOf = cell => {
      const bx = Math.min(7, Math.floor(((positions[cell * dimension] - minX) / (maxX - minX || 1)) * 8));
      const by = Math.min(7, Math.floor(((positions[cell * dimension + 1] - minY) / (maxY - minY || 1)) * 8));
      return by * 8 + bx;
    };
    const bucketOf = cell => {
      const r = colors[cell * 4]; const g = colors[cell * 4 + 1]; const b = colors[cell * 4 + 2];
      return (r >= g ? 1 : 0) + (g >= b ? 2 : 0) + (b >= r ? 4 : 0) - 1;
    };
    const shares = (cells, keyOf, keys) => {
      const counts = new Float64Array(keys);
      for (const cell of cells) counts[keyOf(cell)]++;
      return Array.from(counts, count => count / cells.length);
    };
    const all = Uint32Array.from({ length: pointCount }, (_, cell) => cell);
    const truth = { box: shares(all, boxOf, 64), colour: shares(all, bucketOf, 7) };
    const order = buildPriorityOrder(pointCount, renderer.getCellPriority());
    const report = [];
    for (const level of levels) {
      viewer.setForceLOD(level);
      await frames(3);
      // The level's cells: named by a tree, or the first cells by count.
      const membership = renderer.getCurrentLodMembership('live', dimension);
      const drawn = membership.indices ?? Uint32Array.from({ length: membership.count }, (_, cell) => cell);
      const sorted = Array.from(drawn).sort((a, b) => a - b);
      const expected = Array.from(order.subarray(0, drawn.length)).sort((a, b) => a - b);
      const prefix = sorted.length === expected.length && sorted.every((cell, i) => cell === expected[i]);
      const m = drawn.length;
      // The largest share difference, in standard errors of a uniform sample
      // of m of the cells (finite population).
      let worst = 0;
      for (const [kind, keyOf, keys] of [['box', boxOf, 64], ['colour', bucketOf, 7]]) {
        const got = shares(drawn, keyOf, keys);
        got.forEach((share, key) => {
          const p = truth[kind][key];
          const se = Math.sqrt((p * (1 - p) / m) * ((pointCount - m) / (pointCount - 1)));
          if (se > 0) worst = Math.max(worst, Math.abs(share - p) / se);
        });
      }
      report.push({ level, m, prefix, worst, visible: renderer.getStats('live').visiblePoints });
    }
    // Full detail: forced to the last level, then LOD off. Same stored
    // order, every cell: the same picture. While the two differ both are
    // drawn again, until they are the same bytes or the suite's bound runs
    // out (`untilSamePixels`): a software renderer may run a program's first draws on
    // other code than its later ones.
    const parity = await untilSamePixels({
      draw: async () => {
        viewer.setAdaptiveLOD(true);
        viewer.setForceLOD(index.lodLevels.length - 1);
        const fullDetail = await capture();
        viewer.setForceLOD(-1);
        viewer.setAdaptiveLOD(false);
        return [fullDetail, await capture()];
      },
      width: gl.drawingBufferWidth,
      timeout,
      renderer: rendererOf(viewer.getGLContext()),
      label: 'full detail vs LOD off',
    });
    return { report, parity: { lit: parity.report.lit, verdict: parity.verdict }, levelCount: index.lodLevels.length };
  }, { pointCount: POINT_COUNT, levels: LEVELS, timeout: test.info().config.metadata.expectTimeoutMs });

  expect(result.levelCount).toBeGreaterThan(LEVELS.at(-1));
  for (const row of result.report) {
    expect(row.prefix, `level ${row.level} draws the priority prefix`).toBe(true);
    expect(row.visible, `level ${row.level} draws its cells`).toBe(row.m);
    // Five standard errors over 71 shares: a uniform sample passes with
    // probability above 0.9999; a level biased by where or what a cell is
    // does not.
    expect(row.worst, `level ${row.level} (${row.m} cells) draws the population`).toBeLessThan(5);
  }
  expect(result.parity.lit).toBeGreaterThan(1_000);
  expect(result.parity.verdict).toBeNull();
});
