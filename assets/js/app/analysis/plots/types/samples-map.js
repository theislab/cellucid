/**
 * The samples of a study and what explains where they lie, as one figure:
 *
 * - **the samples**: a dot each on the first two components, colored by one
 *   of their fields, a sample far from the rest named (every one, where there
 *   is room and the Names option says so);
 * - **what explains them**: a row a field, a column a component, how much of
 *   it the field tells, in percent, the field that tells most of them all
 *   first; the molecules and the cells of a sample always last;
 * - **what goes together**: the same rows with one another, for two fields
 *   that say the same cannot be told apart in any model.
 *
 * Beside one another where there is room, under one another where there is
 * not, or where the map is the larger for it. The panel draws the first two (`glance`): a person reads there what to
 * do next, and the rest in the expanded view. A row keeps its height whatever
 * the box is, so the box is as high as the rows ask (`samplesMapHeight`). A
 * picture asked for in a lower box shows the rows it has room for, those that
 * tell most, and says how many of them it shows. A cell too small for its
 * number is its color alone, and the key of the colors stays within the map.
 *
 * Data (built by `ui/analysis-types/samples-ui.js` `samplesFigure`):
 *   points      {names, x, y, far: boolean[], hover: string[]}
 *   components  each component's share of the variance
 *   color       {field, values: number[]|null, categories, colors, ofPoints} (`ofPoints`: a category's place, −1 none)
 *   rows        [{name, title, told: number[]}] (NaN: it can tell nothing)
 *   alike       rows × rows
 *
 * @module plots/types/samples-map
 */

import { PlotFactory } from '../plot-factory.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { BasePlot, hoverStyle } from '../plot-base.js';
import { PLOTLY_2D_SCATTER_TRACE_TYPE } from '../plotly-loader.js';
import { placeLabels } from '../../../../utils/label-places.js';
import { TOOLBAR_ROOM, cutToRoom, namesWithin, textHeight, textWidth, widestOf } from '../text-measure.js';
import { cellValues } from '../grid-frame.js';
import { getPlotTheme, plotColorScale } from '../../shared/plot-theme.js';
import { escapeHtml } from '../../../utils/dom-utils.js';
import { formatCount, formatPercent } from '../../../../utils/format-units.js';

/** A row of the two tables, and a title over a part, in px. */
const ROW = 18;
const TITLE = 22;
/** The names of the components under their table, and the axis titles of the map, in px. */
const COMPONENT_NAMES = 18;
const AXIS_TITLE = 20;
/** Between two parts, and at the figure's edges. */
const GAP = 14;
const EDGE = 6;
/** The width from which the parts stand beside one another. */
const BESIDE_FROM = 520;
/** The least and the most height of the map. */
const LEAST_MAP = 180;
const MOST_MAP = 520;
/** The most of a table's width its names take. */
const NAME_SHARE = 0.5;
/** Between a row's name and its first cell. */
const NAME_GAP = 5;
/** The key of the colors, inside the map: a row of names, a name's marker and the room after it, and the scale of a number. */
const KEY_ROW = 19;
const KEY_ENTRY = 46;
const SCALE_HEIGHT = 40;
/** The most of the map's height its key takes; one that asks for more is left to the hover. */
const KEY_SHARE = 0.4;
const FONT_SIZE = 10;
const POINT = 8;
/** The color of a sample without a value of the field. */
const NO_VALUE_COLOR = '#9a9a9a';
const NO_VALUE = 'no value';

/** What the title of a table adds where the box has no room for every row: "13 of 49". */
const someOf = (shown, { length }) => (shown < length ? ` · ${formatCount(shown)} of ${formatCount(length)}` : '');
const alikeTitle = (shown, rows) => `Go together, %${someOf(shown, rows)}`;

const VIEWS = Object.freeze({ all: ['map', 'told', 'alike'], glance: ['map', 'told'], map: ['map'], told: ['told'], alike: ['alike'] });

