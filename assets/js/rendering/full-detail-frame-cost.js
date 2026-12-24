/**
 * Whether drawing every cell is too slow for interaction on this device, and
 * whether the levels of detail and culling turned on for it are worth the
 * cells they leave out.
 *
 * Levels of detail and frustum culling are off until a frame that draws
 * every cell of every presented pane is measured over
 * `INTERACTIVE_FRAME_BUDGET_MS`; then the render controls turn them on
 * (`app/ui/modules/render-controls.js`) and ask for the frames drawn with
 * them to be measured (`verify`). What a person sees is every cell, unless
 * leaving cells out makes the view move as it should: the choice is kept only
 * where the measurement proves its frames within the budget, or at least
 * `WORTHWHILE_SPEEDUP` times as fast as the frames of every cell
 * (`verdictOf`, reported by `onVerified`); otherwise the render controls turn
 * it off again and say what was measured. A later framing (a zoom where
 * culling would gain) is measured afresh, unless the measurement proves that
 * no framing could be worth it (`hopeless`, below). The
 * measurement, not a cell count or the dimension, decides: the same dataset
 * is fluid on one machine and stalls on another, and a 2D view at full
 * framing (whose level of detail stays at every cell) gains nothing.
 *
 * **What is measured.** The frame time a person sees while moving the view,
 * as bounds the true value lies within (`Bounds`). A browser draws its frames
 * in a pipeline, the GPU executing one frame while the page prepares the
 * next, so a frame lasts the longer of two shares (`frameTimeOf`): the page's
 * (from the start of the animation frame to the frame's last command, read
 * from the clock: exact) and the GPU's (the time it took to execute the
 * frame's commands). The whole frame counts, whichever share makes it slow:
 * a renderer may draw within the page's own calls (WebKit on Linux without a
 * GPU), so the page's share holds the drawing, and nothing tells it from the
 * page's other work. The frames drawn with the choice on tell: a page slow
 * for another reason is measured no faster with it.
 *
 * The GPU's share is read with the best instrument the browser offers:
 * - **A GPU timer** (`EXT_disjoint_timer_query_webgl2`: Chromium on a
 *   hardware GPU; not offered by Chromium's software GL, Firefox or WebKit):
 *   a `TIME_ELAPSED` query around
 *   the frame's commands gives the GPU's time exactly, whenever the page
 *   reads it. A sample the GPU reports as disjoint (its clock reset, the
 *   GPU switched) says nothing and another frame is asked for.
 * - **A fence** (`placeFence`) polled in tasks after the frame, everywhere
 *   else: the GPU finished between the last poll that found the fence
 *   unsignaled (or the fence itself, when the first poll found it
 *   signaled) and the poll that found it signaled. The polls are as far
 *   apart as the browser runs tasks (nested timeouts are clamped, a busy
 *   page runs them late): a few milliseconds on an idle machine, and up to
 *   150 ms on a loaded hosted runner (28_decisions_rendering_layers.md);
 *   once an eighth of the frame's age is longer than that, an eighth of its
 *   age apart (`FENCE_POLL_SPACING_DIVISOR`). The GPU's share is therefore at
 *   least the time from the frame's last command to the first of the two
 *   polls, and at most the time from the frame's start to the second
 *   (`gpuShareOf`). The bounds are measured, not guessed: no constant is
 *   added for noise.
 * - **A wait** (`waitForFrame`), once a fence could not be looked at within
 *   the budget of the frame's end and was then found passed (`isHeld`): a
 *   renderer that draws while it holds the page's thread (Chromium's
 *   SwiftShader, CI's renderer: no task runs until the GPU is done, so every
 *   first poll finds the fence passed, seconds late), or a page held by other
 *   work. Such a fence cannot say on which side of the budget the GPU ended,
 *   so it is no sample, and the frames after it, until one of every cell
 *   keeps the budget, are each read right after their last command: a
 *   one-pixel read of the drawing buffer, which returns once the GPU has run
 *   every command before it, then a second read, the GPU idle, which times a
 *   read itself. The GPU was done by the first read's return and still running
 *   until that less the second read's time. No other task runs while the page
 *   waits, so no other work stretches these bounds. A wait holds the page for
 *   what the GPU has left of the frame, on a renderer that holds it anyway.
 *   The first frame of other cells, which carries their uploads, is not
 *   waited for.
 *
 * **Samples and answers.** A measurement takes frames only while another could
 * change its answer. One frame of every cell not proven over the budget ends
 * it: the cheapest frame is fast, whatever the others take. Two are enough
 * where what lies between them, their bounds included, could not turn the
 * answer (`decide`) and they do not get shorter (`areFalling`: one-off work
 * running out); else `SAMPLES` frames are taken (`answerOf`), as always where
 * frames of every cell take over twice the budget: a choice is then judged by
 * half of their time, and an error in it would turn the verdict. The answer
 * bounds the cheapest frame: the least of the samples' lower bounds and the
 * least of their upper bounds, so the first frame of a dataset (its stores
 * uploaded, its programs linked) or a stall does not count against it. Its `spread` is how far the next-cheapest
 * frame is proven to lie above the cheapest (the next-cheapest's lower bound
 * over the cheapest's upper bound, or 0): frame-to-frame variation the
 * samples prove, never the instrument's resolution counted a second time.
 * Several of an opening's first frames can carry such one-off work, and
 * their distance would then count as variation and hide a gain; so while the
 * two cheapest are proven apart by more than the resolution a fence's polls
 * keep of a frame (`isSteady`), and the answer would still decide something,
 * one more frame is taken, up to twice `SAMPLES`.
 *
 * **The verdict** (`verdictOf`) compares bounds: the frames with the choice
 * on are `faster` when their upper bound lies below the frames of every
 * cell's lower bound by more than either measurement's spread and they are
 * worth the cells left out (`isWorthwhile`), `too-little` when they are
 * faster by less than that; `not-faster`
 * when even the frames of every cell's upper bound is not above their lower
 * bound by more than it; otherwise `unresolved` (the bounds overlap: the
 * instrument cannot tell the frames apart here), which no exact instrument
 * reaches. No term is added to the cheapest sample for the poll interval: a
 * late poll on a busy runner would make it 150 ms and call a frame measured
 * 150 ms faster "no faster"; and the spread of three samples alone, without
 * the resolution, would call frames a poll interval apart faster
 * (28_decisions_rendering_layers.md).
 *
 * **What the counts add.** A frame costs a share that every frame has (the
 * backdrop, the multisampled target, the page's own code) and a share that
 * follows the cells it draws, and both measurements say how many those were:
 * - Where even a frame of no cells would not be worth it (`fixedShareOf`),
 *   the cells are not what makes frames slow here: the answer is `hopeless`,
 *   and no other framing is tried. That share is kept for frames of the same
 *   make-up, whatever cells are opened (`fixedShares`), as long as the GPU is
 *   the same: where it says so of the next dataset's frames, the choice is
 *   not tried, and that is their answer (`onKnown`).
 * - Where the chosen frames, scaled to every cell, would keep the budget
 *   (`refutes`), the frames measured of every cell were slow for another
 *   reason (a GPU still at its idle clock, or busy with what the opening
 *   uploaded): they are measured once more (`onRefuted`) instead of leaving
 *   cells out on a GPU that draws them all in time.
 *
 * **Answers are kept** for the cells and the make-up of the frame they were
 * measured on (`known`, by the viewer's `basisOf`: the dimension and number
 * of cells of each pane, the canvas, its shader quality, backdrop and
 * overlays), until the cells change (`forget`). Each says whether its frames
 * were antialiased, which automatic antialiasing settles only once the
 * representation is shown; the viewer measures again where it differs. Going back to an
 * embedding measured before applies its answer at once.
 *
 * **What is seen meanwhile.** Every cell: the frames of `verify` are drawn onto
 * the canvas and the picture before them is put back over each
 * (`held-picture.js`, by the viewer), so a choice not worth it is never seen,
 * and one worth it changes the picture once.
 *
 * **When.** Once per opening: the viewer arms the measurement once it has
 * published a dataset's cells or a representation of them not measured yet (a
 * publication that failed changed nothing, its measurement included), and
 * frames drawn at full detail after that are sampled until it has its
 * answer, first of all those the opening draws anyway. A sample that leaves
 * the answer open asks for one more frame (`requestFrame`), which the viewer
 * draws once the page is idle: what the opening still does and what a person
 * does come first, and a frame drawn for them is sampled in its place. So the
 * answer comes soon after the opening, not at the first interaction, and no
 * hand waits for it. Frames drawn while a sample is
 * read are not sampled, so it never asks for more. Only frames of every cell
 * by setting are sampled for the first answer: turning levels of detail on
 * (a person's choice, a session's, a caller's) ends the opening's
 * measurement (`disarm`), frames drawn with them on are not reported
 * (`presentedAtFullDetail`, rendering/viewer.js), and an answer that lands
 * after they were turned on is dropped. `verify` then samples the frames
 * drawn with the automatic choice on, against that answer.
 *
 * **Only where an answer could change something.** The viewer looks at the
 * first frame of every cell it would sample (`presentedDrawsFewer`,
 * rendering/viewer.js): when no presented pane has a reduced level of
 * detail for its cells and every pane's cells lie in its view, nothing the
 * render controls could turn on would draw fewer cells, so the measurement
 * stops there (`disarm`) and asks for no frame; the viewer says so
 * (`nothing-fewer`), and the next framing is looked at afresh. Culling is
 * tried with level of detail, and alone only where a cell may lie outside its
 * pane's view. On a GPU that
 * takes seconds a frame the frames a measurement asks for would be most of an
 * opening's time.
 *
 * @module rendering/full-detail-frame-cost
 */

