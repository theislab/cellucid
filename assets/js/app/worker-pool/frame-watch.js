/**
 * @fileoverview The page's frames while a kernel program runs, and what they
 * teach: how many workers a gang may take on this machine while the page
 * stays usable.
 *
 * A gang runs on every worker of the pool. Whether that leaves the page its
 * frames depends on the machine and on what else it runs, never on the
 * engine's name, so it is measured: `watchFrames` times the page's animation
 * frames while a chain's programs run.
 *
 * **Only what the page waited for counts.** A frame is late for one of two
 * reasons: the page made it late itself, or the page was ready and the frame
 * did not come. A person who colors the view, takes a step back or opens a
 * dialog while a program runs owes the page work of its own, and that work
 * is no measure of the gang. So the watch takes the page's own part off each
 * frame:
 * - **What held the page's thread.** A heartbeat beside the frame clock (a
 *   timer every `HEARTBEAT_MS`) says when the thread answered. Where two
 *   answers are `HELD_AT_MS` apart or more, the thread was held between
 *   them (a task of the page's, its style and layout, a frame it draws on
 *   the thread, the engine's own work for the page), and that time is taken
 *   off the frame it fell in. What is left is how long the page waited for
 *   a frame with its thread free. A thread that answers a little late all
 *   the while is not held: under a gang that takes the machine it answers
 *   every two or three heartbeats while its frames come many times later
 *   (measured: Compute's decision record).
 * - **What the page drew.** A frame of the scene is drawn off the thread
 *   where a GPU or a software renderer in another process draws it, and the
 *   frames after it come late with the thread free. The viewer says when it
 *   drew and whether the GPU still runs its last frame
 *   (`setPageDrawingProbe`); a frame that closes while it does, and the one
 *   after it, are the page's own and are not judged at all.
 *
 * A gang that left the page's thread no core at all would therefore not be
 * seen by this rule: a held thread looks the same whoever held it. The pool
 * is two workers short of the machine's cores (`analysisPoolSize`).
 *
 * **The typical second, not the worst frame.** A gang takes its cores for as
 * long as it runs, so the frames it keeps from the page are late all the
 * while. A late frame now and then is something else (a browser's collector,
 * the repaint behind it, its compositor missing a frame while cores are
 * idle), and a longer run meets more of them. So a run is judged by its
 * seconds: the longest wait in each, and of those the one half the run's
 * time is at or over (`waitMs`). Over `FRAME_BUDGET_MS`, the page is late
 * in most seconds a person could use it in.
 *
 * **Every change of the count is a trial.** A late run halves the count for
 * the next chain. Were the gang the cause, the wait falls with the workers;
 * a wait that stays where it was has another cause (another program on the
 * machine, a page composited on the CPU), and the lowering is undone. While
 * the count is lowered, `CHAINS_TO_RAISE` chains in a row in time double it
 * again, to the pool's size at most; a raise whose chain is late is undone.
 * A trial that failed makes the next of its kind wait twice as many chains.
 * So a step costs a run at most about twice its time, whatever one run met,
 * and the count comes back as fast as it went. A result is the same at any
 * count; only its time changes.
 *
 * The count is a measure of the machine as it is now (`utils/machine.js`
 * `gangWorkers`, so a test holds it), and it is this page's alone: what else
 * the machine ran today says nothing of the next visit.
 *
 * A hidden page draws no frames and teaches nothing.
 *
 * @module worker-pool/frame-watch
 */

import { measureOf } from '../../utils/machine.js';

/**
 * The longest a frame may take while a program runs for the page to count
 * as usable: the Long Tasks definition of a task a person notices.
 */
const FRAME_BUDGET_MS = 50;

/**
 * The heartbeat's period: half a display frame at 60 Hz, so a frame's own
 * interval holds an answer of the thread, and above the 4 ms every engine
 * clamps a repeating timer to.
 */
const HEARTBEAT_MS = 8;

/**
 * How far apart two answers of the thread are for it to have been held
 * between them: half a frame's budget. A hold that long, with the display
 * frame that follows it, is a late frame or most of one; a thread a busy
 * machine wakes late answers closer together than that (measured: Compute's
 * decision record).
 */
const HELD_AT_MS = FRAME_BUDGET_MS / 2;

/**
 * The frames that are the page's own once it drew or its last frame is
 * still on the GPU: the one that closes then, and the next (a frame is
 * presented one frame after the GPU finished it).
 */
const OWN_FRAMES_AFTER_DRAWING = 2;

/** The piece of a run its longest wait is taken in: long enough to hold what a person does at once (a press and its answer). */
const SECOND_MS = 1000;

/** The seconds a run has at least before one of them is called typical: of three, one odd one out decides nothing. */
const SECONDS_TO_JUDGE = 3;

