import { countNoun, formatCount } from '../utils/format-units.js';
import { deleteFence, fenceHasPassed, onNextFrame, placeFence } from './gl-utils.js';
import { ContractError } from '../utils/errors.js';
/**
 * The one WebGL error boundary every renderer uses.
 *
 * A lost context is a terminal condition the viewer already owns a fence for,
 * not a defect: the frame loop stops, the GPU ownership graph is retired, and
 * only a reload builds a coherent replacement. It has to stay recognizable as
 * that everywhere, and `getError()` alone cannot guarantee it: the
 * specification reports `CONTEXT_LOST_WEBGL` once and `NO_ERROR` afterwards, so
 * whichever check happens to read it first would be the only one to see it.
 * `isContextLost()` answers for as long as the loss lasts, so it is asked first;
 * the error code still identifies the loss to whichever reader drains it.
 */

// `CONTEXT_LOST_WEBGL`, fixed by the specification. Read from the context when
// it exposes it, so a conformant renaming cannot defeat the check.
const CONTEXT_LOST_WEBGL = 0x9242;

// One read clears one error flag; no context holds more than a handful.
const MAX_PENDING_WEBGL_ERRORS = 32;

/** The name every refusal to work on a lost context carries. */
export const CONTEXT_LOST_ERROR_NAME = 'WebGLContextLostError';

/**
 * Whether this is a refusal to work on a context that is gone. Callers driven
 * by a platform callback — a frame, a resize — use it to tell that condition
 * apart from a real failure, because rethrowing it there reaches
 * `window.onerror` and reports a handled loss as a crash.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isContextLostError(error) {
  return error instanceof Error && error.name === CONTEXT_LOST_ERROR_NAME;
}

/** The name of the failure a browser's refusal of a WebGL2 context carries. */
const CONTEXT_REFUSED_ERROR_NAME = 'WebGLContextRefusedError';

/**
 * The browser handed back no WebGL2 context for `owner` (`getContext`
 * answered null): a browser without WebGL2, or one whose graphics process
 * cannot make another context now (reset, blocklisted for this context, too
 * many contexts). `startup-failure.js` tells the two apart.
 *
 * @param {string} owner
 * @returns {Error}
 */
export function contextRefusedError(owner) {
  const error = Object.assign(new Error(`${owner} got no WebGL2 context from the browser.`), { code: 'webgl-context-refused' });
  error.name = CONTEXT_REFUSED_ERROR_NAME;
  return error;
}

/** Whether `error` is a browser's refusal of a WebGL2 context (`contextRefusedError`). */
export function isContextRefusedError(error) {
  return error instanceof Error && error.name === CONTEXT_REFUSED_ERROR_NAME;
}

/**
 * @param {string} owner
 * @returns {Error} The recognizable refusal for `owner`.
 */
export function contextLostError(owner) {
  const error = Object.assign(new Error(
    `${owner} cannot continue after its WebGL context was lost.`
  ), { code: 'webgl-context-lost' });
  error.name = CONTEXT_LOST_ERROR_NAME;
  return error;
}

/**
 * Require an operational context, without reading the error queue.
 *
 * For writes into storage WebGL has already accepted (a sub-upload, a
 * transform-feedback pass into an allocated buffer): with the arguments
 * validated, such a write fails only when the context is gone, and
 * `getError()` is a synchronous round trip to the GPU process that waits for
 * every queued command -- the previous frame's point draws included. A filter
 * tick at 10M points in four views spends over half its time there
 * (measured: 28_decisions_rendering_layers.md). Allocations
 * keep their check (`OUT_OF_MEMORY` lives there).
 *
 * @param {WebGL2RenderingContext} gl
 * @param {string} owner - Names the operation in the error.
 */
export function requireLiveContext(gl, owner) {
  if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
    throw contextLostError(owner);
  }
}

/**
 * Read the error queue empty, discarding what it held: after a failure that
 * is already being reported, so what that failure's clean-up raised is not
 * reported again under the next check's name.
 *
 * @param {WebGL2RenderingContext} gl
 */
