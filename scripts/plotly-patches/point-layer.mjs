// The point layer (`_cellucidPointLayer`,
// `assets/js/app/analysis/plots/point-layer.js`): box, violin and scatter
// points drawn as one image instead of one SVG path each.
//
// - Box and violin. When a trace carries `_cellucidPointLayer`, plotPoints
//   hands the layer everything its point loop reads instead of drawing one SVG
//   path per point; the layer lays the points out as that loop does
//   (`point-layout.js`: the trace's seeded pseudo-random sequence, the same
//   density-scaled jitter) and draws them as one image per box. Hover on
//   points finds the nearest point from the positions the layer returns
//   (`_cellucidPos`), with the same distance and ties, among the points within
//   reach on the value axis: one run of the sorted values
//   (`cellucidNearestPoint`). The box and violin style steps tell the layer
//   about style changes, and a precomputed box or violin of every value keeps
//   its ascending values as one array (`_cellucidVals`, set in
//   `precomputed-box.mjs`) instead of a record per value. An SVG path per
//   point is a DOM node and main-thread time per point, each hover move too
//   (developer doc 37 has the measurements).
// - Scatter. A scatter trace carrying it (a scatter plot's cells, the
//   volcano's genes) hands the layer its trace, axes and point style
//   functions instead of drawing its markers, and its style step reports
//   style-only changes; the trace carries its markers' values itself
//   (`_cellucidPoints`), Plotly's points being only the ends of each axis.
//   Such a trace (`trace._cellucidNearest`, set by the layer) is hovered by
//   asking the layer for the nearest marker (`cellucidClosest`), which it
//   finds as the scatter hover's own loop would; the marker it answers is the
//   hovered point.
//
// `tests/plotly-point-layer-contract.test.mjs` runs the functions below;
// `tests/browser/analysis-point-layer-identity.spec.mjs` compares the
// positions and the hover with Plotly's SVG points in each engine.

/**
 * Hover over a box's or violin's points drawn by the layer: the nearest point
 * by upstream's hover distance, the last of equals winning as in upstream's
 * loop, among the points whose value is within reach (`D` plus the marker's
 * radius) on the value axis, found by bisection over the ascending values.
 * Arguments: the calcdata entry, the trace, the x and y axes, the cursor's
 * pixels and the distance to beat. Answers `{distance, point}` or null.
 */
export const NEAREST_POINT = String.raw`function cellucidNearestPoint(o,h,c,f,p,d,D){var P=o._cellucidPos,V=o._cellucidVals,H="h"===h.orientation,M=(h.marker.size||6)/2,R=Math.max(3,M),k=-1,m,X,Y,A,B,S,G=H?c:f,w=H?p:d,N=V.length,I=0,J=N,K=D+R,L,U,Z,g=function(i){return G.c2p(V[i])};if("log"===G.type){for(L=0,U=N;L<U;)V[Z=L+U>>1]>0?U=Z:L=Z+1;I=L}if(I<N){var q=g(N-1)>=g(I);for(L=I,U=N;L<U;)(q?g(Z=L+U>>1)>=w-K:g(Z=L+U>>1)<=w+K)?U=Z:L=Z+1;I=L;for(U=N;L<U;)(q?g(Z=L+U>>1)>w+K:g(Z=L+U>>1)<w-K)?U=Z:L=Z+1;J=L}for(m=I;m<J;m++)X=H?V[m]:P[m],Y=H?P[m]:V[m],A=Math.max(Math.abs(c.c2p(X)-p)-R,1-3/R),B=Math.max(Math.abs(f.c2p(Y)-d)-R,1-3/R),S=Math.sqrt(A*A+B*B),S<=D&&(D=S,k=m);if(k<0)return null;var z={v:V[k],i:k,mrc:M};return H?(z.x=V[k],z.y=P[k]):(z.x=P[k],z.y=V[k]),{distance:D,point:z}}`;

/**
 * The hand-off of one box's points to the layer: the element, the calcdata
 * entry, the trace, the box geometry, the x and y axes, the points mode and
 * how many points the trace's earlier boxes drew. Answers this box's count.
 */
export const POINT_LAYER = String.raw`function cellucidPointLayer(t,e,r,n,o,s,c,D){var a=e._cellucidVals,A=a?null:e.pts2,L=a?a.length:A.length,V=a,b;if(!a)for(V=new Float64Array(L),b=0;b<L;b++)V[b]=A[b].v;r._input._cellucidPointLayer.draw(t,{cd:e,trace:r,xa:o,ya:s,records:A,vals:V,layout:{min:e.min,max:e.max,q1:e.q1,q3:e.q3,lf:e.lf,uf:e.uf,lo:e.lo,uo:e.uo,pos:e.pos,jitter:r.jitter,pointpos:r.pointpos,bPos:n.bPos,bdPos:n.bdPos,mode:c,drawsBefore:D}});return L}`;

/**
 * The scatter hover of markers the layer drew from their values: the trace,
 * the cursor's pixels, the hover mode and the hover data, whose index,
 * distance and point it sets (index `false` when no marker is in reach).
 */
export const CLOSEST = String.raw`function cellucidClosest(f,d,v,u,t){var q=f._cellucidNearest(d,v,t.distance,u);q?(t.index=q.point.i,t.distance=q.distance,t._cellucidPoint=q.point):t.index=!1}`;

/**
 * The upstream point loop `point-layout.js` mirrors: the density-scaled
 * jitter's span and each point's position.
 */
export const UPSTREAM_JITTER_SPAN = String.raw`var m=Math.sqrt(f*(g-d)/(y-v+s))||0;m=i.constrain(Math.abs(m),0,1),h.push(m),p=Math.max(m,p)}n=2*r.jitter/(p||1)}`;
export const UPSTREAM_POINT_POSITION = String.raw`_=r.jitter?n*h[e]*(i.pseudoRandom()-.5):0,w=t.pos+u+l*(r.pointpos+_)`;

