/**
 * Deferred WebGL error checks (`rendering/gl-errors.js`): a batch made often
 * is checked in a later frame, once the GPU has passed a fence after it, so
 * the read waits for nothing; a failure is never silent and is attributed to
 * the earliest outstanding batch whose run, call by call, names it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  cancelDeferredWebGLErrorChecks,
  claimWebGLErrorForDeferredChecks,
  deferWebGLErrorCheck,
  requireCleanWebGLState,
  settleEarlierWebGLErrors,
} from '../assets/js/rendering/gl-errors.js';
import { FENCE_POLLS_BEFORE_REPLACEMENT } from '../assets/js/rendering/gl-utils.js';
import { HighPerfRenderer } from '../assets/js/rendering/high-perf-renderer.js';
import { UNREAD_ALPHA_BYTE } from '../assets/js/rendering/alpha-visibility.js';
import { settle } from './helpers/virtual-time.mjs';
import { recordNotices } from './helpers/recorded-notices.mjs';
import { WEBGL2_CONSTANTS } from './helpers/fake-webgl2.mjs';
import { viewerInNode } from './helpers/viewer-in-node.mjs';

/** What the page tells the person. */
const said = recordNotices();

const INVALID_OPERATION = 0x502;

/** A context whose fences signal when the test says the GPU passed them. */
function createGl() {
  const errors = [];
  const fences = [];
  let reads = 0;
  let polls = 0;
  // How many fences existed at each flush: a fence is flushed as it is made.
  const flushedAfter = [];
  const gl = {
    NO_ERROR: 0,
    INVALID_OPERATION,
    SYNC_GPU_COMMANDS_COMPLETE: 0x9117,
    SYNC_FLUSH_COMMANDS_BIT: 0x1,
    ALREADY_SIGNALED: 0x911A,
    TIMEOUT_EXPIRED: 0x911B,
    fenceSync() {
      const fence = { signaled: false, deleted: false };
      fences.push(fence);
      return fence;
    },
    flush() { flushedAfter.push(fences.length); },
    clientWaitSync(fence, flags, timeout) {
      assert.equal(flags, 0, 'no poll flushes (gl-utils.js fenceHasPassed)');
      assert.equal(timeout, 0, 'a poll never waits');
      assert.equal(fence.deleted, false, 'a deleted fence is never polled');
      polls++;
      return fence.signaled ? gl.ALREADY_SIGNALED : gl.TIMEOUT_EXPIRED;
    },
    deleteSync(fence) { fence.deleted = true; },
    getError() {
      reads++;
      return errors.length > 0 ? errors.shift() : 0;
    },
    isContextLost: () => false,
    raise(code) { errors.push(code); },
    passAll() { for (const fence of fences) fence.signaled = true; },
    get reads() { return reads; },
    get polls() { return polls; },
    fences,
    flushedAfter,
  };
  return gl;
}

// No requestAnimationFrame in node: polls run on timers, here the test's
// virtual clock (`t.mock.timers`), each step past a poll's frame.
const POLL_STEP_MS = 40;
function onVirtualFrames(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
}
async function nextPoll(t) {
  t.mock.timers.tick(POLL_STEP_MS);
  await settle();
}

test('a batch is not read until the GPU passed its fence, then read once, and a clean one reports nothing', async t => {
  onVirtualFrames(t);
  const gl = createGl();
  const reported = [];
  deferWebGLErrorCheck(gl, { label: 'batch A', onError: error => reported.push(error), diagnose: () => assert.fail('not diagnosed') });
  assert.deepEqual(gl.flushedAfter, [1], 'the fence is flushed as it is made');
  await nextPoll(t);
  await nextPoll(t);
  assert.equal(gl.reads, 0, 'no read while the fence is unsignalled');
  // A fence that stays unsignalled is replaced before Firefox's hundredth
  // unflagged poll of one sync object: deleted, a fresh one made after the
  // same work and flushed once, and only the fresh one polled from then on.
  for (let poll = 2; poll < FENCE_POLLS_BEFORE_REPLACEMENT; poll++) await nextPoll(t);
  assert.equal(gl.fences.length, 2);
  assert.equal(gl.fences[0].deleted, true);
  assert.deepEqual(gl.flushedAfter, [1, 2]);
  assert.equal(gl.reads, 0, 'a replacement is no answer');
  // Each replacement doubles the calls per poll, so a long wait makes few
  // fences (and flushes): the next replacement takes twice the calls.
  const pollsBeforeSecond = gl.polls;
  for (let call = 0; call < 2 * FENCE_POLLS_BEFORE_REPLACEMENT; call++) await nextPoll(t);
  assert.equal(gl.polls - pollsBeforeSecond, FENCE_POLLS_BEFORE_REPLACEMENT);
  assert.equal(gl.fences.length, 3);
  assert.deepEqual(gl.flushedAfter, [1, 2, 3]);
  assert.equal(gl.reads, 0);
  // A passed fence is still noticed within one spacing (four calls here).
  gl.passAll();
  for (let call = 0; call < 4; call++) await nextPoll(t);
  assert.equal(gl.reads, 1);
  assert.deepEqual(reported, []);
  assert.ok(gl.fences.every(fence => fence.deleted), 'no fence is left behind');
});

