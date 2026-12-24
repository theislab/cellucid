/**
 * How far the T or B cells of each group are expanded in every sample, and
 * which groups share their clones. One plot, its Plot option saying which:
 *
 * - `same`: the chance that two cells of a group are of one clone, a point a
 *   sample over a box a condition, on an axis of ratios;
 * - `expanded`: the share of cells in expanded clones, drawn alike;
 * - `shared`: how alike the clones of every two groups are, a matrix.
 *
 * Data (built by `ui/analysis-types/clones-ui.js`):
 *   groups           the groups' names, in plot order
 *   conditions       the conditions' names; one, 'Samples', where nothing is compared
 *   conditionColors  each one's color
 *   points           {group, condition, cells, label, same, expanded, none}: of every group and sample; `same` of one with no two
 *                    cells of a clone is where its test takes it, and `none` says so
 *   marks            {same, expanded}, each {significance, against} (`composition-strips.js`)
 *   expandedFrom, readAt   what an expanded clone is, and at how many cells
 *   shared           {names, values, samples}: rows of columns, null where no sample says it; null of one group
 *
 * @module plots/types/clones-plot
 */

import { PlotFactory } from '../plot-factory.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { BasePlot, hoverStyle } from '../plot-base.js';
import { colorBarOf } from '../color-bar.js';
import { gridAxis, gridFrame, leastGrid, roomOfGrid } from '../grid-frame.js';
import { plotColorScale } from '../../shared/plot-theme.js';
import { escapeHtml } from '../../../utils/dom-utils.js';
import { formatCountOf, formatSignificant } from '../../../../utils/format-units.js';
import { shareText } from '../../stats/clones-words.js';
import compositionStrips from './composition-strips.js';

const COLORS = 'Blues';

/** The views a result has, by the value of the Plot option: sharing asks for two groups that some sample holds. */
export const clonesViews = data => [
  { value: 'same', label: 'Same clone' }, { value: 'expanded', label: 'Expanded' }, ...(data.shared === null ? [] : [{ value: 'shared', label: 'Shared' }]),
];

/** The view drawn: a result with nothing shared shows its first. */
export const clonesView = (data, { view }) => (view === 'shared' && data.shared === null ? 'same' : view);

const stripValue = {
  same: ({ points }) => ({
    title: 'Chance that two cells are of one clone', format: '.2%', ticks: '~%', log: true,
    said: at => (points.none[at] ? 'no two cells of one clone' : shareText(points.same[at])),
  }),
  expanded: ({ expandedFrom, readAt }) => ({
    title: `Cells in clones of ${expandedFrom} or more, at ${formatCountOf(readAt, 'cell')} a sample`, format: '.1%', ticks: '.0%', log: false,
  }),
};

/** One of the two numbers as points over boxes. */
function stripsOf(data, view) {
  const { points } = data;
  return {
    types: data.groups, conditions: data.conditions, conditionColors: data.conditionColors, ...data.marks[view],
    points: { type: points.group, condition: points.condition, value: points[view], cells: points.cells, label: points.label },
    value: stripValue[view](data),
  };
}

/** The matrix of sharing as its frame knows it (`grid-frame.js`). */
function sharedGrid({ names, values }) {
  // From nothing in common: the least alike of the groups is no zero.
  const range = { zauto: false, zmin: 0, zmax: Math.max(...values.flat().map(value => value ?? 0)) || 1 };
  const bar = colorBarOf(COLORS, range, values, value => formatSignificant(value, 2));
  return {
    bar, range,
    grid: {
      rows: { names, all: true }, columns: { names, all: true }, trees: { above: false, beside: false }, scales: [{ title: 'Shared', ticks: bar.ticks }],
      values: values.map(row => row.map(value => (value === null ? '' : value.toFixed(2)))),
    },
  };
}

/** The room of the matrix in a panel (`grid-frame.js` `roomOfGrid`): a row's height, and how low and high it may be, in px. */
const PANEL = Object.freeze({ row: 24, least: 160, most: 640 });
/** The height of the points over their boxes in a panel, in px, and with the conditions named over them. */
const PANEL_HEIGHT = 260;
const PANEL_HEIGHT_COMPARED = 320;

