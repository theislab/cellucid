/**
 * @fileoverview What an analysis asks of a pool worker: one function a task
 * type, run in the worker (`app/worker-pool/pool-worker.js` calls `runTask`
 * for every task that is not a kernel run) and holding, between tasks, the
 * state a run keeps there.
 *
 * - **Operations** (`operation-handlers.js`): one scientific implementation,
 *   shared with the page's explicitly selected CPU execution.
 * - **Marker genes** (the genes panel): a marker context a worker keeps for
 *   a run (`MARKERS_SET_CONTEXT`), the statistics of a batch of genes against
 *   it, released when the run ends however it ends.
 * - **Gene routes** (`data/gene-delivery.js`, `analysis/data/gene-route.js`):
 *   the genes a run computes come from the AnnData reader worker over a port
 *   of the run's route (`GENE_ROUTE_OPEN`), never through the page. A task
 *   names its genes by their delivery (`payload.delivery`, `{route, id,
 *   generation}`) instead of carrying them: `takeDelivery` answers what
 *   arrived (`columns` or `block`) once it has, or null for a
 *   delivery made for an older generation of this worker's port (the pool
 *   replaced the worker it went to), which never comes: the task then answers
 *   `{lost: true}` and the run reads those genes again.
 *
 * @module analysis/operations/worker-tasks
 */

/* eslint-env worker */

import { executeOperation } from './operation-handlers.js';
import { transformedTask } from './task-values.js';
import { markerContextOf, markerStatistics } from './marker-tests.js';
import { ContractError } from '../../../utils/errors.js';

/**
 * A worker's analysis tasks, with the state its runs keep between them (gene
 * routes, a marker context): one for each worker.
 *
 * @returns {{runTask: (type: string, task: Object) => Object, takeDelivery: (delivery: Object) => Promise<Object|null>}}
 */
export function createWorkerTasks() {
  // ============================================================================
  // Gene Route Inbox
  // ============================================================================

  /**
   * The gene routes this worker holds, by id: the port, its generation, the
   * deliveries that arrived before their task and the tasks waiting for theirs.
   *
   * @type {Map<string, {generation: number, port: MessagePort, delivered: Map<number, Object>, waiting: Map<number, {resolve: Function, reject: Function}>}>}
   */
  const geneRoutes = new Map();

  function openGeneRoute(payload) {
    const { route, generation, port } = payload ?? {};
    if (typeof route !== 'string' || route.length === 0 || !Number.isSafeInteger(generation) || generation < 0 ||
        !(port instanceof MessagePort)) {
      throw new ContractError('gene-route-payload', 'GENE_ROUTE_OPEN: payload must be {route, generation, port}');
    }
    closeGeneRoute({ route });
    const inbox = { generation, port, delivered: new Map(), waiting: new Map() };
    port.onmessage = event => {
      const { id, generation: sentFor, ...data } = event.data;
      if (geneRoutes.get(route) !== inbox || sentFor !== inbox.generation) return;
      const waiter = inbox.waiting.get(id);
      if (waiter === undefined) {
        inbox.delivered.set(id, data);
      } else {
        inbox.waiting.delete(id);
        waiter.resolve(data);
      }
    };
    geneRoutes.set(route, inbox);
    return { route, generation };
  }

  function closeGeneRoute(payload) {
    const route = payload?.route;
    const inbox = geneRoutes.get(route);
    if (inbox === undefined) return { released: false };
    geneRoutes.delete(route);
    inbox.port.close();
    for (const { reject } of inbox.waiting.values()) {
      reject(Object.assign(new Error(`The gene route '${route}' was closed before its genes arrived`), { code: 'gene-route-closed' }));
    }
    return { released: true };
  }

  /**
   * What delivery `{route, id, generation}` brought, once it arrives; null
   * when it was made for an older generation of this worker's port, so it
   * never will.
   *
   * @returns {Promise<Object|null>}
   */
  function takeDelivery(delivery) {
    const { route, id, generation } = delivery ?? {};
    const inbox = geneRoutes.get(route);
    if (inbox === undefined) {
      return Promise.reject(Object.assign(new Error(`No gene route '${String(route)}' is open in this worker`), { code: 'gene-route-not-open' }));
    }
    if (generation !== inbox.generation) return Promise.resolve(null);
    const data = inbox.delivered.get(id);
    if (data !== undefined) {
      inbox.delivered.delete(id);
      return Promise.resolve(data);
    }
    return new Promise((resolve, reject) => inbox.waiting.set(id, { resolve, reject }));
  }

  // ============================================================================
  // Marker Genes Panel (Genes Panel) Worker State
  // ============================================================================

  /**
   * Marker computation context stored per worker (`marker-tests.js`): it
   * avoids re-sending the per-cell categorical codes for every gene. Set by
   * MARKERS_SET_CONTEXT, released by MARKERS_CLEAR_CONTEXT when the run ends
   * however it ends.
   *
   * @type {ReturnType<typeof markerContextOf>|null}
   */
  let markerContext = null;

  function setMarkerContext(payload) {
    markerContext = markerContextOf(payload);
    return { ok: true, cells: markerContext.cellGroupIndex.length, groups: markerContext.groupCount };
  }

  /**
   * Run one task on its payload (its delivered genes already in it) and give
   * its result.
   *
   * @param {string} type
   * @param {Object} task - Its payload
   * @returns {Object}
   */
  function runTask(type, task) {
    // A task naming its run's values (delivered genes come as stored) has
    // its genes put in them here, before any kernel sees them
    // (`task-values.js`).
    const payload = transformedTask(task);
    switch (type) {
      case 'GENE_ROUTE_OPEN':
        return openGeneRoute(payload);
      case 'GENE_ROUTE_CLOSE':
        return closeGeneRoute(payload);
      // Genes Panel (marker genes) specialized operations (stateful per worker)
      case 'MARKERS_SET_CONTEXT':
        return setMarkerContext(payload);
      case 'MARKERS_CLEAR_CONTEXT': {
        const released = markerContext !== null;
        markerContext = null;
        return { released };
      }
      case 'MARKERS_COMPUTE_GENES':
        return markerStatistics(markerContext, payload);
      default:
        // Use the shared operation handler
        return executeOperation(type, payload);
    }
  }

  return { runTask, takeDelivery };
}