import { measureOf } from '../utils/machine.js';
import { deleteFence, FENCE_POLL_SPACING_DIVISOR, fenceHasPassed, placeFence } from './gl-utils.js';

/**
 * The longest a frame may take for direct manipulation (orbiting, panning,
 * zooming) to stay fluid: 30 frames a second, the usual floor of smooth
 * motion. A UX target, not a property of any device.
 */
export const INTERACTIVE_FRAME_BUDGET_MS = 1000 / 30;

/**
 * Frames a measurement samples where two do not decide it (`decide`); its
 * answer bounds the cheapest. While the two cheapest are proven apart
 * (`isSteady`), up to twice as many.
 */
const SAMPLES = 3;

/**
 * How many times as fast as frames of every cell the chosen frames must be to
 * be worth the cells they leave out, where they do not reach the budget. Half
 * the time is plain to a hand turning the view; a tenth less is not, and cost
 * a dataset of 12,000 cells most of its cells.
 */
const WORTHWHILE_SPEEDUP = 2;

/** The WebGL2 extension that times the GPU's work exactly. */
export const GPU_TIMER_EXTENSION = 'EXT_disjoint_timer_query_webgl2';

/**
 * @typedef {{lo: number, hi: number}} Bounds
 *   Milliseconds: the true value lies in `[lo, hi]` (equal when exact).
 */