const font = () => ({ family: getPlotTheme().fontFamily, size: FONT_SIZE });
const partsOf = options => VIEWS[options.view === 'all' && options.glance === true ? 'glance' : options.view];
/** The map's own title: not in the panel, whose selects over the figure say which map it is and what colors it. */
const titleOf = options => (options.glance === true ? 0 : TITLE);
const tableHeight = (part, rows) => TITLE + rows * ROW + (part === 'told' ? COMPONENT_NAMES : 0);
const mapHeightAt = width => Math.min(MOST_MAP, Math.max(LEAST_MAP, Math.round(width * 0.8)));

/**
 * The height, in px, at which the figure's rows have their own at a width.
 *
 * @param {{rows: Object[]}} data
 * @param {{view: string, glance?: boolean}} options
 * @param {number} width
 */
function samplesMapHeight({ rows }, options, width) {
  const parts = partsOf(options);
  const tables = parts.filter(part => part !== 'map');
  const below = tables.reduce((sum, part) => sum + tableHeight(part, rows.length), 0) + GAP * Math.max(0, tables.length - 1);
  if (!parts.includes('map')) return TOOLBAR_ROOM + below + EDGE;
  const title = titleOf(options);
  if (tables.length > 0 && width >= BESIDE_FROM) return TOOLBAR_ROOM + Math.max(LEAST_MAP + title + AXIS_TITLE, below) + EDGE;
  return TOOLBAR_ROOM + title + mapHeightAt(width) + AXIS_TITLE + (tables.length > 0 ? GAP + below : 0) + EDGE;
}

/**
 * Where each part stands, in px from the figure's top left: its marks' box,
 * without its title and names; and how many rows the tables show (`shown`).
 */
function boxesOf({ rows }, options, { width, height }) {
  const parts = partsOf(options);
  const tables = parts.filter(part => part !== 'map');
  const boxes = {};
  /** The height of the tables with so many rows, and the rows they have room for below `from`: one, where there is none. */
  const highAt = count => tables.reduce((sum, part) => sum + tableHeight(part, count) + GAP, 0);
  const rowsBelow = from => Math.max(1, Math.min(rows.length, Math.floor((height - EDGE + GAP - from - highAt(0)) / (ROW * tables.length))));
  let shown = rowsBelow(TOOLBAR_ROOM);
  let top = TOOLBAR_ROOM;
  let left = EDGE;
  if (parts.includes('map')) {
    const from = { left: EDGE + AXIS_TITLE, top: top + titleOf(options) };
    /** The map with `below` px under it, as wide as `right`: never higher than wide, which would draw one component longer than the other. */
    const mapOf = (right, below) => ({ ...from, right, bottom: Math.max(from.top + 1, Math.min(height - EDGE - AXIS_TITLE - below, from.top + right - from.left)) });
    const under = rowsBelow(from.top + LEAST_MAP + AXIS_TITLE + GAP);
    const whole = mapOf(width - EDGE, highAt(under));
    const half = mapOf(Math.round(width / 2) - GAP, 0);
    const beside = tables.length > 0 && width >= BESIDE_FROM && (shown > under || half.bottom > whole.bottom);
    boxes.map = beside ? half : whole;
    if (beside) left = Math.round(width / 2) + GAP;
    else [top, shown] = [boxes.map.bottom + AXIS_TITLE + GAP, under];
  }
  const across = width - EDGE - left;
  const names = Math.min(Math.round(across * NAME_SHARE), Math.ceil(widestOf([...rows.map(({ name }) => name), ...(tables.includes('alike') ? [alikeTitle(shown, rows)] : [])], font())) + NAME_GAP + 3);
  for (const part of tables) {
    boxes[part] = { left: left + names, right: width - EDGE, top: top + TITLE, bottom: top + TITLE + shown * ROW, names };
    top += tableHeight(part, shown) + GAP;
  }
  return { ...boxes, shown };
}

const percent = share => (Number.isFinite(share) ? String(Math.round(share * 100)) : '');
/** "Component 1 · 64 %" */
const componentTitle = (share, at) => `Component ${at + 1} · ${formatPercent(share * 100, 0)}`;

