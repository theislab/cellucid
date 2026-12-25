/**
 * A machine where asynchronous delivery is slow and timers are coarse, as a
 * loaded Windows CI runner is: preloaded into the contract suite, it shows
 * the tests that pass only because a message, a worker's answer or a timer
 * came quickly.
 *
 *   NODE_OPTIONS="--import ./scripts/slow-delivery-preload.mjs" npm test
 *
 * - Every `message` and `close` event of a `MessagePort` or a
 *   `BroadcastChannel` (and so of `worker_threads` ports) reaches its
 *   listeners a random 0..`SLOW_DELIVERY_MS` (default 25) ms late, never
 *   before an event that reached the thread before it, on any of its ports:
 *   the platform delivers every message a thread's ports hold in one pass
 *   of its loop, so a message posted later never overtakes one still
 *   pending on another port, and a message sent there and back on a port of
 *   its own comes back after every message posted before it (the virtual
 *   clock's `settle`, `tests/helpers/virtual-time.mjs`, reads "all
 *   delivered" from that). The messages of one drain of a port (posted in
 *   one task) are handed over in one task, as the platform does. (Unlike
 *   the platform, no microtask checkpoint runs between them.) Messages
 *   still pending when their port is closed on this side are dropped.
 * - A worker's end is the platform's: every message its ports still hold
 *   here (its own and Node's, which carries its stdout and stderr) is
 *   handed over before its streams end and its `exit` is emitted. Node
 *   drains both ports synchronously as a worker ends, then ends its streams
 *   and removes its `message` listeners, so a message handed over late
 *   after that would be lost: the runner's test files run in worker
 *   threads, and their reports would be cut short.
 * - Every timer comes due when Node says, in Node's order, and its callback
 *   then waits for the next `SLOW_TIMER_TICK_MS` (default 16) ms boundary,
 *   where every callback that came due since runs in the order it came due:
 *   Windows' default timer resolution is 15.6 ms, so a `setTimeout(…, 1)`
 *   there takes up to 16 ms.
 * - What another thread does (a hash or a key of `crypto.subtle`, a file read
 *   or written, a blob read) is heard `SLOW_THREAD_MS` (default 3) ms late:
 *   how many turns of the event loop pass meanwhile depends on the machine.
 *   Two of them may be heard in another order than they ended, as on a thread
 *   pool.
 *
 * A test that fails under it waits a fixed time or a number of turns for
 * something it should wait for the event of (`tests/helpers/until.mjs`), or
 * takes for granted which of two things ends first; the rule and its
 * classes are in the web developer docs ("Contract tests that hold on every
 * Node version and operating system").
 */
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import module from 'node:module';
import timers from 'node:timers';
import timersPromises from 'node:timers/promises';
import workerThreads from 'node:worker_threads';

const DELAY_MS = Number(process.env.SLOW_DELIVERY_MS ?? 25);
const TICK_MS = Number(process.env.SLOW_TIMER_TICK_MS ?? 16);
const THREAD_MS = Number(process.env.SLOW_THREAD_MS ?? 3);
const realSetTimeout = globalThis.setTimeout;
const realSetInterval = globalThis.setInterval;
const realClearTimeout = globalThis.clearTimeout;
const realClearInterval = globalThis.clearInterval;
/**
 * The machine's clock, as it is when the preload loads: a test stands the
 * page's `performance.now` still or moves it (`t.mock.method`, the page
 * clock), and a delay read from that clock would never end, or would hold
 * every later event of the thread.
 */
const machineNow = performance.now.bind(performance);

/** A callback's error, thrown where Node would have: uncaught, on its own. */
function rethrow(error) {
  process.nextTick(() => { throw error; });
}

// ---- coarse timers ---------------------------------------------------------

/** Callbacks of timers that came due, waiting for the next tick. */
const due = [];
let tick = null;
/** A timer (or its numeric id) -> its entry, until it ran or was cleared. */
const entryOf = new Map();

function runTick() {
  tick = null;
  for (const entry of due.splice(0)) {
    if (entry.cancelled) continue;
    if (!entry.repeat) forget(entry);
    try {
      entry.callback.apply(entry.timer, entry.args);
    } catch (error) {
      rethrow(error);
    }
  }
}

function cameDue(entry) {
  due.push(entry);
  if (tick !== null) return;
  const now = machineNow();
  tick = realSetTimeout(runTick, Math.max(1, Math.ceil(now / TICK_MS) * TICK_MS - now));
}

function forget(entry) {
  entryOf.delete(entry.timer);
  entryOf.delete(entry.id);
}