/** Chains in a row in time before a lowered count is raised, and what a failed trial makes the next one wait for at first. */
const CHAINS_TO_RAISE = 2;

/**
 * What the frames taught.
 *
 * @typedef {Object} Taught
 * @property {number|null} most - The most workers a gang takes, or null: every worker of the pool
 * @property {{most: number|null, workers: number, waitMs: number|null}|null} trial - The change of `most` no chain has
 *   judged yet, or null: what `most` was before it, and of a lowering the workers and the wait of the chain that asked
 *   for it (of a raise `waitMs` is null)
 * @property {number} inTime - The chains in a row in time since `most` last changed
 * @property {number} raiseAfter - How many of them the next raise waits for
 * @property {number} late - The late chains since a lowering was last undone
 * @property {number} lowerAfter - How many of them the next lowering lets pass
 */

/** @type {Readonly<Taught>} */
const UNTAUGHT = Object.freeze({ most: null, trial: null, inTime: 0, raiseAfter: CHAINS_TO_RAISE, late: 0, lowerAfter: 0 });
/** @type {Readonly<Taught>} */
let taught = UNTAUGHT;

/**
 * The page's own drawing, as its viewer answers it, or null where nothing
 * draws a scene (a page without a viewer, Node).
 * @type {(() => ({drawn: number, onGpu: boolean}|null))|null}
 */
let pageDrawing = null;

/**
 * Say how the page's own drawing is read (once, where the page is put
 * together): `probe()` answers the number of scene frames drawn so far and
 * whether the GPU still runs the last one, or null when there is no viewer
 * to ask any more.
 *
 * @param {(() => ({drawn: number, onGpu: boolean}|null))|null} probe
 */
export function setPageDrawingProbe(probe) {
  pageDrawing = probe;
}

/**
 * The most workers a gang runs on, of a pool of `poolSize`: as the page's
 * frames taught, or as held (`gangWorkers`; held at null: not lowered).
 *
 * @param {number} poolSize
 * @returns {number} 1 to `poolSize`
 */
export function taughtGangWorkers(poolSize) {
  const most = measureOf('gangWorkers', () => taught.most);
  return most === null ? poolSize : Math.max(1, Math.min(poolSize, most));
}

/**
 * @typedef {Object} FramesSeen
 * @property {number} frames - The frames judged: every frame of the runs but the page's own drawing
 * @property {number} longestWaitMs - The longest the page waited for one of them with its thread free
 * @property {number} seconds - The whole seconds those frames make up
 * @property {number} waitMs - The longest wait of the typical second: half the seconds' time is in seconds with one as long
 */

/**
 * What a chain's frames teach (`watchFrames`' `stop()`), for a chain that
 * ran on `workers` workers of a pool of `poolSize` (module overview).
 *
 * @param {FramesSeen|null} seen
 * @param {number} workers
 * @param {number} poolSize
 */
export function learnFromFrames(seen, workers, poolSize) {
  if (seen === null || seen.seconds < SECONDS_TO_JUDGE) return;
  const late = seen.waitMs > FRAME_BUDGET_MS;
  const { trial } = taught;
  if (trial !== null && trial.waitMs !== null) {
    // A lowering on trial. Kept from its frames by the gang, the page waits in proportion to the workers; by anything
    // else, as long as before. The wait is nearer to the second above the two's geometric mean.
    if (late && seen.waitMs > trial.waitMs * Math.sqrt(workers / trial.workers)) {
      taught = { ...UNTAUGHT, most: trial.most, raiseAfter: taught.raiseAfter, lowerAfter: Math.max(CHAINS_TO_RAISE, 2 * taught.lowerAfter) };
      return;
    }
    taught = { ...taught, trial: null, lowerAfter: 0 };
  } else if (trial !== null && workers > trial.most) {
    // A raise on trial: judged by a chain on more workers than before it.
    if (late) {
      taught = { ...UNTAUGHT, most: trial.most, raiseAfter: 2 * taught.raiseAfter };
      return;
    }
    taught = { ...taught, trial: null, raiseAfter: CHAINS_TO_RAISE };
  }
  if (late) {
    if (taught.late < taught.lowerAfter) {
      taught = { ...taught, inTime: 0, late: taught.late + 1 };
    } else if (workers > 1) {
      taught = { ...taught, most: Math.ceil(workers / 2), trial: { most: taught.most, workers, waitMs: seen.waitMs }, inTime: 0, late: 0 };
    }
    return;
  }
  if (taught.most === null) return;
  taught = { ...taught, inTime: taught.inTime + 1 };
  if (taught.inTime < taught.raiseAfter) return;
  const raised = 2 * taught.most;
  taught = { ...taught, most: raised >= poolSize ? null : raised, trial: { most: taught.most, workers: taught.most, waitMs: null }, inTime: 0 };
}

