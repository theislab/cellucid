/**
 * The page's worker pool on real threads in Node: a `Worker` over
 * `node:worker_threads` that runs the pool's worker script
 * (`assets/js/app/worker-pool/pool-worker.js`) as a browser runs it, so
 * `WorkerPool`, its gangs and `kernel-run.js` are exercised whole, with real
 * `SharedArrayBuffer`s, `Atomics` and `MessagePort`s.
 *
 * `installPoolWorkers(t)` puts the constructor in `globalThis.Worker` for a
 * test and takes it away after; the test terminates its pool (threads keep
 * the process alive).
 */
import { Worker as Thread } from 'node:worker_threads';

const BOOTSTRAP = `
const { parentPort, workerData } = require('node:worker_threads');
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

/** A dedicated worker, as the pool uses one, over a thread. */
class NodeWorker {
  constructor(url) {
    this.onmessage = null;
    this.onerror = null;
    this.onmessageerror = null;
    const address = new URL(url);
    address.hash = '';
    this._thread = new Thread(BOOTSTRAP, { eval: true, workerData: { url: address.href } });
    this._thread.on('message', data => {
      if (data?.bootstrapError !== undefined) this.onerror?.({ message: data.bootstrapError });
      else this.onmessage?.({ data });
    });
    this._thread.on('error', error => this.onerror?.({ message: String(error?.message ?? error) }));
  }

  addEventListener() {}

  postMessage(message, transfer) {
    this._thread.postMessage(message, transfer);
  }

  terminate() {
    this.onmessage = null;
    this.onerror = null;
    void this._thread.terminate();
  }
}

/**
 * Give this test a `globalThis.Worker` that runs worker scripts on threads.
 *
 * @param {import('node:test').TestContext} t
 */
export function installPoolWorkers(t) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  Object.defineProperty(globalThis, 'Worker', { configurable: true, writable: true, value: NodeWorker });
  t.after(() => {
    if (before === undefined) delete globalThis.Worker;
    else Object.defineProperty(globalThis, 'Worker', before);
  });
}
