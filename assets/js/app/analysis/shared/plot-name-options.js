/**
 * What a person writes on a plot, as options of it: its title, the names of
 * its axes, and where its axes begin and end, in place of the plot's own.
 *
 * They are options of every plot (`plot-registry-utils.js` adds them), so the
 * expanded view, an agent, a session and the plot's file hold them as they
 * hold its other options. A plot type says of each of its axes what can be
 * written (`axes` of its definition): its name (`'name'`), or its ends too
 * (`'limits'`, an axis of numbers); of an axis that is one or the other as its
 * options stand (a bar plot's, turned), a function of them.
 * `plots/plot-names.js` draws them.
 *
 * A name says what is drawn, so it holds while the plot is of the same thing:
 * a result of something else is drawn with its own (`withoutPlotNames`).
 *
 * @module analysis/shared/plot-name-options
 */

/** The names and limits of a plot nothing is written on. */
export const PLOT_NAME_DEFAULTS = Object.freeze({
  title: '', xName: '', xFrom: null, xTo: null, yName: '', yFrom: null, yTo: null,
});

/** The axes of a plot of values by group, which stand along the other axis once it is turned (`orientation`). */
export const AXES_BY_ORIENTATION = Object.freeze({
  x: ({ orientation }) => (orientation === 'horizontal' ? 'limits' : 'name'),
  y: ({ orientation }) => (orientation === 'horizontal' ? 'name' : 'limits'),
});

/** What can be written of an axis as a plot's options stand: `'name'`, `'limits'`, or null for nothing. */
export function axisTakes(axes, side, options) {
  const takes = axes?.[side] ?? null;
  return typeof takes === 'function' ? takes(options ?? {}) : takes;
}

/**
 * The options a plot type has of these, as its option schema holds them.
 *
 * @param {{x?: string|Function, y?: string|Function}|undefined} axes - `axes` of its definition
 * @returns {Record<string, Object>}
 */
export function plotNameOptions(axes) {
  const entries = [['title', { type: 'text', label: 'Title', group: 'names' }]];
  for (const side of ['x', 'y']) {
    if (axes?.[side] === undefined) continue;
    const label = side.toUpperCase();
    const limited = options => axisTakes(axes, side, options) === 'limits';
    entries.push([`${side}Name`, { type: 'text', label: `${label} axis`, group: 'names', showWhen: options => axisTakes(axes, side, options) !== null }]);
    if (axes[side] === 'name') continue;
    entries.push([`${side}From`, { type: 'limit', label: `${label} from`, group: 'names', showWhen: limited }]);
    entries.push([`${side}To`, { type: 'limit', label: `${label} to`, group: 'names', showWhen: limited }]);
  }
  return Object.fromEntries(entries);
}

/** Whether an option of a plot is one of these. */
export const isPlotName = option => Object.hasOwn(PLOT_NAME_DEFAULTS, option);

/** A plot's options without what was written on it. */
export const withoutPlotNames = options => Object.fromEntries(Object.entries(options).filter(([option]) => !isPlotName(option)));