function coarse(real, repeat) {
  return function coarseTimer(callback, ms, ...args) {
    // A delay past what a timer holds (2^31 - 1 ms) is Node's to handle.
    if (typeof callback !== 'function' || !(Number(ms) < 2 ** 31 - 1)) return real(callback, ms, ...args);
    const entry = { callback, args, repeat, cancelled: false, timer: null, id: NaN };
    entry.timer = real(() => cameDue(entry), ms);
    entry.id = Number(entry.timer[Symbol.toPrimitive]?.() ?? NaN);
    entryOf.set(entry.timer, entry);
    if (Number.isFinite(entry.id)) entryOf.set(entry.id, entry);
    return entry.timer;
  };
}

function coarseClear(real) {
  return function clearCoarseTimer(timer) {
    const entry = entryOf.get(timer) ?? entryOf.get(Number(timer));
    if (entry === undefined) return real(timer);
    entry.cancelled = true;
    forget(entry);
    return real(entry.timer);
  };
}

const coarseSetTimeout = coarse(realSetTimeout, false);
const coarseSetInterval = coarse(realSetInterval, true);
const realPromiseTimeout = timersPromises.setTimeout;
const coarsePromiseTimeout = async (ms, value, options) => {
  const result = await realPromiseTimeout(ms, value, options);
  await new Promise(resolve => coarseSetTimeout(resolve, 0));
  return result;
};
Object.defineProperty(coarseSetTimeout, Symbol.for('nodejs.util.promisify.custom'), { get: () => coarsePromiseTimeout });
globalThis.setTimeout = timers.setTimeout = coarseSetTimeout;
globalThis.setInterval = timers.setInterval = coarseSetInterval;
globalThis.clearTimeout = timers.clearTimeout = coarseClear(realClearTimeout);
globalThis.clearInterval = timers.clearInterval = coarseClear(realClearInterval);
timersPromises.setTimeout = coarsePromiseTimeout;
module.syncBuiltinESMExports();

// ---- slow, ordered delivery ------------------------------------------------

/** Every event this thread hands over late, in the order it reached the thread: `{target, release, run, droppable}`. */
const held = [];
let heldTimer = null;
/** The latest hand-over time given: none is given earlier, so none overtakes another. */
let lastRelease = 0;
/** A port -> when the events of its drain under way are handed over. */
const drainOf = new WeakMap();
/** An event (or, to a Node-style listener, its data) -> when it is handed over. */
const releaseOf = new WeakMap();
const closedHere = new WeakSet();
/** The ports of workers that are ending: what reaches them is handed over at once. */
const ending = new WeakSet();

function deliverLate(target, event, run, droppable) {
  if (ending.has(target)) {
    // The worker's end drains its port now: what it finds is handed over now, after what was held.
    handOverNow(target);
    try {
      run();
    } catch (error) {
      rethrow(error);
    }
    return;
  }
  const keyed = event !== null && typeof event === 'object';
  let release = keyed ? releaseOf.get(event) : undefined;
  // The events of one drain of the port go together; the next drain is
  // delayed on its own, never before anything held already.
  if (release === undefined) release = drainOf.get(target);
  if (release === undefined) {
    const drain = Math.max(lastRelease, machineNow() + Math.random() * DELAY_MS);
    release = drain;
    drainOf.set(target, drain);
    setImmediate(() => {
      if (drainOf.get(target) === drain) drainOf.delete(target);
    });
  }
  if (keyed) releaseOf.set(event, release);
  lastRelease = Math.max(lastRelease, release);
  held.push({ target, release, run, droppable });
  handOver();
}

function runHeld(item) {
  if (item.droppable && closedHere.has(item.target)) return;
  try {
    item.run();
  } catch (error) {
    rethrow(error);
  }
}

function handOver() {
  if (heldTimer !== null || held.length === 0) return;
  heldTimer = realSetTimeout(() => {
    heldTimer = null;
    const now = machineNow();
    while (held.length > 0 && held[0].release <= now + 0.5) runHeld(held.shift());
    handOver();
  }, Math.max(0, held[0].release - machineNow()));
}

/** Hand over every event `target` still holds, now and in order. */
function handOverNow(target) {
  const own = [];
  for (let i = 0; i < held.length;) {
    if (held[i].target === target) own.push(...held.splice(i, 1));
    else i++;
  }
  own.forEach(runHeld);
}

