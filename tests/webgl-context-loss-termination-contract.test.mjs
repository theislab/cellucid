/**
 * @fileoverview A lost WebGL context is a handled ending, not a crash.
 *
 * Two places refuse to work on a context that is gone: `_assertOperational()`
 * in the renderer, through `HighPerfRendererContextLostError`, and
 * `requireCleanWebGLState()`, which sees `CONTEXT_LOST_WEBGL` come back from
 * `getError()` and cannot construct that class — it lives in the module that
 * imports it. So the two agree on a name instead, and the frame loop tests
 * against that name to tell a handled loss from a defect.
 *
 * This agreement is executed here, and the refusal is caught: a context lost
 * between a frame starting and `webglcontextlost` being delivered reaches the
 * GL preflight, and the refusal must not escape the animation callback to
 * `window.onerror`, where it would surface as an intermittent
 * `viewer-terminal-disposal` failure — a page error asserted absent, present —
 * on one engine at a time, because it needs the loss to land inside that
 * window.
 *
 * This file holds the halves together: both producers stay recognizable to the
 * one predicate the frame loop uses, and an ordinary GL error stays
 * unrecognized, because absorbing one of those at a frame boundary would bury a
 * real defect instead of a handled ending.
 *
 * A browser usually gives the context back: what changes the plot waits for
 * it (`rendering/graphics-return.js`) and is then shown, instead of being
 * refused half way.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CONTEXT_LOST_ERROR_NAME,
  isContextLostError,
  requireCleanWebGLState,
} from '../assets/js/rendering/gl-errors.js';
import {
  HighPerfRendererContextLostError,
} from '../assets/js/rendering/high-perf-renderer.js';
import { followGraphics } from '../assets/js/rendering/graphics-return.js';
import { cancelled, isCancellation } from '../assets/js/utils/abort.js';
import { defineAction } from '../assets/js/app/actions/catalog.js';
import { makePage, NUMBER } from './history-fake-page.mjs';
import { viewerInNode } from './helpers/viewer-in-node.mjs';
import { settle } from './helpers/virtual-time.mjs';

/** The specification's own value, so a fixture cannot drift from the code. */
const CONTEXT_LOST_WEBGL = 0x9242;

function glReporting(errorCode, { exposeConstant = true } = {}) {
  const gl = {
    NO_ERROR: 0,
    getError: () => errorCode,
  };
  if (exposeConstant) gl.CONTEXT_LOST_WEBGL = CONTEXT_LOST_WEBGL;
  return gl;
}

test('the renderer fence is recognised by the frame loop predicate', () => {
  const error = new HighPerfRendererContextLostError('publish colors');
  assert.equal(error.name, CONTEXT_LOST_ERROR_NAME);
  assert.equal(
    isContextLostError(error),
    true,
    'the class the renderer throws must be the condition the frame loop '
      + 'absorbs, or a handled loss reaches window.onerror as a crash',
  );
});

test('the GL preflight refusal is recognised by the same predicate', () => {
  // The other producer. It cannot import the class above, so this is the only
  // thing keeping the two ends of the contract on the same name.
  assert.throws(
    () => requireCleanWebGLState(glReporting(CONTEXT_LOST_WEBGL), 'a draw'),
    error => error.code === 'webgl-context-lost' && isContextLostError(error),
  );
});

test('a context that hides the constant is still recognised', () => {
  // `requireCleanWebGLState` reads the value off the context when it is there
  // and falls back to the specification's. Both paths must classify.
  assert.throws(
    () => requireCleanWebGLState(
      glReporting(CONTEXT_LOST_WEBGL, { exposeConstant: false }),
      'a draw',
    ),
    error => isContextLostError(error),
  );
});

test('an ordinary WebGL error is not a context loss', () => {
  // INVALID_OPERATION. Absorbing this at a frame boundary would silence a real
  // defect, so the predicate has to say no.
  assert.throws(
    () => requireCleanWebGLState(glReporting(0x0502), 'a draw'),
    error => error.code === 'webgl-error' && !isContextLostError(error),
  );
});

