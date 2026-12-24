/**
 * Neighbor edges a spec lays over a view to read what is drawn over them:
 * wide, opaque, and of a color nothing else on the page has, so a pixel of an
 * edge is told exactly.
 *
 * @module tests/browser/helpers/neighbor-edges
 */

/** No cell's, no group's and no ink's color. */
export const EDGE_RGB = Object.freeze([255, 0, 255]);

/**
 * Publish edges from every cell to cells across the plot, every one of them
 * visible, and show them in the live view and in the kept view `keptId`.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string|null} [keptId]
 */
export async function layNeighborEdges(page, keptId = null) {
  await page.evaluate(async ({ rgb, keptId: kept }) => {
    const { edgePayloadOf } = await import('/tests/browser/helpers/viewer-payloads.mjs');
    const viewer = window._cellucidViewer;
    const cells = viewer.getPointCount();
    const pairs = [];
    for (let cell = 0; cell < cells; cell++) {
      for (const step of [1, 7, 29]) if (cell + step < cells) pairs.push([cell, cell + step]);
    }
    viewer.setupEdgesV2(edgePayloadOf(
      Uint32Array.from(pairs, pair => pair[0]), Uint32Array.from(pairs, pair => pair[1]), new Float32Array(pairs.length).fill(1), cells,
    ));
    if (kept !== null) viewer.setupEdgesV2ForView(kept);
    viewer.setEdgeVisibleTarget(viewer.getEdgeCount());
    viewer.setConnectivityColor(...rgb);
    viewer.setConnectivityAlpha(1);
    viewer.setConnectivityLineWidth(6);
    viewer.setShowConnectivity(true);
  }, { rgb: EDGE_RGB, keptId });
}
