/**
 * Samples drawn one point each: over the box of their group, or over a number
 * of theirs with the line a test fitted. Every plot of one value a sample
 * draws its points from here, so that a sample looks the same, and says the
 * same when it is pointed at, wherever it stands.
 *
 * Plain functions of data, a trace or a layout out: a plot type puts them
 * among its own (`types/composition-strips.js`, `types/composition-bars.js`;
 * a box or a violin of one value a sample, `plot-factory.js`).
 *
 * @module plots/sample-points
 */

import { BasePlot, hoverStyle } from './plot-base.js';
import { TOOLBAR_ROOM, cutToRoom, linesWithin, namesWithin, textHeight, textWidth } from './text-measure.js';
import { getPlotTheme } from '../shared/plot-theme.js';
import { escapeHtml } from '../../utils/dom-utils.js';
import { formatCountOf } from '../../../utils/format-units.js';

/**
 * @typedef {Object} SamplePoint - One value of one sample
 * @property {string} sample
 * @property {string} [group] - The group its cells are of
 * @property {string} [donor] - Whose sample it is, where a donor's are followed: they are joined by a line
 * @property {number} value
 * @property {number} cells - How many cells the value is of
 * @property {number} [at] - The number it stands over
 * @property {{line: number, low: number, high: number}|null} [fit] - What the line says at that number, with its interval
 */

/**
 * @typedef {Object} OverNumber - Samples over a number of theirs, one panel or several side by side
 * @property {string} number - Its name
 * @property {{title: string, format: string, share: boolean}} value - What the points are of: the axis's title, Plotly's format of
 *   its numbers, and whether they are shares, whose axis begins at 0
 * @property {string} line - What is to be known of the line where it is pointed at: that it may pass beside the points, where
 *   something is adjusted for; '': nothing
 * @property {Array<{name: string, note: string, color: string, points: SamplePoint[],
 *   line: {at: number[], line: number[], low: number[], high: number[]}|null}>} panels
 * @property {Array<{sample: string, why: string}>} leftOut - Samples of the data that have no point, each with why
 */

const FONT_SIZE = 10;
const POINT_SIZE = 6;
/** The least a panel is drawn at, in px: its marks with the names of its ticks. */
const PANEL_WIDTH = 150;
const PANEL_HEIGHT = 110;
/** The height of a panel that stands alone. */
const ALONE_HEIGHT = 190;
/** A panel's title over it, the names of its ticks under it, the axis's title under them all, and what is left between two and at the edges, in px. */
const TITLE = 18;
const TICKS = 18;
const AXIS_TITLE = 18;
const GAP = 12;
const EDGE = 8;
/** How wide the words of a hover are, in px. */
const HOVER_WIDTH = 150;

/** How a sample's point looks in its group's color. */
const sampleMarker = (color, size = POINT_SIZE) => ({ color, size, opacity: 0.85 });

/** A sample stands for many cells: how much larger its point is than the one of a cell a person sets the size of. */
const LARGER_THAN_A_CELL = 1.5;

/**
 * Up to how many samples of a box each point is a shape of its own, which a
 * file holds as such; more are drawn as one image, as cells are
 * (`point-layer.js`): the browser holds an element for each shape.
 */
export const SAMPLES_AS_SHAPES = 2_000;

/**
 * What the points of a trace say of their samples: the sample with its group,
 * its value, and how many cells that is of.
 *
 * @param {ReadonlyArray<SamplePoint>} points - As the trace has them
 * @param {string} value - The line of the value, a Plotly template (`%{y:.1%}`); `%{customdata[2]}`: `named`'s
 * @param {(point: any) => string} [named]
 * @returns {{customdata: string[][], hovertemplate: string, hoverlabel: Object}}
 */
function samplesHover(points, value, named = () => '') {
  return {
    customdata: points.map(point => [`<b>${escapeHtml(point.sample)}</b>${(point.group ?? '') === '' ? '' : ` · ${escapeHtml(point.group)}`}`, formatCountOf(point.cells, 'cell'), escapeHtml(named(point))]),
    hovertemplate: `%{customdata[0]}<br>${value}<br>%{customdata[1]}<extra></extra>`,
    hoverlabel: hoverStyle(),
  };
}

