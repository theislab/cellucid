/**
 * @fileoverview The page's frames while a kernel program runs, and what they
 * teach: how many workers a gang may take on this machine while the page
 * stays usable.
 *
 * A gang runs on every worker of the pool. Whether that leaves the page its
 * frames depends on the machine and on what else it runs, never on the
 * engine's name, so it is measured: `watchFrames` times the page's animation
 * frames from a chain's opening to its close, apart for the time before its
 * first run and for its runs.
 *
 * **Only what the gang did counts.** A frame is late for one of two reasons:
 * the page made it late itself, or the page was ready and the frame did not
 * come. A person who colors the view, takes a step back or opens a dialog
 * while a program runs owes the page work of its own, and that work is no
 * measure of the gang: counted, each such action would lower every later
 * run of the page. So the watch takes the page's own part off each frame:
 * - **What held the page's thread.** A heartbeat beside the frame clock (a
 *   timer every `HEARTBEAT_MS`) says when the thread answered. Where two
 *   answers are `HELD_AT_MS` apart or more, the thread was held between
 *   them (a task of the page's, its style and layout, a frame it draws on
 *   the thread, the engine's own work for the page), and that time is taken
 *   off the frame it fell in. What is left is how long the page waited for
 *   a frame with its thread free (`longestWaitMs`). A thread that answers a
 *   little late all the while is not held: under a gang that takes the
 *   machine it answers every two or three heartbeats while its frames come
 *   many times later (measured: Compute's decision record).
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
 * **The rule.** A chain whose runs had a frame the page waited for longer
 * than `FRAME_BUDGET_MS` lowers the count for the next chain (unless the
 * page waited as long just before it: a page held back by something else
 * teaches nothing of the gang): to the workers the chain ran on, scaled by
 * the budget over the longest wait (the wait grows about as the workers do;
 * measured: Compute's decision record), and by one worker at least.
 * `CLEAN_CHAINS_TO_RAISE` chains in a row without such a frame raise it by
 * one again, to the pool's size at most; when the chain right after a raise
 * has one, the next raise waits twice as many chains, so a machine that
 * holds only so many workers is asked for one more ever more rarely. A
 * result is the same at any count; only its time changes.
 *
 * The count is a measure of the machine (`utils/machine.js` `gangWorkers`),
 * so a test holds it. It is kept in memory and, as a convenience across
 * visits, in this browser's storage under the browser and the cores it was
 * learnt for; a browser that keeps nothing learns it again.
 *
 * A hidden page draws no frames and teaches nothing.
 *
 * @module worker-pool/frame-watch
 */

import { measureOf, reportedCores } from '../../utils/machine.js';
import { webStorage } from '../../utils/web-storage.js';

/**
 * The longest a frame may take while a program runs for the page to count
 * as usable: the Long Tasks definition of a task a person notices.
 */
export const FRAME_BUDGET_MS = 50;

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

/** Frames a window holds at least before anything is concluded from it. */
const FRAMES_TO_JUDGE = 10;

/** Chains in a row without a long wait before the count is raised by one. */
const CLEAN_CHAINS_TO_RAISE = 2;

/** Where the count is kept across visits. */
export const GANG_WORKERS_STORAGE_KEY = 'cellucid:gang-workers:v1';

/**
 * What the frames taught: the most workers a gang takes (null: every worker
 * of the pool), the chains without a long wait since it last changed,
 * whether the last change was a raise no chain has confirmed yet, and the
 * chains without a long wait the next raise waits for.
 */
let taught = { most: null, clean: 0, raised: false, patience: CLEAN_CHAINS_TO_RAISE };
let recalled = false;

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

const machineKey = (scope = globalThis) => `${String(scope.navigator?.userAgent ?? '')}|${reportedCores(scope) ?? 0}`;

function recall() {
  if (recalled) return;
  recalled = true;
  try {
    const saved = JSON.parse(webStorage('localStorage')?.getItem(GANG_WORKERS_STORAGE_KEY) ?? 'null');
    if (saved?.machine === machineKey() && Number.isSafeInteger(saved.most) && saved.most >= 1) taught = { ...taught, most: saved.most };
  } catch {
    // Kept as a convenience: without it the count is learnt again.
  }
}

function keep() {
  try {
    webStorage('localStorage')?.setItem(GANG_WORKERS_STORAGE_KEY, JSON.stringify({ machine: machineKey(), most: taught.most }));
  } catch {
    // As above.
  }
}