export function drainWebGLErrors(gl) {
  for (let read = 0; read < MAX_PENDING_WEBGL_ERRORS && gl.getError() !== gl.NO_ERROR; read++);
}

/**
 * Read the error queue empty: the codes it held, earliest first. Throws the
 * recognizable context-loss refusal when the context is gone.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {string} owner - Names the operation in the error.
 * @returns {number[]}
 */
function takePendingWebGLErrors(gl, owner) {
  if (
    gl === null ||
    typeof gl !== 'object' ||
    typeof gl.getError !== 'function' ||
    !Number.isInteger(gl.NO_ERROR)
  ) {
    throw new ContractError('webgl-error-boundary', `${owner} requires a complete WebGL error boundary.`);
  }
  if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
    throw contextLostError(owner);
  }
  const codes = [];
  for (let read = 0; read < MAX_PENDING_WEBGL_ERRORS; read++) {
    const code = gl.getError();
    // Each read clears the flag it reports, so a repeated code means nothing
    // further is pending.
    if (code === gl.NO_ERROR || codes.includes(code)) break;
    codes.push(code);
  }
  const contextLostCode = typeof gl.CONTEXT_LOST_WEBGL === 'number'
    ? gl.CONTEXT_LOST_WEBGL
    : CONTEXT_LOST_WEBGL;
  if (codes.includes(contextLostCode)) throw contextLostError(owner);
  return codes;
}

/**
 * Begin work whose own checks read the error queue, with the queue empty, so
 * an error they find is one the work raised.
 *
 * An error already there was left by an earlier call. It does not stop the
 * work: the work has made no call yet, and refusing it would take it from the
 * person for a fault that is not its own and that refusing does not undo. It
 * is not silent either: it goes to the deferred checks still outstanding,
 * which run again and name the call, and with none outstanding it is said
 * once, naming the work that found it. Only a lost context stops the work.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {string} owner - Names the work that begins.
 */
export function settleEarlierWebGLErrors(gl, owner) {
  settleEarlierCodes(gl, owner, takePendingWebGLErrors(gl, owner));
}

/**
 * Read, once the GPU has run them, whether it had no memory for allocations
 * `owner` asked for without reading the queue. The queue does not say whose
 * refusal it holds, so `true` asks the owner to make them again, each read on
 * its own. Any other error is an earlier call's.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {string} owner - Names the work in an error of an earlier call.
 * @returns {boolean}
 */
export function takeRefusedMemory(gl, owner) {
  const codes = takePendingWebGLErrors(gl, owner);
  if (!codes.includes(gl.OUT_OF_MEMORY)) {
    settleEarlierCodes(gl, owner, codes);
    return false;
  }
  return true;
}

/** Errors found pending as `owner`'s work begins go to who can name them. */
function settleEarlierCodes(gl, owner, codes) {
  if (codes.length === 0 || claimWebGLErrorForDeferredChecks(gl, codes[0])) return;
  reportUnattributedWebGLError(
    `WebGL ${countNoun(codes.length, 'error')} ${codes.map(code => describeWebGLError(gl, code)).join(', ')} `
      + `was pending when ${owner} began: a call made before it did.`
  );
}

/**
 * Require an operational context with an empty error queue.
 *
 * Throws the recognizable context-loss refusal when the context is gone, and an
 * ordinary error naming every pending code otherwise. For the end of work; its
 * beginning uses `settleEarlierWebGLErrors`.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {string} owner - Names the operation in the error.
 */
export function requireCleanWebGLState(gl, owner) {
  const codes = takePendingWebGLErrors(gl, owner);
  if (codes.length > 0) throw webGLErrorFailure(gl, owner, codes);
}

/** The failure of `owner`, whose calls left `codes` in the error queue. */
function webGLErrorFailure(gl, owner, codes) {
  return Object.assign(new Error(
    `${owner} encountered WebGL ${countNoun(codes.length, 'error')} `
      + codes.map(code => `0x${code.toString(16)}`).join(', ')
      + '.'
      + outstandingDeferredChecksNote(gl)
  ), { code: 'webgl-error' });
}

