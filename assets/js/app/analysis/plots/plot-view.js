/**
 * The view a person made of a drawn plot: what they changed on the plot
 * itself, which its drawing (`plot-picture.js` `FigureDrawing`) does not hold.
 *
 * - The axis ranges they dragged or scrolled to, and the groups they switched
 *   off in its legend. Plotly keeps the paths of the edits its own controls
 *   made (`_preGUI`, `_tracePreGUI`, by which it keeps them over a redraw);
 *   their values are the plot's now.
 * - What a plot type moves with those ranges (the trees beside a zoomed
 *   heatmap), which it says each time (`movedWith`).
 * - The options a plot type draws the plot with again as it is used (the rows
 *   a scrolled heatmap was moved to), which it says each time (`drawnWith`);
 *   the range of an axis they stand for is no edit of its own (`rangeFromOptions`).
 *
 * A plot's image file is drawn from its drawing (`plot-file.js`) and shown in
 * this view of it, so it is the plot the person saw; and so is the plot drawn
 * again in another theme (`shared/plotly-render-slot.js`), or laid out again at
 * another size (`keepView`). A plot shown in a view holds it as one made on the
 * plot itself: its own view is that and what is changed on it since.
 *
 * @module analysis/plots/plot-view
 */

import { onPlot } from './plot-calls.js';
import { loadPlotly } from './plotly-loader.js';
import { sameJson } from '../../utils/same-json.js';

/**
 * What was changed: on the layout and on each trace (`at`: its place), each
 * value by its Plotly path ("xaxis.range[0]"), and the drawing's options.
 *
 * @typedef {{layout: Record<string, unknown>, traces: Array<{at: number, changed: Record<string, unknown>}>,
 *   options: Record<string, unknown>}} PlotView
 */

/** The options each plot is drawn with now, over its drawing's. @type {WeakMap<HTMLElement, Record<string, unknown>>} */
const options = new WeakMap();

/** The axes of each plot whose range its options say. @type {WeakMap<HTMLElement, string[]>} */
const optionAxes = new WeakMap();

/**
 * The paths of the view each plot was shown in, of its layout and of its traces by their place, with those moved with it
 * (`movedWith`): Plotly keeps those of its own controls alone.
 *
 * @type {WeakMap<HTMLElement, {layout: string[], traces: Map<number, string[]>}>}
 */
const shownPaths = new WeakMap();

/**
 * Say that a drawn plot is now drawn with these options over its drawing's.
 *
 * @param {HTMLElement} graph - The graph div
 * @param {Record<string, unknown>} changed
 */
export function drawnWith(graph, changed) {
  options.set(graph, { ...options.get(graph), ...changed });
}

/**
 * Say that the range of an axis of a drawn plot is what its options say (`drawnWith`): an edit of it is drawn as new
 * options.
 *
 * @param {HTMLElement} graph
 * @param {string} axis - "yaxis"
 */
export function rangeFromOptions(graph, axis) {
  optionAxes.set(graph, [...optionAxes.get(graph) ?? [], axis]);
}

/**
 * Say that these paths of a drawn plot's layout are moved with what a person changed on it.
 *
 * @param {HTMLElement} graph
 * @param {string[]} paths
 */
export function movedWith(graph, paths) {
  const { layout, traces } = shownPaths.get(graph) ?? { layout: [], traces: new Map() };
  shownPaths.set(graph, { layout: [...new Set([...layout, ...paths])], traces });
}

/** The value at a Plotly path of a layout or a trace; null where there is none. */
function valueAt(container, path) {
  let value = container;
  for (const step of path.match(/[^.[\]]+/g) ?? []) value = value?.[step];
  return value ?? null;
}

/** The path's own value in a layout or a trace, the containers on its way copied; null takes it out. */
function setAt(container, path, value) {
  const steps = path.match(/[^.[\]]+/g) ?? [];
  let at = container;
  for (const [place, step] of steps.slice(0, -1).entries()) {
    const inner = at[step] ?? (/^\d+$/.test(steps[place + 1]) ? [] : {});
    at[step] = Array.isArray(inner) ? [...inner] : { ...inner };
    at = at[step];
  }
  if (value === null) delete at[steps.at(-1)];
  else at[steps.at(-1)] = value;
}

/**
 * The view a person made of a drawn plot (module overview).
 *
 * @param {HTMLElement & {layout?: any, data?: any[], _fullLayout?: any, _fullData?: any[]}} graph - The graph div
 * @returns {PlotView}
 */
