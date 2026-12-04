/**
 * @fileoverview The lines of every method of Compute, as `compute.result`
 * answers them, in the runs they are proved in: chains of steps on a
 * dataset, each chain on the dataset as its file opens. A step's line is
 * written from the options a run resolved and from what it read
 * (`methods/lines.js` `inputsRead`), as a recipe holds them.
 *
 * `scripts/generate-method-lines.py` runs every chain, and
 * `tests/compute-method-lines-contract.test.mjs` holds the lines to the ones
 * it ran. Run as a program, this module prints the chains as JSON, which is
 * how the Python script reads them.
 *
 * @module scripts/lib/method-line-cases
 */

import { pathToFileURL } from 'node:url';

import { resolvedParams } from '../../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../../assets/js/app/compute/methods/index.js';
import { inputsRead } from '../../assets/js/app/compute/methods/lines.js';

/** Where an input is from: the file, or a computed result (`RECORDED`: a neighbors result, with its record beside it). */
const FILE = Object.freeze({ file: 'the dataset' });
const MADE = Object.freeze({ result: 'made' });
const RECORDED = Object.freeze({ result: 'neighbors' });
const RESULTS = Object.freeze({ made: { recipe: { keys: {} } }, neighbors: { recipe: { keys: { neighbors: 'neighbors' } } } });

const read = (slot, key, from = FILE, rest = {}) => ({ slot, key, modality: null, from, columns: null, ...rest });
const graph = (key, from = FILE, rest = {}) => ({ graph: read('obsp', key, from, rest) });
const matrix = (slot = 'X', key = null) => ({ matrix: read(slot, key) });

/**
 * A step: the method's lines at the options that are not at their default
 * (with the values a run resolves), of what it read; `before`, Python that
 * puts the object where the case starts; `holds`, a Python expression that
 * is true once the lines ran.
 */
function step(method, asked, inputs, holds, before = []) {
  const declared = methodOf(method);
  const recipe = { inputs: Object.entries(inputs).map(([role, input]) => ({ role, ...input })) };
  for (const { role } of recipe.inputs) if (!declared.inputs.some(input => input.role === role)) throw new TypeError(`Method '${method}' has no input '${role}'.`);
  const code = declared.code(resolvedParams(declared, asked, null), inputsRead(recipe, id => RESULTS[id]));
  return { method, before, code, holds };
}

/** What each method writes, as `holds`. */
const HOLDS = Object.freeze({
  umap: 'adata.obsm["X_umap"].shape[0] == adata.n_obs and "umap" in adata.uns',
  diffmap: 'adata.obsm["X_diffmap"].shape == (adata.n_obs, 15) and "diffmap_evals" in adata.uns',
  dpt: 'np.nanmax(adata.obs["dpt_pseudotime"].replace(np.inf, np.nan)) == 1',
  paga: 'adata.uns["paga"]["pos"].shape[1] == 2 and "clusters_sizes" in adata.uns',
  leiden: 'adata.obs["leiden"].nunique() > 2',
  palantir: 'adata.obs["palantir_pseudotime"].max() == 1 and adata.obs["palantir_pseudotime"].min() == 0',
  'draw-graph': 'adata.obsm["X_draw_graph_fa"].shape == (adata.n_obs, 2) and adata.uns["draw_graph"]["params"]["layout"] == "fa"',
});

/** The file holds no neighbors record, no result of this session: what a chain takes away so a step meets a file as it opens. */
const noRecord = (key = 'neighbors') => [`adata.uns.pop("${key}", None)`];
const DUCTAL = Object.freeze({ field: 'clusters', category: 'Ductal', cell: null });
const CELL = Object.freeze({ field: 'clusters', category: 'Ductal', cell: 561 });
const ENDOCRINE = Object.freeze({ field: 'clusters', categories: ['Alpha', 'Beta', 'Delta', 'Epsilon'] });
const SOME = Object.freeze({ field: 'clusters', categories: ['Ductal', 'Ngn3 low EP', 'Ngn3 high EP', 'Pre-endocrine'] });
const subset = expression => expression.replaceAll('adata', 'subset');
const diffmapOf = (components = 'X_diffmap', evals = 'diffmap_evals', from = MADE) => ({ diffmap: read('obsm', components, from, { keys: { components, evals } }) });
const root = { root: read('obs', 'clusters') };
const groups = { groups: read('obs', 'clusters') };
const CLUSTERS = Object.freeze({ groups: 'clusters' });
const own = (key = 'connectivities') => `adata.obsp["mine"] = adata.obsp["${key}"]`;