/**
 * The refusal of a picture this GPU has no memory for, said to the person who
 * asked for it: its size and what to do.
 *
 * @param {{picture: string, width: number, height: number, code: string}} refused -
 *   `picture` begins the sentence ("The figure's smoke cloud"); the size is in drawn pixels
 * @returns {RangeError & {code: string}}
 */
export function pictureMemoryRefusal({ picture, width, height, code }) {
  return Object.assign(new RangeError(
    `${picture} is ${formatCount(width)}×${formatCount(height)} px, more than this graphics card has memory for; `
      + 'choose a smaller size or a lower DPI.'
  ), { code });
}

/**
 * Require that a picture drawn and read back in one turn was drawn: the end
 * of work whose pixels leave the GPU before a deferred check could find that
 * the GPU refused a target (`deferFramebufferCheck`). A refused target reads
 * back as zeros, a blank picture with nothing said. Reading the queue waits
 * for the GPU, as the pixels' reader just did.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {Parameters<typeof pictureMemoryRefusal>[0]} drawn - as the refusal says it, and its code
 */
export function requirePictureDrawn(gl, drawn) {
  const codes = takePendingWebGLErrors(gl, drawn.picture);
  if (codes.length === 0) return;
  // A target the GPU has no memory for says so where it is made, and refuses each draw into it.
  if (codes.some(code => code === gl.OUT_OF_MEMORY || code === gl.INVALID_FRAMEBUFFER_OPERATION)) {
    throw pictureMemoryRefusal(drawn);
  }
  throw webGLErrorFailure(gl, drawn.picture, codes);
}

/**
 * A WebGL error code, in hex and by name.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {number} code
 * @returns {string}
 */
export function describeWebGLError(gl, code) {
  const name = ['INVALID_ENUM', 'INVALID_VALUE', 'INVALID_OPERATION', 'OUT_OF_MEMORY', 'INVALID_FRAMEBUFFER_OPERATION']
    .find(key => gl[key] === code);
  return `0x${code.toString(16)}${name ? ` (${name})` : ''}`;
}

// ============================================================================
// DEFERRED CHECKS
//
// `getError()` waits for the GPU process to run every queued command, and on
// Firefox and WebKit for the GPU itself: after a transform-feedback write of
// millions of points it holds the main thread for milliseconds there
// (measured: 28_decisions_rendering_layers.md). A write made often --
// highlight words at every highlight change, a draw order adopted band by band
// in every frame -- is therefore checked later instead: a fence is put after
// it, and once the GPU has passed the
// fence (polled each frame, which never waits) and has run every frame drawn
// since (`setFrameOwner`), the error queue is read; the read then waits for
// nothing. A failure is never silent: it goes to the
// batch's `onError`, named by the batch's own `diagnose` (the batch run again
// with every call checked).
//
// Between the batch and its check another reader may take the error first
// (an allocation's check, `requireCleanWebGLState`); such a reader's error
// names the batches whose checks were still outstanding.
// ============================================================================

/** Outstanding deferred checks of each context, earliest first. */
const deferredChecks = new WeakMap();

/**
 * Check the error queue for the WebGL calls just made (a batch) without
 * waiting for them: a fence goes after them, and the queue is read in a later
 * frame, once the GPU has passed it.
 *
 * When the read finds an error, every batch still outstanding is a suspect:
 * each one's `diagnose` runs, earliest first, until one throws an error naming
 * its failing call, and that batch's `onError` receives it, saying which
 * batches the read covered. When none names a call, the earliest batch's
 * `onError` receives the code and the batches it covers.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {{
 *   label: string,
 *   owner?: object,
 *   diagnose?: () => (boolean|void),
 *   onError: (error: Error) => void,
 *   readAfter?: () => boolean,
 * }} batch - `label` names the batch; `diagnose` runs it again with every
 *   call checked and throws an error naming the call that fails, returns
 *   false when it cannot run again (what it wrote into or read from is gone),
 *   and returns otherwise; `owner` lets `cancelDeferredWebGLErrorChecks`
 *   drop the owner's batches; `readAfter`, when given, holds the read until
 *   it answers true (a run of batches read once, at its end: in Chromium the
 *   read is a round trip that waits for every command queued before it, a
 *   whole frame of a 100M-point view, even once the fence has passed).
 */