const isChannel = target => target instanceof MessagePort || target instanceof BroadcastChannel;
/** A listener -> a port -> a type -> the listener registered in its place. */
const standIns = new WeakMap();
const addEventListener = EventTarget.prototype.addEventListener;
const removeEventListener = EventTarget.prototype.removeEventListener;

EventTarget.prototype.addEventListener = function (type, listener, options) {
  if (listener == null || (type !== 'message' && type !== 'close') || !isChannel(this)) {
    return addEventListener.call(this, type, listener, options);
  }
  if (!standIns.has(listener)) standIns.set(listener, new Map());
  const byPort = standIns.get(listener);
  if (!byPort.has(this)) byPort.set(this, new Map());
  const byType = byPort.get(this);
  if (!byType.has(type)) {
    const port = this;
    byType.set(type, function lateListener(event) {
      deliverLate(port, event, () => {
        if (typeof listener === 'function') listener.call(this, event);
        else listener.handleEvent(event);
      }, type === 'message');
    });
  }
  return addEventListener.call(this, type, byType.get(type), options);
};

EventTarget.prototype.removeEventListener = function (type, listener, options) {
  const standIn = listener == null ? undefined : standIns.get(listener)?.get(this)?.get(type);
  return removeEventListener.call(this, type, standIn ?? listener, options);
};

for (const Channel of [MessagePort, BroadcastChannel]) {
  const close = Channel.prototype.close;
  Channel.prototype.close = function (...args) {
    closedHere.add(this);
    return close.apply(this, args);
  };
}

// ---- a worker's end ----------------------------------------------------------

/** `object`'s own property keyed by the symbol Node describes as `description`. */
function internal(object, description) {
  const key = Object.getOwnPropertySymbols(object).find(symbol => symbol.description === description);
  return key === undefined ? undefined : object[key];
}

class WorkerEndingAsThePlatform extends workerThreads.Worker {
  constructor(...args) {
    super(...args);
    // Node's own names for the worker's native handle and its two ports (`lib/internal/worker.js`).
    const handle = internal(this, 'kHandle');
    const ports = [internal(this, 'kPublicPort'), internal(this, 'kPort')];
    if (typeof handle?.onexit !== 'function' || !ports.every(port => port instanceof MessagePort)) {
      throw new Error('slow-delivery-preload: this Node keeps a worker\'s ports where the preload does not look; a worker\'s last messages would be lost.');
    }
    const onexit = handle.onexit;
    handle.onexit = function (...exit) {
      for (const port of ports) {
        ending.add(port);
        handOverNow(port);
      }
      return onexit.apply(this, exit);
    };
  }
}
workerThreads.Worker = WorkerEndingAsThePlatform;

// ---- work of other threads ---------------------------------------------------

const heardLate = () => new Promise(resolve => { realSetTimeout(resolve, THREAD_MS); });

/** `holder[name]`, whose promise settles as it did, late. */
function settleLate(holder, name) {
  const settles = holder[name];
  Object.defineProperty(holder, name, {
    ...Object.getOwnPropertyDescriptor(holder, name),
    value: function (...args) {
      return settles.apply(this, args).finally(heardLate);
    },
  });
}

/** `holder[name]`, whose last argument is called back late; the rest of it (no callback given) unchanged. */
function callBackLate(holder, name) {
  const calls = holder[name];
  holder[name] = Object.assign(function (...args) {
    const callback = args.at(-1);
    if (typeof callback !== 'function') return calls.apply(this, args);
    return calls.call(this, ...args.slice(0, -1), (...said) => { realSetTimeout(() => callback(...said), THREAD_MS); });
  }, calls);
}

if (THREAD_MS > 0) {
  for (const name of ['digest', 'sign', 'verify', 'encrypt', 'decrypt', 'importKey', 'generateKey', 'deriveBits']) {
    settleLate(Object.getPrototypeOf(globalThis.crypto.subtle), name);
  }
  for (const name of ['arrayBuffer', 'text']) settleLate(Blob.prototype, name);
  const file = await fsPromises.open(new URL(import.meta.url));
  for (const name of ['read', 'readFile', 'write', 'writeFile', 'stat', 'truncate']) settleLate(Object.getPrototypeOf(file), name);
  await file.close();
  for (const name of ['readFile', 'writeFile', 'open', 'stat', 'lstat', 'readdir', 'mkdir', 'rename', 'rm', 'unlink', 'access', 'copyFile']) {
    settleLate(fsPromises, name);
  }
  for (const name of ['read', 'readFile', 'write', 'writeFile', 'open', 'stat', 'readdir']) callBackLate(fs, name);
}
module.syncBuiltinESMExports();
