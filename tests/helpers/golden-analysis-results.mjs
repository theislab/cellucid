/**
 * The analysis values a session file holds, each restored through the
 * page's own analysis classes, as a page restoring a step of the file
 * restores it: the docked panel's analyses by their panel id
 * (`ANALYSIS_MODES`), each window's by its `modeId`, the settings taken by
 * the analysis's `importSettings` and given back alike by its
 * `exportSettings` (a session holds them as the page exports them), then the
 * result by `importResult` (or, left out, `importLeftOutResult`). Every
 * analysis value any step of any history holds before or after it is read,
 * not only the head's.
 */

import { readHistoryFile } from '../../assets/js/app/session/history-file.js';
import { ANALYSIS_MODES } from '../../assets/js/app/analysis/options/analysis-modes.js';
import { isLeftOutResult } from '../../assets/js/app/analysis/shared/analysis-result-session.js';
import { CommunicationUI } from '../../assets/js/app/analysis/ui/analysis-types/communication-ui.js';
import { GenomeHeatmapUI } from '../../assets/js/app/analysis/ui/analysis-types/genome-heatmap-ui.js';
import { CompositionUI } from '../../assets/js/app/analysis/ui/analysis-types/composition-ui.js';
import { CorrelationAnalysisUI } from '../../assets/js/app/analysis/ui/analysis-types/correlation-analysis-ui.js';
import { DEAnalysisUI } from '../../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js';
import { DetailedAnalysisUI } from '../../assets/js/app/analysis/ui/analysis-types/detailed-analysis-ui.js';
import { DotplotUI } from '../../assets/js/app/analysis/ui/analysis-types/dotplot-ui.js';
import { CompareResultsUI } from '../../assets/js/app/analysis/ui/analysis-types/compare-results-ui.js';
import { EnrichmentUI } from '../../assets/js/app/analysis/ui/analysis-types/enrichment-ui.js';
import { GeneSignatureUI } from '../../assets/js/app/analysis/ui/analysis-types/gene-signature-ui.js';
import { GenesPanelUI } from '../../assets/js/app/analysis/ui/analysis-types/genes-panel-ui.js';
import { SamplesUI } from '../../assets/js/app/analysis/ui/analysis-types/samples-ui.js';
import { ClonesUI } from '../../assets/js/app/analysis/ui/analysis-types/clones-ui.js';
import { QuickInsights } from '../../assets/js/app/analysis/ui/analysis-types/quick-insights-ui.js';
import { CATEGORY_LISTING } from './category-listing.mjs';
import { ONE_MODALITY_GENES } from './one-modality-genes.mjs';
import { everyCellShown } from './every-cell-shown.mjs';

// No result container is mounted: staleness has nothing to dim.
globalThis.HTMLElement ??= class HTMLElement {};

/** The page's analysis class of each panel id (`analysis-types/factories.js` makes each with its container). */
export const ANALYSIS_CLASSES = new Map([
  ['genesPanel', GenesPanelUI],
  ['differential', DEAnalysisUI],
  ['enrichment', EnrichmentUI],
  ['compare', CompareResultsUI],
  ['dotplot', DotplotUI],
  ['signature', GeneSignatureUI],
  ['samples', SamplesUI],
  ['clones', ClonesUI],
  ['composition', CompositionUI],
  ['communication', CommunicationUI],
  ['genomeHeatmap', GenomeHeatmapUI],
  ['simple', QuickInsights],
  ['detailed', DetailedAnalysisUI],
  ['correlation', CorrelationAnalysisUI],
]);

/** Each panel id of `ANALYSIS_MODES` that no class here restores (none, or a new analysis must join the map). */
export const UNRESTORED_MODES = ANALYSIS_MODES.map(mode => mode.id).filter(id => !ANALYSIS_CLASSES.has(id));

/**
 * The golden dataset as the analyses read it: its genes, its categorical obs
 * columns with their categories, no highlight pages; nothing is read to
 * restore a result. Computed results (a Gene signature's score) are none
 * in this browser: a result over one is kept unshown, as the page keeps it.
 */