/** Upstream's seeded pseudo-random sequence (Lib, as `f`), which `point-layout.js` draws too. */
export const UPSTREAM_PSEUDO_RANDOM = String.raw`var V=2e9;f.seedPseudoRandom=function(){V=2e9},f.pseudoRandom=function(){var t=V;return V=(69069*V+1)%4294967296,Math.abs(V-t)<429496729?f.pseudoRandom():V/4294967296}`;

/** @type {import('../build-plotly.mjs').PlotlyPatch} */
export default Object.freeze({
  summary: 'Box, violin and scatter traces carrying `_cellucidPointLayer` hand their points to the layer, which draws them as one image, and hover asks it for the nearest point; style steps tell it about style changes.',
  edits: Object.freeze([
    // Box and violin hover: the nearest of the layer's points.
    Object.freeze({
      upstream: String.raw`return q}function u(t,e,r){`,
      patched: String.raw`return q}${NEAREST_POINT}function u(t,e,r){`,
    }),
    Object.freeze({
      upstream: String.raw`g=!1,y=0;y<u.length;y++){o=u[y];for(var m=0;m<(o.pts||[]).length;m++)`,
      patched: String.raw`g=!1,y=0;y<u.length;y++){if((o=u[y])._cellucidPos){var Q=cellucidNearestPoint(o,h,c,f,p,d,t.distance);Q&&(t.distance=Q.distance,o._cellucidHover=Q.point,g=[y,-1]);continue}for(var m=0;m<(o.pts||[]).length;m++)`,
    }),
    Object.freeze({
      upstream: String.raw`l=(o=u[g[0]]).pts[g[1]];`,
      patched: String.raw`l=-1===g[1]?(o=u[g[0]])._cellucidHover:(o=u[g[0]]).pts[g[1]];`,
    }),
    // Box and violin plotPoints: the hand-off, after the trace's seed is reset
    // and its point groups are joined, before any SVG point is drawn.
    Object.freeze({
      upstream: String.raw`function s(t,e,r,n){var o=e.x,s=e.y,l=n.bdPos,u=n.bPos,c=r.boxpoints||r.points;`,
      patched: String.raw`${POINT_LAYER}function s(t,e,r,n){var o=e.x,s=e.y,l=n.bdPos,u=n.bPos,c=r.boxpoints||r.points;`,
    }),
    Object.freeze({
      upstream: String.raw`i.seedPseudoRandom();var f=t.selectAll("g.points").data(c?function(t){return t.forEach((function(t){t.t=n,t.trace=r})),t}:[]);f.enter().append("g").attr("class","points"),f.exit().remove();`,
      patched: String.raw`i.seedPseudoRandom();var f=t.selectAll("g.points").data(c?function(t){return t.forEach((function(t){t.t=n,t.trace=r})),t}:[]);f.enter().append("g").attr("class","points"),f.exit().remove();if(r._input&&r._input._cellucidPointLayer){var D=0;return void f.each((function(t){D+=cellucidPointLayer(this,t,r,n,o,s,c,D)}))}`,
    }),
    // Box and violin style steps.
    Object.freeze({
      upstream: String.raw`var c=r.selectAll("path.point");a.pointStyle(c,o,t)}`,
      patched: String.raw`var c=r.selectAll("path.point");a.pointStyle(c,o,t),o._input&&o._input._cellucidPointLayer&&o._input._cellucidPointLayer.restyle(this,o)}`,
    }),
    Object.freeze({
      upstream: String.raw`a(o,r,t)}))}},16336:`,
      patched: String.raw`a(o,r,t),r._input&&r._input._cellucidPointLayer&&r._input._cellucidPointLayer.restyle(this,r)}))}},16336:`,
    }),
    // Scatter hover.
    Object.freeze({
      upstream: String.raw`l=n.fillText;t.exports=function(t,e,r,u){`,
      patched: String.raw`l=n.fillText;${CLOSEST}t.exports=function(t,e,r,u){`,
    }),
    Object.freeze({
      upstream: String.raw`if(i.getClosest(c,w,t),!1!==t.index){var T=c[t.index],`,
      patched: String.raw`if(f._cellucidNearest?cellucidClosest(f,d,v,u,t):i.getClosest(c,w,t),!1!==t.index){var T=f._cellucidNearest?t._cellucidPoint:c[t.index],`,
    }),
    // Scatter plotPoints: the layer draws the markers, and Plotly none.
    Object.freeze({
      upstream: String.raw`f&&(d=g),h&&(v=g)}var T,k=(o=e.selectAll("path.point").data(d,p))`,
      patched: String.raw`f&&(d=g),h&&(v=g)}f&&c._input&&c._input._cellucidPointLayer&&(c._input._cellucidPointLayer.drawScatter(e.node(),{points:d(a),trace:c,xa:b,ya:_,fns:l.makePointStyleFns(c)}),d=rt);var T,k=(o=e.selectAll("path.point").data(d,p))`,
    }),
    // Scatter style step.
    Object.freeze({
      upstream: String.raw`e.selectAll("g.points").each((function(e){o(n.select(this),e.trace||e[0].trace,t)}))`,
      patched: String.raw`e.selectAll("g.points").each((function(e){var r=e.trace||e[0].trace;o(n.select(this),r,t),r._input&&r._input._cellucidPointLayer&&r._input._cellucidPointLayer.restyleScatter(this,r,i.makePointStyleFns(r))}))`,
    }),
  ]),
  requires: Object.freeze([UPSTREAM_JITTER_SPAN, UPSTREAM_POINT_POSITION, UPSTREAM_PSEUDO_RANDOM]),
});