export function deferWebGLErrorCheck(gl, batch) {
  if (typeof batch?.onError !== 'function' || typeof batch.label !== 'string') {
    throw new ContractError('webgl-deferred-check', 'A deferred WebGL error check needs a label and an onError.');
  }
  const fence = placeFence(gl);
  if (fence === null) {
    // No fence: the check is made now (the context is lost, or refused one).
    const code = gl.getError();
    if (code !== gl.NO_ERROR) reportDeferredFailure(gl, [{ ...batch, fence: null }], code);
    return;
  }
  let state = deferredChecks.get(gl);
  if (state === undefined) {
    state = { batches: [], scheduled: false };
    deferredChecks.set(gl, state);
  }
  state.batches.push({ ...batch, fence });
  scheduleDeferredPoll(gl, state);
}

/** Who draws each context's frames (`setFrameOwner`). */
const frameOwners = new WeakMap();

/**
 * Say who draws `gl`'s frames, or that nobody does (null): `frameOnGpu()`,
 * called while a frame is drawn, answers a function telling whether the GPU
 * has run that frame (polled, it never waits); `idle()` answers whether it
 * has run every frame drawn; `redraw()` asks for a frame. A deferred check is
 * read only while the GPU is idle: the read is a round trip that waits for
 * every command queued before it, and on a software renderer one frame of
 * them takes seconds (28_decisions_rendering_layers.md). A target made at the
 * drawing buffer's size is checked once the GPU has run the frame that made
 * it, and a target refused then is drawn without (`deferFramebufferCheck`).
 * A context nobody draws frames for (a figure's) reads its checks once the
 * GPU has passed them.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {{ frameOnGpu: () => (() => boolean), idle: () => boolean, redraw: () => void }|null} owner
 */
export function setFrameOwner(gl, owner) {
  if (owner === null) frameOwners.delete(gl);
  else frameOwners.set(gl, owner);
}

/**
 * Check the framebuffers of a target made just now at the drawing buffer's
 * size (made again when the canvas changes size) in a later frame, never
 * now: `checkFramebufferStatus` and `getError` are synchronous round trips
 * that wait for every command queued before them. On a software renderer a
 * phone's turn queued seconds of them, and the frame after the turn held the
 * page that long (28_decisions_rendering_layers.md). An allocation the
 * context refuses (out of memory) leaves a framebuffer incomplete, and every
 * draw into it raises an error: the deferred read, once the GPU has run the
 * frame that made the target (`setFrameOwner`), finds that error, and the
 * check names the framebuffer by asking its status then, on that failure
 * path only. `onError` gives the target up, and a frame is asked for, drawn
 * without it.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {{
 *   label: string,
 *   owner: object,
 *   framebuffers: () => WebGLFramebuffer[],
 *   onError: (error: Error) => void,
 * }} check - `framebuffers` answers the framebuffers of the target that the
 *   owner still draws into (none once it has made another or let it go:
 *   then nothing of it can fail); `onError` takes the error naming one
 *   incomplete.
 */
export function deferFramebufferCheck(gl, { label, owner, framebuffers, onError }) {
  const frames = frameOwners.get(gl);
  deferWebGLErrorCheck(gl, {
    label,
    owner,
    readAfter: frames?.frameOnGpu(),
    onError(error) {
      onError(error);
      frameOwners.get(gl)?.redraw();
    },
    diagnose() {
      const held = framebuffers();
      if (held.length === 0) return;
      const draw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
      const read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
      let status = gl.FRAMEBUFFER_COMPLETE;
      for (let index = 0; index < held.length && status === gl.FRAMEBUFFER_COMPLETE; index++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, held[index]);
        status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      }
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
      if (status !== gl.FRAMEBUFFER_COMPLETE) {
        throw Object.assign(new Error(`${label} is incomplete (status 0x${status.toString(16)})`), { code: 'gpu-framebuffer-incomplete' });
      }
    },
  });
}

/**
 * Drop the outstanding checks `owner` made (it is disposed), or every one of
 * the context's when `owner` is not given.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {object} [owner]
 */