/** Forget what the frames taught (tests). */
export function forgetGangWorkers() {
  taught = UNTAUGHT;
}

/**
 * Time the page's frames while programs run, until `stop()` (module
 * overview).
 *
 * @param {typeof globalThis} [scope]
 * @returns {{running: (on: boolean) => void, stop: () => FramesSeen|null}}
 *   `running(on)`: a program runs from now (or no longer); `stop()`: what
 *   was seen during the runs, or null where the page draws no frames (a
 *   worker, Node, a hidden page)
 */
export function watchFrames(scope = globalThis) {
  const request = scope.requestAnimationFrame;
  if (typeof request !== 'function' || scope.document?.visibilityState === 'hidden') {
    return { running() {}, stop: () => null };
  }
  const clock = () => scope.performance.now();
  let frames = 0;
  let longestWaitMs = 0;
  /** The runs' seconds: each its length (a frame longer than a second is one of its own) and the longest wait in it. */
  const seconds = [];
  let secondMs = 0;
  let secondWaitMs = 0;
  let running = false;
  let hidden = false;
  /** When the frame before this one ran, and its own timestamp; null: the next frame closes no interval. */
  let frameAt = null;
  let stampAt = 0;
  /** When the thread last answered: a frame or a beat. */
  let answeredAt = clock();
  /** What the thread was held since `frameAt`. */
  let heldMs = 0;
  /** The frames from here on that are the page's own drawing. */
  let ownFrames = 0;
  let drawn = pageDrawing?.()?.drawn ?? null;

  const answered = now => {
    const apart = now - answeredAt;
    if (apart >= HELD_AT_MS) heldMs += apart - HEARTBEAT_MS;
    answeredAt = now;
  };
  let timer = null;
  const beat = () => {
    answered(clock());
    timer = scope.setTimeout(beat, HEARTBEAT_MS);
  };
  timer = scope.setTimeout(beat, HEARTBEAT_MS);
  let handle = 0;
  const judged = (lengthMs, waitedMs) => {
    frames++;
    longestWaitMs = Math.max(longestWaitMs, waitedMs);
    secondMs += lengthMs;
    secondWaitMs = Math.max(secondWaitMs, waitedMs);
    if (secondMs < SECOND_MS) return;
    seconds.push({ ms: secondMs, waitMs: secondWaitMs });
    secondMs = 0;
    secondWaitMs = 0;
  };
  const frame = stamp => {
    const now = clock();
    answered(now);
    const drawing = pageDrawing?.() ?? null;
    if (drawing !== null && (drawing.onGpu || drawing.drawn !== drawn)) {
      drawn = drawing.drawn;
      ownFrames = OWN_FRAMES_AFTER_DRAWING;
    }
    if (ownFrames > 0) {
      ownFrames--;
    } else if (frameAt !== null && running) {
      // A frame is as long as the shorter of its two clocks says: when its callback ran (which a short task ahead
      // of it puts off) and the timestamp the engine gave it (which can lag behind the callbacks and then jump).
      const lengthMs = Math.min(now - frameAt, stamp - stampAt);
      judged(lengthMs, lengthMs - heldMs);
    }
    frameAt = now;
    stampAt = stamp;
    heldMs = 0;
    handle = request.call(scope, frame);
  };
  handle = request.call(scope, frame);
  // A page hidden meanwhile draws no frames: the gap is no frame of the run.
  const onVisibility = () => {
    if (scope.document.visibilityState === 'hidden') hidden = true;
    frameAt = null;
  };
  scope.document?.addEventListener('visibilitychange', onVisibility);
  return {
    running(on) {
      // Between runs the page's frames are no run's.
      running = on;
      frameAt = null;
    },
    stop() {
      scope.cancelAnimationFrame?.call(scope, handle);
      scope.clearTimeout(timer);
      scope.document?.removeEventListener('visibilitychange', onVisibility);
      return hidden ? null : { frames, longestWaitMs, seconds: Math.floor(seconds.reduce((sum, second) => sum + second.ms, 0) / SECOND_MS), waitMs: typicalWaitMs(seconds) };
    },
  };
}

/**
 * The wait half the time of `seconds` is at or over: their median, each
 * weighed by its length.
 *
 * @param {Array<{ms: number, waitMs: number}>} seconds
 * @returns {number}
 */
function typicalWaitMs(seconds) {
  let left = seconds.reduce((sum, second) => sum + second.ms, 0) / 2;
  for (const second of [...seconds].sort((a, b) => b.waitMs - a.waitMs)) {
    left -= second.ms;
    if (left <= 0) return second.waitMs;
  }
  return 0;
}
