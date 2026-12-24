/**
 * Plotly calls on one plot, one at a time.
 *
 * A Plotly call on a graph div (`newPlot`, `react`, `relayout`, `restyle`,
 * `Plots.resize`, `toImage`, `purge`) starts from the plot's state as it
 * finds it and goes on with it across tasks: a draw hands the page's thread
 * back between its steps (`scripts/plotly-patches/draw-slices.mjs`) and
 * waits for what it draws (`gd._promises`), and a resize waits 100 ms before
 * it lays the plot out. Plotly keeps no order between calls on one plot: a
 * second call that starts in such a gap replaces the calcdata and the full
 * data and layout under the first, which then draws from a mix of the two and
 * fails inside Plotly (`undefined is not an object`), or leaves a figure no
 * call asked for.
 *
 * So every call on a drawn plot goes through `onPlot`, which starts it once
 * every call on that plot asked before it has settled, failed or not; calls
 * on different plots run side by side. The page's own calls are made through
 * it; the ones Plotly makes itself when a person drags, scrolls or clicks on
 * the plot or presses its mode bar come through it by the plot's config
 * (`cellucidOnPlot`, `getPlotlyConfig`; the bundle's patch
 * `scripts/plotly-patches/gui-calls.mjs`). Plotly's window-resize handler is
 * off: the render slot resizes a plot, through it. What a call reads of the
 * plot to make its arguments (the size a redraw lays out at, a tree's
 * axis ranges) it reads inside, so it reads the plot as
 * the call before left it, and the plot ends as the call asked last draws it.
 *
 * A call made through `onPlot` must not wait for another `onPlot` call on the
 * same plot: that one starts only once it has ended.
 *
 * @module plots/plot-calls
 */

/** The end of the last call asked on each plot, settled either way. @type {WeakMap<object, Promise<void>>} */
const lastCall = new WeakMap();

/**
 * Run `call` on `plot` once every call on it asked before has settled; at
 * once, in this task, when none is under way.
 *
 * @template T
 * @param {object} plot - The graph div
 * @param {() => T|Promise<T>} call
 * @returns {Promise<Awaited<T>>}
 */
export function onPlot(plot, call) {
  if (plot === null || typeof plot !== 'object') throw new TypeError('A Plotly call is made on a plot (its graph div)');
  if (typeof call !== 'function') throw new TypeError('A Plotly call on a plot is a function');
  const before = lastCall.get(plot);
  const run = before === undefined ? new Promise(resolve => resolve(call())) : before.then(call);
  const settled = run.then(() => {}, () => {});
  lastCall.set(plot, settled);
  // Nothing asked since: the next call starts at once again.
  void settled.then(() => {
    if (lastCall.get(plot) === settled) lastCall.delete(plot);
  });
  return run;
}
