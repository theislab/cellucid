/**
 * One spatial-tree build: the tree over a geometry's positions and, in 3D,
 * its draw order, as the worker computes it (`spatial-tree-worker.js`) and as
 * the renderer computes it inline where no worker can take the job
 * (`HighPerfRenderer._buildSpatialTreeJob`). A flat map has its draw order
 * before its tree (`map-orders.js`), and the tree takes that one.
 */
import { buildSpatialTree, decodeSpatialTree, encodeSpatialTree } from './spatial-tree.js';
import { drawOrderTransferList, drawsByAreas, dropLeafIds, treeDrawOrder } from './draw-order.js';
import { DEFAULT_CELL_PRIORITY, reviveCellPriority } from '../../data/cell-priority.js';

/**
 * @param {{positions: Float32Array|null, dimensionLevel: number, maxPointsPerNode: number, maxDepth: number,
 *   priority?: {seed: number|null, originals: Uint32Array|null}}} request - `priority`: the cells'
 *   priority (`data/cell-priority.js`), which the order of a 3D tree is made by; by default every
 *   point ranked under the default seed.
 * @param {{releasePositions?: boolean}} [options] - `releasePositions`: set
 *   the request's `positions` to null once the tree is built (for a caller
 *   whose request is their only holder).
 * @returns {{tree: {bounds: object, root: object}, order: import('./draw-order.js').DrawOrder|null}}
 *   `order` null for a flat map.
 */
export function buildSpatialTreeJob(request, { releasePositions = false } = {}) {
  const { dimensionLevel, maxPointsPerNode, maxDepth, priority = DEFAULT_CELL_PRIORITY } = request;
  const pointCount = request.positions.length / dimensionLevel;
  // Cells the embedding does not place (NaN positions) are in no leaf, last
  // in their band (`DrawOrder`).
  const tree = buildSpatialTree(request.positions, dimensionLevel, maxPointsPerNode, maxDepth);
  // Nothing after the tree reads a position. With `releasePositions` (the
  // tree worker, whose request alone holds its copy) the request lets go of
  // them, so that copy (12 bytes a point in 3D, 1.2 GB at 100M) is not held
  // through the leaf packing and the draw order, the build's peak.
  if (releasePositions) request.positions = null;
  if (drawsByAreas(dimensionLevel)) {
    packLeafIndices(tree, tree.root.pointCount);
    return { tree, order: null };
  }
  // The leaves' ids are in the order once it is made, and go: 4 bytes a point
  // neither crosses to the page nor stays there.
  const order = treeDrawOrder(tree.root, pointCount, reviveCellPriority(priority));
  dropLeafIds(tree.root);
  return { tree, order };
}

/**
 * Move every leaf's ids into one shared buffer (each leaf keeps a view of
 * its range), so a tree crosses to the main thread as one transferred
 * buffer instead of one per leaf: tens of thousands of transfers make the
 * receiving task cost tens of milliseconds at 10M points (measured:
 * 28_decisions_rendering_layers.md).
 *
 * @param {{root: object}} tree
 * @param {number} pointCount
 */
function packLeafIndices(tree, pointCount) {
  const packed = new Uint32Array(pointCount);
  let offset = 0;
  const stack = [tree.root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === null) continue;
    if (node.indices) {
      packed.set(node.indices, offset);
      node.indices = packed.subarray(offset, offset + node.indices.length);
      offset += node.indices.length;
    }
    if (node.children) for (const child of node.children) stack.push(child);
  }
}

/**
 * A build's result as the worker sends it: the tree as typed arrays
 * (`encodeSpatialTree`) and its draw order, every buffer transferred.
 *
 * @param {{tree: object, order: object|null}} result
 * @param {1|2|3} dimensionLevel
 * @returns {{reply: {tree: object, order: object}, transfer: ArrayBuffer[]}}
 */
export function encodeSpatialTreeJobResult(result, dimensionLevel) {
  const { encoded, transfer } = encodeSpatialTree(result.tree, dimensionLevel);
  return {
    reply: { tree: encoded, order: result.order },
    transfer: result.order === null ? transfer : [...transfer, ...drawOrderTransferList(result.order)],
  };
}

/**
 * The result `encodeSpatialTreeJobResult` encoded, as `buildSpatialTreeJob`
 * returned it.
 *
 * @param {{tree: object, order: object}} reply
 * @returns {{tree: {bounds: object, root: object}, order: object}}
 */
export function decodeSpatialTreeJobResult(reply) {
  return { tree: decodeSpatialTree(reply.tree), order: reply.order };
}