/** A range with room for the dots at its ends, and for what stands under them in `keyShare` of it. */
function paddedRange(values, keyShare = 0) {
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const room = (high - low || 1) * 0.08;
  return [low - room - ((high - low + 2 * room) * keyShare) / (1 - keyShare), high + room];
}

/** The names of the colors' key: the categories with a sample, and that of none. */
function keyNames({ categories, ofPoints }) {
  return [...categories.filter((_, category) => ofPoints.includes(category)), ...(ofPoints.some(category => category < 0) ? [NO_VALUE] : [])];
}

/**
 * The key of the colors in the map's box: its height in px (0: none is drawn
 * there, `left` where it has no room), and of categories how many of its
 * names stand on each of its lines.
 */
function keyOf({ color, components }, options, map) {
  const none = { height: 0, lines: [], left: false };
  if (map === undefined || color === null || options.glance === true || components.length === 0) return none;
  const within = key => (key.height <= (map.bottom - map.top) * KEY_SHARE ? key : { ...none, left: true });
  if (color.values !== null) return within({ ...none, height: SCALE_HEIGHT });
  if ((options.legendPosition ?? 'auto') !== 'auto') return none;
  const lines = [0];
  let used = 0;
  for (const name of keyNames(color)) {
    const entry = textWidth(name, font()) + KEY_ENTRY;
    if (used > 0 && used + entry > map.right - map.left) {
      lines.push(0);
      used = 0;
    }
    lines[lines.length - 1] += 1;
    used += entry;
  }
  return within({ height: lines.length * KEY_ROW + 4, lines, left: false });
}

/** Plotly's name of the legend of a line of the key: a legend of its own wraps at the figure's edge, not at the map's. */
const legendOfLine = line => (line === 0 ? 'legend' : `legend${line + 1}`);

function pointTraces({ points, color }) {
  const shared = { type: PLOTLY_2D_SCATTER_TRACE_TYPE, mode: 'markers', xaxis: 'x', yaxis: 'y', hovertemplate: '%{hovertext}<extra></extra>', hoverlabel: hoverStyle(), cliponaxis: false };
  const line = { width: 0.75, color: getPlotTheme().plotBg };
  const of = (places, name, marker, showlegend) => ({
    ...shared, name: escapeHtml(name), x: places.map(at => points.x[at]), y: places.map(at => points.y[at]), hovertext: places.map(at => points.hover[at]), marker: { size: POINT, line, ...marker }, showlegend,
  });
  const every = points.names.map((_, at) => at);
  if (color === null) return [of(every, 'Samples', { color: getPlotTheme().accent }, false)];
  const none = every.filter(at => (color.values === null ? color.ofPoints[at] < 0 : !Number.isFinite(color.values[at])));
  const held = every.filter(at => !none.includes(at));
  const without = none.length === 0 ? [] : [of(none, NO_VALUE, { color: NO_VALUE_COLOR }, color.values === null)];
  if (color.values !== null) {
    return [of(held, color.field, {
      color: held.map(at => color.values[at]), coloraxis: 'coloraxis',
    }, false), ...without];
  }
  return [
    ...color.categories.flatMap((name, category) => {
      const places = held.filter(at => color.ofPoints[at] === category);
      return places.length === 0 ? [] : [of(places, name, { color: color.colors[category] }, true)];
    }),
    ...without,
  ];
}

/** One of the two tables: a number a cell, where it has room for it, and its color. */
function tableTrace(z, { axis, columns, hover, box, viewport }) {
  const cellBox = { width: (box.right - box.left) / columns.length - 1, height: ROW - 1 };
  return {
    type: 'heatmap', z, x: columns, y: z.map((_, row) => row), xaxis: `x${axis}`, yaxis: `y${axis}`, zmin: 0, zmax: 1, colorscale: plotColorScale('Blues'), showscale: false, xgap: 1, ygap: 1,
    ...cellValues(z.map(row => row.map(percent)), cellBox, viewport),
    hovertext: hover, hovertemplate: '%{hovertext}<extra></extra>', hoverlabel: hoverStyle(), hoverongaps: false, showlegend: false,
  };
}