/**
 * @typedef {{frame: Bounds, spread: number}} FrameCostAnswer
 *   A measurement's cheapest frame and its proven frame-to-frame spread
 *   (`answerOf`).
 */

/**
 * @typedef {'faster'|'too-little'|'not-faster'|'unresolved'} FrameCostVerdict
 */

/**
 * @typedef {{drawn: number, all: number}} FrameCells
 *   How many cells a frame drew over its panes, of how many they show.
 */

/**
 * @typedef {Readonly<{verdict: FrameCostVerdict, answer: FrameCostAnswer, full: FrameCostAnswer, cullable: boolean, hopeless: boolean, tried: boolean, antialiased: boolean}>} KnownFrameCost
 *   What is known of the choice: its verdict, its frames' answer and the
 *   frames of every cell's, whether culling was part of it, whether no
 *   framing could be worth it (`fixedShareOf`), whether its frames were
 *   drawn (else their answer runs from the share every frame of this make-up
 *   has to a frame of every cell), and whether the frames were antialiased.
 */

/**
 * The time of a frame whose page share is `page` and whose GPU share lies in
 * `gpu`: a pipelined frame lasts the longer of the two.
 *
 * @param {number} page
 * @param {Bounds} gpu
 * @returns {Bounds}
 */
export function frameTimeOf(page, gpu) {
  return Object.freeze({ lo: Math.max(page, gpu.lo), hi: Math.max(page, gpu.hi) });
}

/**
 * The GPU's share as a fence bounds it, or a wait (`waitForFrame`): the frame
 * began at `startedAt`, issued its last command (and the fence) at
 * `issuedAt`, was last seen unfinished at `unsignaledAt` (`issuedAt` when the
 * first poll found it done) and seen done at `signaledAt`. The GPU may have
 * begun with the frame's first command, and still ran after its last one
 * until `unsignaledAt`.
 *
 * @param {{startedAt: number, issuedAt: number, unsignaledAt: number, signaledAt: number}} times
 * @returns {Bounds}
 */
