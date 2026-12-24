// A plot whose automatic margins go to and fro settles in the larger of them.
//
// Plotly draws a plot, sums what its labels, legend and color bar ask of each
// margin (`doAutoMargin`), and draws it again in those margins until they ask
// for the same. They may never do: in one right margin the last label of an
// axis asks for more, and in that more the labels are laid out otherwise and
// ask for less. Upstream then draws in the one and the other by turns until
// its limit (three draws for each thing that asks, "Too many auto-margin
// redraws"), and leaves the plot in whichever was last.
//
// What the labels ask depends on the margins they are drawn in alone, so
// margins that come back would come back again. Where a chain of redraws
// returns to margins it drew in before, each margin is now the largest the
// chain has asked for: what is asked for in it fits, and the chain ends. A
// plot whose margins settle never returns, so its margins, its draws and its
// picture are upstream's. Where the largest leave no room for the plot,
// upstream's limit ends the chain, as before.
//
// The chain's margins are kept on the full layout beside upstream's count of
// its redraws, which is 0 or absent when a chain starts.
//
// `tests/plotly-margins-settle-contract.test.mjs` runs the rule over chains;
// `tests/browser/analysis-settled-margins.spec.mjs` draws bars that go to and
// fro at some widths. What the draws cost is in developer doc 37.

/** `cellucidSettle(layout, size, width, height)`: `size`, the margins just asked for, given its settled ones. */
export const SETTLE_MARGINS = String.raw`_.cellucidSettle=function(t,e,r,n){var i=["l","r","t","b"],a=i.map((function(t){return e[t]})),o=t._redrawFromAutoMarginCount&&t._cellucidMargins||[],s=function(t){return t.every((function(t,e){return t===a[e]}))};if(o.slice(0,-1).some(s)&&!s(o[o.length-1])){var l=a.map((function(t,e){return o.reduce((function(t,r){return Math.max(t,r[e])}),t)})),u=Math.round(r)-l[0]-l[1],c=Math.round(n)-l[2]-l[3];u>0&&c>0&&(i.forEach((function(t,r){e[t]=l[r]})),e.w=u,e.h=c,a=l)}t._cellucidMargins=o.concat([a])}`;

/** @type {import('../build-plotly.mjs').PlotlyPatch} */
export default Object.freeze({
  summary: 'Automatic margins that return to ones the plot was already drawn in settle in the largest asked for, in place of drawing by turns until the redraw limit.',
  edits: Object.freeze([
    Object.freeze({
      upstream: String.raw`_.didMarginChange=function(t,e){`,
      patched: String.raw`${SETTLE_MARGINS},_.didMarginChange=function(t,e){`,
    }),
    // `doAutoMargin`, once the draw's margins are summed and before they are compared with those it was drawn in.
    Object.freeze({
      upstream: String.raw`i.h=Math.round(n)-i.t-i.b,!e._replotting&&(_.didMarginChange(u,i)||`,
      patched: String.raw`i.h=Math.round(n)-i.t-i.b,!e._replotting&&(_.cellucidSettle(e,i,r,n),_.didMarginChange(u,i)||`,
    }),
  ]),
});
