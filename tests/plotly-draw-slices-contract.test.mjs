/**
 * A Plotly draw hands the page's thread back between its steps once it has
 * held it for a slice (`scripts/plotly-patches/draw-slices.mjs`, which the
 * build applies to the pristine upstream bundle). The slicing runs here as
 * the bundle carries it, through upstream's own `Lib.syncOrAsync` (a text the
 * patch requires unchanged), over a clock and a task queue the test drives:
 * a draw under the slice is still one synchronous run, as upstream's; a draw
 * past it goes on in the next task with every step in its order; a draw
 * counts from its entry, so the work before its first step is in the slice;
 * a draw nested in a step counts the time its outer draw has taken; and the steps
 * left of a plot purged between two tasks are skipped, the draw settling.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DRAW_SLICES, SLICE_MS, SYNC_OR_ASYNC } from '../scripts/plotly-patches/draw-slices.mjs';

/**
 * The slicing and upstream's `syncOrAsync` compiled together, with a clock
 * (`at`, in ms) and the tasks posted on the bundle's channel, which `nextTask`
 * runs one at a time, each followed by the promise jobs it queued.
 */
function slicedPlotly() {
  const clock = { at: 0 };
  const tasks = [];
  class FakeChannel {
    constructor() {
      this.port1 = { onmessage: null };
      this.port2 = { postMessage: () => tasks.push(() => this.port1.onmessage()) };
    }
  }
  const performance = { now: () => clock.at };
  const { sliced, enter, lib } = new Function('MessageChannel', 'performance', `
    var f={};${SYNC_OR_ASYNC};${DRAW_SLICES}
    return { sliced: cellucidSliced, enter: cellucidSliceEnter, lib: f };
  `)(FakeChannel, performance);
  const drain = () => new Promise(resolve => setImmediate(resolve));
  return {
    clock,
    run: (steps, graph) => lib.syncOrAsync(sliced(steps), graph),
    // A draw as `_doPlot` makes one: its entry, `beforeMs` of work before its first step, then its steps.
    draw(beforeMs, steps, graph) {
      enter();
      clock.at += beforeMs;
      return lib.syncOrAsync(sliced(steps), graph);
    },
    pending: () => tasks.length,
    async nextTask() {
      assert.ok(tasks.length > 0, 'a task is posted');
      tasks.shift()();
      await drain();
    },
  };
}

/** A step that takes `ms` on the clock and records its name. */
const step = (plotly, ran, name, ms) => () => {
  ran.push(name);
  plotly.clock.at += ms;
};

test('a draw under the slice runs every step in one synchronous run, as upstream', () => {
  const plotly = slicedPlotly();
  const ran = [];
  const graph = { _fullLayout: {} };
  const answer = plotly.run(['a', 'b', 'c'].map(name => step(plotly, ran, name, (SLICE_MS - 1) / 3)), graph);
  assert.equal(answer, undefined, 'no promise: the steps ran in this task');
  assert.deepEqual(ran, ['a', 'b', 'c']);
});

test('a draw past the slice goes on in the next task, every step in its order and once', async () => {
  const plotly = slicedPlotly();
  const ran = [];
  const graph = { _fullLayout: {} };
  const answer = plotly.run([
    step(plotly, ran, 'framework', 5),
    step(plotly, ran, 'margins', SLICE_MS),
    step(plotly, ran, 'axes', SLICE_MS),
    step(plotly, ran, 'data', 1),
  ], graph);
  assert.ok(answer && typeof answer.then === 'function', 'the rest waits for a later task');
  assert.deepEqual(ran, ['framework', 'margins'], 'the step that crossed the slice is the last of this task');
  let settled = false;
  answer.then(() => { settled = true; });
  // The first posted task ends the task's slice; the next carries the draw on.
  while (!settled) await plotly.nextTask();
  assert.deepEqual(ran, ['framework', 'margins', 'axes', 'data']);
});

test('a draw counts the work before its first step: past the slice there, its steps run in the next task', async () => {
  const plotly = slicedPlotly();
  const ran = [];
  const graph = { _fullLayout: {} };
  const whole = plotly.draw(SLICE_MS - 2, [step(plotly, ran, 'framework', 1)], graph);
  assert.equal(whole, undefined, 'under the slice with its first steps, the draw is one synchronous run');
  await plotly.nextTask();
  // The settled defaults, the framework and the calc held the thread a slice before the first step.
  const answer = plotly.draw(SLICE_MS, [step(plotly, ran, 'margins', 1), step(plotly, ran, 'axes', 1)], graph);
  assert.ok(answer && typeof answer.then === 'function', 'the steps wait for a later task');
  assert.deepEqual(ran, ['framework'], 'no step ran in the task the draw entered past the slice');
  let settled = false;
  answer.then(() => { settled = true; });
  while (!settled) await plotly.nextTask();
  assert.deepEqual(ran, ['framework', 'margins', 'axes']);
});

test('a draw nested in a step counts the time the draw around it took in that task', async () => {
  const plotly = slicedPlotly();
  const ran = [];
  const graph = { _fullLayout: {} };
  let nested = null;
  // The automatic margins' redraw: a draw run inside a step of the draw that asked for it.
  const answer = plotly.run([
    () => {
      step(plotly, ran, 'outer', SLICE_MS)();
      nested = plotly.run([step(plotly, ran, 'inner', 1)], graph);
      return nested;
    },
  ], graph);
  assert.ok(nested && typeof nested.then === 'function', 'the nested draw waits for a later task');
  assert.deepEqual(ran, ['outer']);
  let settled = false;
  answer.then(() => { settled = true; });
  while (!settled) await plotly.nextTask();
  assert.deepEqual(ran, ['outer', 'inner']);
});

test('the steps left of a plot purged between two tasks are skipped, and the draw settles', async () => {
  const plotly = slicedPlotly();
  const ran = [];
  const graph = { _fullLayout: {} };
  const answer = plotly.run([
    step(plotly, ran, 'framework', SLICE_MS),
    () => { ran.push('axes'); return graph._fullLayout.axes; },
    step(plotly, ran, 'data', 1),
  ], graph);
  delete graph._fullLayout;
  let settled = false;
  answer.then(() => { settled = true; });
  while (!settled && plotly.pending() > 0) await plotly.nextTask();
  assert.ok(settled, 'the draw settles');
  assert.deepEqual(ran, ['framework']);
});