test('a failure goes to the earliest batch whose run names it, saying which batches the read covered', async t => {
  onVirtualFrames(t);
  const gl = createGl();
  const reported = { A: [], B: [], C: [] };
  const diagnosed = [];
  const batch = (label, diagnose) => deferWebGLErrorCheck(gl, {
    label,
    onError: error => reported[label.slice(-1)].push(error.message),
    diagnose: () => {
      diagnosed.push(label);
      return diagnose();
    },
  });
  batch('batch A', () => undefined);
  batch('batch B', () => {
    throw new Error('batch B: drawArrays in the pass writing slots [0, 4) raised WebGL error 0x502 (INVALID_OPERATION).');
  });
  batch('batch C', () => assert.fail('not run once B is named'));
  gl.raise(INVALID_OPERATION);
  gl.fences[0].signaled = true;
  await nextPoll(t);
  assert.deepEqual(diagnosed, ['batch A', 'batch B']);
  assert.deepEqual(reported.A, []);
  assert.deepEqual(reported.C, []);
  assert.deepEqual(reported.B, [
    'batch B: drawArrays in the pass writing slots [0, 4) raised WebGL error 0x502 (INVALID_OPERATION). '
      + '(found by a deferred check after batch A; batch B; batch C, which read WebGL error 0x502 (INVALID_OPERATION)).',
  ]);
  assert.ok(gl.fences.every(fence => fence.deleted), 'every suspect is checked once');
  await nextPoll(t);
  assert.deepEqual(reported.C, []);
});

test('an error no batch raises again reaches the batch that could not run again: the one suspect left', async t => {
  onVirtualFrames(t);
  const gl = createGl();
  const reported = [];
  deferWebGLErrorCheck(gl, { label: 'batch A', onError: () => assert.fail('batch A ran again clean'), diagnose: () => undefined });
  deferWebGLErrorCheck(gl, { label: 'batch B', onError: error => reported.push(error.message), diagnose: () => false });
  gl.raise(INVALID_OPERATION);
  gl.passAll();
  await nextPoll(t);
  assert.deepEqual(reported, [
    'a deferred check after batch A; batch B read WebGL error 0x502 (INVALID_OPERATION); '
      + 'batch B could not be run again (what it wrote or read is gone); '
      + 'run again with every call checked, none of the others raised it.',
  ]);
});

test('an error every batch ran again clean for blames none of them: it is said once, unattributed', async t => {
  // The page's viewer is what tells the person (`sayUnattributedWebGLErrorWith`).
  await import('../assets/js/rendering/viewer.js');
  onVirtualFrames(t);
  const gl = createGl();
  const errors = [];
  const consoleError = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  t.after(() => { console.error = consoleError; });
  deferWebGLErrorCheck(gl, { label: 'batch A', onError: () => assert.fail('batch A ran again clean'), diagnose: () => undefined });
  deferWebGLErrorCheck(gl, { label: 'batch B', onError: () => assert.fail('batch B ran again clean'), diagnose: () => undefined });
  gl.raise(INVALID_OPERATION);
  gl.passAll();
  await nextPoll(t);
  assert.ok(
    errors.some(line => /batch A; batch B read WebGL error 0x502 \(INVALID_OPERATION\).*none raised it: a call made after them did\./.test(line)),
    errors.join('\n')
  );
  // The person is told once a page, that what is drawn may be incomplete.
  const told = said.filter(([method]) => method === 'error');
  assert.equal(told.length, 1);
  assert.match(told[0][1], /batch A; batch B read WebGL error 0x502/, 'it names the read that found the error');
  assert.equal(told[0][2].category, 'rendering');
});

test('a synchronous reader hands an error its own calls did not raise to the outstanding checks', () => {
  const gl = createGl();
  const reported = [];
  assert.equal(claimWebGLErrorForDeferredChecks(gl, INVALID_OPERATION), false, 'nothing outstanding: the reader reports it');
  deferWebGLErrorCheck(gl, {
    label: 'batch A',
    onError: error => reported.push(error.message),
    diagnose: () => { throw new Error('batch A: drawArrays raised WebGL error 0x502 (INVALID_OPERATION).'); },
  });
  // A check that reads it before then names the outstanding batches.
  gl.raise(INVALID_OPERATION);
  assert.throws(() => requireCleanWebGLState(gl, 'An allocation'), { code: 'webgl-error' });
  assert.equal(claimWebGLErrorForDeferredChecks(gl, INVALID_OPERATION), true);
  assert.deepEqual(reported, ['batch A: drawArrays raised WebGL error 0x502 (INVALID_OPERATION). (found by a deferred check after batch A, which read WebGL error 0x502 (INVALID_OPERATION)).']);
  assert.equal(gl.fences[0].deleted, true);
});

test('work begins whatever an earlier call left: the outstanding checks name the call, or it is said; only a lost context stops it', t => {
  const errors = [];
  t.mock.method(console, 'error', (...args) => errors.push(args.join(' ')));
  const gl = createGl();
  settleEarlierWebGLErrors(gl, 'a build');
  assert.deepEqual([gl.reads, errors.length], [1, 0], 'a clean queue takes one read and says nothing');

  const reported = [];
  deferWebGLErrorCheck(gl, {
    label: 'batch A',
    onError: error => reported.push(error.message),
    diagnose: () => { throw new Error('batch A: drawArrays raised WebGL error 0x502 (INVALID_OPERATION).'); },
  });
  gl.raise(INVALID_OPERATION);
  settleEarlierWebGLErrors(gl, 'a build');
  assert.match(reported.join(), /^batch A: drawArrays raised WebGL error 0x502/);
  assert.equal(errors.length, 0, 'the check says it');

  gl.raise(INVALID_OPERATION);
  settleEarlierWebGLErrors(gl, 'a build');
  assert.match(errors.join(), /WebGL error 0x502 \(INVALID_OPERATION\) was pending when a build began: a call made before it did\./);
  assert.equal(gl.getError(), gl.NO_ERROR, 'the work starts with an empty queue');

  gl.isContextLost = () => true;
  assert.throws(() => settleEarlierWebGLErrors(gl, 'a build'), { name: 'WebGLContextLostError' });
});

