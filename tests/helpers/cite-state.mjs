/**
 * A real DataState over a small CITE-seq dataset, its proteins in `obsm` of
 * an AnnData (or a modality of a MuData, with matrices of its own): opened, presented and read as the app does (`anndata://` URLs of the active
 * source), for node contract tests of what a state does with a dataset of
 * two modalities.
 */
import { DataState } from '../../assets/js/app/state/core/data-state.js';
import { ZARR_FORMAT } from '../../assets/js/data/anndata/elements.js';
import { presentStore } from '../../assets/js/data/anndata/open.js';
import { AnnDataReader } from '../../assets/js/data/anndata/reader.js';
import { BaseAnnDataAdapter } from '../../assets/js/data/base-anndata-adapter.js';
import { createInMemoryDimensionManager } from '../../assets/js/data/dimension-manager.js';
import { getDataSourceManager } from '../../assets/js/data/data-source-manager.js';
import { withObsmPayloads } from './anndata-mapping-mocks.mjs';
import { annData, categorical, dense, group, mapping, openStore, stringFrame, strings } from './anndata-store.mjs';

export const N = 9;
export const GENES = ['CD3E', 'CD4', 'MS4A1'];
export const PROTEINS = ['CD3', 'CD4', 'CD8a', 'IgG1_control'];
/** The count of protein `j`, and of gene `j`, in cell `p`. */
export const protein = (p, j) => ((p * 7 + j * 3) % 5) * (j + 1) + 1;
export const gene = (p, j) => (p + j) % 3;
/** Each cell's `width` counts summed. */
export const totalOf = (at, width, p) => Array.from({ length: width }, (_, j) => at(p, j)).reduce((sum, value) => sum + value, 0);

const DATASET_ID = 'cite';
const names = Array.from({ length: N }, (_, i) => `cell-${i}`);
const matrix = (at, width) => dense(Float32Array.from({ length: N * width }, (_, i) => at(Math.floor(i / width), i % width)), [N, width]);

/**
 * @param {import('node:test').TestContext} t - Restores the active source when it ends
 * @param {{layers?: Record<string, (p: number, j: number) => number>|null}} [options] - `layers`: matrices of the
 *   proteins beside their counts, by name, the value of protein `j` in cell `p`: the dataset is then a MuData
 * @returns {Promise<{state: DataState, adapter: BaseAnnDataAdapter, events: Array}>}
 */
export async function citeState(t, { layers = null } = {}) {
  const obs = () => stringFrame(names, { leiden: categorical(Int8Array.from({ length: N }, (_, p) => p % 2), ['a', 'b']) });
  const { root } = await openStore(layers === null ? annData({
    X: matrix(gene, GENES.length),
    obs: obs(),
    var: stringFrame(GENES),
    obsm: mapping({ protein_expression: matrix(protein, PROTEINS.length) }),
    uns: mapping({ protein_names: strings(PROTEINS) }),
  }) : group({
    obs: obs(),
    mod: group({
      rna: annData({ X: matrix(gene, GENES.length), obs: stringFrame(names), var: stringFrame(GENES) }),
      prot: annData({
        X: matrix(protein, PROTEINS.length), obs: stringFrame(names), var: stringFrame(PROTEINS),
        layers: mapping(Object.fromEntries(Object.entries(layers).map(([name, at]) => [name, matrix(at, PROTEINS.length)]))),
      }),
    }, { 'mod-order': ['rna', 'prot'] }),
  }, { 'encoding-type': 'MuData', 'encoding-version': '0.1.0', axis: 0 }));
  const presented = await presentStore(root, { container: 'zarr', layout: 'folder', name: 'cite.zarr' });
  const reader = new AnnDataReader();
  await reader.open(presented.root, { format: ZARR_FORMAT, name: 'cite.zarr' });
  // The reader client's one gene of a batch (`AnnDataReaderClient.getMatrixColumnSparse`).
  reader.getMatrixColumnSparse = async (element, index, options) => (await reader.getMatrixColumnsSparse(element, [index], options))[0];
  const adapter = new BaseAnnDataAdapter(withObsmPayloads(reader));
  await adapter.initialize();
  await adapter.completeMappingCandidates();

  const viewer = new Proxy({ getViewLayout: () => ({ mode: 'grid' }) }, {
    get: (target, property) => (Object.hasOwn(target, property) ? target[property] : () => {}),
  });
  const state = new DataState(viewer, null);
  state.pointCount = N;
  state.dimensionManager = createInMemoryDimensionManager({ positions: new Float32Array(N * 2), dimension: 2 });
  state.activeDimensionLevel = 2;
  state.colorsArray = new Uint8Array(N * 4);
  state.categoryTransparency = new Uint8Array(N).fill(1);
  state.cellVisibilityMask = new Uint8Array(N).fill(1);
  state.obsData = { fields: [] };
  const candidates = adapter.getMappingCandidates();
  state.publishDatasetMapping({ mapping: candidates.defaults, candidates, origin: 'default' });
  await openGenesOf(t, { state, adapter });
  state._resetViewContexts();
  const events = [];
  state.on('field:changed', payload => events.push(payload));
  return { state, adapter, events };
}

/**
 * Give a state the genes of the dataset its adapter opened: the active source
 * of `anndata://` URLs, the runtime a data mapping is applied through, which
 * matrices hold counts, and the mapped modality's genes with their loader.
 *
 * @param {import('node:test').TestContext} t - Restores the active source when it ends
 * @param {{state: DataState, adapter: BaseAnnDataAdapter}} page
 */
export async function openGenesOf(t, { state, adapter }) {
  const manager = getDataSourceManager();
  const previous = { activeSource: manager.activeSource, activeDatasetId: manager.activeDatasetId };
  t.after(() => Object.assign(manager, previous));
  manager.activeSource = { getType: () => 'anndata', datasetId: DATASET_ID, getAdapter: () => adapter };
  manager.activeDatasetId = DATASET_ID;
  state.setMappingRuntime({
    getBaseUrl: () => `anndata://${DATASET_ID}/`,
    createVectorFieldManager: () => null,
    resetGeneAnalysis: () => {},
    getConnectivityGraph: () => null,
    replaceConnectivityGraph: () => {},
  });
  await state.adoptMappingCandidates(await adapter.completeMappingCandidates());
  const { geneList, varFieldLoader } = await state.mappingVarLoaderOf(state.getDataMapping());
  state.setVarFieldLoader(varFieldLoader);
  state.initVarData(geneList);
  // Its genes have their loaders now: the mapping changes by the state's own path, which a compute page stands in for without them.
  for (const method of ['applyDataMapping', 'rebindMappedArrays']) if (Object.hasOwn(state, method)) delete state[method];
}

/** Load the gene (or the feature) `key` in the view in focus and color by it. */
export async function showGene(state, key) {
  await state.openFeatures([key]);
  const index = state.varData.fields.findIndex(field => field.key === key);
  const field = await state.ensureVarFieldLoaded(index, { silent: true });
  state.setActiveVarField(index);
  return field;
}