/** Palantir's diffusion maps under its own keys. */
const diffusion = { diffusion: read('obsm', 'DM_EigenVectors', MADE, { keys: { components: 'DM_EigenVectors', multiscaled: 'DM_EigenVectors_multiscaled', evals: 'DM_EigenValues' } }) };
const dpt = (asked, inputs, before, holds = HOLDS.dpt) => step('dpt', { root: DUCTAL, ...asked }, { ...root, ...diffmapOf(), ...inputs }, holds, before);
const palantirMaps = () => step('palantir-diffmap', {}, { rep: read('obsm', 'X_pca') }, 'adata.obsm["DM_EigenVectors_multiscaled"].shape[0] == adata.n_obs');
const trends = (asked, inputs, lineage, before = []) => step(
  'gene-trends', { values: 'lognorm', target_sum: 10000, ...asked }, { ...matrix(), ...inputs },
  `trends_of.varm["gene_trends_${lineage}"].shape[0] == trends_of.n_vars`, before,
);
/** The density of `basis`, by `groupby` where given: the recipe's embedding, its groups and its dimensions (2 unless asked). */
const density = (asked, basis, groupby, holds, before = []) => step(
  'embedding-density', { dimensions: 2, ...asked, basis, groupby }, { embedding: read('obsm', basis), groups: read('obs', groupby) }, holds, before,
);
/** A t-SNE from its own neighbors, made in the run (their distances), of the latent `rep` at its `columns`. */
const tsne = (asked, rep, holds, before = [], columns = null) => step(
  'tsne', asked, { graph: read('obsp', 'tsne_neighbors_distances', MADE, { directed: true }), rep: read('obsm', rep, FILE, { columns }) }, holds, before,
);
const marked = 'adata.var["highly_variable"] = np.arange(adata.n_vars) < 60';
const selected = { genes: read('var', 'highly_variable', MADE) };
const METRICS = Object.freeze({
  total_counts: 'total_counts', log1p_total_counts: 'log1p_total_counts', log1p_n_genes_by_counts: 'log1p_n_genes_by_counts',
  'pct_counts_in_top.20': 'pct_counts_in_top_20_genes', 'total_counts_qc.mt': 'total_counts_mt', 'pct_counts_qc.mt': 'pct_counts_mt',
});
const metrics = { metrics: read('obs', 'total_counts', MADE, { keys: METRICS }) };
const families = { families: read('var', null) };
const qc = (asked = {}, inputs = {}, holds = 'adata.obs["pct_counts_mt"].max() <= 100 and "pct_counts_in_top_20_genes" in adata.obs') => step('qc-metrics', asked, { ...matrix(), ...families, ...inputs }, holds);
const flags = (asked, inputs, before = [], data = 'adata') => step('qc-flags', asked, { ...metrics, ...inputs }, `${data}.obs["outlier"].sum() > 0 and "mt_outlier" in ${data}.obs`, before);
const genesBy = (flavor, asked, holds = 'adata.var["highly_variable"].sum() > 100', inputs = matrix()) => step('highly-variable-genes', { flavor, n_top_genes: 2000, ...asked }, inputs, holds);
const mask = { mask: read('var', 'highly_variable', MADE) };
const pca = (asked, inputs = {}, holds = 'adata.obsm["X_pca"].shape == (adata.n_obs, 50)') => step('pca', { values: 'log1p', target_sum: 10000, ...asked }, { ...matrix(), ...mask, ...inputs }, holds);
const samples = 'adata.obs["sample"] = pd.Categorical(np.where(np.arange(adata.n_obs) % 2, "a", "b"))';

