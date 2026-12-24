// A press on a plot's mark is of what lies under the pointer as it is pressed.
//
// Plotly's click (`Fx.click`) first looks under the pointer through the
// `hover` a moving pointer uses, which looks at most once every
// `HOVERMINTIME` (50 ms): asked sooner, the look waits, and the click goes on
// with the marks of the look before it. A pointer that came from another mark
// and pressed at once had pressed that other one, and one that came over an
// empty part had pressed nothing. The wait is cleared before the click looks,
// so its look is made at once; a moving pointer looks as often as upstream's.
//
// `tests/browser/analysis-communication.spec.mjs` presses a square as the
// pointer comes onto it from another, in each engine.

/** @type {import('../build-plotly.mjs').PlotlyPatch} */
export default Object.freeze({
  summary: 'A press on a mark looks under the pointer at once, where upstream waits as for a moving pointer and names the mark seen before.',
  edits: Object.freeze([
    // The throttle (`Lib.throttle`) and the name `hover` waits under.
    Object.freeze({
      upstream: String.raw`var n=r(73972),i=r(88335).hover;t.exports=function(t,e,r){`,
      patched: String.raw`var n=r(73972),i=r(88335).hover,cellucidWait=r(79990),cellucidHoverId=r(26675).HOVERID;t.exports=function(t,e,r){`,
    }),
    Object.freeze({
      upstream: String.raw`function o(){t.emit("plotly_click",{points:t._hoverdata,event:e})}void 0!==r&&i(t,e,r,!0)`,
      patched: String.raw`function o(){t.emit("plotly_click",{points:t._hoverdata,event:e})}void 0!==r&&(cellucidWait.clear(t._fullLayout._uid+cellucidHoverId),i(t,e,r,!0))`,
    }),
  ]),
});
