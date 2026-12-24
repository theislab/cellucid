/**
 * Copy number along the genome: a row a group of cells, a column a window of
 * neighboring genes, the chromosomes ruled off and named above, the arms of
 * each parted by a finer line where there is room for one. Red is more than
 * the normal cells, blue less. The normal cells stand last, under a caption.
 *
 * It is laid out for the box it is drawn in: a group's name stands beside its
 * row where there is room, and above it in a narrow panel, so the genome has
 * the panel's whole width. A genome has more windows than a panel has pixels:
 * a column of the drawing is then the mean of the windows that share it,
 * never across two arms, and its hover says how many they are.
 *
 * Data: a `GenomePicture` (`analysis/copy-number/genome-picture.js`).
 *
 * @module plots/types/genome-heatmap
 */

import { formatCountOf, formatSignificant } from '../../../../utils/format-units.js';
import { escapeHtml } from '../../../utils/dom-utils.js';
import { windowColumns, windowRows } from '../../copy-number/genome-arms.js';
import { changeText } from '../../copy-number/genome-words.js';
import { getPlotTheme, plotColorScale } from '../../shared/plot-theme.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { BasePlot, hoverStyle } from '../plot-base.js';
import { PlotFactory } from '../plot-factory.js';
import { TOOLBAR_ROOM, namesWithin, textHeight, textWidth, widestOf } from '../text-measure.js';

/** The width from which the groups are named beside their rows, and the most of it their names take. */
const BESIDE_FROM = 480;
const NAME_SHARE = 0.35;
/** A row's height with its name beside it and above it, in px: with room, and at the least. */
const ROW_BESIDE = Object.freeze({ usual: 22, least: 14 });
const ROW_UNDER_NAME = Object.freeze({ usual: 30, least: 22 });
/** How high the rows may grow before they are drawn at their least height, in px. */
const ROWS_ROOM = 560;
/** The share of a row's height above its band: a hair's breadth between two rows, or the name's line. */
const GAP_BESIDE = 0.08;
const NAME_SIZE = 10;
const LABEL_SIZE = 9;
/** Between two chromosomes' names, in px. */
const LABEL_GAP = 3;
/** The narrowest an arm is on average for the line between two arms to be drawn, in px. */
const ARM_LINE_FROM = 12;
const EDGE = 6;
/** Under the rows: the color bar with its ticks and title, in px. */
const COLORBAR_THICKNESS = 8;
const COLORBAR_ABOVE = 6;
const FOOT = 52;
/** The narrowest the genome is drawn, in px. */
const GENOME_LEAST = 160;
const CAPTION = 'Normal cells';

/** @typedef {import('../../copy-number/genome-picture.js').GenomePicture} GenomePicture */

const fontOf = size => ({ family: getPlotTheme().fontFamily, size });

/** Whether a caption parts the normal cells from the others: where there are both. @param {GenomePicture} data */
const isParted = ({ rows, others }) => others > 0 && others < rows.length;

/** The place of a row on the y axis, from its upper edge to the next one's: the caption takes a place of its own. */
const placeOfRow = (data, row) => (isParted(data) && row >= data.others ? row + 1 : row);

/** How many places the rows and the caption take. */
const placesOf = data => data.rows.length + (isParted(data) ? 1 : 0);

/**
 * The row and the column of a picture a mark drawn stands for; null for one
 * of neither.
 *
 * @param {GenomePicture} data
 * @param {{x: number, y: number}} point - Its place on the axes
 * @returns {{row: number, column: number}|null}
 */
export function squareAt(data, { x, y }) {
  const place = Math.floor(y);
  const row = isParted(data) && place >= data.others ? (place === data.others ? -1 : place - 1) : place;
  const column = data.columns.findIndex((_, at) => x < data.edges[at + 1]);
  return data.rows[row] === undefined || x < 0 || column < 0 ? null : { row, column };
}

/** Where everything stands in a box, in px. @param {GenomePicture} data */
function frameOf(data, { width, height }) {
  const beside = width >= BESIDE_FROM;
  const names = fontOf(NAME_SIZE);
  const left = beside ? Math.ceil(Math.min(width * NAME_SHARE, widestOf(data.rows.map(({ name }) => name), names))) + 12 : EDGE;
  const top = Math.max(TOOLBAR_ROOM, 2 * Math.ceil(textHeight(1, NAME_SIZE)) + 6);
  const place = (height - top - FOOT) / Math.max(1, placesOf(data));
  const gap = beside ? GAP_BESIDE : Math.min(0.75, (Math.ceil(textHeight(1, NAME_SIZE)) + 1) / Math.max(1, place));
  return {
    beside, left, right: EDGE, top, bottom: FOOT, names, genome: Math.max(1, width - left - EDGE),
    gap, gapPx: Number.isFinite(place) ? Math.round(gap * place) : 0,
  };
}

