/**
 * The strongest gene sets of an enrichment, and the strongest
 * ligand-receptor interactions of pairs of cell types: dots for several
 * groups (sets down, groups across; a dot's color its effect, its area how
 * sure it is, an adjusted p or a rank), bars of the effect for one.
 *
 * Its names and keys are placed by the frame of every plot of rows and
 * columns (`grid-frame.js`). A set's name is read whole far below the width
 * the names and the marks take side by side: it stands over its marks there.
 * One longer than its room is cut, and whole in the mark's hover.
 *
 * Data: a `MarksPicture`, made by `analysis/enrichment/enrichment-table.js`
 * `pictureOf` and `analysis/communication/communication-picture.js`
 * `interactionsPicture`.
 *
 * @module plots/types/enrichment-plot
 */

import { PlotFactory } from '../plot-factory.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { BasePlot, hoverStyle } from '../plot-base.js';
import { PLOTLY_2D_SCATTER_TRACE_TYPE } from '../plotly-loader.js';
import { POINT_LAYER } from '../point-layer.js';
import { getPlotTheme, plotColorScale, SIDE_PLOT_COLORS } from '../../shared/plot-theme.js';
import { escapeHtml } from '../../../utils/dom-utils.js';
import { log10 } from '../../../../numerics/det-math.js';
import { colorBarOf } from '../color-bar.js';
import { gridFrame, leastGrid, measureAxis, placeAxis, roomOfGrid } from '../grid-frame.js';
import { DOT_OUTLINE } from '../size-key.js';
import { linesWithin } from '../text-measure.js';
import { formatSignificant } from '../../../../utils/format-units.js';

/** The strength a set is called enriched by where a plot says so: its bar in full color, pale past it. */
const SIGNIFICANT = 0.05;
/** The strength of the largest dot, as −log10: one as strong as a dot can say, whatever lies under it. */
const LARGEST_AT = 10;
/** The strengths a legend may show, as −log10 (0.05 first). */
const LEGEND_STEPS = Object.freeze([-log10(SIGNIFICANT), 2, 3, 5, LARGEST_AT]);

/** A row's marks in the panel, and how low the panel lets a plot of dots with its keys be, in px. */
const PANEL = Object.freeze({ dots: { row: 18, least: 220 }, bars: { row: 18 } });
/** The dots' largest diameter, in px, and the share of its place it has. */
const LARGEST_DOT = 18;
const DOT_SHARE = 0.9;
/** The smallest dot a tested set gets, in px: it is there. */
const LEAST_DOT = 3;
/** The share of its place a bar has. */
const BAR_SHARE = 0.62;
/** What a hover's card adds to its text across, and the pointer's arrow beside it, in px. */
const HOVER_PADDING = 24;

/** How much of its color a bar keeps where its p does not hold. */
const PALE = 0.35;

/** How large a mark stands for its strength, as −log10. */
const levelOf = strength => (Number.isNaN(strength) ? NaN : Math.min(LARGEST_AT, strength > 0 ? -log10(strength) : LARGEST_AT));

/** The level the largest dot stands for: the strongest shown, never under that of 0.01. */
function largestLevel({ strength }) {
  let most = 2;
  for (const value of strength) most = Math.max(most, levelOf(value) || 0);
  return Math.min(LARGEST_AT, Math.ceil(most));
}

const diameterOf = (level, most, largest) => (Number.isNaN(level) ? 0 : Math.max(LEAST_DOT, largest * Math.sqrt(Math.min(1, level / most))));

/** The size legend's steps, up to the strongest dot ("≤" where dots go on past it), as large as the plot draws such dots. */
function sizeSteps(data, largest) {
  const most = largestLevel(data);
  const steps = LEGEND_STEPS.filter(step => step <= most);
  if (steps.at(-1) !== most) steps.push(most);
  return steps.map(step => ({
    diameter: diameterOf(step, most, largest),
    label: `${step === LARGEST_AT ? '≤ ' : ''}${step === LEGEND_STEPS[0] ? SIGNIFICANT : formatSignificant(10 ** -step, 1)}`,
  }));
}