/**
 * The samples of one group over a box of theirs, at one place of the axis or
 * at several (a box each).
 *
 * @param {Object} input
 * @param {ReadonlyArray<SamplePoint & {place: string, said?: string}>} input.points - `place`: the axis's category a point stands at, as it is
 *   written; `said`: its value in words, where its number would mislead
 * @param {string} input.name - As the legend writes it
 * @param {string} input.key - What sets the group's boxes and its marks beside those of other groups
 * @param {string} input.color
 * @param {string} input.format - Plotly's format of a value
 * @returns {Object} A box trace
 */
export function samplesOverBox({ points, name, key, color, format }) {
  return {
    type: 'box',
    name: escapeHtml(name),
    offsetgroup: key,
    legendgroup: key,
    x: points.map(({ place }) => escapeHtml(place)),
    y: points.map(({ value }) => value),
    boxpoints: 'all',
    jitter: 0.35,
    pointpos: 0,
    fillcolor: 'rgba(0,0,0,0)',
    line: { color, width: 1 },
    marker: sampleMarker(color),
    // The axis may draw a name cut (`fitCategoricalTickLabels`): a point says it in full.
    ...(points.some(({ said }) => said !== undefined)
      ? samplesHover(points, '%{customdata[2]}', ({ place, said }) => `${place}: ${said}`)
      : samplesHover(points, `%{customdata[2]}: %{y:${format}}`, ({ place }) => place)),
  };
}

/**
 * What sets the points of a box or a violin of one value a sample
 * (`stats/sample-means.js`) apart from those of cells: their look, and whose
 * value each is and of how many cells.
 *
 * @param {{pageName: string, series?: string, values: ArrayLike<number>, variableInfo: Object, samples: import('../stats/sample-means.js').PageSamples}} pd -
 *   Its values ascending, as Plotly orders them
 * @param {{color: string, size: number, axis: 'x'|'y'}} look - `size`: of a cell's point; `axis`: the one its values stand on
 * @returns {Object} The parts of its trace
 */
export function pointsOfPage(pd, { color, size, axis }) {
  const { names, cells } = pd.samples;
  const group = BasePlot.nameOfPage(pd);
  const points = names.map((sample, i) => ({ sample, group, value: pd.values[i], cells: cells[i] }));
  return {
    marker: sampleMarker(color, size * LARGER_THAN_A_CELL),
    ...samplesHover(points, `${escapeHtml(BasePlot.getValueLabel([pd]))}: %{${axis}:.4~g}`),
  };
}

/** The axes of a panel by their place: Plotly calls the first `x`, the second `x2`. */
const axisOf = (letter, panel) => `${letter}${panel === 0 ? '' : panel + 1}`;

/** The points of each donor joined, in the order of the number: a line breaks between two of them. */
function joinedPoints(points) {
  const donors = new Set(points.flatMap(({ donor = '' }) => (donor === '' ? [] : [donor])));
  const [x, y] = [[], []];
  for (const donor of donors) {
    for (const { at, value } of points.filter(point => point.donor === donor).sort((a, b) => a.at - b.at)) {
      x.push(at);
      y.push(value);
    }
    x.push(null);
    y.push(null);
  }
  return { x, y };
}

/**
 * The traces of every panel: the line's interval, the donors' lines, the
 * test's line, the points over them.
 *
 * @param {OverNumber} data
 * @returns {Object[]}
 */
