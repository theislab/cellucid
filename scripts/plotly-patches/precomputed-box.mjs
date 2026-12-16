// The box calc of a box or violin handed its calcdata entry (`_precomputedBox`).
//
// When an input box or violin trace carries `_precomputedBox` ({sorted, box})
// for values handed to it in Plotly's own order at one position
// (`x0`/`y0`, `quartilemethod: 'linear'`, no precomputed statistics), the box
// calc returns that calcdata entry instead of building a point record per
// value: the statistics Plotly would compute
// (`assets/js/app/analysis/plots/plotly-box-statistics.js`, `plotlyBoxCalc`),
// the records of the points it draws (a trace drawing its outliers: one
// `{v, i}` per position of `box.outliers`, made by each calc, since Plotly
// writes each drawing's state onto its records and the input carries none of
// them, so `Plotly.toImage`'s deep copy of the data copies no record), and
// the values as an array (`_vals`),
// which the violin calc, its KDE hover and its count scaling read in place of
// `pts.map(extractVal)`, and the sample standard deviation a violin's
// bandwidth is taken from (`_sampleSd`). Its autorange is the raw calc's,
// from the values its extremes reduce to (the entry's `extremes`: the
// smallest, the smallest positive for a log axis, the largest) and, for a
// notched box, the notch. A point record per value is the main-thread time
// and memory the analysis decision record measures (developer doc 37).
//
// The entry also keeps a box or violin of every value drawn by the point
// layer as one ascending array (`_cellucidVals`, see `point-layer.mjs`), since
// this calc is where the entry is built.
//
// `tests/plotly-box-precomputed-contract.test.mjs` runs the calc below;
// `tests/browser/analysis-box-statistics-identity.spec.mjs` and
// `analysis-violin-precomputed-identity.spec.mjs` compare it with Plotly's own
// calc in each engine.

/** The raw box calc's hover labels, which the precomputed entry carries as they are. */
export const RAW_CALC_LABELS = String.raw`labels:{med:l(t,"median:"),min:l(t,"min:"),q1:l(t,"q1:"),q3:l(t,"q3:"),max:l(t,"max:"),mean:"sd"===e.boxmean||"sd"===e.sizemode?l(t,"mean ± σ:").replace("σ",1===e.sdmultiple?"σ":e.sdmultiple+"σ"):l(t,"mean:"),lf:l(t,"lower fence:"),uf:l(t,"upper fence:")}`;

/**
 * The precomputed calc, in the box calc module, where `o` is Plotly's Lib,
 * `i` its Axes and `l` its localizer. Its arguments are the raw calc's: the
 * graph, the trace, the value axis, the value letter, the position axis, the
 * position letter, the count of boxes per position and its key.
 */
export const PRECOMPUTED_BOX = String.raw`function cellucidPrecomputedBox(t,e,m,x,b,_,T,S){var P=e._input._precomputedBox,g=P.box,s0=e[_+"0"],c0="multicategory"===b.type?b.r2c_just_indices(s0):b.d2c(s0,0,e[_+"calendar"]),F=o.distinctVals([c0],b),N=F.minDiff/2,E={},j="all"===(e.boxpoints||e.points)?o.identity:function(t){return t.v<E.lf||t.v>E.uf};E.pos=E[_]=F.vals[0],E.pts="outliers"===(e.boxpoints||e.points)?Array.from(g.outliers,function(k){return{v:P.sorted[k],i:k}}):[],E[x]=P.sorted,E._vals=P.sorted,E._cellucidVals=e._input._cellucidPointLayer&&"all"===(e.boxpoints||e.points)&&0===E.pts.length?P.sorted:void 0,E._sampleSd=g.sampleSd,E.min=g.min,E.max=g.max,E.mean=g.mean,E.sd=g.sd*e.sdmultiple,E.med=g.med,E.q1=g.q1,E.q3=g.q3,E.lf=g.lf,E.uf=g.uf,E.lo=g.lo,E.uo=g.uo,E.ln=g.ln,E.un=g.un,E.pts2=E.pts.filter(j);var M=[E];if(e._extremes[m._id]=i.findExtremes(m,e.notched?g.extremes.concat([g.ln,g.un]):g.extremes,{padded:!0}),o.isArrayOrTypedArray(e.selectedpoints)){for(var n=E.pts,a={},r=0;r<n.length;r++)a[n[r].i]=r;o.tagSelected(n,e,a)}return M[0].t={num:T[S],dPos:N,posLetter:_,valLetter:x,${RAW_CALC_LABELS}},T[S]++,M}`;

/**
 * The raw calc takes the precomputed entry only where its own calc would
 * build that entry: one position given by `x0`/`y0`, no period alignment,
 * linear quartiles, no precomputed statistics, and every value handed over.
 */
const GUARD = String.raw`if(e._input&&e._input._precomputedBox&&!e._hasPreCompStats&&!w&&"linear"===e.quartilemethod&&_+"0"in e&&!(_ in e)&&!("d"+_ in e)&&e._input._precomputedBox.sorted.length===e._length)return cellucidPrecomputedBox(t,e,m,x,b,_,T,S);`;

/** @type {import('../build-plotly.mjs').PlotlyPatch} */
export default Object.freeze({
  summary: 'A box or violin handed its calcdata entry (`_precomputedBox`) at one position takes it in place of the box calc\'s point record per value, the records of the outliers it draws made from the entry\'s positions; the violin calc, its KDE hover and its count scaling read the entry\'s values (`_vals`) and sample deviation (`_sampleSd`).',
  edits: Object.freeze([
    // The raw calc, once it knows its axes and letters.
    Object.freeze({
      upstream: String.raw`w=!!e.xperiodalignment);var E,L,C,P,O,I,D=function(t,e,r,i){`,
      patched: String.raw`w=!!e.xperiodalignment);${GUARD}var E,L,C,P,O,I,D=function(t,e,r,i){`,
    }),
    // The precomputed calc, beside the raw calc in its module.
    Object.freeze({
      upstream: String.raw`var u={text:"tx",hovertext:"htx"};function c(t,e,r){`,
      patched: String.raw`var u={text:"tx",hovertext:"htx"};${PRECOMPUTED_BOX}function c(t,e,r){`,
    }),
    // The violin's bandwidth: the entry's sample deviation.
    Object.freeze({
      upstream: String.raw`var a=r.length,o=n.stdev(r,a-1,e.mean);`,
      patched: String.raw`var a=r.length,o=void 0!==e._sampleSd?e._sampleSd:n.stdev(r,a-1,e.mean);`,
    }),
    // The violin calc's values.
    Object.freeze({
      upstream: String.raw`y=g.pts.map(o.extractVal)`,
      patched: String.raw`y=g._vals||g.pts.map(o.extractVal)`,
    }),
    // The violin's KDE hover.
    Object.freeze({
      upstream: String.raw`var i=t.pts.map(e.extractVal);`,
      patched: String.raw`var i=t._vals||t.pts.map(e.extractVal);`,
    }),
    // The violin's count scaling.
    Object.freeze({
      upstream: String.raw`M.maxCount/t.pts.length`,
      patched: String.raw`M.maxCount/(t._vals||t.pts).length`,
    }),
  ]),
  requires: Object.freeze([RAW_CALC_LABELS]),
});