const clonesPlot = {
  id: 'clones-plot',
  name: 'Clones',
  description: 'How far the T or B cells of each group are expanded in every sample, and which groups share clones',
  supportedTypes: ['clones'],
  // What one mark stands for (`plot-picture.js` `marksOf`): a sample's cells of a group, or two groups.
  marks: 'groups',
  supportedLayouts: ['single'],
  supportsLegend: true,
  // The frame of the matrix names its axes for the box (`grid-frame.js`).
  fitTickLabels: (data, options) => clonesView(data, options) !== 'shared',

  // What a person can write of its axes (`plot-name-options.js`); the frame of the matrix writes them itself.
  axes: { x: 'name', y: ({ view }) => (view === 'shared' ? 'name' : 'limits') },
  writesAxisNames: (data, options) => clonesView(data, options) === 'shared',

  defaultOptions: { view: 'same' },

  optionSchema: {
    view: {
      type: 'select',
      label: 'Plot',
      options: [
        { value: 'same', label: 'Same clone' },
        { value: 'expanded', label: 'Expanded' },
        { value: 'shared', label: 'Shared' },
      ],
    },
  },

  buildTraces(data, options, _layoutEngine, viewport) {
    const view = clonesView(data, options);
    if (view !== 'shared') return compositionStrips.buildTraces(stripsOf(data, view));
    const { names, values, samples } = data.shared;
    const { bar, range, grid } = sharedGrid(data.shared);
    const frame = gridFrame(grid, viewport);
    const { colorbars: [colorbar] } = frame;
    const axis = names.map(name => escapeHtml(name));
    return [{
      type: 'heatmap', z: values, x: axis, y: axis, ...frame.values,
      colorscale: plotColorScale(COLORS), ...range, ...bar.middle, showscale: colorbar !== null, colorbar, xgap: 1, ygap: 1, hoverongaps: false,
      customdata: samples.map((row, at) => row.map((count, other) => [formatCountOf(count, 'sample'), values[at][other] === null ? '' : formatSignificant(values[at][other], 2)])),
      hovertemplate: '%{y}<br>%{x}: %{customdata[1]}<br>%{customdata[0]}<extra></extra>', hoverlabel: hoverStyle(),
    }];
  },

  buildLayout(data, options, _layoutEngine, viewport) {
    const view = clonesView(data, options);
    if (view !== 'shared') return compositionStrips.buildLayout(stripsOf(data, view));
    const layout = BasePlot.createLayout({ showLegend: false });
    const { names } = data.shared;
    const frame = gridFrame(sharedGrid(data.shared).grid, viewport);
    layout.xaxis = gridAxis(names, frame.columns, frame.cells.x);
    layout.yaxis = { ...gridAxis(names, frame.rows, frame.cells.y), autorange: 'reversed' };
    layout.margin = frame.margin;
    if (viewport.onPaper === true && frame.note !== null) layout.meta = { cellucidNote: frame.note };
    return layout;
  },

  /** The room of a panel (`ui/components/plot-room.js`): a row for each group of the matrix, or a height the points are read at. */
  panelRoom: (data, box, options) => (clonesView(data, options) === 'shared'
    ? roomOfGrid(sharedGrid(data.shared).grid, box, PANEL)
    : { height: data.conditions.length > 1 ? PANEL_HEIGHT_COMPARED : PANEL_HEIGHT }),

  /** The box that names every group of the matrix (`plot-file.js`); points over boxes fill any. */
  leastSize: (data, asked, options) => (clonesView(data, options) === 'shared' ? leastGrid(sharedGrid(data.shared).grid, asked) : asked),

  async render(data, options, container, layoutEngine) {
    return PlotFactory.render({ definition: this, pageData: data, options, container, layoutEngine });
  },

  exportCSV(data, options) {
    const view = clonesView(data, options);
    const metadata = { plotType: 'clones-plot', exportDate: new Date().toISOString() };
    if (view === 'shared') {
      const { names, values, samples } = data.shared;
      const rows = names.flatMap((name, one) => names.flatMap((other, at) => (at <= one || values[one][at] === null ? [] : [{ group: name, other_group: other, shared: values[one][at], samples: samples[one][at] }])));
      return { rows, columns: ['group', 'other_group', 'shared', 'samples'], metadata };
    }
    const { points } = data;
    const value = view === 'same' ? 'same_clone' : `expanded_at_${data.readAt}_cells`;
    return {
      columns: ['group', 'condition', 'sample', value, 'cells'], metadata,
      rows: points.label.map((sample, at) => ({ group: data.groups[points.group[at]], condition: data.conditions[points.condition[at]], sample, [value]: view === 'same' && points.none[at] ? 0 : points[view][at], cells: points.cells[at] })),
    };
  },
};

PlotRegistry.register(clonesPlot);
export default clonesPlot;
