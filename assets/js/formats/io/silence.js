/**
 * When what a thread waits for is silent: a web host asked for bytes
 * (`byte-source.js` `fetchOnce`), or the page's byte cache asked what it
 * holds (`range-cache.js` `ask`).
 *
 * A timer alone cannot tell on a worker. In WebKit the page's thread hands a
 * worker's requests to the network and their answers back, and its messages
 * to another worker, while the worker's own timers run on. A busy page holds
 * a request its host has not seen yet, or an answer that came at once, and a
 * timer reads both as silence: the worker asks again, and the host is asked
 * twice once the page is free.
 *
 * So a wait is looked at as it lasts, `LOOKS` times over the silence it is
 * allowed. A look is an echo (`requestEcho`): a request of the thread's own
 * that asks no host and goes the way its requests go. The wait is judged
 * once the echo is back:
 *
 * - What came for the thread before the echo passed is taken in first, so an
 *   answer that has arrived is never judged missing.
 * - An echo away for longer than the looks are apart was held, and with it
 *   all else the thread sent or was sent: that time is not counted as
 *   silence. A second echo goes out at once and is judged instead, so that
 *   what the page held from others too (another reader's word that the host
 *   delivers) is heard first.
 * - The time between the looks always counts, so a page that never rests
 *   puts the judgment off by what it holds, never for ever.
 *
 * Where nothing holds a thread's requests every echo is back at once, and a
 * silence is found when its time is up. A wait answered before its first
 * look sends none.
 *
 * @module formats/io/silence
 */

import { streamBytes } from './whole-bytes.js';

/**
 * How often a wait is looked at over the silence it is allowed. A hold
 * shorter than the looks are apart is not seen, so a host has at least nine
 * tenths of its time from when its request went out; a silent link costs an
 * echo a tenth. A measuring choice.
 */
const LOOKS = 10;

/** An empty resource that no host is asked for: its request takes a request's way and nothing else. */
const NOTHING = 'data:,';

/** Whether this thread is a worker's: another thread may hand its requests over. */
function onWorker() {
  return typeof WorkerGlobalScope === 'function' && globalThis instanceof WorkerGlobalScope;
}

/**
 * Calls `callback` once what this thread asks for passes: on a worker, once a
 * request of its own that asks no host has come back; on the page, whose
 * thread waits for no other, a turn later, when what reached it while it was
 * busy has been taken in.
 *
 * @param {() => void} callback
 */
export function requestEcho(callback) {
  if (!onWorker()) {
    setTimeout(callback, 0);
    return;
  }
  // One that could not be sent says nothing of a page holding it: it is back.
  fetch(NOTHING).then(answer => streamBytes(answer.body)).catch(() => {}).then(callback);
}

/**
 * What watches the waits of one link: `watchSilence(wait)`, on the clock
 * `now`, the timers `after` and the echoes `echo`. The waits of a link looked
 * at together share one echo.
 *
 * @param {{now: () => number, after: (ms: number, callback: () => void) => () => void,
 *   echo: (callback: () => void) => void}} on
 * @returns {(wait: {allowedMs: () => number, heardAt?: () => number, onSilent: (silentMs: number) => boolean|void}) => SilenceWatch}
 */
export function createSilenceWatch({ now, after, echo }) {
  /** The echo on its way: when it was sent, and whom its return tells. @type {{sentAt: number, told: Set<Function>}|null} */
  let going = null;

  /** Tell `told(sentAt, backAt)` of the return of the echo on its way if `sharedBy(sentAt)`, else of a new one; answers what stops it. */
  function nextEcho(sharedBy, told) {
    if (going === null || !sharedBy(going.sentAt)) {
      const own = { sentAt: now(), told: new Set() };
      going = own;
      echo(() => {
        if (going === own) going = null;
        const backAt = now();
        for (const tell of [...own.told]) if (own.told.has(tell)) tell(own.sentAt, backAt);
      });
    }
    const joined = going;
    joined.told.add(told);
    return () => joined.told.delete(told);
  }

  /**
   * Watch one wait from now on, until it is stopped or found silent.
   * `allowedMs()`: how long it may stay silent; `heardAt()`: when something
   * was last heard that says it is not (-Infinity: nothing yet);
   * `onSilent(silentMs)`: called once it has been silent for that long, with
   * how long it was; one that answers true is watched afresh.
   */
  return function watchSilence({ allowedMs, heardAt = () => -Infinity, onSilent }) {
    const startedAt = now();
    /** The silence is counted from here: the start of the wait, moved on by the time the page held it. */
    let since = startedAt;
    /** Whether the page was found to hold what is waited for. */
    let held = false;
    /** When the echo waited for now was sent; null when none is on its way. */
    let lookedAt = null;
    let stopWaiting = () => {};
    const apart = () => allowedMs() / LOOKS;
    const quietSince = () => Math.max(since, heardAt());
    const lookIn = ms => {
      stopWaiting = after(Math.max(0, ms), () => {
        // Something was heard not long ago: nothing is held, and nothing silent yet.
        const quietMs = now() - quietSince();
        if (quietMs < apart()) lookIn(apart() - quietMs);
        else look(sentAt => sentAt > startedAt);
      });
    };
    const look = (sharedBy, again = false) => {
      const stopEcho = nextEcho(sharedBy, (sentAt, backAt) => {
        stopEcho();
        lookedAt = null;
        const awayMs = backAt - sentAt;
        if (awayMs > apart()) {
          held = true;
          since = Math.min(backAt, quietSince() + awayMs);
          if (!again) {
            look(at => at >= backAt, true);
            return;
          }
        }
        const silentMs = backAt - quietSince();
        if (silentMs < allowedMs()) {
          lookIn(Math.min(apart(), allowedMs() - silentMs));
          return;
        }
        if (onSilent(silentMs) !== true) return;
        since = now();
        lookIn(apart());
      });
      lookedAt = going.sentAt;
      stopWaiting = stopEcho;
    };
    lookIn(apart());
    return {
      stop: () => stopWaiting(),
      waitedMs: () => (held || (lookedAt !== null && now() - lookedAt > apart()) ? null : now() - startedAt),
    };
  };
}

/**
 * One wait being watched. `stop()` ends the watch. `waitedMs()`: how long
 * what was waited for took to come, now that it has; null when the page held
 * it meanwhile, which says nothing of who was asked.
 *
 * @typedef {{stop: () => void, waitedMs: () => number|null}} SilenceWatch
 */