test('a disposed owner\'s checks are dropped, with their fences', async t => {
  onVirtualFrames(t);
  const gl = createGl();
  const owner = {};
  deferWebGLErrorCheck(gl, { label: 'batch A', owner, onError: () => assert.fail('dropped'), diagnose: () => assert.fail('dropped') });
  cancelDeferredWebGLErrorChecks(gl, owner);
  assert.equal(gl.fences[0].deleted, true);
  gl.raise(INVALID_OPERATION);
  gl.passAll();
  await nextPoll(t);
  assert.equal(gl.reads, 0);
});

test('batches that hold their read (`readAfter`) are read once, together, when their run is over, and a failure still names its batch', async t => {
  onVirtualFrames(t);
  const gl = createGl();
  let over = false;
  const reported = [];
  for (const band of ['band 1', 'band 2', 'band 3']) {
    deferWebGLErrorCheck(gl, {
      label: band,
      onError: error => reported.push(error.message),
      diagnose: () => { if (band === 'band 2') throw new Error('band 2 failed'); },
      readAfter: () => over,
    });
  }
  gl.raise(INVALID_OPERATION);
  gl.passAll();
  await nextPoll(t);
  await nextPoll(t);
  assert.equal(gl.reads, 0, 'no read while the run goes on, though every fence passed');
  over = true;
  await nextPoll(t);
  assert.equal(gl.reads > 0, true);
  assert.equal(reported.length, 1);
  assert.match(reported[0], /band 2 failed/);
  assert.ok(gl.fences.every(fence => fence.deleted));
});

// ---------------------------------------------------------------------------
// Targets made at the drawing buffer's size (`deferFramebufferCheck`)
// ---------------------------------------------------------------------------

/**
 * The calls that return only once the GPU has run every command queued before
 * them: a frame that makes one holds the page as long as the GPU is behind (a
 * fence polled with no timeout answers at once, and is no such call).
 */
const WAITING_CALLS = new Set(['checkFramebufferStatus', 'getError', 'readPixels', 'finish', 'getBufferSubData']);
/**
 * Of `getParameter`, what is bound (a buffer, texture, framebuffer, the
 * program in use) and how pixels are unpacked and packed (`pixelStorei`) is
 * answered on the page in every engine, which keeps what it set (the
 * engines pack uploads on the page); any other value is asked of the GPU
 * process.
 */
const BINDINGS = new Set(Object.entries(WEBGL2_CONSTANTS)
  .filter(([name]) => /_BINDING(_|$)/.test(name) || name === 'CURRENT_PROGRAM' || /^(UN)?PACK_/.test(name))
  .map(([, value]) => value));
function waitingCalls(calls) {
  return calls
    .filter(([name, first, , timeout]) => WAITING_CALLS.has(name)
      || (name === 'getParameter' && !BINDINGS.has(first))
      || (name === 'clientWaitSync' && timeout !== 0))
    .map(([name, first]) => (name === 'getParameter' ? `getParameter(0x${first.toString(16)})` : name));
}

/** Run frames and the page's tasks until the scene has settled. */
async function settleScene(harness) {
  for (let frame = 0; frame < 40; frame++) {
    harness.frame();
    await harness.tasks();
    if (harness.viewer.getFrameScheduleState().settled) return;
  }
  assert.fail('the scene did not settle');
}

/**
 * Draw while the GPU is behind until the loop asks for no more frames. The
 * scene is not settled then: its deferred checks wait for the GPU.
 */
async function drawUntilQuiet(harness) {
  for (let frame = 0; frame < 40; frame++) {
    harness.frame();
    await harness.tasks();
    if (!harness.viewer.getFrameScheduleState().frameArmed) return;
  }
  assert.fail('the loop did not stop drawing');
}

for (const antialiasing of [true, false]) {
  test(`a canvas that changes size is drawn at its new size with no call that waits for the GPU (antialiasing ${antialiasing ? 'on' : 'off'}), and the target made for it is read once the GPU has run its frames`, async t => {
    const harness = await viewerInNode(t);
    const { viewer, context } = harness;
    harness.publishCells(500, 3);
    viewer.setAntialiasing(antialiasing);
    viewer.start();
    await settleScene(harness);
    // The GPU is behind: every frame drawn from here is still running on it.
    context.setGpuBusy(true);
    const from = harness.calls.length;
    const drawn = viewer.getDrawnFrameWork().drawn;
    // A phone turned on its side, then a window dragged a little wider.
    harness.resize(300, 400);
    await drawUntilQuiet(harness);
    harness.resize(310, 400);
    await drawUntilQuiet(harness);
    assert.equal(viewer.getFrameScheduleState().settled, !antialiasing, 'a target made is not settled until its check is read');
    assert.equal(harness.canvas.width, 310);
    assert.ok(viewer.getDrawnFrameWork().drawn > drawn, 'the new sizes were drawn');
    assert.deepEqual(waitingCalls(harness.calls.slice(from)), [], 'no frame waited for the GPU');
    // Once the GPU has run the frames, the targets' check is read, and it waits for nothing.
    context.setGpuBusy(false);
    const idleFrom = harness.calls.length;
    for (let frame = 0; frame < 4; frame++) {
      harness.frame();
      await harness.tasks();
    }
    const read = harness.calls.slice(idleFrom).some(([name]) => name === 'getError');
    assert.equal(read, antialiasing, antialiasing ? 'the multisample target is checked' : 'nothing was made, so nothing is read');
    assert.equal(viewer.getAntialiasing(), antialiasing);
    assert.deepEqual(harness.reported, []);
  });
}

