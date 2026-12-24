/**
 * Virtual time for tests of code that measures time or waits on latency.
 *
 * A fake source stands for a link with a round trip by sleeping on this
 * clock (`sleep(ms)`), and the code under test measures with it (`now`, given
 * as its `clock`). The clock moves only when the process is idle: no promise
 * continuation and no `setImmediate` callback is left to run, so every request
 * the code would start at this instant has started. Then it jumps to the
 * earliest sleeper's wake-up time and wakes every sleeper due then, in the
 * order they slept. Work the process does between two jumps takes no time.
 *
 * So what a test asserts on elapsed time is the structure of the requests
 * (how many round trips run one after another), never how fast the machine
 * running the test is: a loaded CI runner gives the same times as an idle one.
 *
 * Idle is read from the event loop itself (`process.getActiveResourcesInfo`):
 * the readers under test schedule their plans with `setImmediate`, and a
 * pending one is listed there. Real timers (`setTimeout`) are not waited for;
 * code that waits on one is not under virtual time.
 *
 * The event loop lists nothing for work on libuv's thread pool, and Node's
 * `DecompressionStream` (the readers' DEFLATE, `io/inflate.js`) and
 * `CompressionStream` inflate and deflate there (`node:zlib`). So zlib's work
 * is counted here (each chunk from when its transform starts to when it
 * finishes or its stream closes) and idle waits for it too. Without that the
 * clock would move while a chunk was still inflating, and requests its
 * decoded bytes lead to would be counted a round late on a machine that
 * inflates slowly.
 *
 * Nor does it list a message between two `MessagePort`s of this thread (the
 * page's range cache and a reader in the same realm, a gang's channel): Node
 * delivers one on a later turn of the loop than a `setImmediate` posted with
 * it. So every message posted is counted (`postMessage`), and idle waits,
 * whenever one was posted since it last looked, for a message of its own to
 * go there and back on a channel of its own: messages posted before it are
 * delivered by then, and whatever their handlers post is counted in turn.
 * Without that the clock would move while a port's answer was still on its
 * way, and a wait bounded by one round trip would end before an answer that
 * takes no time.
 */

import zlib from 'node:zlib';

const IDLE_ROUNDS_LIMIT = 100_000;

/** zlib chunks in work on the thread pool, and who waits for there to be none. */
let zlibWorking = 0;
let zlibIdle = [];

function zlibChunkDone() {
  zlibWorking -= 1;
  if (zlibWorking > 0) return;
  const waiting = zlibIdle;
  zlibIdle = [];
  for (const resolve of waiting) resolve();
}

// Every zlib, brotli and zstd stream transforms through ZlibBase's `_transform`.
let zlibBase = zlib.Inflate.prototype;
while (!Object.hasOwn(zlibBase, '_transform')) zlibBase = Object.getPrototypeOf(zlibBase);
const zlibTransform = zlibBase._transform;
zlibBase._transform = function countedTransform(chunk, encoding, callback) {
  zlibWorking += 1;
  let counted = true;
  // A chunk that fails ends its stream without calling back.
  const finish = () => {
    if (!counted) return;
    counted = false;
    this.off('close', finish);
    zlibChunkDone();
  };
  this.once('close', finish);
  return zlibTransform.call(this, chunk, encoding, (...args) => {
    finish();
    callback(...args);
  });
};

/** Messages posted between ports of this thread, and how many idle has seen delivered. */
let portMessagesPosted = 0;
let portMessagesSeen = 0;
const postPortMessage = MessagePort.prototype.postMessage;
MessagePort.prototype.postMessage = function countedPostMessage(...args) {
  portMessagesPosted += 1;
  return postPortMessage.apply(this, args);
};

