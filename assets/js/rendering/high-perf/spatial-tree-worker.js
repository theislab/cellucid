/**
 * What is made of a geometry's positions off the main thread: a spatial tree
 * with its draw order, or a draw order without one. The renderer sends a
 * copy of the positions in slices (`kind: 'values'`, each transferred),
 * assembled here into one array that may exceed an `ArrayBuffer`
 * (`ArrayAssembly`, `utils/large-arrays.js`: where the engine refuses one
 * buffer of their size), then the request: `kind: 'build'` for a tree
 * (`buildSpatialTreeJob`), `kind: 'order'` for a map's order
 * (`mapDrawOrder`). What is made comes back as typed arrays, every buffer
 * transferred, not copied. The renderer installs a tree only if the positions
 * it was built over are still the ones it asked for.
 *
 * The cells an order is made of can be named ahead of their map (`kind:
 * 'cells'`): their priority order is made then, and kept for every order
 * after, until other cells are named.
 */
// Holds the lock by which its starter hears it end unheard (`startWorker`).
import '../../workers/worker-script.js';
import { buildSpatialTreeJob, encodeSpatialTreeJobResult } from './spatial-tree-job.js';
import { drawOrderTransferList, mapDrawOrder } from './draw-order.js';
import { cellsByPriority, OPEN_ORDER_PRIORITY, reviveCellPriority } from '../../data/cell-priority.js';
import { ArrayAssembly } from '../../utils/large-arrays.js';
import { toWire } from '../../utils/error-wire.js';

const pendingValues = new Map();

/**
 * The cells named last, in priority order (`byPriority`), or why they could
 * not be put in it, which the order asked for them answers.
 */
let named = { priority: OPEN_ORDER_PRIORITY, byPriority: null, failure: null };

self.onmessage = ({ data }) => {
  if (data.kind === 'cells') {
    const priority = reviveCellPriority(data.priority);
    // The cells named before go first: the two are never held together.
    named = { priority, byPriority: null, failure: null };
    try {
      named.byPriority = cellsByPriority(data.cells, priority);
    } catch (error) {
      named.failure = error;
    }
    return;
  }
  const { id } = data;
  try {
    if (data.kind === 'values') {
      let values = pendingValues.get(id);
      if (values === undefined) {
        values = new ArrayAssembly(data.slice.constructor, data.total);
        pendingValues.set(id, values);
      }
      if (data.slice.length > 0) values.put(data.offset, data.slice);
      return;
    }
    const assembly = pendingValues.get(id);
    pendingValues.delete(id);
    if (assembly === undefined) throw new Error(`${data.kind} request arrived without its values`);
    if (data.kind === 'order') {
      if (named.failure !== null) throw named.failure;
      const order = mapDrawOrder(assembly.result, data.dimensionLevel, named.priority, named.byPriority);
      self.postMessage({ id, order }, drawOrderTransferList(order));
      return;
    }
    // The request alone holds the positions, so the build lets go of them
    // once its tree is built (`buildSpatialTreeJob`).
    const request = { ...data, positions: assembly.result };
    delete request.kind;
    const { reply, transfer } = encodeSpatialTreeJobResult(
      buildSpatialTreeJob(request, { releasePositions: true }),
      request.dimensionLevel
    );
    self.postMessage({ id, ...reply }, transfer);
  } catch (error) {
    pendingValues.delete(id);
    self.postMessage({ id, error: toWire(error, { thread: 'the spatial tree worker', request: data.kind === 'order' ? 'ordering a map\'s cells' : 'building a spatial index' }) });
  }
};
