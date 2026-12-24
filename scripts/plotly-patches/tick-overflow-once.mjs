// An axis checks its tick labels for overflow once a placement, after the
// last label is placed.
//
// `drawLabels` places an axis's tick labels one after another (its inner `x`),
// and upstream ran the axis's overflow check (`_adjustTickLabelsOverflow`)
// after each label without MathJax: n checks for n labels, each measuring
// every label (`Drawing.bBox`, a forced layout each), so the first draw of an
// axis held the page's thread for n² measures. A check reads the places of
// the labels without MathJax only and sets every one's opacity and the axis's
// visible span from them, so the last check of a placement decides all it
// sets: it now runs once, after the loop, when any label without MathJax was
// placed, and sees the places upstream's last check saw. What the cost was is
// in developer doc 37.
//
// `tests/plotly-tick-overflow-contract.test.mjs` runs both placements.

/** Upstream's placement of an axis's tick labels, in `drawLabels`. */
export const UPSTREAM_PLACE_LABELS = String.raw`function x(t,a){t.each((function(t){var o=n.select(this),s=o.select(".text-math-group"),c=d.anchorFn(t,a),f=r.transFn.call(o.node(),t)+(i(a)&&0!=+a?" rotate("+a+","+d.xFn(t)+","+(d.yFn(t)-t.fontSize/2)+")":""),p=u.lineCount(o),v=V*t.fontSize,g=d.heightFn(t,i(a)?+a:0,(p-1)*v);if(g&&(f+=l(0,g)),s.empty()){var y=o.select("text");y.attr({transform:f,"text-anchor":c}),y.style("opacity",1),e._adjustTickLabelsOverflow&&e._adjustTickLabelsOverflow()}else{var m=h.bBox(s.node()).width*{end:-.5,start:.5}[c];s.attr("transform",f+l(m,0))}}))}`;

/** The placement with the overflow check once, after the loop (`cellucidPlaced`: a label without MathJax was placed). */
export const PLACE_LABELS = String.raw`function x(t,a){var cellucidPlaced=!1;t.each((function(t){var o=n.select(this),s=o.select(".text-math-group"),c=d.anchorFn(t,a),f=r.transFn.call(o.node(),t)+(i(a)&&0!=+a?" rotate("+a+","+d.xFn(t)+","+(d.yFn(t)-t.fontSize/2)+")":""),p=u.lineCount(o),v=V*t.fontSize,g=d.heightFn(t,i(a)?+a:0,(p-1)*v);if(g&&(f+=l(0,g)),s.empty()){var y=o.select("text");y.attr({transform:f,"text-anchor":c}),y.style("opacity",1),cellucidPlaced=!0}else{var m=h.bBox(s.node()).width*{end:-.5,start:.5}[c];s.attr("transform",f+l(m,0))}})),cellucidPlaced&&e._adjustTickLabelsOverflow&&e._adjustTickLabelsOverflow()}`;

/** @type {import('../build-plotly.mjs').PlotlyPatch} */
export default Object.freeze({
  summary: 'An axis checks its tick labels for overflow once a placement, after the last label is placed, not after each.',
  edits: Object.freeze([
    Object.freeze({ upstream: UPSTREAM_PLACE_LABELS, patched: PLACE_LABELS }),
  ]),
});