/** A message of idle's own, there and back on a channel of its own (its posts uncounted). */
let echo = null;
function portRoundTrip() {
  if (echo === null) {
    const { port1, port2 } = new MessageChannel();
    port2.onmessage = event => postPortMessage.call(port2, event.data);
    port1.onmessage = () => {
      // Kept alive only while a wait is under way, as a pending `setImmediate` keeps the process.
      port1.unref();
      echo.waiting.splice(0).forEach(resolve => resolve());
    };
    port1.unref();
    port2.unref();
    echo = { port: port1, waiting: [] };
  }
  return new Promise(resolve => {
    echo.waiting.push(resolve);
    echo.port.ref();
    postPortMessage.call(echo.port, null);
  });
}

/** The wait for idle in progress, shared: two waits of their own would each see the other's callback pending. */
let idle = null;

/**
 * Resolves on a later macrotask once no `setImmediate` callback is pending,
 * zlib has no chunk in work and every message posted between ports of this
 * thread has been delivered.
 */
export function settle() {
  idle ??= (async () => {
    try {
      for (let round = 0; round < IDLE_ROUNDS_LIMIT; round++) {
        if (zlibWorking > 0) await new Promise(resolve => { zlibIdle.push(resolve); });
        await new Promise(resolve => setImmediate(resolve));
        if (portMessagesPosted !== portMessagesSeen) {
          portMessagesSeen = portMessagesPosted;
          await portRoundTrip();
          continue;
        }
        if (zlibWorking === 0 && !process.getActiveResourcesInfo().includes('Immediate')) return;
      }
      throw new Error(`the process never went idle in ${IDLE_ROUNDS_LIMIT} rounds of setImmediate`);
    } finally {
      idle = null;
    }
  })();
  return idle;
}

/**
 * `after(ms, callback)` is a timer on the clock, with the shape of the
 * timers a link runs on (`ResponseClock`'s `after`): it calls `callback` once
 * the clock reaches `ms` from now and returns what cancels it. A cancelled
 * timer is forgotten: the clock never moves to its time.
 *
 * `from` is the clock's first reading (0 by default).
 *
 * @param {{from?: number}} [options]
 * @returns {{now: () => number, sleep: (ms: number) => Promise<void>,
 *   after: (ms: number, callback: () => void) => () => void, settle: () => Promise<void>}}
 */
export function virtualTime({ from = 0 } = {}) {
  let current = from;
  let order = 0;
  /** @type {Array<{at: number, order: number, wake: () => void, cancelled: boolean}>} */
  const sleepers = [];
  let driving = false;

  async function drive() {
    driving = true;
    try {
      while (sleepers.length > 0) {
        await settle();
        if (sleepers.length === 0) break;
        let at = Infinity;
        for (const sleeper of sleepers) at = Math.min(at, sleeper.at);
        current = at;
        const due = sleepers.filter(sleeper => sleeper.at === at).sort((a, b) => a.order - b.order);
        for (const sleeper of due) sleepers.splice(sleepers.indexOf(sleeper), 1);
        // A timer woken first may cancel one due with it.
        for (const sleeper of due) if (!sleeper.cancelled) sleeper.wake();
      }
    } finally {
      driving = false;
    }
  }

  function after(ms, callback) {
    if (!(ms >= 0)) throw new RangeError(`a sleep of ${ms} ms`);
    // A wait moves the clock, as it does a real one: one too short to change its reading (what rounding left of a
    // longer wait) ends at the next reading, or code that waits out a rest would wait for ever.
    const at = ms > 0 && current + ms === current ? current * (1 + Number.EPSILON) : current + ms;
    const sleeper = { at, order: order++, wake: callback, cancelled: false };
    sleepers.push(sleeper);
    if (!driving) drive();
    return () => {
      sleeper.cancelled = true;
      const at = sleepers.indexOf(sleeper);
      if (at >= 0) sleepers.splice(at, 1);
    };
  }

  return {
    now: () => current,
    sleep: ms => new Promise(wake => { after(ms, wake); }),
    after,
    settle,
  };
}

/**
 * Run `body` with `performance.now` reading `now` (a virtual clock's
 * `now`), then put the real one back: for code under test that times its
 * own work with `performance.now` (a measured read rate, a time left), so
 * what it measures is what the test set, not how busy the machine is.
 *
 * @template T
 * @param {() => number} now
 * @param {() => T|Promise<T>} body
 * @returns {Promise<T>}
 */