/** What the bars' axis says: the effect, and what a pale bar is where there is one. */
function measureOf({ effectLabel, strength, strengthShort }) {
  const pale = Array.from(strength).some(value => !(value <= SIGNIFICANT));
  return pale ? `${effectLabel} (pale: ${strengthShort} > ${SIGNIFICANT})` : effectLabel;
}

/** The dots' colors: their scale, its range, and the numbers of its bar. */
function colorsOf({ effect, effectFrom, signed }) {
  const zmax = mostEffect(effect);
  const zmin = signed ? -zmax : Math.min(effectFrom, zmax);
  const scale = signed ? 'RdBu' : 'Reds';
  return { scale, zmin, zmax, ticks: colorBarOf(scale, { zauto: false, zmin, zmax }, [effect]).ticks };
}

/** The plot as its frame knows it (`grid-frame.js`). */
function gridOf(data) {
  const { sets, columns, credit } = data;
  const common = { rows: { names: sets.map(({ label }) => label), all: true, over: true }, trees: { above: false, beside: false }, credit };
  if (data.layout === 'bars') return { ...common, columns: null, measure: measureOf(data), scales: [] };
  return {
    ...common,
    columns: { names: columns.map(({ name }) => name), all: true, folded: true },
    scales: [{ title: data.effectLabel, ticks: colorsOf(data).ticks }],
    sizes: {
      title: data.strengthLabel, most: LARGEST_DOT,
      largest: place => Math.min(LARGEST_DOT, Math.max(LEAST_DOT, place * DOT_SHARE)),
      steps: largest => sizeSteps(data, largest),
    },
  };
}

/**
 * Each mark's hover, by its place: the set, the group and the mark's facts,
 * each on a line of its own, since a card wider than its plot is cut at the
 * plot's edge.
 */
function hoverTexts(data, width) {
  const { font } = hoverStyle();
  const named = (name, weight) => linesWithin(name, { ...font, weight }, width - HOVER_PADDING).map(escapeHtml).join('<br>');
  const groups = data.columns.map(column => named(column.name, 'normal'));
  return data.sets.flatMap(({ name }, row) => {
    const set = `<b>${named(name, 'bold')}</b>`;
    return groups.map((group, column) => {
      const facts = data.facts[row * groups.length + column] ?? [data.absentText];
      return [set, group, ...facts.map(escapeHtml)].join('<br>');
    });
  });
}

/** The largest effect shown, whatever its side. */
function mostEffect(effect) {
  let most = 0;
  for (const value of effect) if (Number.isFinite(value)) most = Math.max(most, Math.abs(value));
  return most || 1;
}