export function samplesOverNumber({ number, value, line, panels }) {
  const quiet = { type: 'scatter', showlegend: false, hoverinfo: 'skip', cliponaxis: true };
  return panels.flatMap(({ name, color, points, line: drawn }, panel) => {
    const axes = { xaxis: axisOf('x', panel), yaxis: axisOf('y', panel) };
    const joined = joinedPoints(points);
    return [
      ...(drawn === null ? [] : [{
        ...quiet, ...axes, mode: 'lines', x: [...drawn.at, ...[...drawn.at].reverse()], y: [...drawn.high, ...[...drawn.low].reverse()],
        fill: 'toself', fillcolor: color, opacity: 0.15, line: { width: 0, color },
      }]),
      ...(joined.x.length === 0 ? [] : [{ ...quiet, ...axes, mode: 'lines', x: joined.x, y: joined.y, opacity: 0.35, line: { width: 1, color } }]),
      ...(drawn === null ? [] : [{
        ...axes, type: 'scatter', mode: 'lines', showlegend: false, cliponaxis: true, x: drawn.at, y: drawn.line, line: { width: 2, color },
        customdata: drawn.at.map((_, k) => [drawn.low[k], drawn.high[k]]),
        hovertemplate: `<b>${escapeHtml(name)}</b><br>${escapeHtml(number)}: %{x}<br>Line: %{y:${value.format}}<br>95% interval %{customdata[0]:${value.format}} to %{customdata[1]:${value.format}}${line === '' ? '' : `<br>${linesWithin(line, hoverStyle().font, HOVER_WIDTH).map(escapeHtml).join('<br>')}`}<extra></extra>`,
        hoverlabel: hoverStyle(),
      }]),
      {
        ...axes, type: 'scatter', mode: 'markers', name: escapeHtml(name), showlegend: false, cliponaxis: false, x: points.map(({ at }) => at), y: points.map(point => point.value), marker: sampleMarker(color),
        ...samplesHover(points, `${escapeHtml(number)}: %{x}<br>${escapeHtml(name)}: %{y:${value.format}}`),
      },
    ];
  });
}

const font = () => ({ family: getPlotTheme().fontFamily, size: FONT_SIZE });

/** The room of the names of a panel's ticks beside it: of the widest a value is written. */
const ticksBeside = ({ value }) => Math.ceil(textWidth(value.share ? '0.05%' : '−10.5', font())) + 8;

/** How the panels stand in a width: as many side by side as have their room. */
function gridOf(data, width) {
  const beside = ticksBeside(data);
  const left = AXIS_TITLE + EDGE;
  const across = Math.max(1, Math.min(data.panels.length, Math.floor((width - left - EDGE + GAP) / (PANEL_WIDTH + GAP))));
  return { beside, left, across, down: Math.ceil(data.panels.length / across), panel: (width - left - EDGE - (across - 1) * GAP) / across };
}

/**
 * The least height, in px, the panels are drawn at in a width.
 *
 * @param {OverNumber} data
 * @param {number} width
 */
export function heightOverNumber(data, width) {
  const { down } = gridOf(data, width);
  const each = data.panels.length === 1 ? ALONE_HEIGHT : PANEL_HEIGHT;
  return TOOLBAR_ROOM + down * (TITLE + each + TICKS) + (down - 1) * GAP + AXIS_TITLE + EDGE;
}

/** What the number's axis is called: its name, and how many samples have no point. */
const numberAxisTitle = ({ number, leftOut }) => (leftOut.length === 0 ? number : `${number} (${formatCountOf(leftOut.length, 'sample')} left out)`);

/** A range with room for the points at its ends; that of shares begins at 0. */
function roomyRange(values, fromZero = false) {
  const [low, high] = [fromZero ? 0 : Math.min(...values), Math.max(...values)];
  const room = (high - low || Math.abs(high) || 1) * 0.06;
  return [fromZero ? 0 : low - room, high + room];
}

/**
 * The layout of the panels: one number under them all, each with its own
 * scale of values, since a rare cell type's change is lost on a common one's.
 *
 * @param {OverNumber} data
 * @param {{width: number, height: number, axisNames?: {x: string, y: string}}} viewport - `axisNames`: what a person wrote of its axes
 * @returns {Object}
 */