/**
 * The chains. `needs`: the Python packages a chain imports beside scanpy
 * and its own dependencies.
 *
 * @type {ReadonlyArray<{id: string, dataset: 'pancreas'|'pbmc', needs: string[], steps: ReturnType<typeof step>[]}>}
 */
export const CHAINS = Object.freeze([
  {
    id: 'the stored graph of a file with no neighbors record', dataset: 'pancreas', needs: [], steps: [
      step('diffmap', {}, graph('connectivities'), HOLDS.diffmap),
      dpt({}, graph('connectivities'), noRecord()),
      // Cellucid's diffusion map has a row of NaN for a cell with no edge: the root is the one scanpy's map gives.
      dpt({}, graph('connectivities'), ['found = root', 'adata.obsm["X_diffmap"][np.asarray(adata.obsp["connectivities"].sum(axis=1)).ravel() == 0] = np.nan'], `${HOLDS.dpt} and root == found and np.isnan(adata.obsm["X_diffmap"]).any()`),
      dpt({ root: CELL }, graph('connectivities'), noRecord(), `${HOLDS.dpt} and adata.obs["cellucid_original_position"].iloc[adata.uns["iroot"]] == 561`),
      step('umap', {}, graph('connectivities'), HOLDS.umap, noRecord()),
      step('umap', { init_pos: 'spectral', n_components: 3, key_added: 'X_mine' }, graph('connectivities'), 'adata.obsm["X_mine"].shape == (adata.n_obs, 3)', noRecord()),
    ],
  },
  {
    id: 'groups of the stored graph of a file with no neighbors record', dataset: 'pancreas', needs: ['igraph'], steps: [
      step('leiden', {}, graph('connectivities'), HOLDS.leiden),
      step('paga', CLUSTERS, { ...groups, ...graph('connectivities') }, HOLDS.paga),
      step('umap', { init_pos: 'paga' }, { ...graph('connectivities'), paga: read('uns', 'paga', MADE, { keys: { paga: 'paga' } }) }, HOLDS.umap, noRecord()),
      step('umap', { init_pos: 'paga', n_components: 3 }, { ...graph('connectivities'), paga: read('uns', 'paga', MADE, { keys: { paga: 'paga' } }) }, 'adata.obsm["X_umap"].shape[1] == 3', noRecord()),
      step('umap', { init_pos: 'paga' }, { ...graph('connectivities'), paga: read('uns', 'paga_2', FILE, { keys: { paga: 'paga_2' } }) }, HOLDS.umap, [...noRecord(), 'adata.uns["paga_2"] = adata.uns.pop("paga")', 'del adata.uns["paga_2"]["pos"]']),
    ],
  },
  {
    id: 'ForceAtlas2 of the stored graph from each start', dataset: 'pancreas', needs: ['igraph', 'fa2_modified'], steps: [
      step('draw-graph', { maxiter: 100 }, { ...graph('connectivities'), rep: read('obsm', 'X_pca') }, HOLDS['draw-graph'], noRecord()),
      step('draw-graph', { init_pos: 'spectral', n_components: 3, maxiter: 50 }, graph('connectivities'), 'adata.obsm["X_draw_graph_fa_3d"].shape[0] == adata.n_obs and "draw_graph_3d" in adata.uns', noRecord()),
      step('draw-graph', { key_added: 'mine', theta: 1.2, maxiter: 50 }, { ...graph('connectivities'), rep: read('obsm', 'X_pca', FILE, { columns: [0, 30] }) }, '"mine" in adata.obsm and "mine" in adata.uns', noRecord()),
      step('paga', CLUSTERS, { ...groups, ...graph('connectivities') }, HOLDS.paga),
      step('draw-graph', { init_pos: 'paga', maxiter: 50 }, { ...graph('connectivities'), paga: read('uns', 'paga', MADE, { keys: { paga: 'paga' } }) }, HOLDS['draw-graph'], noRecord()),
    ],
  },
  {
    id: 'a stored graph of its own key', dataset: 'pancreas', needs: [], steps: [
      step('diffmap', {}, graph('mine'), HOLDS.diffmap, [own()]),
      dpt({}, graph('mine'), noRecord('mine')),
      step('umap', {}, graph('mine'), HOLDS.umap, noRecord('mine')),
    ],
  },
  {
    id: 'groups of a stored graph of its own key', dataset: 'pancreas', needs: ['igraph'], steps: [
      step('paga', CLUSTERS, { ...groups, ...graph('mine') }, HOLDS.paga, [own()]),
      step('leiden', {}, graph('mine'), HOLDS.leiden, noRecord('mine')),
    ],
  },
  {
    id: 'a stored graph named as a neighbors result names one, without its record', dataset: 'pancreas', needs: [], steps: [
      step('diffmap', {}, graph('near_connectivities'), HOLDS.diffmap, ['adata.obsp["near_connectivities"] = adata.obsp["connectivities"]']),
      dpt({}, graph('near_connectivities'), noRecord('near')),
      step('umap', {}, graph('near_connectivities'), HOLDS.umap, noRecord('near')),
    ],
  },
  {
    id: 'neighbors with a name of their own, and a diffusion map of other keys', dataset: 'pancreas', needs: [], steps: [
      step('neighbors', { key_added: 'near', n_pcs: 20 }, { rep: read('obsm', 'X_pca', FILE, { columns: [0, 20] }) }, 'adata.uns["near"]["connectivities_key"] == "near_connectivities"'),
      step('umap', {}, graph('near_connectivities', RECORDED), HOLDS.umap),
      step('diffmap', {}, graph('near_connectivities', RECORDED), HOLDS.diffmap),
      dpt({}, { ...graph('near_connectivities', RECORDED), ...diffmapOf('X_diffmap_2', 'diffmap_evals_2') }, ['adata.obsm["X_diffmap_2"], adata.uns["diffmap_evals_2"] = adata.obsm.pop("X_diffmap"), adata.uns.pop("diffmap_evals")']),
    ],
  },
  {
    id: 'groups of the distances of neighbors', dataset: 'pancreas', needs: ['igraph'], steps: [
      step('neighbors', { key_added: 'near' }, { rep: read('obsm', 'X_pca') }, '"near_distances" in adata.obsp'),
      step('paga', CLUSTERS, { ...groups, ...graph('near_distances', RECORDED, { directed: true }) }, HOLDS.paga),
      step('leiden', { resolution: 0.5 }, graph('near_connectivities', RECORDED), 'adata.obs["leiden_r0.5"].nunique() > 2'),
      step('neighbors', {}, { rep: read('obsm', 'X_pca') }, '"distances" in adata.obsp'),
      step('paga', CLUSTERS, { ...groups, ...graph('distances', FILE, { directed: true }) }, HOLDS.paga),
      step('paga', CLUSTERS, { ...groups, ...graph('apart', FILE, { directed: true }) }, HOLDS.paga, ['adata.obsp["apart"] = adata.obsp["distances"]']),
    ],
  },
  {
    id: 'some of the cells', dataset: 'pancreas', needs: [], steps: [
      step('neighbors', { cells: SOME }, { rep: read('obsm', 'X_pca') }, subset('"distances" in adata.obsp and adata.n_obs < 3696')),
      step('diffmap', { cells: SOME }, graph('connectivities'), subset(HOLDS.diffmap)),
      step('umap', { cells: 'visible' }, graph('connectivities'), subset(HOLDS.umap), ['visible_cells = adata.obs_names[::2]']),
      step('umap', { cells: 'page:Ducts' }, graph('connectivities'), subset(HOLDS.umap), ['page_cells = adata.obs_names[::3]']),
    ],
  },
  {
    id: 'a pseudotime of some of the cells', dataset: 'pancreas', needs: [], steps: [
      step('diffmap', {}, graph('connectivities'), HOLDS.diffmap),
      dpt({ cells: SOME }, graph('connectivities'), noRecord(), subset(HOLDS.dpt)),
      dpt({ cells: SOME, root: CELL }, graph('connectivities'), noRecord(), `${subset(HOLDS.dpt)} and subset.obs["cellucid_original_position"].iloc[subset.uns["iroot"]] == 561`),
      dpt({ cells: SOME, root: CELL }, graph('connectivities'), ['del adata.obs["cellucid_original_position"]'], subset(HOLDS.dpt)),
    ],
  },
  {
    id: 'groups of some of the cells', dataset: 'pancreas', needs: ['igraph'], steps: [
      step('leiden', { cells: SOME }, graph('connectivities'), subset(HOLDS.leiden)),
      step('paga', { ...CLUSTERS, cells: SOME }, { ...groups, ...graph('connectivities') }, subset(HOLDS.paga)),
    ],
  },
  {
    id: 'the density of cells in embeddings of 2 and 3 dimensions', dataset: 'pancreas', needs: [], steps: [
      density({}, 'X_umap', null, 'adata.obs["umap_density"].min() == 0 and adata.uns["umap_density_params"]["covariate"] is None'),
      density({ groupby: 'clusters' }, 'X_umap', 'clusters', 'adata.uns["umap_density_clusters_params"] == {"covariate": "clusters", "components": [1, 2]}'),
      density({ dimensions: 3, groupby: 'clusters' }, 'X_umap_3d', 'clusters', 'adata.uns["umap_3d_density_clusters_params"]["components"] == [1, 2, 3] and adata.obs["umap_3d_density_clusters"].between(0, 1).all()'),
      density({}, 'flat', null, '"flat_density" in adata.obs', ['adata.obsm["flat"] = adata.obsm["X_umap"].copy()']),
      density({ key_added: 'crowding', cells: SOME }, 'X_umap', null, 'subset.obs["crowding"].max() == 1 and "crowding_params" in subset.uns'),
    ],
  },
  {
    id: 't-SNE from neighbors of its own', dataset: 'pancreas', needs: [], steps: [
      tsne({}, 'X_pca', 'adata.obsm["X_tsne"].shape == (adata.n_obs, 2) and adata.uns["tsne"]["params"]["perplexity"] == 30'),
      tsne({ perplexity: 10, learning_rate: 800, random_state: 3, key_added: 'X_mine' }, 'X_pca', 'adata.obsm["X_mine"].shape == (adata.n_obs, 2) and adata.uns["X_mine"]["params"]["learning_rate"] == 800', [], [0, 30]),
      tsne({ cells: SOME }, 'X_pca', subset('adata.obsm["X_tsne"].shape == (adata.n_obs, 2)')),
    ],
  },
  {
    id: 'Palantir, and gene trends along its lineages', dataset: 'pancreas', needs: ['palantir'], steps: [
      palantirMaps(),
      step('palantir', { root: DUCTAL }, { ...root, ...diffusion }, HOLDS.palantir),
      // Cellucid's maps hold a row of NaN for a cell with no edge, on which Palantir's own search stops: its line leaves it out.
      step('palantir', { root: CELL, terminal_states: ENDOCRINE }, { ...root, ...diffusion, terminals: read('obs', 'clusters') }, [
        `${HOLDS.palantir} and adata.obsm["palantir_fate_probabilities"].shape[1] == 4`,
        'adata.obs["palantir_pseudotime"][:4].isna().all() and adata.obs["palantir_pseudotime"].notna().sum() == adata.n_obs - 4',
      ].join(' and '), ['for k in ("DM_EigenVectors", "DM_EigenVectors_multiscaled"): adata.obsm[k] = np.where(np.arange(adata.n_obs)[:, None] < 4, np.nan, adata.obsm[k])']),
      trends({ pseudotime: 'palantir_pseudotime', lineages: ['Alpha', 'Beta', 'Delta', 'Epsilon'] }, { ...selected, pseudotime: read('obs', 'palantir_pseudotime', MADE) }, 'Beta', [marked]),
    ],
  },
  {
    id: 'Palantir\'s results of other keys', dataset: 'pancreas', needs: ['palantir'], steps: [
      palantirMaps(),
      step('palantir', { root: CELL, terminal_states: ENDOCRINE }, {
        ...root, terminals: read('obs', 'clusters'),
        diffusion: read('obsm', 'DM_EigenVectors_2', MADE, { keys: { components: 'DM_EigenVectors_2', multiscaled: 'DM_EigenVectors_multiscaled_2', evals: 'DM_EigenValues_2' } }),
      }, HOLDS.palantir, ['for k in ("DM_EigenVectors", "DM_EigenVectors_multiscaled"): adata.obsm[k + "_2"] = adata.obsm.pop(k)']),
      trends({ pseudotime: 'palantir_pseudotime_2', lineages: ['Alpha', 'Beta', 'Delta', 'Epsilon'], use_mask: false, values: 'stored' }, { genes: read('var', null), pseudotime: read('obs', 'palantir_pseudotime_2', MADE) }, 'Alpha', [
        'adata.obs["palantir_pseudotime_2"] = adata.obs.pop("palantir_pseudotime")', 'adata.obsm["palantir_fate_probabilities_2"] = adata.obsm.pop("palantir_fate_probabilities")',
        'adata = adata[:, :40].copy()',
      ]),
    ],
  },
  {
    id: 'gene trends along one lineage', dataset: 'pancreas', needs: ['palantir'], steps: [
      step('diffmap', {}, graph('connectivities'), HOLDS.diffmap),
      dpt({}, graph('connectivities')),
      trends({ pseudotime: 'dpt_pseudotime', lineages: ['all'] }, { ...selected, pseudotime: read('obs', 'dpt_pseudotime', MADE) }, 'all', [marked]),
      trends({ pseudotime: 'X_diffmap[1]', lineages: ['all'], matrix: 'layer:counts', cells: SOME }, { ...matrix('layers', 'counts'), ...selected, pseudotime: read('obsm', 'X_diffmap', MADE, { columns: [1, 2] }) }, 'all', ['adata.layers["counts"] = adata.X.copy()']),
    ],
  },
  {
    id: 'Palantir of some of the cells', dataset: 'pancreas', needs: ['palantir'], steps: [
      step('palantir-diffmap', { cells: SOME, n_eigs: 5 }, { rep: read('obsm', 'X_pca') }, subset('adata.obsm["DM_EigenVectors_multiscaled"].shape[1] == 4')),
      step('palantir-diffmap', {}, { rep: read('obsm', 'X_pca') }, '"DM_EigenVectors_multiscaled" in adata.obsm'),
      step('palantir', { cells: SOME, root: CELL }, { ...root, ...diffusion }, subset(HOLDS.palantir)),
    ],
  },
  {
    id: 'QC of counts', dataset: 'pbmc', needs: [], steps: [
      qc(),
      flags({ per_sample: false, mt_percent: 8 }, {}),
      flags({ per_sample: true, mt_percent: 8 }, { groups: read('obs', 'sample') }, [samples]),
      flags({ per_sample: false, mt_percent: 8, cells: { field: 'sample', categories: ['a'] } }, {}, [], 'subset'),
      qc({ qc_vars: [], percent_top: [], matrix: 'layer:counts' }, matrix('layers', 'counts'), '"total_counts" in adata.obs'),
    ].map((each, at) => (at === 4 ? { ...each, before: ['adata.layers["counts"] = adata.X.copy()'] } : each)),
  },
  {
    id: 'QC of raw counts, the gene names in a column', dataset: 'pbmc', needs: [], steps: [
      { ...qc({ matrix: 'raw' }, { ...matrix('raw'), families: read('var', 'symbol') }, 'raw.obs["pct_counts_mt"].max() > 0'), before: ['adata.var["symbol"] = adata.var_names.astype(str)', 'adata.raw = adata', 'adata = adata[:, :500].copy()'] },
    ],
  },
  {
    id: 'a selection by seurat, PCA and what follows it', dataset: 'pbmc', needs: [], steps: [
      genesBy('seurat', { target_sum: 10000 }),
      pca({ values: 'stored', scale: false }, {}),
      step('neighbors', {}, { rep: read('obsm', 'X_pca', MADE) }, 'adata.uns["neighbors"]["params"]["method"] == "umap"'),
      step('umap', {}, graph('connectivities', RECORDED), HOLDS.umap),
      step('diffmap', {}, graph('connectivities', RECORDED), HOLDS.diffmap),
      dpt({ root: { field: 'sample', category: 'a', cell: null } }, graph('connectivities', RECORDED), [samples]),
      dpt({ root: { field: 'sample', category: 'b', cell: 12 } }, graph('connectivities', RECORDED), [], `${HOLDS.dpt} and adata.uns["iroot"] == 12`),
    ],
  },
  {
    id: 'clusters and groups of the neighbors of counts', dataset: 'pbmc', needs: ['igraph'], steps: [
      genesBy('seurat', { target_sum: 10000 }),
      pca({ values: 'stored', scale: false }, {}),
      step('neighbors', {}, { rep: read('obsm', 'X_pca', MADE) }, '"distances" in adata.obsp'),
      step('leiden', {}, graph('connectivities', RECORDED), HOLDS.leiden),
      step('paga', { groups: 'leiden' }, { groups: read('obs', 'leiden', MADE), ...graph('distances', RECORDED, { directed: true }) }, '"pos" in adata.uns["paga"] and "leiden_sizes" in adata.uns'),
    ],
  },
  {
    id: 'a selection by cell_ranger with batches, and PCA of scaled values', dataset: 'pbmc', needs: [], steps: [
      { ...genesBy('cell_ranger', { target_sum: 10000, batch_key: 'sample' }, undefined, { ...matrix(), batches: read('obs', 'sample') }), before: [samples] },
      pca({ values: 'stored', scale: true, n_comps: 20 }, {}, 'adata.obsm["X_pca"].shape[1] == 20'),
    ],
  },
  {
    id: 'a selection by seurat\'s cut-offs', dataset: 'pbmc', needs: [], steps: [genesBy('seurat', { target_sum: 10000, n_top_genes: null })],
  },
  {
    id: 'a selection by Pearson residuals of a layer, and its PCA', dataset: 'pbmc', needs: [], steps: [
      { ...genesBy('pearson_residuals', { matrix: 'layer:counts' }, undefined, matrix('layers', 'counts')), before: ['sc.pp.filter_genes(adata, min_cells=20)', 'adata.layers["counts"] = adata.X.copy()'] },
      pca({ values: 'pearson', theta: 100, clip: 30, zero_center: false, matrix: 'layer:counts', n_comps: 10 }, matrix('layers', 'counts'), 'adata.obsm["X_pca"].shape[1] == 10'),
    ],
  },
  {
    id: 'a selection by seurat_v3, and PCA of every gene', dataset: 'pbmc', needs: ['skmisc'], steps: [
      { ...genesBy('seurat_v3', {}), before: ['sc.pp.filter_genes(adata, min_cells=200)'] },
      pca({ use_mask: false, zero_center: false, n_comps: 10, key_added: 'X_mine' }, { mask: read('var', null) }, 'adata.obsm["X_mine"].shape[1] == 10'),
    ],
  },
  {
    id: 'a selection and PCA of raw counts of some of the cells', dataset: 'pbmc', needs: [], steps: [
      { ...genesBy('seurat', { target_sum: 10000, matrix: 'raw', cells: { field: 'sample', categories: ['a'] } }, 'subset.var["highly_variable"].sum() > 100', matrix('raw')), before: [samples, 'adata.raw = adata', 'adata = adata[:, :500].copy()'] },
      pca({ matrix: 'raw', use_mask: false, n_comps: 5, cells: { field: 'sample', categories: ['a'] } }, { ...matrix('raw'), mask: read('raw.var', null) }, 'subset.obsm["X_pca"].shape[1] == 5 and subset.n_vars > 500'),
    ],
  },
]);

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.stdout.write(JSON.stringify(CHAINS));