/** The height, in px, that gives each group its row. @param {GenomePicture} data */
function genomeHeatmapHeight(data, width) {
  const { beside, top, bottom } = frameOf(data, { width, height: Infinity });
  const { usual, least } = beside ? ROW_BESIDE : ROW_UNDER_NAME;
  const places = placesOf(data);
  return Math.ceil(top + bottom + Math.max(places * least, Math.min(places * usual, ROWS_ROOM)));
}

/**
 * The columns of the drawing: the windows of an arm, as many together as
 * share a pixel.
 *
 * @param {GenomePicture} data
 * @param {number} genome - The width they are drawn in, in px
 * @returns {Array<{from: number, to: number, arm: number}>} Each its columns of the picture, `[from, to)`
 */
function columnsDrawn({ columns, arms }, genome) {
  const together = Math.max(1, Math.ceil(columns.length / genome));
  return arms.flatMap(({ from, to, arm }) => {
    const count = Math.ceil((to - from) / together);
    return Array.from({ length: count }, (_, at) => ({ from: from + at * together, to: Math.min(to, from + (at + 1) * together), arm }));
  });
}

/** Where a stretch of windows lies: "1q · 145.2–148.9 Mb · 3 windows". */
function placeWords({ columns, edges, table }, { from, to, arm }) {
  const megabases = base => (base / 1e6).toFixed(1);
  const [first, last] = [columns[from], columns[to - 1]];
  let end = 0;
  for (let window = first; window <= last; window++) end = Math.max(end, table.ends[window]);
  return `<b>${escapeHtml(table.arms[arm].name)}</b> · ${megabases(table.starts[first])}–${megabases(end)} Mb<br>${to - from === 1 && table.genes !== null ? formatCountOf(table.genes[first], 'gene') : `mean of ${formatCountOf(edges[to] - edges[from], 'window')}`}`;
}

/** The chromosomes' names that stand clear of each other, each over the middle of its own. */
function chromosomeLabels({ chromosomes, edges }, genome) {
  const font = fontOf(LABEL_SIZE);
  const scale = genome / Math.max(1, edges.at(-1));
  let past = -Infinity;
  return chromosomes.flatMap(({ name, from, to }) => {
    const middle = (edges[from] + edges[to]) / 2;
    const half = textWidth(name, font) / 2;
    if (middle * scale - half < past + LABEL_GAP) return [];
    past = middle * scale + half;
    return [{ at: middle, name }];
  });
}