export function layoutOverNumber(data, viewport) {
  const theme = getPlotTheme();
  const width = Math.max(1, viewport.width);
  const height = Math.max(heightOverNumber(data, width), viewport.height);
  const { beside, left, across, down, panel } = gridOf(data, width);
  const each = (height - TOOLBAR_ROOM - AXIS_TITLE - EDGE - (down - 1) * GAP) / down - TITLE - TICKS;
  const layout = BasePlot.createLayout({ showLegend: false });
  const written = { ...font(), color: theme.text };
  layout.margin = { l: 0, r: 0, t: 0, b: 0, autoexpand: false };
  layout.annotations = [];
  const write = (text, x, y, more = {}) => layout.annotations.push({
    text, x: x / width, y: 1 - y / height, xref: 'paper', yref: 'paper', xanchor: 'left', yanchor: 'top', showarrow: false, borderpad: 0, font: written, ...more,
  });
  const numbers = data.panels.flatMap(({ points }) => points.map(({ at }) => at));
  const xRange = roomyRange(numbers);
  const bold = { ...written, weight: /** @type {const} */ ('bold') };
  const names = namesWithin(data.panels.map(({ name }) => name), bold, data.panels.map(({ note }) => panel - beside - Math.ceil(textWidth(note, written)) - 8));
  data.panels.forEach(({ note, points, line }, place) => {
    const [column, row] = [place % across, Math.floor(place / across)];
    const from = left + column * (panel + GAP);
    const top = TOOLBAR_ROOM + row * (TITLE + each + TICKS + GAP);
    const [x0, x1] = [(from + beside) / width, (from + panel) / width];
    const axis = { gridcolor: theme.grid, zeroline: false, linecolor: theme.axisLine, tickfont: written, automargin: false };
    layout[`xaxis${place === 0 ? '' : place + 1}`] = { ...axis, domain: [x0, x1], anchor: axisOf('y', place), range: xRange, nticks: 4, showgrid: false, showline: true };
    // Of the points and the line: the interval of a few samples is so wide that the points would lie flat in it, so it may run out of the panel.
    layout[`yaxis${place === 0 ? '' : place + 1}`] = {
      ...axis, domain: [1 - (top + TITLE + each) / height, 1 - (top + TITLE) / height], anchor: axisOf('x', place), nticks: 4, tickformat: data.value.share ? '~%' : '.1f',
      range: roomyRange([...points.map(({ value }) => value), ...(line?.line ?? [])], data.value.share),
    };
    write(escapeHtml(names[place]), from + beside, top + 2, { font: { ...written, color: theme.textStrong } });
    write(escapeHtml(note), from + panel, top + 2, { xanchor: 'right', font: { ...written, color: theme.textMuted } });
  });
  const middle = TOOLBAR_ROOM + (height - TOOLBAR_ROOM - AXIS_TITLE - EDGE) / 2;
  write(escapeHtml(cutToRoom(viewport.axisNames?.x || numberAxisTitle(data), written, width - left - EDGE)), left + (width - left - EDGE) / 2, height - EDGE - AXIS_TITLE + 2, { xanchor: 'center' });
  write(escapeHtml(cutToRoom(viewport.axisNames?.y || data.value.title, written, height - TOOLBAR_ROOM)), EDGE + textHeight(1, FONT_SIZE) / 2, middle, { xanchor: 'center', yanchor: 'middle', textangle: -90 });
  return layout;
}

/**
 * The samples as they are drawn, one a row, then those left out with why.
 *
 * @param {OverNumber} data
 * @param {{panel: string, value: string}} columns - What the file calls a panel's name and a value
 * @returns {{rows: Object[], columns: string[]}}
 */
export function rowsOverNumber({ number, panels, leftOut }, { panel, value }) {
  // Samples that are a donor's cells at one value of the number are named as the donor is.
  const joined = panels.some(({ points }) => points.some(({ sample, donor = '' }) => donor !== '' && donor !== sample));
  const [before, after] = [[panel, 'sample', ...(joined ? ['donor'] : [])], [value, 'cells', 'line', 'line_low', 'line_high', 'left_out']];
  // A field may be named as another of the columns.
  const followed = [...before, ...after].includes(number) ? `${number}_followed` : number;
  const columns = [...before, followed, ...after];
  const rows = panels.flatMap(({ name, points }) => points.map(point => ({
    [panel]: name, sample: point.sample, donor: point.donor ?? '', [followed]: point.at, [value]: point.value, cells: point.cells,
    line: point.fit?.line ?? '', line_low: point.fit?.low ?? '', line_high: point.fit?.high ?? '', left_out: '',
  })));
  return { columns, rows: [...rows, ...leftOut.map(({ sample, why }) => ({ ...Object.fromEntries(columns.map(column => [column, ''])), sample, left_out: why }))] };
}
