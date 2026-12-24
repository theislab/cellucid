/**
 * @fileoverview The connectivity edges of the figure preview, over its
 * sampled dots: sketched in the figure-export worker
 * (`sketchConnectivityFigure`), so a graph of millions of edges is planned
 * and stroked off the page, and handed back as one image the preview draws
 * with its other layers.
 *
 * @module ui/modules/figure-export/renderers/edge-sketch
 */

import { throwIfFigureExportAborted } from '../figure-export-contract.js';
import {
  openFigureExportWorkerSession,
  pointPassRenderState,
  shareEdges,
} from '../utils/figure-export-worker-client.js';

/**
 * A pane's edges on a transparent image of `deviceWidth` × `deviceHeight`
 * pixels, which the pane's source (the pane, or the framing crop) fills. The
 * arrays are copied to the worker in this call, before it first waits, so
 * the caller may lend them.
 *
 * @param {object} options
 * @param {import('../components/connectivity-figure.js').FigureEdges} options.edges
 * @param {Float32Array} options.positions - the pane's cells, `dimension` values each
 * @param {1|2|3} options.dimension
 * @param {object} options.renderState - the pane's
 * @param {object|null} options.crop - the framing crop, or null for the pane
 * @param {number} options.deviceWidth
 * @param {number} options.deviceHeight
 * @param {number} options.leastWidth - the thinnest line drawn, in the image's pixels
 * @param {AbortSignal|null} [options.signal]
 * @returns {Promise<ImageBitmap>} the caller closes it
 */
export async function requestEdgeSketch({ edges, positions, renderState, signal = null, ...rest }) {
  const session = openFigureExportWorkerSession({ signal });
  try {
    const pixels = await session.request('edgeSketch', {
      ...rest,
      edges: shareEdges(session, edges),
      positions: session.share(positions),
      renderState: pointPassRenderState(renderState),
    });
    throwIfFigureExportAborted(signal);
    return await createImageBitmap(pixels);
  } finally {
    session.close();
  }
}