/** The x range of the bars: 0 and every bar, with room at the ends. */
function barRange({ effect }) {
  let low = 0;
  let high = 0;
  for (const value of effect) {
    if (!Number.isFinite(value)) continue;
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  const pad = (high - low || 1) * 0.04;
  return [low === 0 ? 0 : low - pad, high === 0 ? 0 : high + pad];
}

const enrichmentPlotDefinition = {
  id: 'enrichment',
  name: 'Enrichment',
  description: 'The strongest gene sets or interactions: effect and how sure, per group',
  supportedTypes: ['gene_set_result'],
  // A mark is a set in a group.
  marks: 'groups',
  supportedLayouts: ['single'],
  supportsLegend: false,
  // Its frame names its axes for the box (`grid-frame.js`).
  fitTickLabels: () => false,
  // What a person can write of its axes (`plot-name-options.js`).
  axes: { x: 'name', y: 'name' },
  writesAxisNames: () => true,

  defaultOptions: {},
  optionSchema: {},

  /** The box that names every set and group (`plot-file.js`). */
  leastSize(data, box) {
    return leastGrid(gridOf(data), box);
  },

  /** The room of a panel that names every set and group (`ui/components/plot-room.js`). */
  panelRoom: (data, box) => roomOfGrid(gridOf(data), box, PANEL[data.layout]),

  buildTraces(data, _options, _layoutEngine, viewport) {
    const { sets, columns: groups } = data;
    if (sets.length === 0) return [];
    const theme = getPlotTheme();
    const { rows, columns, colorbars: [colorbar = null], largest } = gridFrame(gridOf(data), viewport);
    const hover = { text: hoverTexts(data, viewport.width), hovertemplate: '%{text}<extra></extra>', hoverlabel: hoverStyle(), showlegend: false };
    if (data.layout === 'bars') {
      return [{
        type: 'bar', orientation: 'h', width: BAR_SHARE * rows.room,
        x: Array.from(data.effect), y: rows.places,
        marker: {
          color: sets.map((_, row) => SIDE_PLOT_COLORS[data.effect[row] < 0 ? 'down' : 'up']),
          opacity: sets.map((_, row) => (data.strength[row] <= SIGNIFICANT ? 1 : PALE)),
        },
        textposition: 'none', ...hover,
      }];
    }
    const strongest = largestLevel(data);
    const { scale, zmin, zmax } = colorsOf(data);
    const count = sets.length * groups.length;
    const x = new Float64Array(count);
    const y = new Float64Array(count);
    const size = new Float64Array(count);
    for (let at = 0; at < count; at++) {
      x[at] = columns.places[at % groups.length];
      y[at] = rows.places[Math.floor(at / groups.length)];
      size[at] = diameterOf(levelOf(data.strength[at]), strongest, largest);
    }
    return [{
      type: PLOTLY_2D_SCATTER_TRACE_TYPE, mode: 'markers',
      // The dots on the point layer (`point-layer.js`); Plotly holds the two ends of each axis.
      x: [columns.places[0], columns.places[groups.length - 1]], y: [rows.places[0], rows.places[sets.length - 1]],
      _cellucidPointLayer: POINT_LAYER, _cellucidPoints: { x, y },
      ...hover,
      marker: {
        // Opaque: Plotly fades marks of several sizes, and a dot's color is read off the color bar.
        size, sizemode: 'diameter', opacity: 1, color: Float64Array.from(data.effect), cmin: zmin, cmax: zmax,
        colorscale: plotColorScale(scale), showscale: colorbar !== null, line: { width: DOT_OUTLINE, color: theme.axisLine }, colorbar,
      },
    }];
  },

  buildLayout(data, _options, _layoutEngine, viewport) {
    const layout = BasePlot.createLayout({ showLegend: false });
    const frame = gridFrame(gridOf(data), viewport);
    layout.margin = frame.margin;
    layout.xaxis = data.layout === 'bars' ? measureAxis(frame.columns, frame.cells.x, barRange(data)) : placeAxis(frame.columns, frame.cells.x);
    layout.yaxis = placeAxis(frame.rows, frame.cells.y, { fromTop: true });
    layout.shapes = frame.shapes;
    layout.annotations = frame.annotations;
    if (viewport.onPaper === true && frame.note !== null) layout.meta = { cellucidNote: frame.note };
    return layout;
  },

  async render(data, options, container, layoutEngine) {
    return PlotFactory.render({ definition: this, pageData: data, options, container, layoutEngine });
  },

  /** What the plot shows, a row a set and group. */
  exportCSV(data) {
    const rows = data.sets.flatMap(({ name }, row) => data.columns.map((column, c) => {
      const at = row * data.columns.length + c;
      return { group: column.name, set: name, effect: data.effect[at], strength: data.strength[at] };
    }));
    return { rows, columns: ['group', 'set', 'effect', 'strength'], metadata: { plotType: 'enrichment', exportDate: new Date().toISOString() } };
  },
};

PlotRegistry.register(enrichmentPlotDefinition);
export default enrichmentPlotDefinition;
