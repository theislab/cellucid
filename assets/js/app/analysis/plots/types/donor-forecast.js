/**
 * How much a study of more donors would find, as a curve: the share of the
 * genes tested in which a change of the size asked for would be found, by
 * the samples a group, with today's samples marked on it.
 *
 * Data: a forecast (`stats/donor-forecast.js` `DonorForecast`) with what was
 * asked of it, `{forecast, asked: {change, threshold}}`.
 *
 * @module plots/types/donor-forecast
 */

import { PlotFactory } from '../plot-factory.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { BasePlot, hoverStyle } from '../plot-base.js';
import { PLOTLY_2D_SCATTER_TRACE_TYPE } from '../plotly-loader.js';
import { getPlotTheme } from '../../shared/plot-theme.js';
import { escapeHtml } from '../../../utils/dom-utils.js';
import { forecastAxes, sampledWords } from '../../stats/donor-forecast.js';

const donorForecastDefinition = {
  id: 'donor-forecast',
  name: 'Enough donors?',
  description: 'The share of the genes in which a change would be found, by the samples a group',
  supportedTypes: ['differential'],
  // What one mark stands for (`plot-picture.js` `marksOf`).
  marks: 'groups',
  supportedLayouts: ['single'],
  supportsLegend: false,
  fitTickLabels: () => false,
  // What a person can write of its axes (`plot-name-options.js`).
  axes: { x: 'limits', y: 'limits' },

  defaultOptions: {},
  optionSchema: {},

  buildTraces({ forecast }) {
    const theme = getPlotTheme();
    const base = { type: PLOTLY_2D_SCATTER_TRACE_TYPE, showlegend: false, hoverlabel: hoverStyle() };
    const of = forecast.paired ? 'pairs' : 'a group';
    return [
      {
        ...base, mode: 'lines+markers', x: [...forecast.curve.donors], y: [...forecast.curve.share],
        line: { width: 2, color: theme.accent }, marker: { size: 4, color: theme.accent },
        hovertemplate: `%{x} ${of}: %{y:.1%}<extra></extra>`,
      },
      {
        ...base, mode: 'markers+text', x: [forecast.at], y: [forecast.today], cliponaxis: false,
        marker: { size: 10, color: theme.textStrong, line: { width: 1.5, color: theme.plotBg } },
        text: ['now'], textposition: 'bottom right', textfont: { family: theme.fontFamily, size: 10, color: theme.textStrong },
        hovertemplate: `${escapeHtml(sampledWords(forecast))}, now: %{y:.1%}<extra></extra>`,
      },
    ];
  },

  buildLayout({ forecast, asked }) {
    const theme = getPlotTheme();
    const layout = BasePlot.createLayout({ showLegend: false });
    const tickfont = { family: theme.fontFamily, size: 10, color: theme.textMuted };
    const title = { family: theme.fontFamily, size: 10, color: theme.text };
    const words = forecastAxes(forecast, asked);
    const { donors, share } = forecast.curve;
    const most = Math.max(forecast.today, ...share);
    layout.margin = { l: 10, r: 14, t: 14, b: 10 };
    layout.xaxis = {
      type: 'linear', range: [Math.min(donors[0], forecast.at) - 0.5, donors.at(-1) + 0.5], tickformat: ',d', nticks: 7, showgrid: false, zeroline: false,
      automargin: true, tickfont, title: { text: words.donors, font: title, standoff: 6 },
    };
    layout.yaxis = {
      range: [0, Math.min(1.02, most * 1.12)], tickformat: most < 0.05 ? '.1%' : '.0%', nticks: 6, gridcolor: theme.grid, zeroline: true, zerolinecolor: theme.axisLine,
      automargin: true, tickfont, title: { text: words.share, font: title, standoff: 6 },
    };
    return layout;
  },

  async render(data, options, container, layoutEngine) {
    return PlotFactory.render({ definition: this, pageData: data, options, container, layoutEngine });
  },

  exportCSV({ forecast, asked }) {
    const rows = [
      { samples: forecast.at, now: true, share_found: forecast.today },
      ...forecast.curve.donors.map((donors, place) => ({ samples: donors, now: false, share_found: forecast.curve.share[place] })),
    ];
    return {
      rows: rows.map(row => ({ ...row, fold_change: asked.change, p_below: asked.threshold, genes: forecast.genes })),
      columns: ['samples', 'now', 'share_found', 'fold_change', 'p_below', 'genes'],
      metadata: { plotType: 'donor-forecast', exportDate: new Date().toISOString() },
    };
  },
};

PlotRegistry.register(donorForecastDefinition);
export default donorForecastDefinition;
