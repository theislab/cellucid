// Two presses made as a double click are one, however late the page hears of
// them.
//
// Plotly counts a plot's presses, and its legend's, by the clock at the time
// its handler runs, and takes two within `doubleClickDelay` (300 ms) for a
// double click. On a page that is busy for a moment the second press waits,
// so a person's double click was two single ones: the axes stayed zoomed,
// and a legend entry was hidden and shown again. A mouse's presses carry the
// browser's own count (`detail`), made by when they were pressed, where, and
// the time the person's system gives a double click: it is what counts here,
// each second press a double click. What carries no count (a touch) is
// counted as upstream counts, by when it was made (`timeStamp`). The first
// press on a plot is its first, whatever was pressed before it elsewhere.
//
// `tests/plotly-double-click-contract.test.mjs` runs the edited text, and
// `tests/browser/analysis-picture.spec.mjs` double-clicks a plot and its
// legend on a page kept busy between the presses, in each engine.

/** Upstream's count at a press on a plot (`a` its event, `g` the plot, `m` the delay, `y` the count) and at its release (`e`). */
export const UPSTREAM_PLOT_PRESS = '(n=(new Date).getTime())-g._mouseDownTime<m?y+=1:(y=1,g._mouseDownTime=n)';
export const UPSTREAM_PLOT_RELEASE = '(new Date).getTime()-g._mouseDownTime>m&&(y=Math.max(y-1,1))';
/** The same in the legend (`n` d3, `e` the plot, `o` the delay, `s` the count). */
export const UPSTREAM_LEGEND_PRESS = '(a=(new Date).getTime())-e._legendMouseDownTime<o?s+=1:(s=1,e._legendMouseDownTime=a)';
export const UPSTREAM_LEGEND_RELEASE = '(new Date).getTime()-e._legendMouseDownTime>o&&(s=Math.max(s-1,1))';

export const PLOT_PRESS = 'a.detail>1&&g._mouseDownTime?y=2-a.detail%2:(n=a.timeStamp)-g._mouseDownTime<m?y+=1:(y=1,g._mouseDownTime=n)';
export const PLOT_RELEASE = 'e.detail>1||e.timeStamp-g._mouseDownTime>m&&(y=Math.max(y-1,1))';
export const LEGEND_PRESS = 'n.event.detail>1&&e._legendMouseDownTime?s=2-n.event.detail%2:(a=n.event.timeStamp)-e._legendMouseDownTime<o?s+=1:(s=1,e._legendMouseDownTime=a)';
export const LEGEND_RELEASE = 'n.event.detail>1||n.event.timeStamp-e._legendMouseDownTime>o&&(s=Math.max(s-1,1))';

/** @type {import('../build-plotly.mjs').PlotlyPatch} */
export default Object.freeze({
  summary: 'A double click is counted by when it was pressed, as the browser counts it, where upstream counts by when the page hears of it.',
  edits: Object.freeze([
    Object.freeze({ upstream: UPSTREAM_PLOT_PRESS, patched: PLOT_PRESS }),
    Object.freeze({ upstream: UPSTREAM_PLOT_RELEASE, patched: PLOT_RELEASE }),
    Object.freeze({ upstream: UPSTREAM_LEGEND_PRESS, patched: LEGEND_PRESS }),
    Object.freeze({ upstream: UPSTREAM_LEGEND_RELEASE, patched: LEGEND_RELEASE }),
  ]),
});