export function gpuShareOf({ startedAt, issuedAt, unsignaledAt, signaledAt }) {
  return Object.freeze({ lo: unsignaledAt - issuedAt, hi: signaledAt - startedAt });
}

/**
 * The answer of a measurement's samples (module doc), each the bounds of one
 * frame's time (`frameTimeOf`): the cheapest frame's bounds and the spread
 * the two cheapest prove.
 *
 * @param {readonly Bounds[]} samples
 * @returns {FrameCostAnswer}
 */
export function answerOf(samples) {
  if (samples.length < 2) throw new RangeError('A frame-cost answer needs at least two samples.');
  const [cheapest, next] = [...samples].sort((a, b) => a.hi - b.hi);
  return Object.freeze({
    frame: Object.freeze({ lo: Math.min(...samples.map(sample => sample.lo)), hi: cheapest.hi }),
    spread: Math.max(0, next.lo - cheapest.hi),
  });
}

/**
 * Whether frames as long as `milliseconds` are worth the cells left out, where
 * the frames of every cell take at least `fullMilliseconds`: within the budget,
 * or `WORTHWHILE_SPEEDUP` times as fast.
 *
 * @param {number} milliseconds
 * @param {number} fullMilliseconds
 */
function isWorthwhile(milliseconds, fullMilliseconds) {
  return milliseconds <= longestWorthwhile(fullMilliseconds);
}

/**
 * The least a frame can take here whatever it leaves out: the chosen frames'
 * time less the most their own cells can have cost, at the time each cell
 * left out saved at most. 0 where the chosen frames drew every cell.
 *
 * @param {FrameCostAnswer} full
 * @param {FrameCostAnswer} chosen
 * @param {FrameCells} cells What the chosen frames drew
 */
export function fixedShareOf(full, chosen, { drawn, all }) {
  if (drawn >= all) return 0;
  const saved = Math.max(0, full.frame.hi - chosen.frame.lo);
  return Math.max(0, chosen.frame.lo - saved * drawn / (all - drawn));
}

/**
 * Whether the chosen frames prove that frames of every cell keep the budget:
 * a frame of every cell takes at most their time for each cell they drew.
 *
 * @param {FrameCostAnswer} chosen
 * @param {FrameCells} cells What the chosen frames drew
 */
export function refutes(chosen, { drawn, all }) {
  return drawn > 0 && chosen.frame.hi * all / drawn <= INTERACTIVE_FRAME_BUDGET_MS;
}

/**
 * Whether frames drawn with the automatic choice on (`chosen`) are faster
 * than the frames of every cell (`full`), from what their bounds prove, and
 * by enough (module doc).
 *
 * @param {FrameCostAnswer} full
 * @param {FrameCostAnswer} chosen
 * @returns {FrameCostVerdict}
 */
export function verdictOf(full, chosen) {
  const spread = Math.max(full.spread, chosen.spread);
  if (full.frame.lo - chosen.frame.hi > spread) {
    return isWorthwhile(chosen.frame.hi, full.frame.lo) ? 'faster' : 'too-little';
  }
  if (full.frame.hi - chosen.frame.lo <= spread) return 'not-faster';
  return 'unresolved';
}

/**
 * Whether a frame is proven too slow for interaction: over the budget,
 * whichever share makes it so (module doc).
 *
 * @param {Bounds} frame
 */
function isOverBudget(frame) {
  return frame.lo > INTERACTIVE_FRAME_BUDGET_MS;
}

/**
 * Whether the last of these frames is proven the shortest, by more than an
 * eighth of it (`FENCE_POLL_SPACING_DIVISOR`): the frames before it carried
 * work this one did not, and so may this one.
 *
 * @param {readonly Bounds[]} samples Two or more
 */
function areFalling(samples) {
  const last = samples.at(-1);
  const before = Math.min(...samples.slice(0, -1).map(sample => sample.lo));
  return before - last.hi > last.hi / FENCE_POLL_SPACING_DIVISOR;
}

/** The longest the chosen frames may take to be worth it (`isWorthwhile`), against frames of every cell of `fullMilliseconds`. */
function longestWorthwhile(fullMilliseconds) {
  return Math.max(INTERACTIVE_FRAME_BUDGET_MS, fullMilliseconds / WORTHWHILE_SPEEDUP);
}