const genomeHeatmapDefinition = {
  id: 'genome-heatmap',
  name: 'Genome heatmap',
  description: 'Copy number from expression along the genome, a row a group of cells',
  supportedTypes: ['copy_number'],
  // A mark is a window in a group.
  marks: 'groups',
  supportedLayouts: ['single'],
  supportsLegend: false,
  fitTickLabels: () => false,
  // What a person can write of its axes (`plot-name-options.js`).
  axes: { x: 'name' },
  defaultOptions: {},
  optionSchema: {},

  /** The box that gives each group its row (`plot-file.js`). */
  leastSize(data, { width }) {
    const { left, right } = frameOf(data, { width, height: Infinity });
    const wide = Math.max(width, left + right + GENOME_LEAST);
    const { least } = wide >= BESIDE_FROM ? ROW_BESIDE : ROW_UNDER_NAME;
    const { top, bottom } = frameOf(data, { width: wide, height: Infinity });
    return { width: wide, height: top + bottom + placesOf(data) * least };
  },

  /** The height that gives each group its row in a panel (`ui/components/plot-room.js`). */
  panelRoom: (data, { width }) => ({ height: genomeHeatmapHeight(data, width) }),

  buildTraces(data, _options, _layoutEngine, viewport) {
    const { rows, columns, edges: across, table, limit, beyond } = data;
    if (rows.length === 0 || columns.length === 0) return [];
    const theme = getPlotTheme();
    const frame = frameOf(data, viewport);
    const drawn = columnsDrawn(data, frame.genome);
    const places = drawn.map(column => placeWords(data, column));
    const empty = drawn.map(() => null);
    // A row of the trace a place, the caption's empty. Each stands lower by half the room above a band, and Plotly leaves
    // that room free around it (`ygap`), so a band fills its place from under its name to the next one: rows of their own
    // for the room would be painted square by square as the bands are.
    /** @type {Array<Array<number|null>>} */
    const z = Array.from({ length: placesOf(data) }, () => empty);
    rows.forEach(({ group }, row) => {
      z[placeOfRow(data, row)] = drawn.map(({ from, to }) => {
        let sum = 0;
        for (let column = from; column < to; column++) sum += table.means[group * table.windows + columns[column]];
        return sum / (to - from);
      });
    });
    const label = { ...fontOf(LABEL_SIZE), color: theme.textMuted };
    const side = formatSignificant(limit, 2);
    const ends = [`${beyond ? '≤ ' : ''}−${side}`, `${beyond ? '≥ ' : ''}+${side}`];
    return [{
      type: 'heatmap', z, customdata: z.map(() => places), x: [0, ...drawn.map(({ to }) => across[to])],
      y: Array.from({ length: z.length + 1 }, (_, edge) => edge + frame.gap / 2), ygap: frame.gapPx,
      zmin: -limit, zmax: limit, zsmooth: false, colorscale: plotColorScale('RdBu'), showscale: true, hoverongaps: false,
      colorbar: {
        orientation: 'h', thicknessmode: 'pixels', thickness: COLORBAR_THICKNESS, lenmode: 'pixels',
        // Its two ends are named under it, each about its own: half a name stands out on either side.
        len: Math.min(200, frame.genome - Math.ceil(widestOf(ends, fontOf(LABEL_SIZE)))), outlinewidth: 0, xpad: 0,
        // Under the rows by pixels: its title, itself and its ticks fill the foot.
        x: 0.5, xanchor: 'center', y: 0, yanchor: 'top', ypad: COLORBAR_ABOVE, tickangle: 0, tickfont: label,
        tickmode: 'array', tickvals: [-limit, 0, limit], ticktext: [ends[0], '0', ends[1]],
        title: { text: 'Change from the normal cells', side: 'top', font: { ...fontOf(NAME_SIZE), color: theme.text } },
      },
      hovertemplate: '%{y}<br>%{customdata}<br>%{text}<extra></extra>',
      text: z.map(values => (values === empty ? empty : values.map(value => changeText(/** @type {number} */ (value))))),
      hoverlabel: hoverStyle(), showlegend: false,
    }];
  },

  buildLayout(data, _options, _layoutEngine, viewport) {
    const { rows, edges, chromosomes, arms } = data;
    const theme = getPlotTheme();
    const layout = BasePlot.createLayout({ showLegend: false });
    const frame = frameOf(data, viewport);
    const count = placesOf(data);
    const middle = row => placeOfRow(data, row) + (frame.gap + 1) / 2;
    const names = namesWithin(rows.map(({ name }) => name), frame.names, frame.beside ? frame.left - 10 : frame.genome);
    layout.margin = { l: frame.left, r: frame.right, t: frame.top, b: frame.bottom };
    const labels = chromosomeLabels(data, frame.genome);
    layout.xaxis = {
      type: 'linear', side: 'top', range: [0, Math.max(1, edges.at(-1))], showgrid: false, zeroline: false, automargin: false, fixedrange: true,
      tickmode: 'array', tickvals: labels.map(({ at }) => at), ticktext: labels.map(({ name }) => escapeHtml(name)), tickangle: 0, ticks: '',
      tickfont: { ...fontOf(LABEL_SIZE), color: theme.text },
      title: { text: 'Chromosome', standoff: 2, font: { ...fontOf(NAME_SIZE), color: theme.text } },
    };
    layout.yaxis = {
      type: 'linear', range: [count, 0], showgrid: false, zeroline: false, automargin: false, fixedrange: true, ticks: '',
      // A name above its row is written there; the axis still names the rows for their hover.
      showticklabels: frame.beside, tickmode: 'array', tickvals: rows.map((_, row) => middle(row)),
      ticktext: (frame.beside ? names : rows.map(({ name }) => name)).map(escapeHtml),
      tickfont: { ...frame.names, color: theme.text },
    };
    /** @param {number} at @param {{color: string, width: number, dash?: string}} line */
    const upright = (at, line) => ({ type: 'line', xref: 'x', yref: 'paper', x0: at, x1: at, y0: 0, y1: 1, line });
    const starts = new Set(chromosomes.map(({ from }) => from));
    layout.shapes = [
      ...(frame.genome / Math.max(1, arms.length) < ARM_LINE_FROM ? [] : arms.filter(({ from }) => !starts.has(from)).map(({ from }) => upright(edges[from], { color: theme.axisLine, width: 0.75, dash: 'dot' }))),
      ...chromosomes.slice(1).map(({ from }) => upright(edges[from], { color: theme.textMuted, width: 1 })),
    ];
    const written = (text, y, more = {}) => ({
      xref: 'paper', yref: 'y', x: 0, xanchor: 'left', y, yanchor: 'middle', showarrow: false, text: escapeHtml(text), font: { ...frame.names, color: theme.text }, bgcolor: theme.plotBg, borderpad: 1, ...more,
    });
    layout.annotations = [
      ...(frame.beside ? [] : names.map((name, row) => written(name, placeOfRow(data, row) + frame.gap / 2))),
      ...(isParted(data) ? [written(CAPTION, data.others + 0.5, { font: { ...frame.names, color: theme.textMuted } })] : []),
    ];
    return layout;
  },

  async render(data, options, container, layoutEngine) {
    return PlotFactory.render({ definition: this, pageData: data, options, container, layoutEngine });
  },

  /** What the plot shows, a row a group and window. */
  exportCSV(data) {
    const columns = windowColumns(data);
    return {
      rows: [...windowRows(data)].map(cells => Object.fromEntries(columns.map((name, at) => [name, cells[at]]))),
      columns, metadata: { plotType: 'genome-heatmap', exportDate: new Date().toISOString() },
    };
  },
};

PlotRegistry.register(genomeHeatmapDefinition);
export default genomeHeatmapDefinition;