export async function onClock(now, body) {
  const realNow = performance.now;
  performance.now = now;
  try {
    return await body();
  } finally {
    performance.now = realNow;
  }
}

/**
 * Run `body` with the global `setTimeout` and `clearTimeout` on `clock` (a
 * `virtualTime()`), then put the real ones back: for code under test whose
 * own timer is the subject (a grace of one round trip, a debounce), so it
 * fires at the clock's time, in order with the test's own sleeps on it,
 * however late the machine would fire a real one. Nothing in `body` may
 * wait on a real timer of its own (`until`'s poll is one).
 *
 * @template T
 * @param {ReturnType<typeof virtualTime>} clock
 * @param {() => T|Promise<T>} body
 * @returns {Promise<T>}
 */
export async function onTimers(clock, body) {
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  globalThis.setTimeout = (callback, ms = 0, ...args) => ({ cancel: clock.after(Math.max(0, Number(ms) || 0), () => callback(...args)) });
  globalThis.clearTimeout = timer => { timer?.cancel?.(); };
  try {
    return await body();
  } finally {
    Object.assign(globalThis, real);
  }
}

/** Where the last `onVirtualTime` of this thread left its clock: the next one starts no earlier. */
let virtualTimeReached = 0;

/**
 * Run `body` on virtual time: the global timers (`onTimers`) and
 * `performance.now` (`onClock`) on one `virtualTime()`, for code under test
 * that builds its timers and clocks from the platform's rather than taking
 * them as arguments (a link's probe and its retries, a provider's requests,
 * the realm's book of hosts, `realmHosts`). Its waits take no real time and
 * end in the order their lengths say, however busy the machine is, and a
 * span it measures is the length of the waits inside it, exactly.
 *
 * The clock starts at the real clock's reading, or where the previous
 * `onVirtualTime` of this thread left it if that is later, so what a
 * realm-wide record (the book of hosts) kept in one test is never in the
 * future of the next. Nothing in `body` may wait on real input or output
 * while a timer is pending (a server, a file read with promises, a worker
 * thread): the clock moves whenever the thread is idle. A timer still
 * pending when `body` ends never fires: what the test left running stops
 * there, as a closed page's would, instead of going on afterwards on the real
 * clock (where a request's stall timer would keep the file running for its
 * whole length).
 *
 * `body` is given the clock: a wait of the test's own is its `sleep`, so
 * the test says which clock it waits on (`fixed-waits-contract.test.mjs`
 * reads a promise a timer resolves as a real wait).
 *
 * @template T
 * @param {(clock: ReturnType<typeof virtualTime>) => T|Promise<T>} body
 * @returns {Promise<T>}
 */
export async function onVirtualTime(body) {
  const time = virtualTime({ from: Math.max(Math.ceil(performance.now()), virtualTimeReached) });
  /** What cancels each timer set in `body` that has not fired. */
  const pending = new Set();
  const scoped = {
    ...time,
    after(ms, callback) {
      const cancel = time.after(ms, () => {
        pending.delete(cancel);
        callback();
      });
      pending.add(cancel);
      return () => {
        pending.delete(cancel);
        cancel();
      };
    },
    sleep: ms => new Promise(wake => { scoped.after(ms, wake); }),
  };
  try {
    return await onTimers(scoped, () => onClock(time.now, () => body(scoped)));
  } finally {
    for (const cancel of pending) cancel();
    virtualTimeReached = time.now();
  }
}

/**
 * `test` (node:test's) with each test's body run on virtual time
 * (`onVirtualTime`): for a file whose every test reads through code that
 * builds its timers and clock from the platform's, and waits on no real input
 * or output while a timer is pending.
 *
 * @param {typeof import('node:test').test} test
 * @returns {typeof import('node:test').test}
 */
export function onVirtualTimeEach(test) {
  return (name, ...rest) => {
    const body = rest.pop();
    return test(name, ...rest, t => onVirtualTime(() => body(t)));
  };
}