test('a canvas that changes size under a pulse makes its layers again with no call that waits for the GPU', async t => {
  const harness = await viewerInNode(t);
  const { viewer, context } = harness;
  harness.publishCells(500, 3);
  viewer.setAntialiasing(false);
  viewer.start();
  await settleScene(harness);
  harness.highlightEvery(5);
  for (let frame = 0; frame < 30; frame++) {
    harness.frame();
    await harness.tasks();
  }
  const bases = viewer.getBaseLayerStats().basesDrawn;
  assert.ok(bases > 0, 'the pulse keeps its base layer');
  context.setGpuBusy(true);
  const from = harness.calls.length;
  harness.resize(300, 400);
  // The pulse never ends, and the GPU is behind: its frames are run one by one.
  for (let frame = 0; frame < 6; frame++) harness.frame();
  assert.ok(viewer.getBaseLayerStats().basesDrawn > bases, 'and keeps it at the new size');
  assert.deepEqual(waitingCalls(harness.calls.slice(from)), [], 'no frame waited for the GPU');
  assert.deepEqual(harness.reported, []);
});

test('a multisample target the GPU could not make is found in a later frame: antialiasing goes off and the scene is drawn again without it', async t => {
  const harness = await viewerInNode(t);
  const { viewer, context, gl } = harness;
  harness.publishCells(500, 3);
  viewer.setAntialiasing(true);
  viewer.start();
  await settleScene(harness);
  context.setGpuBusy(true);
  harness.resize(300, 400);
  await drawUntilQuiet(harness);
  // The context refused the new target's memory: the read finds the error,
  // and the target, asked then, is incomplete.
  const errors = [gl.OUT_OF_MEMORY];
  gl.getError = () => errors.shift() ?? gl.NO_ERROR;
  gl.checkFramebufferStatus = () => gl.FRAMEBUFFER_INCOMPLETE_ATTACHMENT;
  const logged = [];
  t.mock.method(console, 'error', (...args) => logged.push(args.map(String).join(' ')));
  context.setGpuBusy(false);
  const drawn = viewer.getDrawnFrameWork().drawn;
  const from = context.draws.length;
  // The check is polled in the page's frames; the frame it asks for draws.
  for (let frame = 0; frame < 4; frame++) {
    harness.frame();
    await harness.tasks();
  }
  await settleScene(harness);
  assert.equal(viewer.getAntialiasing(), false);
  assert.match(logged.join('\n'), /Antialiasing was switched off: .*300×400 multisample target is incomplete/);
  assert.ok(viewer.getDrawnFrameWork().drawn > drawn, 'the scene was drawn again');
  const redrawn = context.draws.slice(from);
  assert.ok(redrawn.length > 0 && redrawn.every(draw => draw.framebuffer === null), 'into the drawing buffer');
});

/** Float targets to sum and blend into: the density ink's, the trails', the smoke's. */
const FLOAT_TARGETS = ['EXT_color_buffer_float', 'OES_texture_float_linear', 'EXT_float_blend'];

/** A look or overlay that keeps targets at the drawing buffer's size, turned on. */
const SIZED_LOOKS = {
  'the density ink': ({ viewer }) => viewer.setShaderQuality('ink'),
  'the velocity overlay': ({ viewer }, cells) => {
    viewer.setVectorFieldData('velocity', 'X_umap', {
      cellCount: cells, components: 3, maxMagnitude: 0.02, vectors: new Float32Array(cells * 3).fill(0.01),
    });
    viewer.setActiveVectorField('velocity');
    viewer.setVectorFieldOverlayEnabled(true);
  },
  'the smoke look': ({ viewer }, cells, { positions, colors }) => {
    viewer.buildSmokeVolumeGPU(positions, {
      colors,
      dimension: 3,
      gridSize: 32,
      gamma: 0.7,
      visibility: { alpha: new Uint8Array(cells).fill(1), outlierQuantiles: null, outlierThreshold: null },
    });
    viewer.setRenderMode('smoke');
  },
};

for (const [look, turnOn] of Object.entries(SIZED_LOOKS)) {
  test(`a canvas that changes size under ${look} makes its targets again with no call that waits for the GPU`, async t => {
    const harness = await viewerInNode(t, { extensions: FLOAT_TARGETS });
    const { viewer, context } = harness;
    const cells = 500;
    const published = harness.publishCells(cells, 3);
    turnOn(harness, cells, published);
    viewer.start();
    // Drawn at the first size, its targets made and checked (the GPU keeps up).
    for (let frame = 0; frame < 40; frame++) {
      harness.frame();
      await harness.tasks();
    }
    const drawn = viewer.getDrawnFrameWork().drawn;
    context.setGpuBusy(true);
    const from = harness.calls.length;
    harness.resize(300, 400);
    for (let frame = 0; frame < 6; frame++) harness.frame();
    harness.resize(310, 400);
    for (let frame = 0; frame < 6; frame++) harness.frame();
    assert.equal(harness.canvas.width, 310);
    assert.ok(viewer.getDrawnFrameWork().drawn > drawn, 'the new sizes were drawn');
    assert.ok(harness.calls.slice(from).some(([name]) => name === 'createFramebuffer'), 'its targets were made again');
    assert.deepEqual(waitingCalls(harness.calls.slice(from)), [], 'no frame waited for the GPU');
    context.setGpuBusy(false);
    for (let frame = 0; frame < 6; frame++) {
      harness.frame();
      await harness.tasks();
    }
    assert.deepEqual(harness.reported, []);
  });
}

/**
 * What each look does once the targets it made for a new size turn out
 * refused, found in a later frame: the density ink gives way to the look it
 * was entered from and says why once, in the words a refusal at once has;
 * the trails are made at the next quality; the smoke gives way to points and
 * says why.
 */
