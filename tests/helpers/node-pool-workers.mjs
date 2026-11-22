/**
 * The page's worker pool on real threads in Node: a `Worker` over
 * `node:worker_threads` that runs the pool's worker script
 * (`assets/js/app/worker-pool/pool-worker.js`) as a browser runs it, so
 * `WorkerPool`, its gangs and `kernel-run.js` are exercised whole, with real
 * `SharedArrayBuffer`s, `Atomics` and `MessagePort`s.
 *
 * `installPoolWorkers(t)` puts the constructor in `globalThis.Worker` for a
 * test and takes it away after; the test terminates its pool (threads keep
 * the process alive). `seen(message)`, when given, is told every message
 * this thread posts to a worker or receives from one, `ended(worker)` every
 * worker it ends, and `loaded(url)` every module a worker loads; `hold(message)`,
 * when given, answers a promise this thread hears a worker's message once it
 * settles (and every later message of that worker after it), or null: heard
 * at once, as a browser hears it.
 */
import { Worker as Thread } from 'node:worker_threads';

const BOOTSTRAP = `
const { parentPort, workerData } = require('node:worker_threads');
// Each module the worker loads is said, before it runs: what a worker loads to start, and what with its first task.
require('node:module').registerHooks({
  load(url, context, nextLoad) {
    parentPort.postMessage({ moduleLoaded: url });
    return nextLoad(url, context);
  },
});
const waiting = [];
let handler = null;
globalThis.self = globalThis;
globalThis.postMessage = (message, transfer) => parentPort.postMessage(message, transfer);
Object.defineProperty(globalThis, 'onmessage', {
  configurable: true,
  get: () => handler,
  set: value => {
    handler = value;
    for (const data of waiting.splice(0)) handler({ data });
  },
});
parentPort.on('message', data => {
  if (handler === null) waiting.push(data);
  else handler({ data });
});
import(workerData.url).catch(error => {
  parentPort.postMessage({ bootstrapError: String(error && error.stack || error) });
});
`;

/** What a test watches of the threads (`installPoolWorkers`). */
let watching = { seen: null, ended: null, loaded: null, hold: null };

/** A dedicated worker, as the pool uses one, over a thread. */
class NodeWorker {
  constructor(url) {
    this.onmessage = null;
    this.onerror = null;
    this.onmessageerror = null;
    const address = new URL(url);
    address.hash = '';
    this._thread = new Thread(BOOTSTRAP, { eval: true, workerData: { url: address.href } });
    /** What this worker's next message is heard after: a held message of it, or null. @type {Promise<void>|null} */
    this._behind = null;
    this._thread.on('message', data => {
      if (data?.moduleLoaded !== undefined) {
        watching.loaded?.(data.moduleLoaded);
        return;
      }
      const hear = () => {
        watching.seen?.(data);
        if (data?.bootstrapError !== undefined) this.onerror?.({ message: data.bootstrapError });
        else this.onmessage?.({ data });
      };
      const held = watching.hold?.(data) ?? null;
      if (held === null && this._behind === null) {
        hear();
        return;
      }
      const heard = Promise.all([this._behind, held]).then(() => {
        hear();
        if (this._behind === heard) this._behind = null;
      });
      this._behind = heard;
    });
    this._thread.on('error', error => this.onerror?.({ message: String(error?.message ?? error) }));
  }

  addEventListener() {}

  postMessage(message, transfer) {
    watching.seen?.(message);
    this._thread.postMessage(message, transfer);
  }

  terminate() {
    watching.ended?.(this);
    this.onmessage = null;
    this.onerror = null;
    void this._thread.terminate();
  }
}

/**
 * Give this test a `globalThis.Worker` that runs worker scripts on threads.
 *
 * @param {import('node:test').TestContext} t
 * @param {{seen?: ((message: unknown) => void)|null, ended?: ((worker: NodeWorker) => void)|null, loaded?: ((url: string) => void)|null, hold?: ((message: unknown) => Promise<unknown>|null)|null}} [watch]
 */
export function installPoolWorkers(t, { seen = null, ended = null, loaded = null, hold = null } = {}) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  Object.defineProperty(globalThis, 'Worker', { configurable: true, writable: true, value: NodeWorker });
  watching = { seen, ended, loaded, hold };
  t.after(() => {
    watching = { seen: null, ended: null, loaded: null, hold: null };
    if (before === undefined) delete globalThis.Worker;
    else Object.defineProperty(globalThis, 'Worker', before);
  });
}
