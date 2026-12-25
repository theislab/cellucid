/**
 * How many genes differ in each comparison of a run of several (each
 * category tested by itself, each group over the reference): a row a
 * comparison, the genes up to the right and those down to the left, each
 * with its number; of any difference among several groups, which has no
 * side, to the right alone. A comparison with none says so, and one that
 * could not be tested too.
 *
 * Beside the bars where there is room, a comparison's name stands above its
 * own where there is not (the panel), so it is read whole. A press on a row
 * opens the comparison (`customdata` holds its row).
 *
 * Data: `{rows: [{name, category, comparison, refused, tested, up, down,
 * strongest}], summary}`: `ui/analysis-types/de-analysis-ui.js`
 * `_countedParts` (`category` or `comparison` null where the run has none),
 * and what its comparisons share, for what their sides are (`changeWords`).
 *
 * @module plots/types/differential-counts
 */

import { PlotFactory } from '../plot-factory.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { BasePlot, hoverStyle } from '../plot-base.js';
import { PLOTLY_2D_SCATTER_TRACE_TYPE } from '../plotly-loader.js';
import { END_GAP, linesOf } from '../axis-titles.js';
import { MARKS_UNDER_NAME, ROW_UNDER_NAME, rowNamesTrace } from '../row-names.js';
import { namesWithin, widestOf } from '../text-measure.js';
import { getPlotTheme, SIDE_PLOT_COLORS } from '../../shared/plot-theme.js';
import { changeWords } from '../../stats/differential-words.js';
import { escapeHtml } from '../../../utils/dom-utils.js';
import { formatCount, formatCountOf } from '../../../../utils/format-units.js';
import { firstSentence } from '../../../../utils/sentences.js';

/** The width from which the names stand beside the bars, and the most of it they take. */
const BESIDE_FROM = 480;
const NAME_SHARE = 0.4;
const NAME_SIZE = 10;
const COUNT_SIZE = 9;
/** Between a bar and its number, and at the plot's edges, in px. */
const GAP = 4;
const EDGE = 5;
/** The room over the bars for what their sides are, on one line or two: a person reads it before the first of a long list. */
const AXIS_ROOM = 26;

const fontOf = size => ({ family: getPlotTheme().fontFamily, size });

/** The height, in px, that gives each comparison its row. */
const differentialCountsHeight = ({ rows }) => rows.length * ROW_UNDER_NAME + EDGE + AXIS_ROOM;

/**
 * Where everything stands at a width: the names, and the counts of the axis
 * with room past the longest bar of each side for its number.
 */
function frameOf({ rows, summary }, width) {
  const words = changeWords(summary);
  const beside = width >= BESIDE_FROM;
  const left = beside ? Math.ceil(Math.min(width * NAME_SHARE, widestOf(rows.map(({ name }) => name), fontOf(NAME_SIZE)) + 14)) : EDGE;
  const roomOf = side => (side === 'down' && words.down === null ? 0 : Math.ceil(widestOf(rows.map(each => formatCount(each[side])), fontOf(COUNT_SIZE))) + 2 * GAP);
  const [down, up] = ['down', 'up'].map(side => ({ most: Math.max(0, ...rows.map(each => each[side])), room: roomOf(side) }));
  const plotWidth = Math.max(1, width - left - EDGE);
  const perPixel = Math.max(1, down.most + up.most) / Math.max(1, plotWidth - down.room - up.room);
  return { beside, left, plotWidth, nameRoom: beside ? left - 10 : plotWidth, range: [-down.most - down.room * perPixel, up.most + up.room * perPixel] };
}

/** What is written of a comparison without a bar, or null. */
const withoutBar = ({ refused, up, down }) => (refused !== null ? 'not tested' : up + down === 0 ? 'none' : null);

function hoverOf({ name, refused, tested, up, down, strongest }, words) {
  const title = `<b>${escapeHtml(name)}</b>`;
  if (refused !== null) return `${title}<br>not tested: ${firstSentence(refused).replace(/\.$/, '').toLowerCase()}`;
  const sides = words.down === null ? `${formatCountOf(up, 'gene')} differ` : `${words.up} ${formatCount(up)}, ${words.down.toLowerCase()} ${formatCount(down)}`;
  return [title, sides, `of ${formatCountOf(tested, 'gene')} tested`, ...(strongest === null ? [] : [`strongest ${escapeHtml(strongest)}`])].join('<br>');
}

