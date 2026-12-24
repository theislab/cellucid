// The label at the pointer stays in the part of the plot that is in view.
//
// Plotly puts a label right of its point where it fits, else left, else over
// it, and moves labels up or down so none leaves the plot: "fits" is by the
// plot's own box. A plot drawn larger than the box it scrolls in (a dot plot
// naming every gene) shows a part of itself, and a label past that part was
// cut off. The config option `cellucidInView(gd)` answers with the part in
// view, as a client rectangle (`rectInView`, `app/utils/dom-utils.js`), and the
// label's four bounds are that part's. A plot without the option has
// upstream's bounds. The labels of a unified hover (`x unified`), which no
// plot of the app uses, keep them too.
//
// `tests/plotly-labels-in-view-contract.test.mjs` runs the function below;
// `tests/browser/analysis-dotplot.spec.mjs` points at a dot in each engine.

/** The part of the plot `t` in view, by the box `e` of its paper: `{left, top, right, bottom}` from the paper's corner. */
export const IN_VIEW = String.raw`function cellucidInView(t,e){var r=t._context&&t._context.cellucidInView,n=r?r(t):null;return n?{left:Math.max(0,n.left-e.left),top:Math.max(0,n.top-e.top),right:Math.min(e.width,n.right-e.left),bottom:Math.min(e.height,n.bottom-e.top)}:{left:0,top:0,right:e.width,bottom:e.height}}`;

/** @type {import('../build-plotly.mjs').PlotlyPatch} */
export default Object.freeze({
  summary: 'A label at the pointer stays in the part of the plot that is in view, which the config option `cellucidInView` answers with.',
  edits: Object.freeze([
    // The config option: none unless the page gives one.
    Object.freeze({
      upstream: String.raw`frameMargins:{valType:"number",dflt:0,min:0,max:.5}`,
      patched: String.raw`cellucidInView:{valType:"any",dflt:null},frameMargins:{valType:"number",dflt:0,min:0,max:.5}`,
    }),
    // Read once for the labels drawn together, and kept for the pass that moves them apart.
    Object.freeze({
      upstream: String.raw`function O(t,e){var r=e.gd,i=r._fullLayout,a=e.hovermode,`,
      patched: String.raw`${IN_VIEW}function O(t,e){var r=e.gd,i=r._fullLayout,a=e.hovermode,`,
    }),
    Object.freeze({
      upstream: String.raw`var R=H(r,v),F=R.top,B=R.width,N=R.height,`,
      patched: String.raw`var R=H(r,v),F=R.top,B=R.width,N=R.height,cellucidV=i._cellucidInView=cellucidInView(r,R),`,
    }),
    // Beside its point: right, left, or over it.
    Object.freeze({
      upstream: String.raw`G=P+z/2+Y<=B,Z=P-z/2-Y>=0,`,
      patched: String.raw`G=P+z/2+Y<=cellucidV.right,Z=P-z/2-Y>=cellucidV.left,`,
    }),
    Object.freeze({
      upstream: String.raw`X=P+W-B,J=P-W;`,
      patched: String.raw`X=P+W-cellucidV.right,J=P-W-cellucidV.left;`,
    }),
    // The same for labels turned on their side.
    Object.freeze({
      upstream: String.raw`G=O+R/2+Y<=N,Z=O-R/2-Y>=0`,
      patched: String.raw`G=O+R/2+Y<=cellucidV.bottom,Z=O-R/2-Y>=cellucidV.top`,
    }),
    // Along the other way: the bounds labels are moved apart within.
    Object.freeze({
      upstream: String.raw`var s=0,l=a?r.width:r.height;if("x"===r.hovermode||"y"===r.hovermode)`,
      patched: String.raw`var cellucidV=r._cellucidInView,s=a?cellucidV.left:cellucidV.top,l=a?cellucidV.right:cellucidV.bottom;if("x"===r.hovermode||"y"===r.hovermode)`,
    }),
  ]),
});
