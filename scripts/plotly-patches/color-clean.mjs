// `Color.clean` does not walk into typed arrays nested in a trace (a box's
// values, one array per box): it listed every index to change nothing, since
// a typed array holds numbers only. `a` is Plotly's `isTypedArray`, which
// upstream's next branch already uses for the same reason.

/** @type {import('../build-plotly.mjs').PlotlyPatch} */
export default Object.freeze({
  summary: '`Color.clean` does not walk into typed arrays nested in a trace (a box\'s values).',
  edits: Object.freeze([
    Object.freeze({
      upstream: String.raw`if(!Array.isArray(l)&&l&&"object"==typeof l)for(r=0;r<i.length;r++)o.clean(i[r])`,
      patched: String.raw`if(!Array.isArray(l)&&l&&"object"==typeof l&&!a(l))for(r=0;r<i.length;r++)o.clean(i[r])`,
    }),
  ]),
});