/**
 * Whether the two cheapest of these frames lie, at their bounds' furthest, no
 * further apart than what they are measured for allows: frames of every cell
 * (`full` null), than the least a choice worth it saves of them, so their
 * spread hides none; the chosen frames, than they are too long to be worth it
 * against `full`, so one more like them would be too. Where frames of every
 * cell are so long that a choice is judged by their own length
 * (`longestWorthwhile`), two never decide: an error in them would be one in
 * what they are the measure of.
 *
 * @param {readonly Bounds[]} samples Two or more
 * @param {FrameCostAnswer|null} full
 */
function decide(samples, full) {
  const [cheapest, next] = [...samples].sort((a, b) => a.hi - b.hi);
  const least = Math.min(cheapest.lo, next.lo);
  const longest = longestWorthwhile(full === null ? cheapest.hi : full.frame.hi);
  if (full === null && longest > INTERACTIVE_FRAME_BUDGET_MS) return false;
  return next.hi - least <= least - longest;
}

/**
 * Whether an answer's two cheapest frames agree: the next-cheapest proven
 * above the cheapest by no more than an eighth of it, the resolution a
 * fence's polls keep of a frame (`FENCE_POLL_SPACING_DIVISOR`): frames a
 * fence could not tell apart count as one steady frame.
 *
 * @param {FrameCostAnswer} answer
 */
function isSteady(answer) {
  return answer.spread <= answer.frame.hi / FENCE_POLL_SPACING_DIVISOR;
}

/**
 * Whether a fence's polls could not bound the GPU's share from below at the budget:
 * last seen unfinished (or placed) within the budget of the frame's last
 * command, so proving nothing over it, and next looked at more than the
 * budget later, found passed. The page's thread was held across the budget's
 * end, by a renderer that draws while it holds it or by other work, so the
 * fence cannot say on which side of the budget the GPU ended.
 *
 * @param {{issuedAt: number, unsignaledAt: number, signaledAt: number}} times
 */
function isHeld({ issuedAt, unsignaledAt, signaledAt }) {
  return unsignaledAt - issuedAt <= INTERACTIVE_FRAME_BUDGET_MS
    && signaledAt - unsignaledAt > INTERACTIVE_FRAME_BUDGET_MS;
}

/**
 * Wait for the GPU to run the frame just issued (module doc, "A wait"): a
 * one-pixel read of the drawing buffer, into the page's memory, which returns
 * once the GPU has run every command before it (whichever target they drew
 * into), and a second, the GPU idle, which times the read itself. Only the
 * read framebuffer and the pack buffer are bound for it, and put back.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {() => number} now
 * @returns {{unsignaledAt: number, signaledAt: number}} The GPU was running
 *   the frame at `unsignaledAt` and done by `signaledAt`.
 */
function waitForFrame(gl, now) {
  const readFramebuffer = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
  const packBuffer = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  const pixel = new Uint8Array(4);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  const signaledAt = now();
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  const readTook = now() - signaledAt;
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, packBuffer);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, readFramebuffer);
  return { unsignaledAt: signaledAt - readTook, signaledAt };
}

/**
 * @param {object} options
 * @param {WebGL2RenderingContext} options.gl
 * @param {(answer: FrameCostAnswer, cullable: boolean) => void} options.onTooSlow - Called
 *   once per armed measurement of frames of every cell proven too slow
 *   (`isOverBudget`), with whether culling could draw fewer of them.
 * @param {(result: KnownFrameCost) => void} options.onVerified -
 *   Called once per `verify` with its answer.
 * @param {() => void} options.onRefuted - Called instead when the frames
 *   verified refute the measurement of frames of every cell (`refutes`), once
 *   per basis: those are to be measured again.
 * @param {(result: KnownFrameCost) => void} options.onKnown - Called instead of
 *   `onTooSlow` where the share kept of frames of this make-up says that no
 *   choice is worth it.
 * @param {() => {key: string, makeup: string, antialiased: boolean}} options.basisOf - What
 *   the frames drawn now are made of (module doc, "Answers are kept"):
 *   `makeup` without how many cells they show.
 * @param {() => void} options.requestFrame - Asks the viewer for one frame,
 *   once the page is idle.
 * @param {() => number} [options.now]
 * @param {(callback: () => void, delayMs: number) => unknown} [options.schedule] - Runs the
 *   callback in a later task, at least `delayMs` later.
 */