function goldenDataLayer({ genes, categorical }) {
  const geneSet = new Set(genes);
  return {
    state: everyCellShown(),
    getVariableInfo(type, key) {
      if (type === 'gene_expression') return geneSet.has(key) ? { key } : null;
      if (type === 'categorical_obs') return categorical.has(key) ? { key, categories: categorical.get(key) } : null;
      return null;
    },
    ...CATEGORY_LISTING,
    ...ONE_MODALITY_GENES,
    getPageInfo: () => null,
    getCellCountForPageId: () => 0,
    getPageCells: () => [],
    getPages: () => [],
    getExpressionMatrices: () => ({ choices: [{ value: 'mapped', label: 'Mapped (X)' }], automatic: { counts: { value: 'mapped', name: 'X' }, mapped: { value: 'mapped', name: 'X' } }, reason: null }),
    matrixToRead: matrix => (matrix === 'auto' ? 'mapped' : matrix),
    resolveExpressionMatrix: () => ({ matrix: 'X', read: null, label: 'Mapped (X)' }),
    geneCellsOf: async () => null, geneCellsNow: () => null,
    matrixHoldsCounts: () => true,
    expressionTransformOf: () => ({ normalize: false, log1p: false }),
    testTransformOf: () => ({ normalize: false, log1p: false }),
    runValues: async () => ({ transform: { normalize: false, log1p: false }, sizes: null, key: 'raw', record: null }),
    getGeneKeys: async () => [...genes],
    getGenePlaces: async () => {
      const places = new Map([...genes].map((gene, place) => [gene, place]));
      return gene => places.get(gene);
    },
    getColoringCategoricalField: () => null,
    getAvailableVariables(type) {
      if (type === 'gene_expression') return genes.map(key => ({ key }));
      if (type === 'categorical_obs') return [...categorical].map(([key, categories]) => ({ key, categories, categoryCount: categories.length }));
      return [];
    },
    async ensureObsFieldLoaded(key) { throw new Error(`The column "${key}" was read to restore a result`); },
  };
}

/** The computed data as a page with none of the golden's results made reads it. */
const NO_COMPUTED = {
  value: () => ({ results: [], inputs: {} }),
  statusOf: () => ({ made: false }),
  subscribe: () => () => {},
  arraysRead: () => [],
  arraysOf: () => [],
  codeOfMatrix: () => '',
  partsMissing: () => null,
  read: () => { throw new Error('a restore reads no record'); },
};

/** One analysis restored as the page restores it; why it is refused, or null. */
async function restoreProblem(modeId, { settings, result }, dataset) {
  const UI = ANALYSIS_CLASSES.get(modeId);
  if (UI === undefined) return `names an unknown mode "${modeId}" (the page's ids: ${ANALYSIS_MODES.map(mode => mode.id).join(', ')})`;
  const ui = new UI({ comparisonModule: { computedResults: () => NO_COMPUTED }, dataLayer: goldenDataLayer(dataset), multiVariableAnalysis: {}, container: null });
  // The form and the result are not mounted in node: the settings and the result taken are what is under test.
  ui._renderControls = () => {};
  ui._showResult = async () => {};
  ui._notifications = { error(message) { throw new Error(message); } };
  try {
    ui.importSettings(settings);
    if (result !== null) {
      if (isLeftOutResult(result)) await ui.importLeftOutResult(result);
      else await ui.importResult(result);
    }
  } catch (error) {
    return `is refused: ${error.message}`;
  }
  const exported = JSON.stringify(ui.exportSettings());
  return exported === JSON.stringify(settings) ? null : `is not held as the page exports its settings: ${exported}`;
}

/**
 * Every analysis of a session file a page refuses, or holds as no page
 * exports it, each naming the step and where the analysis is held (none
 * when a page restores them all), and how many analyses were restored.
 *
 * @param {Uint8Array} bytes - A `.cellucid-session` file
 * @param {{genes: string[], categorical: Map<string, string[]>}} dataset - What the file's dataset holds
 * @returns {Promise<{problems: string[], analyses: number, results: number}>}
 */
export async function goldenAnalysisProblems(bytes, dataset) {
  const { history, values } = await readHistoryFile(new Blob([bytes]));
  const problems = [];
  const read = new Set();
  let analyses = 0;
  let results = 0;
  for (const tree of history.histories) {
    for (const step of tree.steps) {
      for (const hash of [step.before?.analysis, step.after?.analysis]) {
        if (hash === undefined || read.has(hash)) continue;
        read.add(hash);
        const value = values.get(hash);
        const held = [
          ...Object.entries(value.docked?.modes ?? {}).map(([modeId, mode]) => ({ where: `the docked panel's "${modeId}"`, modeId, mode })),
          ...value.windows.map((window, index) => ({ where: `window ${index + 1} ("${window.modeId}")`, modeId: window.modeId, mode: window })),
        ];
        for (const { where, modeId, mode } of held) {
          analyses++;
          if (mode.result !== null) results++;
          const problem = await restoreProblem(modeId, mode, dataset);
          if (problem !== null) problems.push(`step ${step.id} of history "${tree.name}", ${where}, ${problem}`);
        }
      }
    }
  }
  return { problems, analyses, results };
}