export function cancelDeferredWebGLErrorChecks(gl, owner) {
  const state = deferredChecks.get(gl);
  if (state === undefined) return;
  const kept = [];
  for (const batch of state.batches) {
    if (owner === undefined || batch.owner === owner) deleteFence(gl, batch.fence);
    else kept.push(batch);
  }
  state.batches = kept;
}

/**
 * Hand an error a synchronous check read, and did not raise itself (its own
 * calls run again raised nothing), to the outstanding deferred checks: they
 * are checked now. Returns whether there were any to take it.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {number} code
 * @returns {boolean}
 */
export function claimWebGLErrorForDeferredChecks(gl, code) {
  const state = deferredChecks.get(gl);
  if (state === undefined || state.batches.length === 0) return false;
  const batches = state.batches;
  state.batches = [];
  reportDeferredFailure(gl, batches, code);
  return true;
}

/** The labels of the outstanding deferred checks, for an error message. */
function outstandingDeferredChecksNote(gl) {
  const batches = deferredChecks.get(gl)?.batches ?? [];
  if (batches.length === 0) return '';
  return ` Checks deferred after ${batches.map(batch => batch.label).join('; ')} were still outstanding: the error may be theirs.`;
}

function scheduleDeferredPoll(gl, state) {
  if (state.scheduled) return;
  state.scheduled = true;
  const poll = () => pollDeferredChecks(gl, state);
  onNextFrame(poll);
}

function pollDeferredChecks(gl, state) {
  state.scheduled = false;
  if (readDeferredChecks(gl, state)) scheduleDeferredPoll(gl, state);
}

/**
 * Read the outstanding checks of `gl` now if the GPU has passed them and is
 * idle, never waiting: the owner of the frames calls it at the start of a
 * frame, before drawing, when the GPU has run every frame before it
 * (`setFrameOwner`). A poll of its own may otherwise come only after that
 * frame was queued, and find the GPU busy at every frame of an animation.
 *
 * @param {WebGL2RenderingContext} gl
 */
export function readDeferredWebGLErrorChecks(gl) {
  const state = deferredChecks.get(gl);
  if (state === undefined || state.batches.length === 0) return;
  if (readDeferredChecks(gl, state)) scheduleDeferredPoll(gl, state);
}

/**
 * Whether `gl` has deferred checks not read yet: until they are, what is
 * drawn may still change (a refusal found lets a store go and draws again).
 *
 * @param {WebGL2RenderingContext} gl
 */
export function hasDeferredWebGLErrorChecks(gl) {
  return (deferredChecks.get(gl)?.batches.length ?? 0) > 0;
}

/**
 * The deferred checks of `gl` not read yet, for diagnostics: each one's
 * label, earliest first, and whether a poll of their own is armed to read
 * them (with none armed, only a frame's start reads them). Reading changes
 * nothing.
 *
 * @param {WebGL2RenderingContext} gl
 * @returns {Readonly<{labels: readonly string[], pollArmed: boolean}>}
 */
export function describeDeferredWebGLErrorChecks(gl) {
  const state = deferredChecks.get(gl);
  return Object.freeze({
    labels: Object.freeze((state?.batches ?? []).map(batch => batch.label)),
    pollArmed: state?.scheduled ?? false,
  });
}

/** Read what can be read without waiting; answers whether checks remain. */
function readDeferredChecks(gl, state) {
  if (state.batches.length === 0) return false;
  if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
    // The loss has its own fence and report; nothing on the GPU is checked.
    state.batches = [];
    return false;
  }
  // A batch whose run is not over yet holds the read (`readAfter`), and so
  // does a frame still on the GPU (`setFrameOwner`).
  if (
    state.batches.some(batch => typeof batch.readAfter === 'function' && batch.readAfter() !== true)
    || frameOwners.get(gl)?.idle() === false
  ) {
    return true;
  }
  // Answered from the page's copy of the fence's status, which the browser
  // updates between tasks: it never waits (`fenceHasPassed`).
  if (!fenceHasPassed(gl, state.batches[0].fence)) return true;
  let passed = 1;
  while (passed < state.batches.length && fenceHasPassed(gl, state.batches[passed].fence)) passed++;
  // The GPU has run the batches before the fence, and every frame drawn.
  const code = gl.getError();
  if (code === gl.NO_ERROR) {
    for (const batch of state.batches.splice(0, passed)) deleteFence(gl, batch.fence);
  } else {
    // Batches after the last fence passed may have raised it too (their calls
    // were validated when they were made): every outstanding one is a suspect.
    const batches = state.batches;
    state.batches = [];
    reportDeferredFailure(gl, batches, code);
  }
  return state.batches.length > 0;
}

