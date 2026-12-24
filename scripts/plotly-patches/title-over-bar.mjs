// The title over a horizontal color bar stands clear of the bar, whatever
// font it is drawn in.
//
// Plotly measures the title over a vertical bar and begins the bar under it.
// Over a horizontal one it sets the baseline of the title's last line by the
// font's size alone (10 px less 1.3 sizes from the bar's top: 3 px over it at
// 10 px), and measures the drawn title only to move bar and title down by its
// height. Where an engine makes the font's lines reach lower than that, the
// title stood on the bar. The measured title now also says how far it reaches
// over the bar's top: the title keeps its place and the bar begins that much
// lower, and nothing moves where it reaches none of it.
//
// `tests/plotly-title-over-bar-contract.test.mjs` runs the edited text, and
// `tests/browser/analysis-plot-label-collisions.spec.mjs` draws the bars in a
// font of deeper lines.

/** Upstream's use of the measured title (`n` its box, `m` how far it reaches under the bar's top, `s` the bar's room across it, `g` the title's in it). */
export const UPSTREAM_TITLE_ROOM = 'o||"top"!==V||(s+=n.height,g=n.height)';

/** The same, `m` counted in where it is any: the title raised over the bar by it (`vt` the title's group), and both moved down by it. */
export const TITLE_ROOM = 'o||"top"!==V||(g=n.height,m>0&&(g+=m,vt.attr("transform",c(-Math.round(B.l),-Math.round(B.t)-m)),m=0),s+=g)';

/** @type {import('../build-plotly.mjs').PlotlyPatch} */
export default Object.freeze({
  summary: 'The title over a horizontal color bar stands clear of the bar, whatever font it is drawn in.',
  edits: Object.freeze([
    Object.freeze({ upstream: UPSTREAM_TITLE_ROOM, patched: TITLE_ROOM }),
  ]),
});
