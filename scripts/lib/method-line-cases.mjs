/**
 * @fileoverview The lines of every method of Compute, as `compute.result`
 * answers them, in the runs they are proved in: chains of steps on a
 * dataset, each chain on the dataset as its file opens. A step's line is
 * written from the options a run resolved and from what it read
 * (`methods/lines.js` `inputsRead`), as a recipe holds them.
 *
 * A chain is of one language, its steps' references' (Python, or R for
 * miloR's and scry's lines), and loads the packages its steps' references
 * name (`referencePackage`): `scripts/generate-method-lines.py` runs every
 * chain where those packages are installed, and
 * `tests/compute-method-lines-contract.test.mjs` holds the lines to the ones
 * it ran. Run as a program, this module prints the chains as JSON, which is
 * how the Python script reads them.
 *
 * @module scripts/lib/method-line-cases
 */

import { pathToFileURL } from 'node:url';

import { inputOfRole, referenceLanguage, referenceOf, referencePackage, resolvedParams } from '../../assets/js/app/compute/methods/define-method.js';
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
 * (with the values a run resolves), of what it read; `before`, lines of the
 * same language that put the object where the case starts; `holds`, an
 * expression of it that is true once the lines ran. `reference`: the
 * language of its lines and the package they load (null: none to load).
 */
function step(method, asked, inputs, holds, before = []) {
  const declared = methodOf(method);
  const recipe = { inputs: Object.entries(inputs).map(([role, input]) => ({ role, ...input })) };
  for (const { role } of recipe.inputs) if (inputOfRole(declared, role) === undefined) throw new TypeError(`Method '${method}' has no input '${role}'.`);
  const params = resolvedParams(declared, asked, null);
  const code = declared.code(params, inputsRead(recipe, id => RESULTS[id]));
  const reference = referenceOf(declared, params);
  return { method, before, code, holds, reference: { language: referenceLanguage(reference), package: referencePackage(reference) } };
}

/**
 * A chain as the script runs it: its language, the one of every step's
 * reference, and the packages they load, each by the name its lines call it
 * (`{scanpy: 'sc'}`), beside the chain's `needs`.
 */