export function viewOf(graph) {
  const valuesOf = (container, shown = [], edits = {}) => (
    Object.fromEntries([...new Set([...shown, ...Object.keys(edits)])].map(path => [path, valueAt(container, path)]))
  );
  const full = graph._fullLayout;
  const shown = shownPaths.get(graph);
  const byOptions = optionAxes.get(graph) ?? [];
  return {
    layout: Object.fromEntries(Object.entries(valuesOf(graph.layout, shown?.layout, full?._preGUI))
      .filter(([path]) => !byOptions.includes(path.split('.')[0]))),
    traces: (graph._fullData ?? [])
      .map(({ index: at, uid }) => ({ at, changed: valuesOf(graph.data[at], shown?.traces.get(at), full?._tracePreGUI?.[uid]) }))
      .filter(({ changed }) => Object.keys(changed).length > 0),
    options: { ...options.get(graph) },
  };
}

/** Remember that a plot is shown in this view. */
function shownIn(graph, { layout, traces }) {
  shownPaths.set(graph, { layout: Object.keys(layout), traces: new Map(traces.map(({ at, changed }) => [at, Object.keys(changed)])) });
}

/** An axis of a layout, by its name there. */
const AXIS = /^[xy]axis\d*$/;

/** Whether a path of a layout is an axis's range: "xaxis.range[0]", "yaxis2.autorange". */
const ofRange = path => /^[xy]axis\d*\.(auto)?range/.test(path);

/** Whether an axis stands at the range its plot was drawn with at this size, moved and brought back or never moved. */
const atItsOwn = axis => axis !== undefined && axis.autorange !== true && axis.range?.[0] === axis._rangeInitial0 && axis.range?.[1] === axis._rangeInitial1;

/**
 * Give what a plot is about to be drawn with again (`Plotly.react`, which
 * drops what was changed on the plot itself) the view a person made of it.
 * A range they brought back to the plot's own is none of theirs: what is
 * drawn again has its own, which may be another at another size. An axis whose
 * ends were written since (`plot-names.js` `nameAxes`) stands at those, not
 * where it was dragged to before.
 *
 * @param {HTMLElement & {layout?: any, _fullLayout?: any}} graph
 * @param {{traces: Object[], layout: Object}} next - Of the same drawing; changed in place
 * @returns {() => void} To call once it is drawn (`goesBackTo`)
 */
export function keepView(graph, next) {
  const { layout: changed, traces } = viewOf(graph);
  const endsOf = (layout, axis) => layout?.meta?.cellucidEnds?.[axis] ?? null;
  const stands = axis => !atItsOwn(graph._fullLayout?.[axis]) && sameJson(endsOf(graph.layout, axis), endsOf(next.layout, axis));
  const own = { ...next.layout };
  const layout = Object.fromEntries(Object.entries(changed).filter(([path]) => !ofRange(path) || stands(path.split('.')[0])));
  for (const [path, value] of Object.entries(layout)) setAt(next.layout, path, value);
  for (const { at, changed: edits } of traces) {
    if (next.traces[at] === undefined) continue;
    for (const [path, value] of Object.entries(edits)) setAt(next.traces[at], path, value);
  }
  shownIn(graph, { layout, traces });
  return () => goesBackTo(graph, own, Object.keys(layout).filter(ofRange).map(path => path.split('.')[0]));
}

/**
 * Say which ranges a double click on a plot drawn again goes back to: those
 * of this drawing, at this size. Plotly goes back to those the plot was first
 * drawn with, which are another size's, or a person's where the plot was made
 * anew. An axis whose range the plot's options say keeps its first.
 *
 * @param {HTMLElement & {_fullLayout?: any}} graph
 * @param {Object} own - The layout as it was built, before a person's view of it
 * @param {string[]} moved - The axes drawn at a person's range
 */
function goesBackTo(graph, own, moved) {
  for (const [name, axis] of Object.entries(graph._fullLayout ?? {})) {
    if (!AXIS.test(name) || optionAxes.get(graph)?.includes(name)) continue;
    const range = moved.includes(name) ? own[name]?.range : axis.autorange === true ? undefined : axis.range;
    [axis._rangeInitial0, axis._rangeInitial1] = [range?.[0], range?.[1]];
  }
}

/**
 * Show a plot in a person's view of it: one drawn from the same drawing, with
 * the view's options.
 *
 * @param {HTMLElement} graph
 * @param {PlotView} view
 */
export async function showView(graph, view) {
  const { layout, traces, options: changed } = view;
  drawnWith(graph, changed);
  shownIn(graph, view);
  const Plotly = await loadPlotly();
  await onPlot(graph, async () => {
    for (const { at, changed } of traces) await Plotly.restyle(graph, changed, [at]);
    if (Object.keys(layout).length > 0) await Plotly.relayout(graph, layout);
  });
}
