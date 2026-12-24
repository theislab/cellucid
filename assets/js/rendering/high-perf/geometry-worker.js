/**
 * A worker that makes things of a geometry's positions, off the page's
 * thread (`spatial-tree-worker.js`): one job at a time, each job's values
 * sent only when its turn comes.
 *
 * The renderer has two, of one script: one for the spatial trees
 * (`spatial-tree-builds.js`) and one for the draw orders that need none
 * (`map-orders.js`). A picture waits for its order, and an order that waited
 * behind a tree would hold it for as long as the tree takes.
 *
 * @module rendering/high-perf/geometry-worker
 */

import { spatialTreeWorkerScript } from '../../../workers/scripts.js';
import { startWorker } from '../../workers/worker-script.js';
import { explainWorkerFailure, noteWorkerScript } from '../../workers/worker-failure.js';
import { fromWire } from '../../utils/error-wire.js';

/**
 * Values sent to the worker per message (64 MiB). A geometry's positions go
 * in slices like this, one task each, so no main-thread task copies more than
 * this and the main thread never holds a second full copy.
 */
const WORKER_SLICE_VALUES = 16 * 1024 * 1024;

/**
 * @typedef {{id: number, kind: string, request: object, values: Float32Array, starting: (() => void)|null, started: boolean}} GeometryJob
 *   One job's place in the queue; its `request` may be changed until it has `started`.
 */

export class GeometryWorker {
  /** @param {string} what - What it makes, for the words of a failure: "spatial index". */
  constructor(what) {
    this._what = what;
    /** @type {Worker|null} */
    this.worker = null;
    /** @type {Map<number, {onReply: Function, onError: Function, onCancel: Function, positions: Float32Array, job: GeometryJob}>} */
    this.requests = new Map();
    /** @type {GeometryJob[]} */
    this.queued = [];
    /** @type {number|null} */
    this.active = null;
    this._lastId = 0;
  }

  /** Whether it has a job under way or waiting. */
  get busy() {
    return this.requests.size > 0;
  }

  /**
   * Queue one job: `values`, sent to the worker in slices, then `request`.
   *
   * @param {{kind: string, request: object, positions: Float32Array, values?: Float32Array, starting?: (() => void)|null}} what -
   *   `positions` are the ones it is for (`dropAllUnless`); its values are those by default. `starting`
   *   is called as its turn comes: what it posts to the worker is there before the job.
   * @param {(reply: object) => void} onReply
   * @param {(error: Error) => void} onError
   * @param {() => void} onCancel - Called instead when the job is dropped (`dropAllUnless`).
   * @returns {GeometryJob} Its place in the queue.
   */
  queue({ kind, request, positions, values = positions, starting = null }, onReply, onError, onCancel) {
    this.start();
    const id = ++this._lastId;
    const job = { id, kind, request, values, starting, started: false };
    this.requests.set(id, { onReply, onError, onCancel, positions, job });
    this.queued.push(job);
    this._startNext();
    return job;
  }

  /**
   * Hand the worker the next queued job once it has none: one job at a
   * time, its values sent only then. The worker makes one thing at a time
   * anyway, and positions sent ahead would wait in its message queue (four
   * panes of four 3D representations: four position copies there at once);
   * so it holds one geometry's.
   *
   * The values go in slices of at most WORKER_SLICE_VALUES, one
   * task each and each transferred: the renderer keeps drawing from the
   * original, no task copies the whole geometry, and the main thread never
   * holds a second full copy. The first slice too waits for a task of its
   * own: a request is made while a dataset or a view is being published,
   * and its copy is not part of that publication's task.
   * @private
   */
  _startNext() {
    if (this.active !== null) return;
    let job;
    do {
      job = this.queued.shift();
    } while (job !== undefined && !this.requests.has(job.id));
    if (job === undefined) return;
    const { worker } = this;
    const { id, kind, request, values } = job;
    job.started = true;
    this.active = id;
    const fail = error => {
      // The request never reached the worker whole: it answers nothing for it.
      const pending = this.requests.get(id);
      this.requests.delete(id);
      if (this.active === id) this.active = null;
      pending?.onError(error);
      this._startNext();
    };
    const total = values.length;
    let offset = 0;
    const sendSlice = () => {
      if (this.worker !== worker || !this.requests.has(id)) return;
      try {
        if (offset === 0) job.starting?.();
        const end = Math.min(total, offset + WORKER_SLICE_VALUES);
        const slice = values.slice(offset, end);
        worker.postMessage({ id, kind: 'values', offset, total, slice }, [slice.buffer]);
        offset = end;
        if (offset < total) {
          setTimeout(sendSlice, 0);
          return;
        }
        worker.postMessage({ id, kind, ...request });
      } catch (error) {
        fail(error);
      }
    };
    setTimeout(sendSlice, 0);
  }

