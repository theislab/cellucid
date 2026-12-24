/**
 * @fileoverview The UI of each analysis (`options/analysis-modes.js`), by its
 * mode id: the factory the panel and the analysis windows make it with
 * (`ui/analysis-ui-manager.js`, `ui/analysis-window-manager.js`). What an
 * analysis is (its name, title, row and options) stays in the registry; here
 * is only the code that draws it.
 *
 * @module analysis/ui/analysis-types/factories
 */

import { createCommunicationUI } from './communication-ui.js';
import { createGenomeHeatmapUI } from './genome-heatmap-ui.js';
import { createCompareResultsUI } from './compare-results-ui.js';
import { createCompositionUI } from './composition-ui.js';
import { createCorrelationAnalysisUI } from './correlation-analysis-ui.js';
import { createDEAnalysisUI } from './de-analysis-ui.js';
import { createDetailedAnalysisUI } from './detailed-analysis-ui.js';
import { createDotplotUI } from './dotplot-ui.js';
import { createEnrichmentUI } from './enrichment-ui.js';
import { createGeneSignatureUI } from './gene-signature-ui.js';
import { createGenesPanelUI } from './genes-panel-ui.js';
import { createQuickInsights } from './quick-insights-ui.js';
import { createSamplesUI } from './samples-ui.js';
import { createClonesUI } from './clones-ui.js';

/**
 * @typedef {(options: object) => object} AnalysisFactory - Makes an analysis's UI; `options.container` is where it draws
 */

/** Mode id → its UI's factory. */
export const ANALYSIS_FACTORIES = new Map(/** @type {Array<[string, AnalysisFactory]>} */ ([
  ['genesPanel', createGenesPanelUI],
  ['differential', createDEAnalysisUI],
  ['enrichment', createEnrichmentUI],
  ['compare', createCompareResultsUI],
  ['dotplot', createDotplotUI],
  ['signature', createGeneSignatureUI],
  ['samples', createSamplesUI],
  ['clones', createClonesUI],
  ['composition', createCompositionUI],
  ['communication', createCommunicationUI],
  ['genomeHeatmap', createGenomeHeatmapUI],
  ['simple', createQuickInsights],
  ['detailed', createDetailedAnalysisUI],
  ['correlation', createCorrelationAnalysisUI],
]));

/**
 * The factory of an analysis. An analysis the registry lists and nothing
 * draws is refused here, by name, when the panel starts: its row would open
 * on nothing.
 *
 * @param {{id: string, title: string}} mode - An `ANALYSIS_MODES` entry.
 * @returns {AnalysisFactory}
 */
export function analysisFactoryOf(mode) {
  const factory = ANALYSIS_FACTORIES.get(mode.id);
  if (typeof factory !== 'function') {
    throw Object.assign(new Error(`The analysis "${mode.id}" (${mode.title}) has no UI factory: add it to analysis/ui/analysis-types/factories.js`), { code: 'analysis-ui-factory-missing' });
  }
  return factory;
}