export function createFullDetailFrameCost({
  gl,
  onTooSlow,
  onVerified,
  onRefuted,
  onKnown,
  basisOf,
  requestFrame,
  now = () => performance.now(),
  schedule = (callback, delayMs) => setTimeout(callback, delayMs),
}) {
  if ([onTooSlow, onVerified, onRefuted, onKnown, basisOf, requestFrame].some(callback => typeof callback !== 'function')) {
    throw new TypeError('The full-detail frame cost needs onTooSlow, onVerified, onRefuted, onKnown, basisOf and requestFrame callbacks.');
  }
  /** 'full' (frames of every cell), 'verify' (frames as the choice draws them), or null. */
  let phase = null;
  /** The frame being drawn and measured: `{startedAt, timer, query}`, between `frameStarted` and `frameEnded`. */
  let open = null;
  /** The sample being read, `page` its page share: `{page, query, timer}`, `{page, fence, startedAt, issuedAt, unsignaledAt}` or, waited for, `{sample}`. */
  let pending = null;
  let samples = [];
  /** The answer of the opening's frames of every cell, for `verify`. */
  let fullAnswer = null;
  /** Whether the frames are read by waiting for them (`waitForFrame`): from a held fence (`isHeld`) until a frame of every cell keeps the budget. */
  let waitForFrames = false;
  /** Whether the next frame of every cell is the first of other cells (`forget`): it carries their uploads. */
  let uploadsAhead = false;
  /** What was answered for each basis (`basisOf`) since `forget`. @type {Map<string, KnownFrameCost>} */
  const answers = new Map();
  /** The bases whose frames of every cell were refuted and measured again. */
  const refuted = new Set();
  /** The least a frame of each make-up was measured to take whatever it leaves out (`fixedShareOf`), on this GPU. @type {Map<string, number>} */
  const fixedShares = new Map();
  /** What the last frame sampled with the choice on drew, of how many cells. @type {FrameCells} */
  let sampledCells = { drawn: 0, all: 0 };
  /** Whether culling could have drawn fewer of the last frame of every cell sampled. */
  let cullable = false;

  function settle(sample) {
    if (phase === 'full' && !isOverBudget(sample)) {
      // The cheapest frame is no slower than this one: every cell is drawn in
      // time, and no renderer holds the page over the budget.
      phase = null;
      samples = [];
      waitForFrames = false;
      return;
    }
    samples.push(sample);
    if (needsAnother()) {
      requestFrame();
      return;
    }
    const answer = answerOf(samples);
    const measured = phase;
    phase = null;
    samples = [];
    const { key, makeup, antialiased } = basisOf();
    if (measured === 'full') {
      fullAnswer = answer;
      // A share kept that is longer than this whole frame was of a busier machine.
      const fixed = fixedShares.get(makeup) ?? 0;
      if (fixed > answer.frame.hi || isWorthwhile(fixed, answer.frame.hi)) {
        onTooSlow(answer, cullable);
        return;
      }
      const known = Object.freeze({
        verdict: 'too-little',
        answer: Object.freeze({ frame: Object.freeze({ lo: fixed, hi: answer.frame.hi }), spread: 0 }),
        full: answer,
        cullable,
        hopeless: true,
        tried: false,
        antialiased,
      });
      answers.set(key, known);
      onKnown(known);
      return;
    }
    if (refutes(answer, sampledCells) && !refuted.has(key)) {
      refuted.add(key);
      onRefuted();
      return;
    }
    const verdict = verdictOf(fullAnswer, answer);
    const fixed = fixedShareOf(fullAnswer, answer, sampledCells);
    fixedShares.set(makeup, fixed);
    const known = Object.freeze({
      verdict,
      answer,
      full: fullAnswer,
      cullable,
      hopeless: verdict !== 'faster' && !isWorthwhile(fixed, fullAnswer.frame.hi),
      tried: true,
      antialiased,
    });
    answers.set(key, known);
    onVerified(known);
  }

  function deleteQuery(query) {
    if (!gl.isContextLost()) gl.deleteQuery(query);
  }

  function pollTimer(record) {
    if (pending !== record) return;
    if (gl.isContextLost()) {
      pending = null;
      return;
    }
    if (!gl.getQueryParameter(record.query, gl.QUERY_RESULT_AVAILABLE)) {
      schedule(() => pollTimer(record), 0);
      return;
    }
    const disjoint = gl.getParameter(record.timer.GPU_DISJOINT_EXT);
    const nanoseconds = Number(gl.getQueryParameter(record.query, gl.QUERY_RESULT));
    gl.deleteQuery(record.query);
    pending = null;
    if (phase === null) return;
    if (disjoint) {
      // The GPU's clock was not continuous over the frame: no sample.
      requestFrame();
      return;
    }
    const milliseconds = nanoseconds / 1e6;
    settle(frameTimeOf(record.page, { lo: milliseconds, hi: milliseconds }));
  }

  function pollFence(record) {
    if (pending !== record) return;
    if (gl.isContextLost()) {
      pending = null;
      return;
    }
    // Taken before the fence is asked: unsignaled, the GPU finished after it.
    // Only the frame's own fence says so: one put in its place
    // (`fenceHasPassed`) also waits for what came after the frame, so its
    // polls move the upper bound alone.
    const polledAt = now();
    const askingFramesFence = record.fence.replacements === 0;
    if (!fenceHasPassed(gl, record.fence)) {
      if (askingFramesFence) record.unsignaledAt = polledAt;
      // A task apart while the frame is young, then an eighth of the time
      // since the frame was issued (`FENCE_POLL_SPACING_DIVISOR`): from a 4 ms
      // task (the clamp of nested timeouts), a frame of up to about 4 s takes
      // fewer polls than `FENCE_POLLS_BEFORE_REPLACEMENT`, so its own fence is
      // never replaced, and the bounds keep a resolution of an eighth of it.
      schedule(() => pollFence(record), (polledAt - record.issuedAt) / FENCE_POLL_SPACING_DIVISOR);
      return;
    }
    const signaledAt = now();
    deleteFence(gl, record.fence);
    pending = null;
    if (phase === null) return;
    if (isHeld({ ...record, signaledAt })) {
      // No sample: the next frames are read by waiting for them.
      waitForFrames = true;
      requestFrame();
      return;
    }
    settle(frameTimeOf(record.page, gpuShareOf({ ...record, signaledAt })));
  }

  /**
   * Whether one more frame is taken: until two decide it and the last is not
   * the shortest (`decide`, `areFalling`), or there are `SAMPLES` and the two
   * cheapest are not proven apart (`isSteady`), up to twice `SAMPLES`. A
   * choice measured faster needs no more.
   */
  function needsAnother() {
    if (samples.length < 2) return true;
    const answer = answerOf(samples);
    if (phase === 'verify' && verdictOf(fullAnswer, answer) === 'faster') return false;
    if (!areFalling(samples) && decide(samples, phase === 'full' ? null : fullAnswer)) return false;
    return samples.length < SAMPLES || (samples.length < 2 * SAMPLES && !isSteady(answer));
  }

  function settleWaited(record) {
    if (pending !== record) return;
    pending = null;
    if (phase !== null) settle(record.sample);
  }

  // The frame being drawn is not measured after all: its query ended and
  // given back (a query left open would refuse the next one).
  function closeOpen() {
    if (open === null) return;
    if (open.query !== null && !gl.isContextLost()) {
      gl.endQuery(open.timer.TIME_ELAPSED_EXT);
      gl.deleteQuery(open.query);
    }
    open = null;
  }

  function drop() {
    closeOpen();
    if (pending !== null && !gl.isContextLost()) {
      if (pending.fence !== undefined) deleteFence(gl, pending.fence);
      else if (pending.query !== undefined) deleteQuery(pending.query);
    }
    pending = null;
  }

  return Object.freeze({
    /** Measure afresh: a dataset's cells or their positions were published. */
    arm() {
      drop();
      samples = [];
      fullAnswer = null;
      phase = 'full';
    },
    /**
     * What the choice was measured to do for frames made as those drawn now,
     * since the cells last changed; null when it was not.
     *
     * @returns {KnownFrameCost|null}
     */
    known() {
      return answers.size === 0 ? null : answers.get(basisOf().key) ?? null;
    },
    /** Other cells: nothing measured of the ones before holds, but what every frame costs (`fixedShares`). */
    forget() {
      answers.clear();
      refuted.clear();
      uploadsAhead = true;
    },
    /**
     * Levels of detail were turned on: the opening's choice is made (by a
     * person, a session, a caller), so nothing more is measured until the
     * next opening arms it, even if they are turned off again. The answer of
     * the frames of every cell is kept for `verify`.
     */
    disarm() {
      drop();
      samples = [];
      phase = null;
    },
    /**
     * Measure the frames drawn now (with the automatic choice on) against
     * the opening's frames of every cell (`onVerified`). Nothing to compare
     * with before that answer: no measurement.
     */
    verify() {
      drop();
      samples = [];
      phase = fullAnswer === null ? null : 'verify';
    },
    isArmed() {
      return phase !== null;
    },
    /**
     * Whether a sampled frame is still being read: once it is, the
     * measurement asks for its next frame (`requestFrame`), or answers,
     * which can turn levels of detail and culling on. A scene is not quiet
     * while it is (`getFrameScheduleState().settled`).
     */
    isSampling() {
      return phase !== null && pending !== null;
    },
    /** 'full', 'verify' or null: which frames are sampled now. */
    phase() {
      return phase;
    },
    /**
     * A frame begins at `startedAt`, before its first command: opened for
     * measurement when measuring and no sample is being read (with the GPU
     * timer, its query begins here).
     *
     * @param {number} startedAt
     */
    frameStarted(startedAt) {
      closeOpen();
      if (phase === null || pending !== null || gl.isContextLost()) return;
      // The timer, unless another owner's query is open (the benchmark's
      // pass profiler, `app/ui/modules/benchmark/pass-profiler.js`): queries
      // cannot nest, and the fence measures this frame instead.
      const timer = gl.getExtension(GPU_TIMER_EXTENSION);
      let query = null;
      if (timer !== null && gl.getQuery(timer.TIME_ELAPSED_EXT, gl.CURRENT_QUERY) === null) {
        query = gl.createQuery();
        if (query !== null) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
      }
      open = { startedAt, timer, query };
    },
    /**
     * The frame opened by `frameStarted` issued its last command. Sampled
     * when it is one the phase measures (`eligible`: every cell of every
     * presented pane drawn, for 'full'; any frame drawn with the choice in
     * effect, for 'verify'); a frame that was not drawn, or not eligible,
     * is not.
     *
     * @param {boolean} eligible
     * @param {object} [options]
     * @param {boolean} [options.presented] - Whether the frame changed the
     *   page's canvas, which the browser then presents (and so flushes) as
     *   the animation frame ends; a frame that kept what the canvas showed
     *   (a retained settle frame) is not presented
     * @param {() => FrameCells} [options.cells] - What the frame drew, asked
     *   only of a frame drawn with the choice
     * @param {boolean} [options.culls] - Of a frame of every cell, whether
     *   culling could leave a cell out
     */
    frameEnded(eligible, { presented = true, cells = () => sampledCells, culls = cullable } = {}) {
      if (open === null) return;
      if (!eligible || phase === null || gl.isContextLost()) {
        closeOpen();
        return;
      }
      const { startedAt, timer, query } = open;
      open = null;
      cullable = culls;
      const issuedAt = now();
      const page = measureOf('framePageMs', () => issuedAt - startedAt);
      if (phase === 'verify') sampledCells = cells();
      const uploads = uploadsAhead;
      uploadsAhead = false;
      if (query !== null) {
        gl.endQuery(timer.TIME_ELAPSED_EXT);
        const record = { page, query, timer };
        pending = record;
        schedule(() => pollTimer(record), 0);
        return;
      }
      if (waitForFrames) {
        if (uploads) {
          // The longest frame of an opening, and never its cheapest: to wait
          // for it would hold the page for a sample that decides nothing.
          requestFrame();
          return;
        }
        const record = { sample: frameTimeOf(page, gpuShareOf({ startedAt, issuedAt, ...waitForFrame(gl, now) })) };
        pending = record;
        // Answered in a task, as a polled sample is: the next frame it asks
        // for, or the choice it makes, comes after this frame.
        schedule(() => settleWaited(record), 0);
        return;
      }
      // A frame drawn into the page's canvas is presented, and so flushed,
      // as the animation frame ends; one that kept the canvas is flushed here.
      const fence = placeFence(gl, { presented });
      if (fence === null) return;
      // Until a poll finds it unsignaled, the GPU may have finished at once.
      const record = { page, fence, startedAt, issuedAt, unsignaledAt: issuedAt };
      pending = record;
      schedule(() => pollFence(record), 0);
    },
    /** The context is gone: its fence or query with it (nothing to delete), and what was learned of its GPU. */
    handleContextLost() {
      open = null;
      pending = null;
      samples = [];
      waitForFrames = false;
      fixedShares.clear();
    },
    dispose() {
      drop();
      phase = null;
    },
  });
}
