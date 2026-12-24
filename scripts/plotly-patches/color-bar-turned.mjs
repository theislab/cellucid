// A color bar turned from under a plot to beside it, or back, keeps no tick
// label of the way it stood before.
//
// Plotly draws a bar's ticks into one group and joins them by a class that
// starts with the letter of the bar's axis: `x` for a horizontal bar, `y`
// for a vertical one. Upstream removes the title of the other letter as it
// draws and left the ticks, so a bar turned by a resize left its "0" and
// "1" where nothing is. The ticks of the other letter now leave too, where
// the group is looked up.
//
// `tests/plotly-color-bar-turned-contract.test.mjs` runs the edited text, and
// `tests/browser/analysis-dotplot.spec.mjs` turns a bar in each engine.

/** Upstream's lookup of the group of a bar's ticks (`t` the bar's element, `A` its class names). */
export const UPSTREAM_TICKS_GROUP = 'mt=t.select("."+A.cbaxis),xt=0';

/** The lookup, then the ticks of the other letter removed (`o`: whether the bar is vertical, `e` the bar's options). */
export const TICKS_GROUP = 'mt=t.select("."+A.cbaxis),cellucidLeft=mt.selectAll("."+(o?"x":"y")+e._id+"tick").remove(),xt=0';

/** @type {import('../build-plotly.mjs').PlotlyPatch} */
export default Object.freeze({
  summary: 'A color bar that is turned keeps no tick label of the way it stood before.',
  edits: Object.freeze([
    Object.freeze({ upstream: UPSTREAM_TICKS_GROUP, patched: TICKS_GROUP }),
  ]),
});