function chain({ id, dataset, needs, steps }) {
  const languages = new Set(steps.map(({ reference }) => reference.language));
  if (languages.size !== 1) throw new TypeError(`Chain '${id}' mixes the languages ${[...languages].join(' and ')}: a chain's lines run in one interpreter.`);
  const packages = Object.fromEntries(steps.flatMap(({ reference }) => (reference.package === null ? [] : [[reference.package.name, reference.package.as]])));
  return { id, dataset, language: [...languages][0], packages, needs, steps: steps.map(({ reference, ...rest }) => rest) };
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

/** A gene list of Pancreas' endocrine markers, by another case and with a name it does not hold, as a person may type it. */
const ENDOCRINE_GENES = Object.freeze({ name: 'Endocrine', genes: ['ins2', 'Gcg', 'Sst', 'Ppy', 'Ghrl', 'NOTAGENE'] });
/** A recipe's gene list: the genes found, as the dataset names them, and those it does not hold. */
const ENDOCRINE_FOUND = Object.freeze({ gene_list: { name: 'Endocrine', genes: ['Ins2', 'Gcg', 'Sst', 'Ppy', 'Ghrl'] }, gene_list_missing: ['NOTAGENE'] });
const scored = key => `"${key}" in adata.obs and np.isfinite(adata.obs["${key}"]).all()`;
const genesScore = (asked, holds, inputs = matrix(), before = []) => step('score-genes', { gene_list: ENDOCRINE_GENES, ...ENDOCRINE_FOUND, ...asked }, { ...inputs, genes: read('var', null) }, holds, before);
/** The cell cycle's lists as a recipe holds them: the genes found of Tirosh's, as the dataset names them, and those it does not. */
const cycleOf = (s, sMissing, g2m, g2mMissing) => ({
  s_genes: { name: 'S phase (Tirosh 2016)', genes: s }, s_genes_missing: sMissing, g2m_genes: { name: 'G2/M phase (Tirosh 2016)', genes: g2m }, g2m_genes_missing: g2mMissing,
});
const PHASES = 'set(adata.obs["phase"]) <= {"G1", "S", "G2M"} and np.isfinite(adata.obs["S_score"]).all()';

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

/** A batch planted in Pancreas: every other cell, so the batches mix everywhere. */
const batches = 'adata.obs["batch"] = pd.Categorical(np.where(np.arange(adata.n_obs) % 2, "a", "b"))';
/** Batch mixing's own neighbors, as a run makes them first: three times the perplexity and one, under their own name. */
const mixingNeighbors = (perplexity, cells = 'all', data = cells === 'all' ? 'adata' : 'subset') => step(
  'neighbors', { n_neighbors: 3 * perplexity + 1, key_added: 'batch_mixing_neighbors', cells }, { rep: read('obsm', 'X_pca') },
  `${data}.obsp["batch_mixing_neighbors_distances"].shape[0] == ${data}.n_obs`,
);
/** Batch mixing of the planted batch, of its own neighbors made first (and of `labels`, a cell type field, where given). */
const mixing = (asked, holds, labels = {}) => step(
  'batch-mixing', { batch_key: 'batch', ...asked },
  { graph: read('obsp', 'batch_mixing_neighbors_distances', MADE, { directed: true }), batch: read('obs', 'batch'), ...labels }, holds,
);
/**
 * scib's scaled index (0 to 1) is over a half for the planted batch, mixed
 * everywhere, and for Pancreas' types, apart (its cLISI is scaled the other
 * way: 1 where a cell's neighbors are of its type).
 */
const mixed = name => `0.5 < ${name} <= 1`;

/**
 * Eight samples planted in Pancreas, as R: the odd ones of the condition
 * `stim`, the even ones of `ctrl`, the ninth sample of a third condition
 * no test compares, and a covariate (the first four samples and the rest)
 * that decides no condition.
 */
const PLANTED_SAMPLES = Object.freeze([
  'planted <- (seq_len(ncol(sce)) - 1) %% 9',
  'sce$sample <- factor(paste0("s", planted))',
  'sce$condition <- factor(ifelse(planted == 8, "other", ifelse(planted %% 2 == 1, "stim", "ctrl")))',
  'sce$batch <- factor(ifelse(planted < 4, "first", "second"))',
]);
const COMPARED = Object.freeze({ field: 'condition', categories: ['ctrl', 'stim'] });
const enrichment = (asked, holds, before = []) => step(
  'condition-enrichment', { condition: COMPARED, sample_key: 'sample', ...asked },
  {
    distances: read('obsp', 'condition_enrichment_neighbors_distances', MADE, { directed: true }), graph: read('obsp', 'condition_enrichment_neighbors_connectivities', MADE),
    rep: read('obsm', 'X_pca'), condition: read('obs', 'condition'), ...(asked.sample_key === false ? {} : { samples: read('obs', 'sample') }),
    ...(typeof asked.covariate === 'string' ? { covariate: read('obs', asked.covariate) } : {}),
  },
  holds, before,
);
/** What miloR's test answers: a row a neighbourhood, of the samples of the two conditions compared. */
const TESTED = 'nrow(res) == ncol(miloR::nhoods(milo)) && all(c("logFC", "PValue", "SpatialFDR") %in% names(res)) && nrow(design) == 8';

/**
 * The chains. `needs`: the packages a chain loads beside its steps'
 * references, the dataset's opener (scanpy and anndata; R's
 * SingleCellExperiment) and their own dependencies: what a reference calls
 * only for some of its options (igraph, scikit-misc, and scikit-image, which
 * Scrublet finds its threshold with when none is given), each by the name it
 * is imported by.
 *
 * @type {ReadonlyArray<ReturnType<typeof chain>>}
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
    id: 'cells mapped onto a reference', dataset: 'pancreas', needs: [], steps: [
      step('ingest', { reference: 'pancreas reference', values: 'log1p', reference_values: 'log1p', target_sum: 10000, n_pcs: 30, labels: ['clusters'], embedding: 'X_umap' },
        { ...matrix(), 'labels.0': read('obs', 'clusters'), embedding: read('obsm', 'X_umap') },
        '"clusters" in adata.obs and adata.obsm["X_umap"].shape == (adata.n_obs, 2)',
        ['adata_ref = adata[::2].copy()', 'adata = adata[1::2].copy()', 'del adata.obs["clusters"]', 'del adata.obsm["X_umap"]']),
      step('ingest', { reference: 'pancreas reference', values: 'log1p', reference_values: 'log1p', target_sum: 10000, n_pcs: 20, labels: ['clusters'], embedding: false, cells: SOME },
        { ...matrix(), 'labels.0': read('obs', 'clusters') }, subset('"clusters" in adata.obs'),
        // scanpy's ingest reads a reference's X_umap with the curve its UMAP recorded: one with neither places nothing.
        ['adata_ref = adata[::2].copy()', 'del adata_ref.obsm["X_umap"]']),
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
    id: 'the graph tools: purity, propagation and agreement of labelings, and a layout\'s quality', dataset: 'pancreas', needs: [], steps: [
      step('label-purity', { labels: 'clusters' }, { labels: read('obs', 'clusters'), ...graph('connectivities') }, 'adata.obs["clusters_purity"].dropna().between(0, 1).all() and adata.obs["clusters_purity"].notna().sum() > 3600'),
      step('label-propagation', { labels: 'clusters', unlabeled: { field: 'clusters', categories: ['Ngn3 low EP'] } },
        { labels: read('obs', 'clusters'), unlabeled: read('obs', 'clusters'), ...graph('connectivities') },
        'adata.obs["clusters_propagated"].notna().sum() > 3600 and "Ngn3 low EP" not in adata.obs["clusters_propagated"].cat.categories and adata.obs["clusters_propagated_confidence"].dropna().between(0, 1).all()'),
      step('label-agreement', { labels: 'clusters', reference: 'clusters_coarse' }, { labels: read('obs', 'clusters'), reference: read('obs', 'clusters_coarse') },
        'adata.uns["clusters_vs_clusters_coarse_agreement"]["ari"] > 0.5 and adata.obs["clusters_vs_clusters_coarse_agreement"].sum() > 0'),
      step('label-agreement', { labels: 'clusters', reference: 'clusters_coarse', matching: 'majority', key_added: 'majority' }, { labels: read('obs', 'clusters'), reference: read('obs', 'clusters_coarse') },
        'adata.obs["clusters_vs_clusters_coarse_agreement_majority"].all()'),
      step('layout-quality', { split: true }, { embedding: read('obsm', 'X_umap'), graph: read('obsp', 'layout_quality_neighbors_distances', MADE, { directed: true }) },
        'adata.obs["umap_quality"].between(0, 1).all() and adata.obs["umap_torn"].between(0, 1).all() and adata.obs["umap_crushed"].between(0, 1).all()',
        ['sc.pp.neighbors(adata, n_neighbors=15, use_rep="X_pca", key_added="layout_quality_neighbors")']),
      step('layout-quality', { cells: SOME }, { embedding: read('obsm', 'X_umap_3d'), graph: read('obsp', 'distances', FILE, { directed: true }) },
        subset('subset.obs["umap_3d_quality"].between(0, 1).all()'), ['sc.pp.neighbors(adata, n_neighbors=15, use_rep="X_pca")']),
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
    id: 'Palantir, and gene trends along its lineages', dataset: 'pancreas', needs: [], steps: [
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
    id: 'Palantir\'s results of other keys', dataset: 'pancreas', needs: [], steps: [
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
    id: 'gene trends along one lineage', dataset: 'pancreas', needs: [], steps: [
      step('diffmap', {}, graph('connectivities'), HOLDS.diffmap),
      dpt({}, graph('connectivities')),
      trends({ pseudotime: 'dpt_pseudotime', lineages: ['all'] }, { ...selected, pseudotime: read('obs', 'dpt_pseudotime', MADE) }, 'all', [marked]),
      trends({ pseudotime: 'X_diffmap[1]', lineages: ['all'], matrix: 'layer:counts', cells: SOME }, { ...matrix('layers', 'counts'), ...selected, pseudotime: read('obsm', 'X_diffmap', MADE, { columns: [1, 2] }) }, 'all', ['adata.layers["counts"] = adata.X.copy()']),
    ],
  },
  {
    id: 'Palantir of some of the cells', dataset: 'pancreas', needs: [], steps: [
      step('palantir-diffmap', { cells: SOME, n_eigs: 5 }, { rep: read('obsm', 'X_pca') }, subset('adata.obsm["DM_EigenVectors_multiscaled"].shape[1] == 4')),
      step('palantir-diffmap', {}, { rep: read('obsm', 'X_pca') }, '"DM_EigenVectors_multiscaled" in adata.obsm'),
      step('palantir', { cells: SOME, root: CELL }, { ...root, ...diffusion }, subset(HOLDS.palantir)),
    ],
  },
  {
    id: 'a gene list scored by UCell, by scanpy\'s module score, and the cell cycle', dataset: 'pancreas', needs: [], steps: [
      genesScore({ flavor: 'ucell', values: 'stored', max_rank: 1500 }, scored('Endocrine')),
      genesScore({ flavor: 'module', values: 'normalized_log1p', target_sum: 10000, key_added: 'module' }, scored('module')),
      // Of the values the line before made: as stored now.
      step('score-genes-cell-cycle', { ...cycleOf(['Mcm5', 'Pcna', 'Cenpu'], ['MCM2'], ['Cdk1', 'Top2a', 'Fam64a'], ['NDC80']), values: 'stored' }, { ...matrix(), s: read('var', null), g2m: read('var', null) }, PHASES),
    ],
  },
  {
    id: 'a gene list\'s mean z-score, mean and median', dataset: 'pancreas', needs: [], steps: [
      genesScore({ flavor: 'mean_z', values: 'log1p' }, scored('Endocrine')),
      genesScore({ flavor: 'mean', values: 'stored', key_added: 'mean' }, scored('mean')),
      genesScore({ flavor: 'median', values: 'stored', key_added: 'median' }, scored('median')),
    ],
  },
  {
    id: 'the cell cycle of counts, and a gene list of a layer of some of the cells', dataset: 'pbmc', needs: [], steps: [
      step('score-genes-cell-cycle', { ...cycleOf(['MCM5', 'PCNA', 'TYMS'], [], ['CDK1', 'TOP2A', 'MKI67', 'CENPF'], []), values: 'normalized_log1p', target_sum: 10000 },
        { ...matrix(), s: read('var', null), g2m: read('var', null) }, PHASES),
      {
        ...step('score-genes', { gene_list: { name: 'T cells', genes: ['CD3E', 'CD3D', 'IL7R'] }, gene_list_missing: [], values: 'stored', matrix: 'layer:counts', cells: { field: 'sample', categories: ['a'] } },
          { ...matrix('layers', 'counts'), genes: read('var', null) }, `${subset(scored('T cells'))} and subset.n_obs < adata.n_obs`),
        before: [samples, 'adata.layers["counts"] = adata.X.copy()'],
      },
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
    // scanpy normalizes the matrix it reads in place: the counts are kept in a layer first, which the second step reads.
    id: 'size factors of counts, and of a layer of some of the cells without the highly expressed genes', dataset: 'pbmc', needs: [], steps: [
      step('normalize-total', { target_sum: 10000 }, matrix(), 'np.isfinite(adata.obs["size_factor"]).all() and adata.obs["size_factor"].max() > 0',
        ['adata.layers["counts"] = adata.X.copy()', samples]),
      step('normalize-total', {
        target_sum: 2471.5, exclude_highly_expressed: true, max_fraction: 0.1, key_added: 'sf_kept', matrix: 'layer:counts', cells: { field: 'sample', categories: ['a'] },
      }, matrix('layers', 'counts'), '"sf_kept" in subset.obs and subset.n_obs < adata.n_obs and subset.obs["sf_kept"].max() > 0'),
    ],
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
    id: 'doublets by a sample field, and as one sample with its threshold given', dataset: 'pbmc', needs: ['skimage'], steps: [
      {
        ...step('scrublet', { batch_key: 'sample' }, { ...matrix(), samples: read('obs', 'sample') },
          'adata.uns["scrublet"]["batched_by"] == "sample" and sorted(adata.uns["scrublet"]["batches"]) == ["a", "b"] and adata.obs["doublet_score"].notna().all()'),
        before: [samples],
      },
      step('scrublet', { batch_key: false, threshold: 0.3, n_prin_comps: 20 }, matrix(), 'adata.uns["scrublet"]["threshold"] == 0.3 and "batches" not in adata.uns["scrublet"]'),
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
  {
    id: 'the dendrogram of a labeling on a stored latent', dataset: 'pancreas', needs: [], steps: [
      step('dendrogram', { groupby: 'clusters' }, { ...groups, rep: read('obsm', 'X_pca') }, 'adata.uns["dendrogram_clusters"]["linkage"].shape == (7, 4) and len(adata.uns["dendrogram_clusters"]["categories_ordered"]) == 8'),
      step(
        'dendrogram', { groupby: 'clusters', n_pcs: 10, cor_method: 'kendall', linkage_method: 'average', key_added: 'mine' },
        { ...groups, rep: read('obsm', 'X_pca', FILE, { columns: [0, 10] }) },
        'adata.uns["mine"]["cor_method"] == "kendall" and adata.uns["mine"]["linkage_method"] == "average" and adata.uns["mine"]["linkage"].shape == (7, 4)',
      ),
    ],
  },
  {
    id: 'batch mixing of a planted batch, and of cell types in some of the cells', dataset: 'pancreas', needs: [], steps: [
      { ...mixingNeighbors(30), before: [batches] },
      mixing({}, mixed('ilisi')),
      mixingNeighbors(10, SOME),
      mixing({ perplexity: 10, label_key: 'clusters', use_rep: 'X_pca', cells: SOME }, `${mixed('ilisi')} and ${mixed('clisi')}`, { labels: read('obs', 'clusters') }),
    ],
  },
  {
    id: 'condition enrichment across planted samples, with a covariate, and with no samples', dataset: 'pancreas', needs: [], steps: [
      enrichment({}, TESTED, PLANTED_SAMPLES),
      enrichment({ covariate: 'batch', prop: 0.2, n_pcs: 20 }, `${TESTED} && identical(colnames(design), c("sample", "batch", "condition"))`),
      enrichment({ sample_key: false }, 'length(logratio) == ncol(miloR::nhoods(milo)) && all(is.finite(logratio))'),
    ],
  },
].map(chain));

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.stdout.write(JSON.stringify(CHAINS));
