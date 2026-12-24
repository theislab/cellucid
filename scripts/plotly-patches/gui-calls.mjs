// What a person does on a plot goes through the page's order of calls on it.
//
// Plotly draws a plot across tasks (`draw-slices.mjs`) and keeps no order
// between calls on one plot: one that starts while another is under way
// replaces the data and layout under it. The page puts its own calls in an
// order (`assets/js/app/analysis/plots/plot-calls.js`, `onPlot`); a person's
// drag, wheel, double click, legend click and mode bar press make Plotly call
// itself, past that order. Every such call is one of three functions of the
// plot API (`_guiRelayout`, `_guiRestyle`, `_guiUpdate`) or the mode bar's
// download, so both places are put in the order here:
//
// - The config option `cellucidOnPlot(gd, call)` is the page's order
//   (`getPlotlyConfig`, `plotly-loader.js`). A plot without it (the light
//   figure of `settleMargins`, the copy `toImage` draws: no person reaches
//   them) calls as upstream does.
// - A GUI call runs through it: at once, in the same task, when no call on
//   the plot is under way, as upstream's. One whose plot was purged while it
//   waited does nothing.
// - A press of a mode bar button is one call, its whole handler: "Zoom in"
//   reads the axes' ranges to set the next, so a press that waits must read
//   them as the press before it left them. The GUI calls the handler makes
//   run inside it (`gd._cellucidPress`, set only while the handler runs) and
//   the press ends once they have, or once its download has been drawn.
//
// The window's resize is not here: plots are drawn with `responsive: false`
// and the render slot lays them out again at their host's size
// (`assets/js/app/analysis/shared/plotly-render-slot.js`), in the same order.
//
// `tests/plot-calls-contract.test.mjs` runs the two functions below;
// `tests/browser/analysis-plot-surface-parity.spec.mjs` makes the gestures
// during a draw in each engine.

/** A GUI call of the plot API: `t` (relayout, restyle or update) marked as a person's edit, in the page's order. */
export const GUI_CALL = String.raw`function $(t){return function(e){var r=arguments;function n(){if(!e._fullLayout)return e;e._fullLayout._guiEditing=!0;var n=t.apply(null,r);return e._fullLayout._guiEditing=!1,n}if(e._cellucidPress){var i=n();return e._cellucidPress.push(i),i}var a=e._context&&e._context.cellucidOnPlot;return a?a(e,n):n()}}`;

/** A press of a mode bar button of the plot `t`: its handler `e`, as one call in the page's order. */
export const PRESS = String.raw`function cellucidPress(t,e){function r(){if(t._fullLayout){var r=t._cellucidPress=[];try{r.push(e())}finally{delete t._cellucidPress}return Promise.all(r)}}var n=t._context.cellucidOnPlot;return n?n(t,r):r()}`;

/** @type {import('../build-plotly.mjs').PlotlyPatch} */
export default Object.freeze({
  summary: 'What a person does on a plot (a drag, a wheel, a double click, a legend click, a mode bar press) calls Plotly through the page\'s order of calls on that plot, the config option `cellucidOnPlot`.',
  edits: Object.freeze([
    // The config option: none unless the page gives one.
    Object.freeze({
      upstream: String.raw`fillFrame:{valType:"boolean",dflt:!1}`,
      patched: String.raw`cellucidOnPlot:{valType:"any",dflt:null},fillFrame:{valType:"boolean",dflt:!1}`,
    }),
    // The plot API's GUI calls.
    Object.freeze({
      upstream: String.raw`function $(t){return function(e){e._fullLayout._guiEditing=!0;var r=t.apply(null,arguments);return e._fullLayout._guiEditing=!1,r}}`,
      patched: GUI_CALL,
    }),
    // The mode bar's buttons; the event's target is read now, as it is gone once the event has ended.
    Object.freeze({
      upstream: String.raw`r.addEventListener("click",(function(r){t.click(e.graphInfo,r),e.updateActiveButton(r.currentTarget)}))`,
      patched: String.raw`r.addEventListener("click",(function(r){var n={currentTarget:r.currentTarget};cellucidPress(e.graphInfo,(function(){var r=t.click(e.graphInfo,n);return e.updateActiveButton(n.currentTarget),r}))}))`,
    }),
    Object.freeze({
      upstream: String.raw`var c=u.prototype;c.update=function(t,e){this.graphInfo=t;`,
      patched: String.raw`${PRESS}var c=u.prototype;c.update=function(t,e){this.graphInfo=t;`,
    }),
    // The mode bar's download answers its end, which the press waits for.
    Object.freeze({
      upstream: String.raw`r={format:e.format||"png"};l.notifier(`,
      patched: String.raw`r={format:e.format||"png"};return l.notifier(`,
    }),
  ]),
});
