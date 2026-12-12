/**
 * Every plot type, listed once: importing this module registers each
 * (`PlotRegistry`), in the order the analysis panel offers them (its
 * menus list a data kind's types in the order they registered). The panel
 * imports it whole (`comparison-module.js`); a picture loads it on demand
 * (`plot-picture.js` `plotTypes`).
 *
 * @module plots/types/index
 */

import barplot from './barplot.js';
import boxplot from './boxplot.js';
import violinplot from './violinplot.js';
import histogram from './histogram.js';
import pieplot from './pieplot.js';
import densityplot from './densityplot.js';
import heatmap from './heatmap.js';
import volcanoplot from './volcanoplot.js';
import scatterplot from './scatterplot.js';
import geneHeatmap from './gene-heatmap.js';
import compositionBars from './composition-bars.js';
import dotplot from './dotplot.js';

/** Every plot type's definition, in the order they register. */
export const PLOT_TYPES = Object.freeze([
  barplot, boxplot, violinplot, histogram, pieplot, densityplot, heatmap, volcanoplot, scatterplot, geneHeatmap, compositionBars, dotplot,
]);