function reportDeferredFailure(gl, batches, code) {
  for (const batch of batches) deleteFence(gl, batch.fence);
  drainWebGLErrors(gl);
  const covers = `a deferred check after ${batches.map(batch => batch.label).join('; ')}`;
  let culprit = null;
  let named = null;
  const notRun = [];
  for (const batch of batches) {
    if (typeof batch.diagnose !== 'function') {
      notRun.push(batch.label);
      continue;
    }
    try {
      if (batch.diagnose() === false) notRun.push(batch.label);
    } catch (error) {
      culprit = batch;
      named = error;
      break;
    }
  }
  if (culprit !== null) {
    // The read code is named only when the call found again does not already name it.
    const read = named.webglError === code ? '' : `, which read WebGL error ${describeWebGLError(gl, code)}`;
    const error = Object.assign(new Error(`${named.message} (found by ${covers}${read}).`, { cause: named }), { code: named.code ?? 'webgl-error' });
    if (named.name === CONTEXT_LOST_ERROR_NAME) error.name = CONTEXT_LOST_ERROR_NAME;
    culprit.onError(error);
    return;
  }
  const ran = batches.length - notRun.length;
  const message = `${covers} read WebGL error ${describeWebGLError(gl, code)}`
    + (notRun.length > 0
      ? `; ${notRun.join('; ')} could not be run again (what ${notRun.length === 1 ? 'it' : 'they'} wrote or read is gone)`
      : '')
    + (ran > 0
      ? `; run again with every call checked, ${ran === batches.length ? 'none' : 'none of the others'} raised it`
      : '');
  if (notRun.length === 0) {
    // Every batch ran again clean: the error came from a call made after
    // them (the error queue is the context's, and the calls between are not
    // all checked). No batch's work is undone for it; it is said once.
    reportUnattributedWebGLError(`${message}: a call made after them did.`);
    return;
  }
  // A batch that cannot run again cannot be cleared: the first of them is
  // the one suspect left.
  const suspect = batches.find(batch => notRun.includes(batch.label)) ?? batches[0];
  suspect.onError(Object.assign(new Error(`${message}.`), { code: 'webgl-error' }));
}

/** WebGL errors no checked batch raised, said once a page. */
let unattributedWebGLErrorReported = false;

/**
 * How the page tells the person of a WebGL error no checked batch raised
 * again (`sayUnattributedWebGLErrorWith`). A worker draws with no page to
 * tell, so there it is only logged.
 *
 * @type {((text: string) => void) | null}
 */
let sayUnattributedWebGLError = null;

/**
 * Set how the page tells the person of a WebGL error no checked batch raised
 * again. The viewer sets the page's notices; this module imports none, so a
 * worker that draws reaches no page code.
 *
 * @param {(text: string) => void} say
 */
export function sayUnattributedWebGLErrorWith(say) {
  if (typeof say !== 'function') throw new ContractError('webgl-error-notice', 'sayUnattributedWebGLErrorWith takes a function');
  sayUnattributedWebGLError = say;
}

function reportUnattributedWebGLError(message) {
  console.error(`[gl-errors] ${message}`);
  if (unattributedWebGLErrorReported || sayUnattributedWebGLError === null) return;
  unattributedWebGLErrorReported = true;
  try {
    sayUnattributedWebGLError(
      `The graphics reported an error that no drawing step it was checked after raised again (${message}). What is drawn may be incomplete; reloading the page clears it.`
    );
  } catch (error) {
    console.error('[gl-errors] The WebGL error notice was not delivered:', error);
  }
}
