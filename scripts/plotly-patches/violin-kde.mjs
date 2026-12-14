// The violin's kernel density estimate (`makeKDE`, plotly.js
// src/traces/violin/helpers.js), two changes in one function:
//
// - The kernel sum. Upstream evaluates the Gaussian kernel once per value for
//   every density point: hundreds of millions of `Math.exp` calls for a
//   one-million-cell violin. When runs of equal values make up at least half
//   the sample (expression, with its zeros and quantized levels), the kernel
//   is evaluated once per run, and values 39 or more bandwidths away, whose
//   kernel `exp(-0.5 x^2) / sqrt(2 pi)` is exactly 0, are skipped; other
//   samples keep the upstream loop. Terms are still added one by one in the
//   original order, so every density is bit-identical to upstream's. The run
//   path needs ascending values (what the violin calc and its hover hand it);
//   any other order falls back to the plain ordered sum.
// - The precomputed grid. When the input trace carries `_precomputedKDE`
//   ({bandwidth, count, t, v}) whose bandwidth and sample size are the ones
//   Plotly computed, the density at the grid points `t`, asked for in order,
//   is read from `v` instead of summed; any other point is summed as above.
//   The analysis workers sum `v` with the same arithmetic
//   (`assets/js/app/analysis/plots/plotly-violin-density.js`).
//
// `tests/plotly-violin-kde-contract.test.mjs` runs both functions below and
// holds the patched one bit-identical to upstream's.

/** Upstream's Gaussian kernel, under the name the violin helpers module gives it. */
export const KERNEL = String.raw`i=function(t){return 1/Math.sqrt(2*Math.PI)*Math.exp(-.5*t*t)}`;

/** Upstream's `makeKDE`, which closes over `KERNEL`. */
export const UPSTREAM_MAKE_KDE = String.raw`e.makeKDE=function(t,e,r){var n=r.length,a=i,o=t.bandwidth,s=1/(n*o);return function(t){for(var e=0,i=0;i<n;i++)e+=a((t-r[i])/o);return s*e}}`;

/** The patched `makeKDE`: the precomputed grid first, then the kernel sum `K` by runs or by upstream's loop. */
export const PATCHED_MAKE_KDE = String.raw`e.makeKDE=function(t,e,r){var D=e&&e._input&&e._input._precomputedKDE;if(D&&D.bandwidth===t.bandwidth&&D.count===r.length){var q=0,Q=null;return function(x){return q<D.t.length&&x===D.t[q]?D.v[q++]:(Q||(Q=K(t,r)))(x)}}return K(t,r);function K(t,r){var n=r.length,a=i,o=t.bandwidth,s=1/(n*o),P=0,S=o>0&&o<1/0,U,C,j,k,v;for(j=0;j<n;j=k){for(v=r[j],k=j+1;k<n&&r[k]===v;)k++;P++}if(2*P>n)return function(t){for(var e=0,i=0;i<n;i++)e+=a((t-r[i])/o);return s*e};for(U=new Float64Array(P),C=new Float64Array(P),P=0,j=0;j<n;j=k){for(v=r[j],k=j+1;k<n&&r[k]===v;)k++;P>0&&!(v>U[P-1])&&(S=!1),U[P]=v,C[P++]=k-j}return function(t){var e=0,l=0,h=P,m,x,y;if(S){for(m=P;l<m;)(t-U[x=l+m>>1])/o<39?m=x:l=x+1;for(x=l,m=P;x<m;)(t-U[y=x+m>>1])/o>-39?x=y+1:m=y;h=x}for(;l<h;l++)if(0!==(x=a((t-U[l])/o)))for(y=C[l];y>0;y--)e+=x;return s*e}}}`;

/** @type {import('../build-plotly.mjs').PlotlyPatch} */
export default Object.freeze({
  summary: 'The violin\'s kernel density sums the kernel once per run of equal values (bit-identical to upstream), and reads the density at its grid points from a table the trace carries (`_precomputedKDE`) when that table is for Plotly\'s own bandwidth and sample size.',
  // The edit spans the kernel too: the patched sum relies on it being upstream's Gaussian.
  edits: Object.freeze([
    Object.freeze({ upstream: `${KERNEL};${UPSTREAM_MAKE_KDE}`, patched: `${KERNEL};${PATCHED_MAKE_KDE}` }),
  ]),
});