/**
 * The most workers a gang runs on, of a pool of `poolSize`: as the page's
 * frames taught, or as held (`gangWorkers`; held at null: not lowered).
 *
 * @param {number} poolSize
 * @returns {number} 1 to `poolSize`
 */
export function taughtGangWorkers(poolSize) {
  const most = measureOf('gangWorkers', () => {
    recall();
    return taught.most;
  });
  return most === null ? poolSize : Math.max(1, Math.min(poolSize, most));
}

/**
 * @typedef {Object} FrameWindow
 * @property {number} frames - The frames judged: every frame but the page's own drawing
 * @property {number} longestWaitMs - The longest the page waited for one of them with its thread free
 */

/**
 * What a chain's frames teach (`watchFrames`' `stop()`), for a chain that
 * ran on `workers` workers of a pool of `poolSize`.
 *
 * @param {{before: FrameWindow, during: FrameWindow}|null} frames
 * @param {number} workers
 * @param {number} poolSize
 */
export function learnFromFrames(frames, workers, poolSize) {
  if (frames === null || frames.during.frames < FRAMES_TO_JUDGE) return;
  recall();
  const usual = frames.before.frames >= FRAMES_TO_JUDGE ? frames.before.longestWaitMs : 0;
  // A page that waited for its frames before the run was held back by something else: it teaches nothing of the gang.
  if (usual > FRAME_BUDGET_MS) return;
  if (frames.during.longestWaitMs > FRAME_BUDGET_MS) {
    if (workers === 1) return;
    const scaled = Math.ceil((workers * FRAME_BUDGET_MS) / frames.during.longestWaitMs);
    taught = {
      most: Math.max(1, Math.min(workers - 1, scaled)),
      clean: 0,
      raised: false,
      // A raise the very next chain took back: the next one waits twice as long.
      patience: taught.raised ? taught.patience * 2 : taught.patience,
    };
    keep();
    return;
  }
  if (taught.most === null) return;
  // A chain without a long wait right after a raise confirms it.
  if (taught.raised) taught = { ...taught, raised: false, patience: CLEAN_CHAINS_TO_RAISE };
  if (++taught.clean < taught.patience) return;
  taught = { ...taught, most: taught.most + 1 >= poolSize ? null : taught.most + 1, clean: 0, raised: true };
  keep();
}

/** Forget what the frames taught (tests). */
export function forgetGangWorkers() {
  taught = { most: null, clean: 0, raised: false, patience: CLEAN_CHAINS_TO_RAISE };
  recalled = true;
}

/**
 * Time the page's frames from now until `stop()` (module overview).
 *
 * @param {typeof globalThis} [scope]
 * @returns {{running: (on: boolean) => void, stop: () => ({before: FrameWindow, during: FrameWindow}|null)}}
 *   `running(on)`: a program runs from now (or no longer); `stop()`: what
 *   was seen before the first run and during the runs, or null where the
 *   page draws no frames (a worker, Node, a hidden page)
 */
export function watchFrames(scope = globalThis) {
  const request = scope.requestAnimationFrame;
  if (typeof request !== 'function' || scope.document?.visibilityState === 'hidden') {
    return { running() {}, stop: () => null };
  }
  const clock = () => scope.performance.now();
  /** @type {FrameWindow} */
  const before = { frames: 0, longestWaitMs: 0 };
  /** @type {FrameWindow} */
  const during = { frames: 0, longestWaitMs: 0 };
  /** @type {FrameWindow|null} */
  let current = before;
  let ran = false;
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
    } else if (frameAt !== null && current !== null) {
      current.frames++;
      // A frame is as long as the shorter of its two clocks says: when its callback ran (which a short task ahead
      // of it puts off) and the timestamp the engine gave it (which can lag behind the callbacks and then jump).
      const waited = Math.min(now - frameAt, stamp - stampAt) - heldMs;
      if (waited > current.longestWaitMs) current.longestWaitMs = waited;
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
      // Between runs the page's frames are neither window's.
      current = on ? during : ran ? null : before;
      if (on) ran = true;
      frameAt = null;
    },
    stop() {
      scope.cancelAnimationFrame?.call(scope, handle);
      scope.clearTimeout(timer);
      scope.document?.removeEventListener('visibilitychange', onVisibility);
      return hidden ? null : { before, during };
    },
  };
}