/** NaN has no color: a cell nothing can be told of. */
const cell = value => (Number.isFinite(value) ? value : null);

const samplesMapDefinition = {
  id: 'samples-map',
  name: 'Samples',
  description: 'Where the samples lie and which of their fields explain it',
  supportedTypes: ['samples'],
  marks: 'groups',
  supportedLayouts: ['single'],
  supportsLegend: true,
  fitTickLabels: () => false,
  defaultOptions: { view: 'all', names: 'far' },

  optionSchema: {
    view: {
      type: 'select',
      label: 'Plot',
      options: [
        { value: 'all', label: 'All three' },
        { value: 'map', label: 'The samples' },
        { value: 'told', label: 'What explains them' },
        { value: 'alike', label: 'Fields that go together' },
      ],
    },
    names: {
      type: 'select',
      label: 'Names',
      options: [
        { value: 'far', label: 'Samples far from the rest' },
        { value: 'all', label: 'Every sample with room' },
        { value: 'none', label: 'None' },
      ],
    },
  },

  /** The box that gives every row its height (`plot-file.js`). */
  leastSize: (data, { width }, options) => ({ width, height: samplesMapHeight(data, { view: 'all', ...options }, width) }),

  /** The same of a panel (`ui/components/plot-room.js`). */
  panelRoom: (data, { width }, options) => ({ height: samplesMapHeight(data, options, width) }),

  buildTraces(data, options, _layoutEngine, viewport) {
    const { components, alike } = data;
    const boxes = boxesOf(data, options, viewport);
    const rows = data.rows.slice(0, boxes.shown);
    const last = rows.length - 1;
    const samples = boxes.map ? pointTraces(data) : [];
    let line = 0;
    let onLine = 0;
    const { lines } = keyOf(data, options, boxes.map);
    for (const trace of samples) {
      if (!trace.showlegend || lines.length < 2) continue;
      if (onLine === lines[line]) [line, onLine] = [line + 1, 0];
      trace.legend = legendOfLine(line);
      onLine += 1;
    }
    return [
      ...samples,
      ...(boxes.told ? [tableTrace(rows.map(({ told }) => told.map(cell)), {
        axis: 2, box: boxes.told, viewport, columns: components.map((_, at) => at),
        hover: rows.map(({ title, told }) => told.map((share, at) => `<b>${escapeHtml(title)}</b><br>${Number.isFinite(share) ? `explains ${formatPercent(share * 100, 1)} of component ${at + 1}` : 'nothing can be told of these samples'}`)),
      })] : []),
      // The half under the diagonal: the other says the same.
      ...(boxes.alike && last > 0 ? [tableTrace(rows.slice(1).map((_, at) => rows.slice(0, last).map((__, column) => (column <= at ? cell(alike[(at + 1) * data.rows.length + column]) : null))), {
        axis: 3, box: boxes.alike, viewport, columns: rows.slice(0, last).map((_, column) => column),
        hover: rows.slice(1).map((row, at) => rows.slice(0, last).map((other, column) => (column <= at ? `<b>${escapeHtml(row.title)}</b><br>and <b>${escapeHtml(other.title)}</b>: ${formatPercent((cell(alike[(at + 1) * data.rows.length + column]) ?? 0) * 100, 1)}` : ''))),
      })] : []),
    ];
  },

  buildLayout(data, options, _layoutEngine, viewport) {
    const { points, components } = data;
    const theme = getPlotTheme();
    const [width, height] = [Math.max(1, viewport.width), Math.max(1, viewport.height)];
    const boxes = boxesOf(data, options, { width, height });
    const rows = data.rows.slice(0, boxes.shown);
    const layout = BasePlot.createLayout({ showLegend: true });
    const written = { ...font(), color: theme.text };
    layout.margin = { l: 0, r: 0, t: 0, b: 0, autoexpand: false };
    layout.annotations = [];
    const domain = (from, to, whole) => [Math.max(0, Math.min(1, from / whole)), Math.max(0, Math.min(1, to / whole))];
    const placed = ({ left, right, top, bottom }) => ({ x: domain(left, right, width), y: domain(height - bottom, height - top, height) });
    /** A line written at a place of the figure, in px. */
    const write = (text, { left, top, color = theme.text, ...more }) => layout.annotations.push({
      text, x: left / width, y: 1 - top / height, xref: 'paper', yref: 'paper', xanchor: 'left', yanchor: 'top', showarrow: false, font: { ...written, color }, borderpad: 0, ...more,
    });
    if (boxes.map) {
      const at = placed(boxes.map);
      const axis = { type: 'linear', showgrid: false, zeroline: true, zerolinecolor: theme.grid, showticklabels: false, ticks: '', showline: true, linecolor: theme.axisLine, mirror: true, automargin: false };
      const [across, down] = [boxes.map.right - boxes.map.left, boxes.map.bottom - boxes.map.top];
      const { height: key, lines, left: unkeyed } = keyOf(data, options, boxes.map);
      const [xRange, yRange] = [paddedRange(points.x), paddedRange(points.y, key / down)];
      layout.xaxis = { ...axis, domain: at.x, anchor: 'y', range: xRange };
      layout.yaxis = { ...axis, domain: at.y, anchor: 'x', range: yRange };
      write(componentTitle(components[0], 0), { left: (boxes.map.left + boxes.map.right) / 2, top: boxes.map.bottom + 4, xanchor: 'center' });
      if (components.length > 1) write(componentTitle(components[1], 1), { left: boxes.map.left - 4, top: (boxes.map.top + boxes.map.bottom) / 2, xanchor: 'right', yanchor: 'middle', textangle: -90 });
      if (titleOf(options) > 0) {
        const title = data.color === null ? data.name : `${data.name}, by ${data.color.field}`;
        write(escapeHtml(cutToRoom(title, font(), boxes.map.right - boxes.map.left)), { left: boxes.map.left, top: boxes.map.top - TITLE + 4, color: theme.textStrong });
      }
      const marks = {
        x: points.x.map(value => ((value - xRange[0]) / (xRange[1] - xRange[0])) * across), y: points.y.map(value => (1 - (value - yRange[0]) / (yRange[1] - yRange[0])) * down), radius: POINT / 2,
      };
      const every = points.names.map((_, place) => place).sort((a, b) => Number(points.far[b]) - Number(points.far[a]) || a - b);
      const named = options.names === 'none' ? [] : options.names === 'all' ? every : every.filter(place => points.far[place]);
      placeLabels(named.map(place => ({
        x: marks.x[place], y: marks.y[place], width: Math.ceil(textWidth(points.names[place], font())) + 4, height: Math.ceil(textHeight(1, FONT_SIZE)),
        over: false,
        lean: { x: (marks.x[place] > across / 2 ? -1 : 1) * Math.SQRT1_2, y: -Math.SQRT1_2 },
      })), marks, { left: 0, top: 0, right: across, bottom: down }).forEach((place, order) => {
        if (place === null) return;
        const point = named[order];
        layout.annotations.push({
          x: points.x[point], y: points.y[point], xref: 'x', yref: 'y', text: escapeHtml(points.names[point]), showarrow: true, arrowhead: 0, arrowwidth: 0.75, standoff: POINT / 2,
          arrowcolor: place.line !== null ? theme.textMuted : 'rgba(0, 0, 0, 0)', ax: place.x - marks.x[point], ay: place.y - marks.y[point],
          font: { ...written, color: points.far[point] ? theme.textStrong : theme.text }, borderpad: 0,
        });
      });
      // Within the map's own box, under its dots: the figure's edges are the tables'.
      if (unkeyed) layout.showlegend = false;
      if (data.color?.values) {
        layout.coloraxis = {
          colorscale: plotColorScale('Viridis'), showscale: key > 0,
          colorbar: {
            orientation: 'h', title: { text: escapeHtml(cutToRoom(data.color.field, font(), across / 2)), side: 'top', font: font() }, thickness: 6, lenmode: 'pixels', len: Math.round(across / 2),
            x: at.x[0], xanchor: 'left', y: at.y[0], yanchor: 'bottom', xpad: 8, ypad: 2, tickfont: font(), nticks: 4, outlinewidth: 0,
          },
        };
      }
      // A line is a legend, the first the highest.
      for (let line = 0; line < Math.max(1, lines.length); line++) {
        layout[legendOfLine(line)] = {
          orientation: 'h', x: at.x[0], xanchor: 'left', y: at.y[0] + (Math.max(0, lines.length - 1 - line) * KEY_ROW) / height, yanchor: 'bottom',
          font: { ...font(), color: theme.legend.text }, bgcolor: theme.legend.bg,
        };
      }
    }
    const table = (axis, box, { title, names, columns }) => {
      const at = placed(box);
      const bare = { type: 'linear', showgrid: false, zeroline: false, ticks: '', showline: false, automargin: false, fixedrange: true };
      layout[`xaxis${axis}`] = { ...bare, domain: at.x, anchor: `y${axis}`, range: [-0.5, columns.length - 0.5], tickmode: 'array', tickvals: columns.map((_, column) => column), ticktext: columns, tickfont: written, tickangle: 0, showticklabels: columns.some(name => name !== '') };
      layout[`yaxis${axis}`] = {
        ...bare, domain: at.y, anchor: `x${axis}`, range: [names.length - 0.5, -0.5], tickmode: 'array', tickvals: names.map((_, row) => row), ticktext: namesWithin(names, font(), box.names - NAME_GAP - 1).map(escapeHtml), tickfont: written, ticks: 'outside', ticklen: NAME_GAP, tickcolor: 'rgba(0, 0, 0, 0)',
      };
      write(title, { left: box.left - box.names, top: box.top - TITLE + 4, color: theme.textStrong });
    };
    if (boxes.told) {
      table(2, boxes.told, { title: `Explains, % of each component${someOf(rows.length, data.rows)}`, names: rows.map(({ name }) => name), columns: components.map((_, at) => String(at + 1)) });
    }
    if (boxes.alike && rows.length > 1) {
      // A column is the row of its place, whose number is not written: the hover names both.
      table(3, { ...boxes.alike, bottom: boxes.alike.top + (rows.length - 1) * ROW }, { title: alikeTitle(rows.length, data.rows), names: rows.slice(1).map(({ name }) => name), columns: rows.slice(0, -1).map(() => '') });
      const across = (boxes.alike.right - boxes.alike.left) / (rows.length - 1);
      const lefts = rows.slice(0, -1).map((_, column) => boxes.alike.left + across * column + 3);
      // Each column's name over its first cell, on the diagonal; none where less than half of it has room: its row says it.
      const names = rows.slice(0, -1).map(({ name }) => name);
      const rooms = lefts.map(left => width - EDGE - left);
      namesWithin(names, font(), rooms).forEach((name, column) => {
        if (textWidth(names[column], font()) > 2 * rooms[column]) return;
        write(escapeHtml(name), { left: lefts[column], top: boxes.alike.top + column * ROW - ROW + 3, color: theme.textMuted });
      });
    }
    return layout;
  },

  async render(data, options, container, layoutEngine) {
    return PlotFactory.render({ definition: this, pageData: data, options, container, layoutEngine });
  },

  /** The samples as they are drawn, one a row. */
  exportCSV({ points, components }) {
    return {
      rows: points.names.map((sample, at) => ({ sample, component_1: points.x[at], component_2: components.length > 1 ? points.y[at] : '' })),
      columns: ['sample', 'component_1', 'component_2'],
      metadata: { plotType: 'samples-map', exportDate: new Date().toISOString() },
    };
  },
};

PlotRegistry.register(samplesMapDefinition);
export default samplesMapDefinition;
