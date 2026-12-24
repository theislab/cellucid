// The title above a pie stands clear of it.
//
// Plotly puts the foot of the title's text on the pie's edge, so its
// descenders touch the slices. The room a title takes is its text's box,
// measured before the pies are given their size (`titleBox`); above a pie it
// is now 5 px higher, which the pie leaves it and the text stands off by. A
// title below a pie, or in its hole, is as upstream's.
//
// `tests/browser/analysis-plot-label-collisions.spec.mjs` measures the room in
// each engine, on the page and in files.

/** @type {import('../build-plotly.mjs').PlotlyPatch} */
export default Object.freeze({
  summary: 'The title above a pie stands 5 px clear of it.',
  edits: Object.freeze([
    Object.freeze({
      upstream: 'r.titleBox={width:u.width,height:u.height}',
      patched: 'r.titleBox={width:u.width,height:u.height+(-1!==n.title.position.indexOf("top")?5:0)}',
    }),
  ]),
  requires: Object.freeze([
    // The title's offset and the pie's size both read the box.
    's.ty-=t.titleBox.height',
    'return Math.min(t.titleBox.height,n/2)',
  ]),
});