test('the predicate refuses look-alikes', () => {
  const impostor = new Error('cannot continue after its WebGL context was lost.');
  assert.equal(
    isContextLostError(impostor),
    false,
    'the message is not the marker; a coincidental sentence must not be '
      + 'absorbed as a terminal condition',
  );
  for (const value of [null, undefined, 'lost', { name: CONTEXT_LOST_ERROR_NAME }]) {
    assert.equal(
      isContextLostError(value),
      false,
      `${JSON.stringify(value)} is not an Error`,
    );
  }
});

test('a clean error queue raises nothing', () => {
  assert.doesNotThrow(() => requireCleanWebGLState(glReporting(0), 'a draw'));
});

const PLOT_SET = defineAction({
  type: 'plot.set', title: 'Plot a', summary: 'Sets a and draws it.', group: 'T', params: NUMBER,
  touches: ['filters'], reads: [], effect: 'state', describe: p => `a = ${p.v}`, code: p => `plot(${p.v})`,
});

/** The page with a plot whose graphics the test takes away and gives back; every change of `a` is one of the plot. */
async function pageWithPlot(t) {
  const context = { lost: false };
  const graphics = followGraphics(() => context.lost);
  t.after(() => graphics.end());
  const refuseWhileAway = () => {
    if (context.lost) throw Object.assign(new Error('The plot refuses every change while its context is lost.'), { code: 'plot-refused' });
  };
  const made = await makePage({
    extra: [PLOT_SET],
    owners: state => ({ filters: { restore: value => { refuseWhileAway(); state.a = value; } } }),
    provide: (dispatcher, page) => dispatcher.provide('plot.set', ({ v }) => { refuseWhileAway(); page.state.a = v; }),
  });
  return {
    ...made,
    lose() { context.lost = true; },
    restore() { context.lost = false; graphics.back(); },
    fail() { graphics.gone(); },
  };
}

test('a change asked for while the graphics are away is shown once they are back', async t => {
  const { page, dispatcher, history, act, lose, restore } = await pageWithPlot(t);
  const steps = history.active.steps.size;
  lose();
  const changing = act('plot.set', { v: 7 });
  await settle();
  assert.equal(page.state.a, 0, 'nothing is tried meanwhile');
  // The session captured at the loss waits for the changes being applied: this one is not.
  await dispatcher.whenApplied();
  restore();
  await changing;
  assert.equal(page.state.a, 7);
  assert.equal(history.active.steps.size, steps + 1);
});

test('a move of the history under way as the graphics go is ended once they are back', async t => {
  const { page, history, act, lose, restore } = await pageWithPlot(t);
  await act('plot.set', { v: 7 });
  lose();
  const undoing = history.undo();
  await settle();
  assert.equal(page.state.a, 7);
  restore();
  await undoing;
  assert.equal(page.state.a, 0);
});

test('a change that waits for the graphics can be stopped, and is refused once they are gone for good', async t => {
  const { page, dispatcher, lose, fail } = await pageWithPlot(t);
  lose();
  const agent = { origin: 'agent', agent: 'Claude', turn: 'turn-1' };
  const stopped = dispatcher.dispatch('plot.set', { v: 1 }, agent);
  await settle();
  dispatcher.stop({ turn: agent.turn }, cancelled('user', 'The person stopped it.'));
  await assert.rejects(stopped, isCancellation);
  const waiting = dispatcher.dispatch('plot.set', { v: 2 });
  await settle();
  fail();
  await assert.rejects(waiting, isContextLostError);
  await assert.rejects(dispatcher.dispatch('plot.set', { v: 3 }), isContextLostError);
  assert.equal(page.state.a, 0);
});

test('a map read while the graphics are away is put in its draw order, and one replaced let go of; what changes the plot waits', async t => {
  const { viewer, canvas, publishCells } = await viewerInNode(t);
  const { positions } = publishCells(400, 2);
  canvas.dispatchEvent({ type: 'webglcontextlost', preventDefault() {} });
  viewer.beginDrawOrder(400);
  await viewer.prepareDrawOrder(positions, 2);
  assert.equal(viewer.releaseRepresentationGeometry(positions), 0, 'its geometry went with the graphics');
  assert.equal(viewer.releaseRetainedGeometry(), 0);
  assert.throws(() => viewer.updatePositions(positions, 2), { code: 'webgl-context-lost' });
  canvas.dispatchEvent({ type: 'webglcontextrestored', preventDefault() {} });
  viewer.updatePositions(positions, 2);
});
