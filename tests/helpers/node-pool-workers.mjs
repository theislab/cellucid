/**
 * The page's worker pool on real threads in Node: a `Worker` over
 * `node:worker_threads` that runs the pool's worker script
 * (`assets/js/app/worker-pool/pool-worker.js`) as a browser runs it, so
 * `WorkerPool`, its gangs and `kernel-run.js` are exercised whole, with real
 * `SharedArrayBuffer`s, `Atomics` and `MessagePort`s.
 *
 * `installPoolWorkers(t)` puts the constructor in `globalThis.Worker` for a
 * test and takes it away after; the test terminates its pool (threads keep
 * the process alive). Every worker the thread starts meanwhile is one of
 * these, the decode pool's too (`formats/io/decode-pool.js`), and each is
 * heard as a browser hears a worker: by its `on<type>` handlers and by its
 * listeners, on either side, and not once it is terminated. A worker whose
 * listener were not called would never be heard to answer, and the read
 * waiting on it would wait for ever. `seen(message)`, when given, is told
 * every message this thread posts to a worker or receives from one, `ended(worker)` every
 * worker it ends, `loaded(url)` every module a worker loads, and
 * `memory(worker)` every WebAssembly memory a worker makes; `hold(message)`,
 * when given, answers a promise this thread hears a worker's message once it
 * settles (and every later message of that worker after it), or null: heard
 * at once, as a browser hears it.
 */
import { Worker as Thread } from 'node:worker_threads';

const BOOTSTRAP = `
const { MessagePort, parentPort, workerData } = require('node:worker_threads');
// Where a test watches them, each module the worker loads is said, before it runs: what a worker loads to start, and
// what with its first task.
if (workerData.saysModules) {
  require('node:module').registerHooks({
    load(url, context, nextLoad) {
      parentPort.postMessage({ moduleLoaded: url });
      return nextLoad(url, context);
    },
  });
}
// Where a test watches them, each WebAssembly memory the worker makes is said, before it is made.
if (workerData.saysMemories) {
  const { Memory } = WebAssembly;
  WebAssembly.Memory = new Proxy(Memory, {
    construct(target, [descriptor]) {
      parentPort.postMessage({ memoryMade: true });
      return new target(descriptor);
    },
  });
}
// A port's \`onmessage\` is handed the data alone. The event Node would hand it is one of its fetch library, which
// every thread would load for its first message on a port: as much work as the worker's own modules.
const heard = new WeakMap();
Object.defineProperty(MessagePort.prototype, 'onmessage', {
  configurable: true,
  get() {
    return heard.get(this)?.handler ?? null;
  },
  set(handler) {
    const before = heard.get(this);
    heard.delete(this);
    if (typeof handler === 'function') {
      const listener = data => handler.call(this, { data });
      heard.set(this, { handler, listener });
      this.on('message', listener);
    }
    if (before !== undefined) this.off('message', before.listener);
  },
});
// The thread's global is a worker's: a message is heard by its \`onmessage\` and by every \`message\` listener, and
// one that comes before either is set waits for it.
const waiting = [];
let handler = null;
const listeners = new Set();
const hear = data => {
  const event = { data };
  handler?.(event);
  for (const listener of listeners) listener(event);
};
const ready = () => {
  for (const data of waiting.splice(0)) hear(data);
};
globalThis.self = globalThis;
globalThis.postMessage = (message, transfer) => parentPort.postMessage(message, transfer);
Object.defineProperty(globalThis, 'onmessage', {
  configurable: true,
  get: () => handler,
  set: value => {
    handler = typeof value === 'function' ? value : null;
    if (handler !== null) ready();
  },
});
globalThis.addEventListener = (type, listener) => {
  if (type !== 'message' || typeof listener !== 'function') return;
  listeners.add(listener);
  ready();
};
globalThis.removeEventListener = (type, listener) => {
  if (type === 'message') listeners.delete(listener);
};
parentPort.on('message', data => {
  if (handler === null && listeners.size === 0) waiting.push(data);
  else hear(data);
});
import(workerData.url).catch(error => {
  parentPort.postMessage({ bootstrapError: String(error && error.stack || error) });
});
`;

/** What a test watches of the threads (`installPoolWorkers`). */
let watching = { seen: null, ended: null, loaded: null, memory: null, hold: null };

/**
 * A dedicated worker over a thread, heard as a browser's is: an event target
 * whose `message` and `error` events reach every listener and the
 * `onmessage` and `onerror` handlers alike, until it is terminated.
 */
class NodeWorker extends EventTarget {
  constructor(url) {
    super();
    /** The handler each `on<type>` holds, as the listener it is added as. @type {Map<string, Function>} */
    this._handlers = new Map();
    this._terminated = false;
    const address = new URL(url);
    address.hash = '';
    this._thread = new Thread(BOOTSTRAP, { eval: true, workerData: { url: address.href, saysModules: watching.loaded !== null, saysMemories: watching.memory !== null } });
    /** What this worker's next message is heard after: a held message of it, or null. @type {Promise<void>|null} */
    this._behind = null;
    const fail = message => {
      if (!this._terminated) this.dispatchEvent(new ErrorEvent('error', { message, cancelable: true }));
    };
    this._thread.on('message', data => {
      if (data?.moduleLoaded !== undefined) {
        watching.loaded?.(data.moduleLoaded);
        return;
      }
      if (data?.memoryMade !== undefined) {
        watching.memory?.(this);
        return;
      }
      const hear = () => {
        watching.seen?.(data);
        if (data?.bootstrapError !== undefined) fail(data.bootstrapError);
        else if (!this._terminated) this.dispatchEvent(new MessageEvent('message', { data }));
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
    this._thread.on('error', error => fail(String(error?.message ?? error)));
  }

  postMessage(message, transfer) {
    watching.seen?.(message);
    this._thread.postMessage(message, transfer);
  }

  terminate() {
    watching.ended?.(this);
    this._terminated = true;
    void this._thread.terminate();
  }

  /** Set the handler of `type` events (`onmessage`, `onerror`, `onmessageerror`): the one it replaces is removed. */
  _setHandler(type, handler) {
    const before = this._handlers.get(type);
    if (before !== undefined) this.removeEventListener(type, before);
    this._handlers.delete(type);
    if (typeof handler === 'function') {
      this._handlers.set(type, handler);
      this.addEventListener(type, handler);
    }
  }
}
for (const type of ['message', 'error', 'messageerror']) {
  Object.defineProperty(NodeWorker.prototype, `on${type}`, {
    configurable: true,
    get() {
      return this._handlers.get(type) ?? null;
    },
    set(handler) {
      this._setHandler(type, handler);
    },
  });
}

/**
 * Give this test a `globalThis.Worker` that runs worker scripts on threads.
 *
 * @param {import('node:test').TestContext} t
 * @param {{seen?: ((message: unknown) => void)|null, ended?: ((worker: NodeWorker) => void)|null, loaded?: ((url: string) => void)|null, memory?: ((worker: NodeWorker) => void)|null, hold?: ((message: unknown) => Promise<unknown>|null)|null}} [watch]
 */
export function installPoolWorkers(t, { seen = null, ended = null, loaded = null, memory = null, hold = null } = {}) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  Object.defineProperty(globalThis, 'Worker', { configurable: true, writable: true, value: NodeWorker });
  watching = { seen, ended, loaded, memory, hold };
  t.after(() => {
    watching = { seen: null, ended: null, loaded: null, memory: null, hold: null };
    if (before === undefined) delete globalThis.Worker;
    else Object.defineProperty(globalThis, 'Worker', before);
  });
}