const REFUSALS = {
  'the density ink': ({ errors, inkFailures, drawnAfterLeaving }) => {
    assert.deepEqual(errors, [], 'no frame failed');
    assert.equal(inkFailures.length, 1, 'said once');
    assert.match(inkFailures[0].message, /density ink's targets for 310×400 pixels .* could not be allocated/);
    assert.equal(inkFailures[0].quality, 'full', 'the look before the ink');
    assert.ok(drawnAfterLeaving > 0, 'the view is drawn again, in that look');
  },
  'the velocity overlay': ({ harness, madeAfter, warned }) => {
    assert.match(warned, /Trail targets refused; the next quality is drawn: .*trail targets .* is incomplete/);
    assert.ok(madeAfter > 0, 'the next quality was made');
    assert.equal(harness.viewer.getFrameScheduleState().animationCause, 'overlay-flow', 'and the particles flow on');
  },
  'the smoke look': ({ smokeFailures }) => assert.match(smokeFailures.join('\n'), /The smoke's \d+×\d+ target could not be allocated on the GPU .*is incomplete/),
};

for (const [look, outcome] of Object.entries(REFUSALS)) {
  test(`targets ${look} made for a new size and found refused in a later frame are let go`, async t => {
    const harness = await viewerInNode(t, { extensions: FLOAT_TARGETS });
    const { viewer, context, gl } = harness;
    const cells = 500;
    const published = harness.publishCells(cells, 3);
    SIZED_LOOKS[look](harness, cells, published);
    const smokeFailures = [];
    viewer.setSmokeRenderFailureHandler(error => smokeFailures.push(error.message));
    const inkFailures = [];
    viewer.setInkRenderFailureHandler((error, quality) => inkFailures.push({ message: error.message, quality }));
    // The look's own targets alone, without the base kept under a flow.
    viewer.setBaseLayerCaching(false);
    viewer.start();
    for (let frame = 0; frame < 40; frame++) {
      harness.frame();
      await harness.tasks();
    }
    context.setGpuBusy(true);
    harness.resize(310, 400);
    for (let frame = 0; frame < 3; frame++) harness.frame();
    // The GPU refused the new targets' memory: the read finds the error, and
    // the targets, asked then, are incomplete.
    const refusals = [gl.OUT_OF_MEMORY];
    const getError = gl.getError;
    const checkFramebufferStatus = gl.checkFramebufferStatus;
    gl.getError = () => refusals.shift() ?? gl.NO_ERROR;
    gl.checkFramebufferStatus = () => gl.FRAMEBUFFER_INCOMPLETE_ATTACHMENT;
    const warnings = [];
    t.mock.method(console, 'warn', (...args) => warnings.push(args.map(String).join(' ')));
    context.setGpuBusy(false);
    const errors = [];
    let madeAfter = 0;
    let drawnAfterLeaving = 0;
    for (let frame = 0; frame < 8; frame++) {
      const from = harness.calls.length;
      const drawn = viewer.getDrawnFrameWork().drawn;
      const left = inkFailures.length > 0;
      try {
        harness.frame();
      } catch (error) {
        errors.push(error);
      }
      if (left) drawnAfterLeaving += viewer.getDrawnFrameWork().drawn - drawn;
      await harness.tasks();
      if (refusals.length === 0) {
        gl.checkFramebufferStatus = checkFramebufferStatus;
        gl.getError = getError;
        madeAfter += harness.calls.slice(from).filter(([name]) => name === 'createFramebuffer').length;
      }
    }
    assert.equal(refusals.length, 0, 'the refusal was read');
    outcome({ harness, errors, madeAfter, warned: warnings.join('\n'), smokeFailures, inkFailures, drawnAfterLeaving });
  });
}

/**
 * From here the GPU has no room for a target `tooWide(width, format)` names:
 * one made raises the context's OUT_OF_MEMORY, which `getError` answers once.
 * Answers how to give it room again.
 */
function refuseTargets(gl, tooWide, refused = () => {}) {
  const makers = ['texImage2D', 'texStorage2D', 'renderbufferStorage', 'renderbufferStorageMultisample'];
  const own = Object.fromEntries([...makers, 'getError'].map(name => [name, gl[name]]));
  let raised = false;
  for (const name of makers) {
    gl[name] = function (...args) {
      // After the target, the level or the samples: the format, then the width.
      const format = name === 'renderbufferStorage' ? 1 : 2;
      if (tooWide(args[format + 1], args[format])) {
        raised = true;
        refused();
      }
      return Reflect.apply(own[name], this, args);
    };
  }
  gl.getError = () => {
    const code = raised ? gl.OUT_OF_MEMORY : gl.NO_ERROR;
    raised = false;
    return code;
  };
  return () => Object.assign(gl, own);
}

/** A viewer drawn in the density ink, listening to its graphics and to the ink given up. */
async function inkViewer(t) {
  const harness = await viewerInNode(t, { extensions: FLOAT_TARGETS });
  const { viewer } = harness;
  harness.publishCells(500, 3);
  viewer.start();
  viewer.setShaderQuality('ink');
  await settleScene(harness);
  const phases = [];
  viewer.onGraphicsReset(phase => phases.push(phase));
  const givenUp = [];
  viewer.setInkRenderFailureHandler((error, quality) => givenUp.push([error.code, quality]));
  return { harness, phases, givenUp };
}

test('a restored context with no room for the density ink\'s targets keeps the view, in the look before the ink', async t => {
  const { harness, phases, givenUp } = await inkViewer(t);
  const { viewer, canvas, gl } = harness;
  canvas.dispatchEvent({ type: 'webglcontextlost', preventDefault() {} });
  const giveRoom = refuseTargets(gl, (width, format) => width === canvas.width && format === gl.RGBA32F);
  canvas.dispatchEvent({ type: 'webglcontextrestored' });
  await harness.tasks();
  giveRoom();
  assert.deepEqual(phases, ['lost', 'restored'], 'the view is back');
  assert.deepEqual(givenUp, [['ink-targets-refused', 'full']], 'said once');
  const drawn = viewer.getDrawnFrameWork().drawn;
  await settleScene(harness);
  assert.ok(viewer.getDrawnFrameWork().drawn > drawn, 'and drawn again');
  viewer.setShaderQuality('ink');
  await settleScene(harness);
  assert.equal(givenUp.length, 1, 'the look can be chosen again once there is room');
  assert.deepEqual(harness.reported, []);
});

test('a context lost in the frame that found the ink\'s targets refused is restored with the view as it was', async t => {
  const { harness, phases, givenUp } = await inkViewer(t);
  const { viewer, canvas, gl } = harness;
  const uncaught = [];
  const listen = error => uncaught.push(error);
  process.on('uncaughtException', listen);
  t.after(() => process.off('uncaughtException', listen));
  // The frame that finds them refused, and in it (before what it left for
  // later) the loss, which the page hears of in a later task.
  let found = false;
  const { render } = HighPerfRenderer.prototype;
  t.mock.method(HighPerfRenderer.prototype, 'render', function (...args) {
    try {
      return Reflect.apply(render, this, args);
    } catch (error) {
      found ||= error.code === 'ink-targets-refused';
      throw error;
    }
  });
  const giveRoom = refuseTargets(gl, (width, format) => width === 410 && format === gl.RGBA32F);
  const { checkFramebufferStatus } = gl;
  gl.checkFramebufferStatus = () => gl.FRAMEBUFFER_INCOMPLETE_ATTACHMENT;
  harness.resize(410, 300);
  for (let frame = 0; frame < 20; frame++) {
    harness.frame();
    if (found) break;
    await harness.tasks();
  }
  assert.equal(found, true, 'a frame found the targets refused');
  const { isContextLost, createProgram, createTexture, createBuffer, createFramebuffer } = gl;
  gl.isContextLost = () => true;
  for (const name of ['createProgram', 'createTexture', 'createBuffer', 'createFramebuffer']) gl[name] = () => null;
  await Promise.resolve();
  canvas.dispatchEvent({ type: 'webglcontextlost', preventDefault() {} });
  await harness.tasks();
  Object.assign(gl, { isContextLost, createProgram, createTexture, createBuffer, createFramebuffer, checkFramebufferStatus });
  giveRoom();
  canvas.dispatchEvent({ type: 'webglcontextrestored' });
  await settleScene(harness);
  assert.deepEqual(phases, ['lost', 'restored']);
  assert.deepEqual(givenUp, [], 'the restored context has room for the look');
  assert.equal(viewer.getPresentedViewState('live').renderState.shaderQuality, 'ink');
  assert.deepEqual([...uncaught, ...harness.reported], []);
});

test('a still of the smoke whose targets the GPU refuses is refused in words, never handed over blank', async t => {
  const harness = await viewerInNode(t, { extensions: FLOAT_TARGETS });
  const { viewer, gl } = harness;
  const cells = 500;
  SIZED_LOOKS['the smoke look'](harness, cells, harness.publishCells(cells, 3));
  viewer.setSmokeParams({ animationSpeed: 0 });
  viewer.start();
  for (let frame = 0; frame < 400 && !viewer.hasSmokeNoiseTextures(); frame++) {
    harness.frame();
    await harness.tasks();
  }
  await settleScene(harness);
  const still = { smoke: viewer.getPresentedSmoke(), width: 1000, height: 800, ndcTransform: [1, 1, 0, 0], paper: [1, 1, 1] };
  assert.equal(viewer.drawSmokeStill(still).length, 1000 * 800 * 4);
  // No status says so (an engine may call such a target complete): only the
  // error queue does, once the still has been read back.
  const giveRoom = refuseTargets(gl, width => width >= 1000);
  assert.throws(() => viewer.drawSmokeStill(still), { code: 'smoke-still-target' });
  assert.equal(gl.getError(), gl.NO_ERROR, 'no error is left to the next frame');
  giveRoom();
  const failures = [];
  viewer.setSmokeRenderFailureHandler(error => failures.push(error.message));
  harness.resize(410, 300);
  await settleScene(harness);
  assert.deepEqual([...failures, ...harness.reported], [], 'the cloud on screen is drawn on');
  assert.equal(viewer.drawSmokeStill(still).length, 1000 * 800 * 4, 'a still with room is drawn again');
});

/** Positions of `cells` cells in `dimension` dimensions, on a fixed pattern of `seed`. */
function layout(cells, dimension, seed) {
  const positions = new Float32Array(cells * dimension);
  for (let index = 0; index < positions.length; index++) positions[index] = Math.sin(index * seed) * 0.9;
  return positions;
}

/** Show `positions` in the live view, as the app's switch of embedding does. */
function showEmbedding({ viewer }, positions, dimension, layoutKey) {
  viewer.updatePositions(positions, dimension, layoutKey);
  viewer.setViewEmbedding('live', { dimension, layoutKey });
}

/**
 * What a person does that writes to the GPU, each made while the GPU still
 * runs the frames drawn before: `ready` sets the scene up beforehand (the GPU
 * keeping up), `act` is the person's action.
 */
const PERSON_ACTIONS = {
  'a switch to an embedding of other dimensions, uploaded': {
    act: (harness, cells) => showEmbedding(harness, layout(cells, 2, 3.1), 2, 'X_tsne'),
  },
  'a switch back to an embedding shown lately, kept on the GPU': {
    ready: (harness, cells) => showEmbedding(harness, layout(cells, 2, 3.1), 2, 'X_tsne'),
    act: (harness, cells, published) => showEmbedding(harness, published.positions, 3, 'X_umap'),
  },
  'keeping a view of another embedding': {
    ready: (harness, cells) => showEmbedding(harness, layout(cells, 2, 3.1), 2, 'X_tsne'),
    act: harness => harness.keepView(),
  },
  'coloring by another field, with its centroids': {
    act: ({ viewer }, cells) => {
      viewer.updateColors(new Uint8Array(cells * 4).fill(120));
      viewer.setCentroids({ positions: layout(40, 3, 7.3), colors: new Uint8Array(40 * 4).fill(200) });
    },
  },
  'coloring cells the GPU stores in their tree\'s order, more than one gather of them': {
    ready: ({ viewer }) => {
      viewer.getHPRenderer().setStoreSegmentPoints(150);
      viewer.setFrustumCulling(true);
    },
    act: ({ viewer }, cells) => viewer.updateColors(new Uint8Array(cells * 4).fill(120)),
  },
  'a filter': {
    // Rows written into storage WebGL accepted allocate nothing: there is
    // nothing to check.
    allocates: false,
    act: ({ viewer }, cells) => viewer.updateTransparency(new Uint8Array(cells).fill(1).fill(0, 0, cells / 4)),
  },
  'a selection highlighted': {
    act: harness => harness.highlightEvery(3),
  },
  'a gene read for a sample of the cells, its read cells listed': {
    act: ({ viewer }, cells) => {
      const colors = new Uint8Array(cells * 4).fill(120);
      // Three cells in four not read (`UNREAD_ALPHA_BYTE`).
      for (let cell = 0; cell < cells; cell++) if (cell % 4 !== 0) colors[cell * 4 + 3] = UNREAD_ALPHA_BYTE;
      viewer.updateColors(colors);
    },
  },
  'a vector field chosen while its overlay is on': {
    ready: ({ viewer }, cells) => {
      viewer.setVectorFieldData('velocity', 'X_umap', {
        cellCount: cells, components: 3, maxMagnitude: 0.02, vectors: new Float32Array(cells * 3).fill(0.01),
      });
      viewer.setActiveVectorField('velocity');
      viewer.setVectorFieldOverlayEnabled(true);
    },
    act: ({ viewer }, cells) => {
      viewer.setVectorFieldData('drift', 'X_umap', {
        cellCount: cells, components: 3, maxMagnitude: 0.03, vectors: new Float32Array(cells * 3).fill(-0.01),
      });
      viewer.setActiveVectorField('drift');
    },
  },
};

/** Run `count` frames and the page's tasks after each (a pulse or a flow never settles). */
async function runFrames(harness, count) {
  for (let frame = 0; frame < count; frame++) {
    harness.frame();
    await harness.tasks();
  }
}

for (const [action, { ready = () => {}, act, allocates = true }] of Object.entries(PERSON_ACTIONS)) {
  test(`${action} makes no call that waits for the GPU, and is checked once the GPU has run it`, async t => {
    const harness = await viewerInNode(t, { extensions: FLOAT_TARGETS });
    const { viewer, context } = harness;
    const cells = 400;
    const published = harness.publishCells(cells, 3);
    viewer.start();
    ready(harness, cells, published);
    await runFrames(harness, 40);
    context.setGpuBusy(true);
    const from = harness.calls.length;
    const drawn = viewer.getDrawnFrameWork().drawn;
    act(harness, cells, published);
    for (let frame = 0; frame < 6; frame++) harness.frame();
    assert.ok(viewer.getDrawnFrameWork().drawn > drawn, 'it was drawn');
    assert.deepEqual(waitingCalls(harness.calls.slice(from)), [], 'nothing waited for the GPU');
    context.setGpuBusy(false);
    const idleFrom = harness.calls.length;
    await runFrames(harness, 10);
    if (allocates) {
      assert.ok(harness.calls.slice(idleFrom).some(([name]) => name === 'getError'), 'what it wrote is read once the GPU is idle');
    }
    assert.deepEqual(harness.reported, []);
    assert.deepEqual(harness.notices.filter(([method]) => method === 'error'), [], 'nothing went wrong');
  });
}

test('the frame that puts a new map in its draw order asks no program whether it linked: they are ready before its cells are sent', async t => {
  const harness = await viewerInNode(t);
  const { viewer } = harness;
  viewer.beginDrawOrder(400);
  await viewer.prepareDrawOrder(new Float32Array(800), 2);
  const from = harness.calls.length;
  harness.publishCells(400, 2);
  viewer.start();
  await settleScene(harness);
  const made = harness.calls.slice(from).map(([name]) => name);
  assert.ok(made.includes('beginTransformFeedback'), 'the cells were put in their order');
  assert.equal(made.includes('getProgramParameter'), false);
});

for (const dimension of [3, 2]) {
  // A flat map's stores are in its draw order: the colors are gathered on the GPU into the store refused.
  test(`${dimension}D: a kept view's store the GPU refused, found in a later frame, lets the views not shown go and is made again`, async t => {
    const harness = await viewerInNode(t);
    const { viewer, gl } = harness;
    harness.publishCells(400, dimension);
    viewer.start();
    await settleScene(harness);
    const shown = harness.keepView('A');
    harness.keepView('B');
    harness.keepView('C');
    viewer.setViewLayout('grid', 'live');
    await settleScene(harness);
    // One view alone: the other two are dormant, their stores kept for speed.
    viewer.setViewLayout('single', shown);
    await settleScene(harness);
    const renderer = viewer.getHPRenderer();
    const released = () => [...renderer.snapshotBuffers.values()].filter(snapshot => snapshot.storesReleased === true).length;
    assert.equal(released(), 0);
    // The next store sized is refused: it holds nothing, and the queue holds the refusal.
    const { bufferData, getError } = gl;
    let pending = false;
    gl.bufferData = function (target, data, usage) {
      gl.bufferData = bufferData;
      pending = true;
      return bufferData.call(this, target, 0, usage);
    };
    gl.getError = function () {
      if (!pending) return getError.call(this);
      pending = false;
      gl.getError = getError;
      return gl.OUT_OF_MEMORY;
    };
    t.mock.method(console, 'warn', () => {});
    const from = harness.calls.length;
    viewer.updateSnapshotAttributes(shown, {
      colors: Uint8Array.from(viewer.getViewColors(shown)),
      transparency: Uint8Array.from(viewer.getViewTransparency(shown)),
    });
    assert.deepEqual(waitingCalls(harness.calls.slice(from)), [], 'the republication read nothing back');
    await settleScene(harness);
    assert.equal(pending, false, 'the refusal was read');
    assert.equal(released(), 2, 'the views not shown let their stores go; the one shown is made again');
    viewer.setViewLayout('grid', 'live');
    await settleScene(harness);
    assert.equal(released(), 0, 'shown again, each is rebuilt');
    assert.deepEqual(harness.reported, []);
    assert.deepEqual(harness.notices.filter(([method]) => method === 'error'), []);
  });
}

test('a read-cell list the GPU refused, found in a later frame, is not made at that size again, and is said in words', async t => {
  const harness = await viewerInNode(t);
  const { viewer, context, gl } = harness;
  const cells = 400;
  harness.publishCells(cells, 3);
  viewer.start();
  await settleScene(harness);
  context.setGpuBusy(true);
  // Nothing is kept for speed, so the first refusal is final.
  const bufferData = gl.bufferData;
  let refusals = 0;
  let pending = 0;
  gl.bufferData = function (target, data, ...rest) {
    if (target === gl.ELEMENT_ARRAY_BUFFER) {
      refusals += 1;
      pending += 1;
      return undefined;
    }
    return bufferData.call(this, target, data, ...rest);
  };
  const getError = gl.getError;
  gl.getError = function () {
    if (pending > 0) {
      pending -= 1;
      return gl.OUT_OF_MEMORY;
    }
    return getError.call(this);
  };
  const before = harness.notices.length;
  const colors = new Uint8Array(cells * 4).fill(120);
  for (let cell = 0; cell < cells; cell++) colors[cell * 4 + 3] = cell % 4 === 0 ? 255 : UNREAD_ALPHA_BYTE;
  viewer.updateColors(colors);
  const from = harness.calls.length;
  for (let frame = 0; frame < 3; frame++) harness.frame();
  assert.deepEqual(waitingCalls(harness.calls.slice(from)), [], 'the frame read nothing back');
  context.setGpuBusy(false);
  await settleScene(harness);
  await runFrames(harness, 5);
  assert.equal(refusals, 1, 'a refused list is not made again at that size');
  assert.match(harness.notices.slice(before).map(([, message]) => message).join('\n'), /The cells read could not be listed on the graphics card/);
  assert.deepEqual(harness.reported, []);
  gl.bufferData = bufferData;
  gl.getError = getError;
});

for (const refusedAgain of [false, true]) {
  test(`positions of a switch the GPU refused, found in a later frame, are ${refusedAgain ? 'said in words when refused again' : 'made again after kept memory is let go'}`, async t => {
    const harness = await viewerInNode(t);
    const { viewer, context, gl } = harness;
    const cells = 400;
    const published = harness.publishCells(cells, 3);
    viewer.start();
    // The 2D layout was shown before, so its geometry is kept for speed.
    showEmbedding(harness, layout(cells, 2, 3.1), 2, 'X_tsne');
    await settleScene(harness);
    showEmbedding(harness, published.positions, 3, 'X_umap');
    await settleScene(harness);
    context.setGpuBusy(true);
    // The driver refuses the new 1D layout's store: it holds nothing, and the
    // queue holds the refusal.
    const bufferData = gl.bufferData;
    let refusals = refusedAgain ? 2 : 1;
    let pending = 0;
    gl.bufferData = function (target, data, ...rest) {
      if (refusals > 0 && typeof data !== 'number' && data.length === cells) {
        refusals -= 1;
        pending += 1;
        return undefined;
      }
      return bufferData.call(this, target, data, ...rest);
    };
    const getError = gl.getError;
    gl.getError = function () {
      if (pending > 0) {
        pending -= 1;
        return gl.OUT_OF_MEMORY;
      }
      return getError.call(this);
    };
    const warnings = [];
    t.mock.method(console, 'warn', (...args) => warnings.push(args.map(String).join(' ')));
    const before = harness.notices.length;
    showEmbedding(harness, layout(cells, 1, 1.7), 1, 'X_line');
    for (let frame = 0; frame < 3; frame++) harness.frame();
    assert.equal(refusals, refusedAgain ? 1 : 0, 'the switch read nothing back');
    context.setGpuBusy(false);
    await settleScene(harness);
    gl.bufferData = bufferData;
    gl.getError = getError;
    assert.equal(refusals, 0);
    if (refusedAgain) {
      assert.match(harness.notices.slice(before).map(([, message]) => message).join('\n'), /The 1D positions of 400 cells could not be held on the graphics card/);
    } else {
      assert.match(warnings.join('\n'), /The 1D positions of 400 cells were refused, and made again after memory kept for speed was let go/);
      assert.equal(harness.notices.length, before, 'nothing is said');
      assert.equal(viewer.getRetainedGeometryBytes(), 0, 'what was kept for speed was let go');
    }
  });
}
