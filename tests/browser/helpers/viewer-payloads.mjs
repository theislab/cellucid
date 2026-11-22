/**
 * In the page: the payloads a spec hands the viewer itself, each made in one
 * place. The viewer takes each with exactly its keys
 * (`rendering/viewer/viewer-contracts.js`), so a payload written out by hand
 * in a spec is refused, or refused for another reason than the one the spec
 * is about, once the viewer requires a new key; made here, a new key is one
 * edit. A spec imports this module into the page:
 * `const { viewerData } = await import('/tests/browser/helpers/viewer-payloads.mjs')`.
 *
 * @module tests/browser/helpers/viewer-payloads
 */

import { extractConnectivityEdges } from '../../../assets/js/data/connectivity-edges.js';
import { assertViewerDataPayload } from '../../../assets/js/rendering/viewer/viewer-contracts.js';
import { keptViewConfigOf } from '../../../assets/js/app/view-snapshot-publication.js';

/**
 * The live view's cells, as `viewer.setData` and `viewer.resizeLiveCells`
 * take them: their positions on a layout (or none, with no layout and no
 * dimension), their colors (four bytes a cell) and their transparency (one
 * byte a cell, which counts them). Checked by the viewer's own contract as it
 * is made, so a spec that adds one fault to it (or hands it to a viewer that
 * refuses every payload) is refused for that alone.
 *
 * @param {{
 *   positions: Float32Array|null,
 *   colors: Uint8Array,
 *   transparency: Uint8Array,
 *   dimensionLevel: 1|2|3|null,
 *   layoutKey: string|null,
 * }} cells
 */
export function viewerData({ positions, colors, transparency, dimensionLevel, layoutKey }) {
  const data = { positions, colors, transparency, dimensionLevel, layoutKey, pointCount: transparency.length };
  assertViewerDataPayload(data);
  return data;
}

/**
 * A kept view of `sourceViewId` as it stands, as the app builds it
 * (`keptViewConfigOf`) and `publishSnapshotView` and
 * `viewer.createSnapshotView` take it: the live coloring the state hands a
 * kept view (`payload`, `state.getSnapshotPayload()`), the source view's
 * camera (read only when none is given: a source that is no view has none),
 * and whatever `overrides` replaces.
 *
 * @param {object} payload - `window._cellucidState.getSnapshotPayload()`
 * @param {object} viewer - `window._cellucidViewer`
 * @param {{sourceViewId?: string, cameraState?: object} & Record<string, unknown>} [overrides]
 */
export function keptViewConfig(payload, viewer, { sourceViewId = 'live', cameraState = viewer.getViewCameraState(sourceViewId), ...overrides } = {}) {
  return { ...keptViewConfigOf(payload, { sourceViewId, cameraState }), ...overrides };
}

/**
 * The edges between `sources[i]` and `destinations[i]` of weight
 * `weights[i]` among `nCells` cells, as the viewer's edge layer takes them
 * and as the reader worker builds them: the symmetric CSR of the pairs
 * (weights as given, largest 1) through the app's own extraction.
 *
 * @param {ArrayLike<number>} sources - ordered ascending
 * @param {ArrayLike<number>} destinations
 * @param {ArrayLike<number>} weights
 * @param {number} nCells
 */
export function edgePayloadOf(sources, destinations, weights, nCells) {
  const indptr = new Int32Array(nCells + 1);
  for (let edge = 0; edge < sources.length; edge++) {
    indptr[sources[edge] + 1]++;
    indptr[destinations[edge] + 1]++;
  }
  for (let cell = 0; cell < nCells; cell++) indptr[cell + 1] += indptr[cell];
  const fill = indptr.slice(0, nCells);
  const indices = new Int32Array(indptr[nCells]);
  const data = new Float32Array(indptr[nCells]);
  // Edges come ordered by source, so every row is written ascending.
  for (let edge = 0; edge < sources.length; edge++) {
    const s = sources[edge];
    const d = destinations[edge];
    indices[fill[d]] = s;
    data[fill[d]++] = weights[edge];
    indices[fill[s]] = d;
    data[fill[s]++] = weights[edge];
  }
  return extractConnectivityEdges({ format: 'csr', shape: [nCells, nCells], indptr, indices, data }, nCells);
}
