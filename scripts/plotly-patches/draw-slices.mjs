// A draw hands the page's thread back between its steps once it has held it
// for a slice.
//
// Plotly draws a plot (`_doPlot`: every `newPlot`, every full redraw of
// `react`, `relayout` and `restyle`, the redraw its automatic margins ask
// for, and the copy `toImage` lays out) and updates one (`react`) as a
// sequence of steps run by `Lib.syncOrAsync`, which runs them one after
// another in one task unless a step returns a promise (an image the plot
// waits for), and then runs the rest once it settles. The whole draw, its
// legend, axes and traces, was then one task of the page's thread, over the
// 50 ms a task may hold it on a slow machine for a picture of a few traces
// (developer doc 37, the pictures' draws).
//
// Each step of those two sequences now first reads how long Plotly's work has
// held the thread in this task; at `SLICE_MS` or more, the step runs in the
// next task (a message on one channel the bundle holds, as
// `assets/js/utils/yield-macrotask.js` does: a channel made per yield can be
// collected with its message pending in WebKit, and a nested `setTimeout` is
// clamped to 4 ms). The steps, their order and what each draws are
// upstream's, so the picture is the same; a step a promise already made
// asynchronous (Plotly's `previousPromises`) is upstream's own gap of the
// same kind. The time is counted from the draw's entry (`newPlot`, `_doPlot`,
// `react`), so the work each does before its first step (the settled
// defaults, the framework, the calc: as long as the steps after it on a slow
// machine) is in the slice, or from the first step run in a later task; it is
// shared by the draws nested in it (the redraw of the automatic margins runs
// inside a step of the draw that asked for it), and starts again in the next
// task.
//
// Between two tasks the plot may be purged (a panel closed while it draws).
// The steps of a purged plot, which upstream would run on a graph with no
// layout and fail on, are skipped, and the draw ends without the event that
// says it is done (`plotly_afterplot`, `plotly_react`), which a purged graph
// can no longer send.
//
// `tests/plotly-draw-slices-contract.test.mjs` runs the slicing over a
// sequence; `tests/browser/analysis-no-long-tasks.spec.mjs` and
// `analysis-picture.spec.mjs` hold the draws to the 50 ms.

/**
 * How long Plotly's work may hold the page's thread in one task before its
 * next step waits for the next task, in ms: the slice of the analysis's own
 * work on the page's thread (`MAIN_THREAD_SLICE_MS`,
 * `assets/js/app/analysis/shared/concurrency-utils.js`). A task holds at most
 * this and the step that crosses it.
 */
export const SLICE_MS = 12;

/**
 * The slicing, in the module of Plotly's plot API: `cellucidSliced(steps)` is
 * the steps, each run in the next task when Plotly's work has held this one
 * `SLICE_MS` or more. `cellucidSliceStart` is when the work of this task
 * began (null before a draw's entry or first step), cleared by a message
 * after it; `cellucidSliceEnter()`, at a draw's entry, starts it there.
 */
export const DRAW_SLICES = String.raw`var cellucidSliceStart=null,cellucidSliceChannel=null,cellucidSliceWaiting=[];function cellucidNextTask(t){if("function"!=typeof MessageChannel)return void setTimeout(t,0);null===cellucidSliceChannel&&(cellucidSliceChannel=new MessageChannel,cellucidSliceChannel.port1.onmessage=function(){var t=cellucidSliceWaiting.shift();t&&t()}),cellucidSliceWaiting.push(t),cellucidSliceChannel.port2.postMessage(null)}function cellucidSliceBegin(){cellucidSliceStart=performance.now(),cellucidNextTask((function(){cellucidSliceStart=null}))}function cellucidSliceEnter(){null===cellucidSliceStart&&cellucidSliceBegin()}function cellucidSliced(t){return t.map((function(t){function r(e){return e._fullLayout?t(e):void 0}return function(e){return null===cellucidSliceStart?(cellucidSliceBegin(),r(e)):performance.now()-cellucidSliceStart<${SLICE_MS}?r(e):new Promise(cellucidNextTask).then((function(){return cellucidSliceBegin(),r(e)}))}}))}`;

/**
 * Plotly's `Lib.syncOrAsync`, which runs the sliced steps: each in turn, the
 * rest after a step's promise settles. The contract test runs the slicing
 * through this text.
 */
export const SYNC_OR_ASYNC = String.raw`f.syncOrAsync=function(t,e,r){var n;function i(){return f.syncOrAsync(t,e,r)}for(;t.length;)if((n=(0,t.splice(0,1)[0])(e))&&n.then)return n.then(i);return r&&r(e)}`;

/** @type {import('../build-plotly.mjs').PlotlyPatch} */
export default Object.freeze({
  summary: `A draw (\`_doPlot\`) and an update (\`react\`) run their steps in the next task once Plotly's work, from the draw's entry, has held the page's thread ${SLICE_MS} ms in this one; the steps and the picture are upstream's.`,
  edits: Object.freeze([
    // The slicing, in the plot API's module scope; the end of a draw says it
    // is done only for a plot not purged meanwhile.
    Object.freeze({
      upstream: String.raw`function E(t){var e=t._fullLayout;e._redrawFromAutoMarginCount?e._redrawFromAutoMarginCount--:t.emit("plotly_afterplot")}`,
      patched: String.raw`${DRAW_SLICES}function E(t){var e=t._fullLayout;e&&(e._redrawFromAutoMarginCount?e._redrawFromAutoMarginCount--:t.emit("plotly_afterplot"))}`,
    }),
    // Each draw's entry starts the slice, so the work before its first step is counted.
    Object.freeze({
      upstream: String.raw`e.newPlot=function(t,r,n,i){return t=o.getGraphDiv(t),`,
      patched: String.raw`e.newPlot=function(t,r,n,i){return cellucidSliceEnter(),t=o.getGraphDiv(t),`,
    }),
    Object.freeze({
      upstream: String.raw`e._doPlot=function(t,r,i,a){var s;`,
      patched: String.raw`e._doPlot=function(t,r,i,a){var s;cellucidSliceEnter();`,
    }),
    Object.freeze({
      upstream: String.raw`e.react=function(t,r,n,i){var a,l;`,
      patched: String.raw`e.react=function(t,r,n,i){var a,l;cellucidSliceEnter();`,
    }),
    // The draw's steps.
    Object.freeze({
      upstream: String.raw`var L=o.syncOrAsync(S,t);`,
      patched: String.raw`var L=o.syncOrAsync(cellucidSliced(S),t);`,
    }),
    // The update's steps, and its end, said only for a plot not purged meanwhile.
    Object.freeze({
      upstream: String.raw`(l=o.syncOrAsync(D,t))&&l.then||(l=Promise.resolve(t))}else l=e.newPlot(t,r,n,i);return l.then((function(){return t.emit("plotly_react",{data:r,layout:n}),t}))}`,
      patched: String.raw`(l=o.syncOrAsync(cellucidSliced(D),t))&&l.then||(l=Promise.resolve(t))}else l=e.newPlot(t,r,n,i);return l.then((function(){return t.emit&&t.emit("plotly_react",{data:r,layout:n}),t}))}`,
    }),
  ]),
  requires: Object.freeze([SYNC_OR_ASYNC]),
});