  /**
   * Start the worker, unless it runs. Its message handlers are made here, not
   * for a job: a closure keeps the whole scope it was made in, and handlers
   * made beside a job's positions would keep those for as long as the worker
   * lives.
   *
   * @returns {Worker}
   */
  start() {
    if (this.worker !== null) return this.worker;
    const worker = noteWorkerScript(startWorker(spatialTreeWorkerScript(), { type: 'module' }), spatialTreeWorkerScript());
    this.worker = worker;
    worker.onmessage = ({ data }) => {
      if (this.active === data.id) this.active = null;
      const pending = this.requests.get(data.id);
      if (pending) {
        this.requests.delete(data.id);
        if (data.error !== undefined) pending.onError(fromWire(data.error));
        else pending.onReply(data);
      }
      // The worker is free: the next job's values go now.
      if (this.worker !== null) this._startNext();
    };
    // It answers nothing more (its code did not load, or it stopped), or an
    // answer of it could not be read here and which job it was for cannot
    // be told: it is retired at once, and the next job starts a new one.
    // Kept, every later job would be posted to it and never answered. The
    // jobs waiting on it fail saying why, once that is found.
    const retire = failure => {
      if (this.worker !== worker) return;
      const pending = this._end();
      void failure.then(error => {
        for (const entry of pending) entry.onError(error);
      });
    };
    const failed = reason => Object.assign(new Error(`Background ${this._what} worker failed: ${reason}`), { code: 'render-spatial-worker-failed' });
    worker.onerror = event => {
      event.preventDefault?.();
      retire(explainWorkerFailure(worker, event).then(failed));
    };
    worker.onmessageerror = () => {
      retire(Promise.resolve(failed('an answer of it could not be read here')));
    };
    return worker;
  }

  /**
   * End the worker and drop every job, if one of them is for positions no
   * longer wanted: the worker makes it to the end (it answers one message at
   * a time, so the jobs for the new positions wait behind it), and each job's
   * closures keep its positions alive until then. The worker is the only
   * place a job under way can be stopped, so it is ended, and the jobs still
   * wanted are asked for again (`onCancel`).
   *
   * @param {(positions: Float32Array) => boolean} wanted
   */
  dropAllUnless(wanted) {
    if (this.worker === null || !this.busy) return;
    if ([...this.requests.values()].every(entry => wanted(entry.positions))) return;
    for (const entry of this._end()) entry.onCancel();
  }

  /** End the worker if it has nothing to do. */
  endIdle() {
    if (this.worker !== null && !this.busy) this._end();
  }

  /**
   * End the worker for good: every job fails with `error`.
   * @param {Error} error
   */
  dispose(error) {
    if (this.worker === null) return;
    for (const entry of this._end()) entry.onError(error);
  }

  /** End the worker; the jobs it had, which nothing answers any more. @private */
  _end() {
    this.worker.terminate();
    this.worker = null;
    const pending = [...this.requests.values()];
    this.requests.clear();
    this.queued = [];
    this.active = null;
    return pending;
  }
}