const differentialCountsDefinition = {
  id: 'differential-counts',
  name: 'Genes that differ',
  description: 'How many genes differ in each comparison of a run',
  supportedTypes: ['differential_of_several'],
  marks: 'groups',
  supportedLayouts: ['single'],
  supportsLegend: false,
  fitTickLabels: () => false,
  // What a person can write of its axes (`plot-name-options.js`).
  axes: { x: 'name' },
  writesAxisNames: () => true,

  defaultOptions: {},
  optionSchema: {},

  /** The box that gives every comparison its row (`plot-file.js`). */
  leastSize: (data, { width }) => ({ width, height: differentialCountsHeight(data) }),

  /** The same of a panel (`ui/components/plot-room.js`). */
  panelRoom: data => ({ height: differentialCountsHeight(data) }),

  buildTraces(data, _options, _layoutEngine, viewport) {
    const { rows, summary } = data;
    const words = changeWords(summary);
    const frame = frameOf(data, viewport.width);
    const y = rows.map((_, row) => (frame.beside ? row : row + MARKS_UNDER_NAME));
    const number = fontOf(COUNT_SIZE);
    const shared = {
      y, orientation: 'h', type: 'bar', width: frame.beside ? 0.62 : 0.4, customdata: rows.map((_, row) => row),
      hovertext: rows.map(each => hoverOf(each, words)), hovertemplate: '%{hovertext}<extra></extra>', hoverlabel: hoverStyle(),
      textposition: 'outside', textfont: number, cliponaxis: false, showlegend: false,
    };
    const side = (key, sign) => ({
      ...shared, name: words[key], x: rows.map(each => sign * each[key]), marker: { color: SIDE_PLOT_COLORS[key] },
      text: rows.map(each => (each[key] === 0 ? '' : formatCount(each[key]))),
    });
    const bare = rows.flatMap((each, row) => (withoutBar(each) === null ? [] : [{ each, row }]));
    return [
      side('up', 1),
      ...(words.down === null ? [] : [side('down', -1)]),
      ...(bare.length === 0 ? [] : [{
        type: PLOTLY_2D_SCATTER_TRACE_TYPE, mode: 'text', x: bare.map(() => 0), y: bare.map(({ row }) => y[row]),
        text: bare.map(({ each }) => ` ${withoutBar(each)}`), textposition: 'middle right', textfont: number, opacity: 0.7,
        hovertext: bare.map(({ each }) => hoverOf(each, words)), hovertemplate: '%{hovertext}<extra></extra>', hoverlabel: hoverStyle(),
        cliponaxis: false, showlegend: false,
      }]),
      ...(frame.beside ? [] : [rowNamesTrace(rows.map(({ name }) => name), { font: fontOf(NAME_SIZE), x: frame.range[0], room: frame.nameRoom })]),
    ];
  },

  buildLayout(data, _options, _layoutEngine, viewport) {
    const { rows, summary } = data;
    const words = changeWords(summary);
    const theme = getPlotTheme();
    const layout = BasePlot.createLayout({ showLegend: false });
    const frame = frameOf(data, viewport.width);
    const font = fontOf(NAME_SIZE);
    layout.barmode = 'overlay';
    layout.margin = { l: frame.left, r: EDGE, t: AXIS_ROOM, b: EDGE };
    layout.xaxis = {
      type: 'linear', side: 'top', range: frame.range, zeroline: true, zerolinecolor: theme.axisLine, showgrid: false, showticklabels: false, automargin: false, fixedrange: true,
    };
    const across = viewport.axisNames?.x || (words.down === null ? 'Genes that differ' : `← ${words.down}  ·  genes  ·  ${words.up} →`);
    const centre = frame.left + frame.plotWidth / 2;
    // A note, for it stands at the top of its room: Plotly puts the title of an axis without tick labels further over the
    // plot than this room is high, where the plot's own title stands.
    layout.annotations = [{
      xref: 'paper', x: 0.5, xanchor: 'center', yref: 'paper', y: 1, yanchor: 'top', yshift: AXIS_ROOM, showarrow: false, borderpad: 0, borderwidth: 0,
      text: linesOf(across, font, 2 * (Math.min(centre, viewport.width - centre) - END_GAP)).map(escapeHtml).join('<br>'), font: { ...font, color: theme.text },
    }];
    layout.yaxis = {
      type: 'linear', range: [rows.length - 0.5, -0.5], showgrid: false, zeroline: false, automargin: false, ticklabeloverflow: 'allow', fixedrange: true,
      ...(frame.beside
        ? {
          tickmode: 'array', tickvals: rows.map((_, row) => row), ticktext: namesWithin(rows.map(({ name }) => name), font, frame.nameRoom).map(escapeHtml),
          tickfont: { ...font, color: theme.text }, ticks: 'outside', ticklen: 6, tickcolor: 'rgba(0, 0, 0, 0)',
        }
        : { showticklabels: false }),
    };
    return layout;
  },

  async render(data, options, container, layoutEngine) {
    return PlotFactory.render({ definition: this, pageData: data, options, container, layoutEngine });
  },

  /** What the plot shows, a row a comparison: its category and its group over the reference, those the run has. */
  exportCSV({ rows }) {
    const which = ['category', 'comparison'].filter(key => rows.some(row => row[key] !== null));
    return {
      rows: rows.map(({ refused, tested, up, down, strongest, ...row }) => ({ ...Object.fromEntries(which.map(key => [key, row[key]])), genes_tested: tested, up, down, strongest: strongest ?? '', not_tested_because: refused ?? '' })),
      columns: [...which, 'genes_tested', 'up', 'down', 'strongest', 'not_tested_because'],
      metadata: { plotType: 'differential-counts', exportDate: new Date().toISOString() },
    };
  },
};

PlotRegistry.register(differentialCountsDefinition);
export default differentialCountsDefinition;
