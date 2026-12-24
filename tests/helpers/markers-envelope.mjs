/**
 * Marker genes results as the analysis exports them (`genes-panel-ui.js`
 * `_exportResult`, with its provenance), and the `analysis` value that holds
 * them: what "Save AnnData with this state…" writes as scanpy's
 * `uns['rank_genes_groups']` (`app/history/exports/anndata-copy.js`).
 */
import { createResultEnvelope } from '../../assets/js/app/analysis/shared/analysis-result-session.js';
import { MARKER_OPTIONS } from '../../assets/js/app/analysis/options/marker-options.js';
import { goldenCodeOf } from './golden-code.mjs';

export const f32 = values => Float32Array.from(values);
export const f64 = values => Float64Array.from(values);

/**
 * A Marker genes result over three genes: groups A and B tested against the
 * rest (or against `reference`), C not tested. In A gene 2 has no test and
 * gene 1 ranks first; in B genes 0 and 1 tie.
 *
 * It read X, the mapped matrix, as stored, and undid the log1p its file records; `metadata` says otherwise.
 *
 * @param {string[]} genes - Three genes of the dataset
 * @param {{metadata?: Object, cells?: Object, groups?: string[], reference?: string|null, scores?: Float32Array[]|null}} [options]
 */
export function markersEnvelope(genes, { metadata = {}, cells = { digest: 'open-cells', open: 600, of: 600 }, groups = ['A', 'B', 'C'], reference = null, scores = null } = {}) {
  const tested = name => name !== groups[2] && name !== reference;
  const stats = {
    genes: [...genes],
    groups: groups.map((name, index) => ({
      groupId: `category:${JSON.stringify(name)}`, groupName: name, cellCount: [100, 200, 50][index], color: '#000000',
      tested: tested(name), small: false, smallFate: null, reference: name === reference,
    })),
    scoresByGroup: scores ?? [f32([1, 3, 0]), f32([2, 2, 5]), f32([0, 0, 0])],
    pValuesByGroup: [f64([0.1, 0.01, Number.NaN]), f64([0.2, 0.3, 0.001]), f64([Number.NaN, Number.NaN, Number.NaN])],
    adjustedPValuesByGroup: [f64([0.15, 0.03, Number.NaN]), f64([0.3, 0.3, 0.003]), f64([Number.NaN, Number.NaN, Number.NaN])],
    log2FoldChangeByGroup: [f32([0.5, 2, 0]), f32([1, -1, 4]), f32([0, 0, 0])],
    meanInGroupByGroup: [f32([1, 2, 0]), f32([1, 1, 3]), f32([0, 0, 0])],
    pctInByGroup: [f32([50, 25, 0]), f32([10, 20, 30]), f32([0, 0, 0])],
    pctRefByGroup: [f32([5, 10, 0]), f32([40, 50, 60]), f32([0, 0, 0])],
    aurocByGroup: [f32([0.6, 0.9, Number.NaN]), f32([0.5, 0.5, 0.99]), f32([Number.NaN, Number.NaN, Number.NaN])],
    genesTestedByGroup: [2, 3, 0],
  };
  const meta = {
    groupBy: 'cell_type', matrix: 'mapped', matrixLabel: 'Mapped (X)', matrixRead: { matrix: 'X', modality: null }, counts: false, values: null, geneSample: null, unreadGroups: [],
    method: 'wilcox', pConvention: 'exact', correction: 'bh', foldChange: { mode: 'log1p', base: null, by: 'record' },
    grouping: { field: 'cell_type', columns: [{ key: 'cell_type', modality: null }], categories: [...groups] },
    groupCategories: groups.map((_, index) => index),
    donors: null,
    ...metadata,
  };
  const envelope = createResultEnvelope('markers', { stats, metadata: meta });
  const provenance = {
    dataset: 'history-golden', cells: { ...cells, method: null, seed: null }, genesReadFor: null, genesBy: null, mapping: null, values: null, pages: [], visible: null, options: {},
    arrays: [], code: goldenCodeOf('markers'),
  };
  return { ...envelope, provenance };
}

/**
 * The analyses value with these results: the first docked, the rest in windows, each under Marker genes' panel id
 * (`ANALYSIS_MODES`). Its settings are none: the copy reads an analysis value's results alone.
 */
export function analysesValue(...results) {
  const [docked, ...windows] = results;
  const panel = MARKER_OPTIONS.id;
  return {
    windows: windows.map(result => ({ modeId: panel, headerTitle: 'Marker genes', settings: {}, result })),
    docked: docked === undefined ? null : { modes: { [panel]: { settings: {}, result: docked } } },
  };
}
