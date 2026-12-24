/**
 * A dataset of two modalities opened and published as the page does it, its
 * genes mapped and its surface proteins beside them (`rna`, `prot`), and an
 * analysis over it whose run and settings a test calls without a page.
 */

import assert from 'node:assert/strict';

import { dense, group, stringFrame, strings } from './anndata-store.mjs';
import { plantedDataset } from './compute-page.mjs';
import { ANALYSIS_CLASSES } from './golden-analysis-results.mjs';
import { installComputeOn, openActive, publish } from './published-page.mjs';

const { DataLayer } = await import('../../assets/js/app/analysis/data/data-layer.js');
const { createMultiVariableAnalysis } = await import('../../assets/js/app/analysis/stats/multi-variable-analysis.js');
const { createComputedData } = await import('../../assets/js/app/compute/computed-data.js');
const { CancellableJob } = await import('../../assets/js/app/jobs/cancellable-job.js');

export const CELLS = 240;
/** `CD4` names a gene and a protein; `CD3` and `CD8` a protein alone. */
export const GENES = ['CD3E', 'CD4', 'MS4A1', 'LYZ', 'NKG7', 'GNLY'];
export const PROTEINS = ['CD3', 'CD4', 'CD8'];
/** The counts of the cells, a cell's after another's. */
export const GENE_COUNTS = Float32Array.from({ length: CELLS * GENES.length }, (_, at) => (at * 7 + (at % GENES.length) * 3) % 5);
export const PROTEIN_COUNTS = Float32Array.from({ length: CELLS * PROTEINS.length }, (_, at) => (at * 5) % 7);

/**
 * @param {import('node:test').TestContext} t
 * @param {{raw?: string[]}} [options] - The genes of a `raw` beside `X`, which is then the mapped matrix: a cell's count of the `at`-th is `at`
 */
export async function openTwoModalities(t, { raw } = {}) {
  const source = plantedDataset({
    n: CELLS, genes: GENES, latent: false,
    obsm: { protein_expression: dense(PROTEIN_COUNTS, [CELLS, PROTEINS.length]) },
    uns: { protein_names: strings(PROTEINS) },
    X: dense(GENE_COUNTS, [CELLS, GENES.length]),
    ...(raw === undefined ? {} : {
      stored: tree => ({ ...tree, children: { ...tree.children, raw: group({ X: dense(Float32Array.from({ length: CELLS * raw.length }, (_, at) => at % raw.length), [CELLS, raw.length]), var: stringFrame(raw) }) } }),
    }),
  });
  const opened = await openActive(t, source, 'two-modalities');
  const state = await publish(opened);
  const adapter = opened.getAdapter();
  const computed = createComputedData({ state, getAdapter: () => adapter });
  const { act } = await installComputeOn(t, { state, computed, adapter, datasetKey: 'two-modalities' });
  await state.adoptMappingCandidates(await adapter.completeMappingCandidates());
  assert.equal(state.getDataMapping().modality, 'rna');
  const layer = new DataLayer(state, { enableNotifications: false });
  t.after(() => layer.destroy?.());
  return { state, layer, act };
}

/** The analysis of a mode (`ANALYSIS_MODES`), without a form or a result on a page. */
export function analysisOf(layer, mode) {
  const comparisonModule = { dataLayer: layer, computedResults: () => ({ value: () => ({ results: [] }), subscribe: () => () => {}, arraysOf: () => [], arraysRead: () => [], codeOfMatrix: () => '' }), getUI: () => null, onResultChange: () => () => {}, announceResult() {} };
  const ui = new (ANALYSIS_CLASSES.get(mode.id))({ comparisonModule, dataLayer: layer, multiVariableAnalysis: createMultiVariableAnalysis(layer), container: null });
  ui._isCurrentAnalysisRequest = () => true;
  ui._registerAnalysisInvalidationCleanup = () => {};
  ui._showProvisional = async () => {};
  ui._notifications = { info() {}, warning() {}, error() {}, success() {} };
  return ui;
}

/** Its run, with the options it holds: the result, which it then holds too. */
export async function runOf(ui, mode) {
  const options = ui._optionsTaken();
  const job = new CancellableJob({ title: mode.title, notifyAfterMs: Infinity, failureNotice: false, notifications: { success: () => null } });
  const result = await ui._runAnalysisImpl(options, 1, job, ui._cellsNow(options));
  ui._lastResult = result;
  ui._resultInputs = { options: structuredClone(options), provenance: await ui._currentProvenance(options, null) };
  return result;
}
