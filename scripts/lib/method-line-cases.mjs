/**
 * @fileoverview The lines of every method of Compute, as `compute.result`
 * answers them, in the runs they are proved in: chains of steps on a
 * dataset, each chain on the dataset as its file opens. A step's line is
 * written from the options a run resolved and from what it read
 * (`methods/lines.js` `inputsRead`), as a recipe holds them.
 *
 * A chain is of one language, its steps' references' (Python, or R for
 * miloR's, limma's, decontX's, dsb's, Seurat's and scry's lines), and loads the packages its steps' references
 * name (`referencePackage`): `scripts/generate-method-lines.py` runs every
 * chain where those packages are installed, and
 * `tests/compute-method-lines-contract.test.mjs` holds the lines to the ones
 * it ran. Run as a program, this module prints the chains as JSON, which is
 * how the Python script reads them.
 *
 * @module scripts/lib/method-line-cases
 */


import { inputOfRole, referenceLanguage, referenceOf, referencePackage, resolvedParams } from '../../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../../assets/js/app/compute/methods/index.js';
import { codeOnFile, inputsRead } from '../../assets/js/app/compute/methods/lines.js';
import { wasStarted } from './started.mjs';

/** Where an input is from: the file, or a computed result (`RECORDED`: a neighbors result, with its record beside it). */
const FILE = Object.freeze({ file: 'the dataset' });
const MADE = Object.freeze({ result: 'made' });
const RECORDED = Object.freeze({ result: 'neighbors' });
const RESULTS = Object.freeze({ made: { recipe: { keys: {} } }, neighbors: { recipe: { keys: { neighbors: 'neighbors' } } }, bbknn: { recipe: { keys: { neighbors: 'bbknn' } } } });

const read = (slot, key, from = FILE, rest = {}) => ({ slot, key, modality: null, from, columns: null, ...rest });
const graph = (key, from = FILE, rest = {}) => ({ graph: read('obsp', key, from, rest) });
const matrix = (slot = 'X', key = null) => ({ matrix: read(slot, key) });

/**
 * A step: the method's lines at the options that are not at their default
 * (with the values a run resolves; every cell unless said), of what it read; `before`, lines of the
 * same language that put the object where the case starts; `holds`, an
 * expression of it that is true once the lines ran. `reference`: the
 * language of its lines and the package they load (null: none to load).
 */
function step(method, asked, inputs, holds, before = []) {
  const declared = methodOf(method);
  const recipe = { inputs: Object.entries(inputs).map(([role, input]) => ({ role, ...input })) };
  for (const { role } of recipe.inputs) if (inputOfRole(declared, role) === undefined) throw new TypeError(`Method '${method}' has no input '${role}'.`);
  const params = resolvedParams(declared, { cells: 'all', ...asked }, null);
  const code = declared.code(params, inputsRead(recipe, id => RESULTS[id]));
  const reference = referenceOf(declared, params);
  return { method, before, code, holds, reference: { language: referenceLanguage(reference), package: referencePackage(reference) } };
}

/** The runs a MuData's chain has made before a step, by the result an input is `from`. */
const MUDATA_RUNS = new Map();

/** A step on a MuData of the modalities `rna` and `prot`: its lines with the ones that make the object they run on. `makes`: the name of its result. */
function muDataStep(method, asked, inputs, holds, before = [], makes = null) {
  const { code, ...rest } = step(method, asked, inputs, holds, before);
  const recipe = { inputs: Object.entries(inputs).map(([role, input]) => ({ role, ...input })) };
  const run = {
    method: methodOf(method), params: resolvedParams(methodOf(method), { cells: 'all', ...asked }, null), inputs: Object.values(inputsRead(recipe, id => RESULTS[id])),
  };
  if (makes !== null) MUDATA_RUNS.set(makes, run);
  return { ...rest, code: codeOnFile(code, run, { modalities: ['rna', 'prot'], methodOf, runOf: id => MUDATA_RUNS.get(id) ?? null, madeBy: key => (MUDATA_RUNS.has(key) ? key : null) }) };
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
/** A network of two programs of Pancreas, as a table of a person's own: its columns, and its file as the line reads it. */
const NETWORK = Object.freeze({
  source: ['Endocrine', 'Endocrine', 'Endocrine', 'Endocrine', 'Cycling', 'Cycling', 'Cycling'],
  target: ['Ins2', 'Gcg', 'Sst', 'Iapp', 'Mcm5', 'Top2a', 'Cdk1'], weight: [2, 1, 1, -0.5, 1, 1, 3],
});
const OWN_NETWORK = Object.freeze({ name: 'programs', edges: NETWORK.source.map((source, at) => [source, NETWORK.target[at], NETWORK.weight[at]]) });
const networkFile = `import os, tempfile; os.chdir(tempfile.mkdtemp()); pd.DataFrame(${JSON.stringify(NETWORK)}).to_csv("programs.tsv", sep="\\t", index=False)`;
/** A loader of decoupler's answering that network: the lines' call is one its own signature takes, and downloads nothing. */
const loaderStands = name => `import inspect; real = inspect.signature(dc.op.${name}); dc.op.${name} = lambda *args, **named: (real.bind(*args, **named), pd.read_csv("programs.tsv", sep="\\t"))[1]`;
/**
 * A model of Pancreas' cell types, trained on its first thousand genes, as CellTypist writes one: a file of one's own in
 * the folder the lines run in, and CellTypist's own by its name, where CellTypist looks for its models.
 */
const modelFile = `import os, tempfile; os.chdir(tempfile.mkdtemp()); celltypist.models.models_path = os.path.join(os.getcwd(), "models"); os.mkdir("models")
logged = adata[:, :1000].copy(); sc.pp.normalize_total(logged, target_sum=10000); sc.pp.log1p(logged)
trained = celltypist.train(logged, labels="clusters", check_expression=False, max_iter=50)
trained.write("Pancreas cells.pkl"); trained.write("models/Immune_All_Low.pkl")`;
/** A cell type of the model and a confidence for every cell, under CellTypist's names after `prefix`. */
const predicted = (asked, inputs, holds, prefix = '', before = []) => step(
  'celltypist', asked, inputs, `adata.obs["${prefix}conf_score"].between(0, 1).all() and adata.obs["${prefix}predicted_labels"].notna().all() and ${holds}`, before,
);
/** Activity scores of every cell and both programs, finite, under `key`. */
const activity = (asked, key, holds = 'True', before = []) => step('ulm', { tmin: 3, ...asked }, matrix(), `adata.obsm["${key}"].shape == (adata.n_obs, 2) and np.isfinite(adata.obsm["${key}"]).all(axis=None) and ${holds}`, before);
/** Gene programs of the genes `marked`; `holds` names what is under the keys of the numbers asked. */
const programs = (asked, inputs, holds, before = []) => step('gene-programs', { random_state: 0, values: 'normalized', target_sum: 1e6, restarts: 4, ...asked }, { ...inputs, mask: read('var', 'marked') }, holds, before);
/** Ligands and receptors of Pancreas, one receptor a complex, as a table of a person's own, and its file as the line reads it. */
const PAIRS = Object.freeze({ ligand: ['Iapp', 'Bmp4', 'Gcg', 'Vegfa', 'Tgfb2'], receptor: ['Calcr_Ramp3', 'Bmpr1a_Bmpr2', 'Gcgr', 'Nrp1', 'Tgfbr1_Tgfbr2'] });
const OWN_PAIRS = Object.freeze({ name: 'pairs', pairs: PAIRS.ligand.map((ligand, at) => ({ ligand, receptor: PAIRS.receptor[at] })) });
const pairsFile = `import os, tempfile; os.chdir(tempfile.mkdtemp()); pd.DataFrame(${JSON.stringify(PAIRS)}).to_csv("pairs.tsv", sep="\t", index=False)`;
/** LIANA's table under `key`, the strongest pairs first, of the cell types of the file. */
const interactions = (asked, key, holds, before = [], inputs = matrix()) => step(
  'liana', { groupby: 'clusters', ...asked }, { ...inputs, groupby: read('obs', 'clusters') },
  `adata.uns["${key}"]["magnitude_rank"].is_monotonic_increasing and set(adata.uns["${key}"]["source"]) <= set(adata.obs["clusters"]) and ${holds}`, before,
);
/** Positions of the first genes of Pancreas along two chromosomes, as a table of a person's own (its name is all a line takes of it), and its file as the line reads it. */
const PLACED = 600;
const OWN_POSITIONS = Object.freeze({ name: 'places', genes: [{ gene: 'Ins2', chromosome: '7', start: 1, end: 2 }] });
const positionsFile = `import os, tempfile; os.chdir(tempfile.mkdtemp())
pd.DataFrame({"id": "", "symbol": adata.var_names[:${PLACED}], "chromosome": ["7", "12"] * ${PLACED / 2}, "start": np.arange(${PLACED}) * 1000 + 1, "end": np.arange(${PLACED}) * 1000 + 900}).to_csv("places.tsv", sep="\t", index=False)
pd.read_csv("places.tsv", sep="\t").to_csv("gene-positions-mouse.tsv.gz", sep="\t", index=False)`;
/** Copy number under `key` against the ductal cells and the epsilon cells: a score of every cell, its components, and the heatmap drawn. */
const copyNumber = (asked, key, holds, before = [], inputs = matrix()) => step(
  'copy-number', { reference: { field: 'clusters', categories: ['Ductal', 'Epsilon'] }, groupby: 'clusters', ...asked }, { ...inputs, reference: read('obs', 'clusters'), groupby: read('obs', 'clusters') },
  `np.isfinite(adata.obs["${key}_score"]).all() and adata.obs["${key}_score"].max() > 0 and ${holds}`, before,
);
/** The cell cycle's lists as a recipe holds them: the genes found of Tirosh's, as the dataset names them, and those it does not. */
const cycleOf = (s, sMissing, g2m, g2mMissing) => ({
  s_genes: { name: 'S phase (Tirosh 2016)', genes: s }, s_genes_missing: sMissing, g2m_genes: { name: 'G2/M phase (Tirosh 2016)', genes: g2m }, g2m_genes_missing: g2mMissing,
});
const PHASES = 'set(adata.obs["phase"]) <= {"G1", "S", "G2M"} and np.isfinite(adata.obs["S_score"]).all() and adata.obs["phase_agreement"].between(0.1, 1).all()';

/** Palantir's diffusion maps under its own keys. */
const diffusion = { diffusion: read('obsm', 'DM_EigenVectors', MADE, { keys: { components: 'DM_EigenVectors', multiscaled: 'DM_EigenVectors_multiscaled', evals: 'DM_EigenValues' } }) };
const dpt = (asked, inputs, before, holds = HOLDS.dpt) => step('dpt', { root: DUCTAL, ...asked }, { ...root, ...diffmapOf(), ...inputs }, holds, before);
const palantirMaps = () => step('palantir-diffmap', {}, { rep: read('obsm', 'X_pca') }, 'adata.obsm["DM_EigenVectors_multiscaled"].shape[0] == adata.n_obs');
const trends = (asked, inputs, lineage, before = []) => step(
  'gene-trends', { values: 'lognorm', target_sum: 10000, ...asked }, { ...matrix(), ...inputs },
  `trends_of.varm["gene_trends_${lineage}"].shape[0] == trends_of.n_vars`, before,
);
const gene = key => ({ type: 'gene_expression', key });
/** A gene's values as the page showed them: what they were in, and the gene of the matrix read. */
const LOGNORM = Object.freeze({ normalize: true, log1p: true, totals: 'summed over the matrix', field: null, target: { rule: 'fixed', sum: 10000, cells: null } });
const shown = (name, { slot = 'X', key = null, modality = null } = {}) => read(slot, key, { shown: 'its values' }, { modality, gene: name });
const axes = (asked, inputs, key, holds, before = []) => step('value-axes', asked, inputs, `adata.obsm["${key}"].shape == (adata.n_obs, 2) and ${holds}`, before);
/** A matrix of a modality of a MuData. */
const matrixOf = modality => ({ matrix: read('X', null, FILE, { modality }) });
/**
 * Every second cell of Pancreas as the modality `rna` of a MuData and every third as `prot`, each with columns of its own, beside the whole
 * object's.
 */
const MUDATA = `import mudata
rna, prot = adata[::2].copy(), adata[::3, :4].copy(); prot.var_names = [f"p{at}" for at in range(4)]
rna.obs = pd.DataFrame({"n_counts": np.asarray(rna.X.sum(axis=1)).ravel() + 1000.0, "clusters": rna.obs["clusters"]}); prot.obs = pd.DataFrame({"depth": np.arange(prot.n_obs) + 1.0}, index=prot.obs_names)
mdata = mudata.MuData({"rna": rna, "prot": prot})
mdata.obs["nCount_RNA"] = np.arange(mdata.n_obs) + 5000.0; mdata.obs["sample"] = pd.Categorical(np.where(np.arange(mdata.n_obs) % 5 < 2, "a", "b"))
del adata`;
/** What the runs before made in `rna`, put on the whole object as a copy Cellucid saved holds it. */
const SAVED = `import scipy.sparse
at = scipy.sparse.csr_matrix((np.ones(rna.n_obs), (mdata.obs_names.get_indexer(rna.obs_names), np.arange(rna.n_obs))), shape=(mdata.n_obs, rna.n_obs))
for key in ("connectivities", "distances"): mdata.obsp[key] = (at @ rna.obsp.pop(key) @ at.T).tocsr()
mdata.uns["neighbors"] = rna.uns.pop("neighbors"); mdata.obs["spread"] = rna.obs.pop("spread")`;
const SAVED_MAP = `mdata.obsm["X_diffmap"] = pd.DataFrame(rna.obsm.pop("X_diffmap"), rna.obs_names).reindex(mdata.obs_names).to_numpy()
mdata.uns["diffmap_evals"] = rna.uns.pop("diffmap_evals")`;
/** Each cell's genes scaled by the total in `totals` and logged, as the lines should have made them. */
const scaled = (totals, of = 'adata') => `np.allclose(np.expm1(${of}.X.toarray()).sum(axis=1), 10000 * (${totals} - 1000) / ${totals}, rtol=1e-3)`;
/** A thousand genes of Pancreas marked: RNA velocity reads a gene selection. */
const thousandMarked = ['adata.var["highly_variable"] = np.arange(adata.n_vars) < 1000'];
/** RNA velocity from both layers and the graph `key`, with its distances where it has some, on `basis`: what it wrote is of every cell. */
const velocity = (asked, inputs, holds, before = []) => step('velocity', asked, {
  matrix: read('layers', 'spliced'), unspliced: read('layers', 'unspliced'), genes: read('var', 'highly_variable', MADE), embedding: read('obsm', 'X_umap'), ...inputs,
}, holds, before);
/** The fates of ENDOCRINE along that velocity, their middles in the latent the graph was made from. */
const velocityFates = (asked, inputs, holds, before = []) => step('velocity-fates', { terminal_states: ENDOCRINE, ...asked }, {
  matrix: read('layers', 'spliced'), unspliced: read('layers', 'unspliced'), genes: read('var', 'highly_variable', MADE), rep: read('obsm', 'X_pca'), terminals: read('obs', 'clusters'), ...inputs,
}, holds, before);
/** The density of `basis`, by `groupby` where given: the recipe's embedding, its groups and its dimensions (2 unless asked). */
const density = (asked, basis, groupby, holds, before = []) => step(
  'embedding-density', { dimensions: 2, ...asked, basis, groupby }, { embedding: read('obsm', basis), groups: read('obs', groupby) }, holds, before,
);
/** The sections of `basis` side by side, by the fields asked. */
const sections = (asked, basis, holds, before = []) => step(
  'arrange-sections', { ...asked, basis },
  { embedding: read('obsm', basis), sections: read('obs', asked.section_key), within: read('obs', asked.within_key ?? null) }, holds, before,
);
/** The cells beside each cell of a tissue at `basis`, by the fields asked; `count`, what its lines leave in the graph. */
const tissue = (asked, basis, holds, before = []) => step(
  'tissue-neighbors', { micrometers: null, ...asked, basis },
  { places: read('obsm', basis), sections: read('obs', asked.section_key || null), within: read('obs', asked.within_key ?? null) }, holds, before,
);
/** The cell types beside each other in the tissue, over the graph `beside`. */
const nhood = (asked, beside, holds) => step(
  'neighborhood-enrichment', asked,
  { groupby: read('obs', asked.groupby), sections: read('obs', asked.section_key || null), within: read('obs', asked.within_key ?? null), graph: read('obsp', beside, MADE, { directed: true }) }, holds,
);
/** The cell types beside each other in one condition against the other, across samples, over the graph `beside`. */
const nhoodChange = (asked, beside, holds, before = []) => step(
  'neighborhood-change', asked,
  {
    groupby: read('obs', asked.groupby), condition: read('obs', asked.condition.field), samples: read('obs', asked.sample_key, MADE),
    sections: read('obs', asked.section_key || null), within: read('obs', asked.within_key ?? null), graph: read('obsp', beside, MADE, { directed: true }),
  }, holds, before,
);
/** How near each other cells of two types lie, at growing distances. */
const coOccurrence = (asked, holds) => step(
  'co-occurrence', { micrometers: null, n_steps: 20, ...asked, basis: 'spatial' },
  { places: read('obsm', 'spatial'), sections: read('obs', asked.section_key || null), within: read('obs', asked.within_key ?? null), groupby: read('obs', asked.groupby) }, holds,
);
/** The cells of the tissue at `spatial` grouped by the types around them. */
const niches = (asked, holds) => step(
  'niches', { micrometers: null, ...asked, basis: 'spatial' },
  { places: read('obsm', 'spatial'), sections: read('obs', asked.section_key || null), within: read('obs', asked.within_key ?? null), groupby: read('obs', asked.groupby) }, holds,
);
/** Which genes follow the tissue, over the graph `beside`, of the matrix as stored or normalised. */
const moran = (asked, beside, holds, before = []) => step(
  'spatial-genes', asked,
  { matrix: read('X', null), genes: read('var', asked.use_mask ? 'highly_variable' : null, MADE), sections: read('obs', asked.section_key || null), within: read('obs', asked.within_key ?? null), graph: read('obsp', beside, MADE, { directed: true }) }, holds, before,
);
/** A t-SNE from its own neighbors, made in the run (their distances), of the latent `rep` at its `columns`. */
const tsne = (asked, rep, holds, before = [], columns = null) => step(
  'tsne', asked, { graph: read('obsp', 'tsne_neighbors_distances', MADE, { directed: true }), rep: read('obsm', rep, FILE, { columns }) }, holds, before,
);
/** Six donors of three slides, and two halves of the cells: each donor of one half, each slide of both. */
const DONORS = Object.freeze([
  'cell <- seq_len(ncol(sce)) - 1',
  'sce$half <- ifelse(cell %% 2 == 0, "first", "second"); sce$slide <- c("a", "b", "c")[cell %/% 2 %% 3 + 1]; sce$donor <- paste0("d", cell %% 6)',
  'nearest <- apply(as.matrix(dist(reducedDim(sce, "X_umap"))), 1, function(far) order(far)[2:7])',
  'colPair(sce, "spatial_connectivities") <- Matrix::sparseMatrix(i = rep(cell + 1, each = 6), j = as.vector(nearest), x = 1, dims = rep(ncol(sce), 2))',
]);
/** What limma's test of the pairs of types answers: a row a pair tested, of the units (a sample's cells of one condition) the design holds. */
const pairsTested = units => `nrow(design) == ${units} && all(c("logFC", "P.Value", "adj.P.Val") %in% names(res)) && nrow(res) == nrow(fit) && all(is.finite(res$P.Value))`;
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
/** That a correction wrote a finite latent space under `name`, a row a cell, that is not the one it read. */
const corrected = (data, name) => `${data}.obsm["${name}"].shape == ${data}.obsm["X_pca"].shape and np.isfinite(${data}.obsm["${name}"]).all() and not np.array_equal(${data}.obsm["${name}"], ${data}.obsm["X_pca"])`;
/** What a correction of a latent space reads, and that the graph it wrote under `name` joins cells of different batches. */
const joined = { rep: read('obsm', 'X_pca') };
const joins = (data, name, batch) => `(lambda graph, batch: (batch[graph.row] != batch[graph.col]).any())(${data}.obsp["${name}_connectivities"].tocoo(), ${data}.obs["${batch}"].to_numpy())`;
/** What weighted neighbors read: the components, and those of the protein modality. */
const twoSpaces = { rna: read('obsm', 'X_pca'), protein: read('obsm', 'prot:X_pca') };
/** What DSB reads: the counts of the protein modality. */
const proteinCounts = { matrix: read('X', null, FILE, { modality: 'prot' }) };
/** What Seurat holds after it: the neighbors of the two, their graphs, and each cell's weight. */
const joinedInSeurat = 'inherits(object@neighbors$weighted.nn, "Neighbor") && all(c("wknn", "wsnn") %in% names(object@graphs)) && all(object$RNA.weight >= 0 & object$RNA.weight <= 1)';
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
 * no test compares, a batch to adjust for (the first four samples and the rest)
 * that decides no condition, and an age one sample has none of. And donors: four of both conditions, a fifth of
 * one, and a lane that differs between two donors' conditions, its name no
 * name R reads bare.
 */
const PLANTED_SAMPLES = Object.freeze([
  'planted <- (seq_len(ncol(sce)) - 1) %% 9',
  'sce$sample <- factor(paste0("s", planted))',
  'sce$condition <- factor(ifelse(planted == 8, "other", ifelse(planted %% 2 == 1, "stim", "ctrl")))',
  'sce$batch <- factor(ifelse(planted < 4, "first", "second"))',
  'sce$age <- ifelse(planted == 6, NA, 30 + (planted * 5) %% 7)',
  'sce$donor <- factor(ifelse(planted == 7, "d5", paste0("d", 1 + (seq_len(ncol(sce)) - 1) %/% 9 %% 4)))',
  'sce[["seq lane"]] <- factor(ifelse(sce$condition == "stim" & sce$donor %in% c("d1", "d2"), "two", "one"))',
]);
const COMPARED = Object.freeze({ field: 'condition', reference: 'ctrl', test: 'stim' });
const enrichment = (asked, holds, before = []) => step(
  'condition-enrichment', { condition: COMPARED, sample_key: 'sample', ...asked },
  {
    distances: read('obsp', 'condition_enrichment_neighbors_distances', MADE, { directed: true }), graph: read('obsp', 'condition_enrichment_neighbors_connectivities', MADE),
    rep: read('obsm', 'X_pca'), condition: read('obs', 'condition'), ...(asked.sample_key === false ? {} : { samples: read('obs', asked.sample_key ?? 'sample') }),
    ...Object.fromEntries((asked.covariates ?? []).map((field, at) => [`covariates.${at}`, read('obs', field)])),
  },
  holds, before,
);
/**
 * The clusters of Pancreas by number (`batch`, 1, 2, 10 …), by a decimal one (`dose`, half of it) and by yes and no
 * (`late` a categorical, `yes` a column of flags), as a file may hold its groups: a line has to compare each with what
 * it holds. `number` is each cell's, for what a step is held to.
 */
const KINDS = 'number = np.array([1, 2, 10, 11, 12, 13, 14, 15])[adata.obs["clusters"].cat.codes]; adata.obs["batch"], adata.obs["dose"], adata.obs["late"], adata.obs["yes"] = pd.Categorical(number), pd.Categorical(number / 2), pd.Categorical(number > 10), number > 10';
/** The neighbors of the cells of some categories, held to how many cells those are. */
const cellsOf = (field, categories, which, before = []) => step(
  'neighbors', { cells: { field, categories } }, { rep: read('obsm', 'X_pca') }, `subset.n_obs == (${which}).sum() > 0`, before,
);
/** A diffusion pseudotime from a category, held to the cell it starts from. */
const from = (field, category, which, before = []) => dpt({ root: { field, category, cell: null } }, graph('connectivities'), before, `${HOLDS.dpt} and (${which})[adata.uns["iroot"]]`);
/** Leiden within some categories, held to how many cells their clusters, named `prefix`, hold. */
const within = (field, categories, prefix, which) => step(
  'leiden', { restrict_to: { field, categories }, key_added: 'within' }, graph('connectivities'), `adata.obs["within"].str.startswith("${prefix},").sum() == (${which}).sum()`,
);
/** Pancreas read as a screen: its ductal cells the control, each other type a target. */
const planted = 'adata.obs["gene_target"] = pd.Categorical(np.where(adata.obs["clusters"] == "Ductal", "NT", adata.obs["clusters"].astype(str)))';
/** The strength of each target, a table of uns of the cells asked: a row a category, the control's distance 0. */
const strength = (asked, targets, before = []) => {
  const table = `${asked.cells === undefined ? 'adata' : 'subset'}.uns["edistance"]`;
  return step(
    'edistance', { control: { field: 'gene_target', categories: ['NT'] }, permutations: 20, ...asked }, { ...joined, control: read('obs', 'gene_target') },
    `len(${table}) == ${targets + 1} and (${table}["distance"] > 0).sum() == ${targets} and ${table}["pvalue_adj"].between(0, 1).all()`, before,
  );
};
/** The class of every cell read of the planted screen, and its chance: the control's its own name, each other cell's one of two words, `word` for the perturbed. */
const perturbed = (asked, before = [], data = 'adata', word = 'KO') => step(
  'mixscape', { control: { field: 'gene_target', categories: ['NT'] }, split_by: false, dimensions: 10, ...asked },
  { ...matrix(), ...joined, control: read('obs', 'gene_target'), ...(typeof asked.split_by === 'string' ? { split_by: read('obs', asked.split_by) } : {}) },
  `(lambda word: set(word) == {"NT", "NP", "${word}"} and ((word == "NT") == (${data}.obs["gene_target"] == "NT")).all())(${data}.obs["mixscape_class_global"].astype(str)) and ${data}.obs["mixscape_class_p_${word.toLowerCase()}"].between(0, 1).all()`,
  before,
);
/** What miloR's test answers: a row a neighbourhood, of the units (a sample's cells of one condition) the design holds. */
const tested = units => `nrow(res) == ncol(miloR::nhoods(milo)) && all(c("logFC", "PValue", "SpatialFDR") %in% names(res)) && nrow(design) == ${units}`;

/** Counts of 200 genes in the cells of two planted samples, each cluster of a profile of its own; `sce` holds no matrix. */
const PLANTED_COUNTS = Object.freeze([
  'set.seed(1)',
  'profiles <- matrix(stats::rexp(200 * nlevels(sce$clusters)), nrow = 200)',
  'counts <- matrix(stats::rpois(200 * ncol(sce), profiles[, sce$clusters]), nrow = 200, dimnames = list(paste0("g", 1:200), colnames(sce)))',
  'sce <- SingleCellExperiment(assays = list(counts = as(counts, "CsparseMatrix")), colData = colData(sce))',
  'sce$sample <- factor(rep(c("a", "b"), length.out = ncol(sce)))',
]);

/**
 * Protein counts of cells and of every droplet of their run, as R's: a panel
 * of twelve with two isotype controls, a cell of each four proteins of its
 * own, and among the droplets the cells and 600 with no cell.
 */
const PLANTED_PROTEINS = Object.freeze([
  'set.seed(1)',
  'panel <- c(paste0("CD", 1:10), "Mouse IgG1 isotype", "Rat IgG2b isotype")',
  'own <- outer(seq_along(panel), seq_len(ncol(sce)), function(protein, cell) protein <= 10 & (protein + cell) %% 3 == 0)',
  'cells <- matrix(stats::rpois(length(own), ifelse(own, 300, 8)), nrow = length(panel), dimnames = list(panel, colnames(sce)))',
  'empty_droplets <- matrix(stats::rpois(length(panel) * 600, 4), nrow = length(panel), dimnames = list(panel, paste0("empty", 1:600)))',
  'raw <- cbind(cells, empty_droplets)',
  'rna <- c(rep(3000, ncol(cells)), rep(c(20, 100, 200), 200))',
]);
/** What dsb answers: a value of every protein in every cell, a cell's own proteins far above the background, and of `droplets` empty droplets. */
const normalizedBy = droplets => `identical(dim(normalized), dim(cells)) && all(is.finite(normalized)) && mean(normalized[own]) > 5 + mean(normalized[!own]) && ncol(empty) == ${droplets}`;

/**
 * Hashtag counts of cells, as R's: four hashtags and a marker, a cell of each
 * hashtag in turn, every 20th cell of two and every 25th of none.
 */
const PLANTED_HASHTAGS = Object.freeze([
  'set.seed(1)',
  'tags <- paste0("Hashtag_", 1:4)',
  'nth <- seq_len(ncol(sce))',
  'carried <- outer(1:4, nth, function(tag, cell) (tag == cell %% 4 + 1 | (cell %% 20 == 3 & tag == (cell + 1) %% 4 + 1)) & cell %% 25 != 7)',
  'cells <- rbind(matrix(stats::rpois(length(carried), ifelse(carried, 400, 10)), nrow = 4), stats::rpois(ncol(sce), 50))',
  'dimnames(cells) <- list(c(tags, "CD3"), colnames(sce))',
]);
/** What HTODemux answers of them: the hashtags the lines name, and the calls true of more than `share` of the cells. A lower cutoff calls more background a doublet. */
const hashedTo = share => `identical(sort(hashtags), sort(tags)) && mean((hashed$HTO_classification.global == "Doublet") == (colSums(carried) == 2)) > ${share} && mean((hashed$HTO_classification.global == "Negative") == (colSums(carried) == 0)) > ${share}`;
/** What decontX adds to the object: each cell's contamination, and its counts without it. */
const DECONTAMINATED = 'all(sce$decontX_contamination > 0 & sce$decontX_contamination < 1) && all(decontX::decontXcounts(sce) <= counts(sce))';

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
        // By the reference's means: the projection scanpy leaves is of values those were taken off.
        '"clusters" in adata.obs and adata.obsm["X_umap"].shape == (adata.n_obs, 2) and np.allclose(adata.obsm["X_pca"], np.asarray(adata.X - adata_ref.X.mean(axis=0)) @ adata_ref.varm["PCs"], atol=1e-3)',
        ['adata_ref = adata[::2].copy()', 'adata = adata[1::2].copy()', 'del adata.obs["clusters"]', 'del adata.obsm["X_umap"]']),
      step('ingest', { reference: 'pancreas reference', values: 'log1p', reference_values: 'log1p', target_sum: 10000, n_pcs: 20, labels: ['clusters'], embedding: false, center: 'query', cells: SOME },
        { ...matrix(), 'labels.0': read('obs', 'clusters') }, '"clusters" in subset.obs and np.allclose(subset.obsm["X_pca"], np.asarray(subset.X - subset.X.mean(axis=0)) @ adata_ref.varm["PCs"], atol=1e-3)',
        // scanpy's ingest reads a reference's X_umap with the curve its UMAP recorded: one with neither places nothing.
        ['adata_ref = adata[::2].copy()', 'del adata_ref.obsm["X_umap"]']),
      step('ingest', { reference: 'pancreas reference', values: 'stored', reference_values: 'stored', n_pcs: 20, labels: ['clusters'], embedding: false, center: 'none' },
        { ...matrix(), 'labels.0': read('obs', 'clusters') }, '"clusters" in adata.obs and np.allclose(adata.obsm["X_pca"], adata.X @ adata_ref.varm["PCs"], atol=1e-3)',
        ['del adata.obs["clusters"]']),
      // The reference written with unique names, its first two genes of one name before; two of the cells' of one name still.
      step('ingest', { reference: 'pancreas reference', values: 'stored', reference_values: 'stored', n_pcs: 20, labels: ['clusters'], embedding: false, center: 'none', named_twice: 4 },
        { ...matrix(), 'labels.0': read('obs', 'clusters') }, 'list(shared) == list(names[2:-2]) and "clusters" in adata.obs',
        ['names = np.asarray(adata.var_names, dtype=object)', 'adata_ref.var["cellucid_original_name"] = [names[0], *names[:1], *names[2:]]', 'adata.var_names = [*names[:-1], names[-2]]', 'del adata.obs["clusters"]']),
    ],
  },
  {
    id: 'two values as axes', dataset: 'pancreas', needs: [], steps: [
      axes({ x: gene('Ins2'), y: gene('Gcg'), x_values: LOGNORM, y_values: LOGNORM }, { x: shown('Ins2'), y: shown('Gcg') }, 'X_Ins2_Gcg', 'adata.X.max() > 100'),
      axes({ x: gene('Ins2'), y: { type: 'continuous_obs', key: 'depth' }, x_values: { ...LOGNORM, field: 'depth' }, scale: 'unit' }, { x: shown('Ins2'), y: read('obs', 'depth') }, 'X_Ins2_depth',
        'adata.obsm["X_Ins2_depth"].min() == 0 and adata.obsm["X_Ins2_depth"].max() == 1', ['adata.obs["depth"] = np.asarray(adata.X.sum(axis=1)).ravel()']),
      // Two features of another modality, on the cells it measured, one from its layer.
      muDataStep('value-axes', { x: gene('prot:Ins2'), y: gene('prot:Gcg'), x_values: null, y_values: { normalize: false, log1p: true, totals: null, field: null, target: null }, cells: 'visible' },
        { x: shown('Ins2', { modality: 'prot' }), y: shown('Gcg', { slot: 'layers', key: 'counts', modality: 'prot' }) },
        'subset.obsm["X_Ins2_Gcg"].shape == (subset.n_obs, 2) and np.isnan(subset.obsm["X_Ins2_Gcg"]).all(axis=1).any()',
        ['mdata = adata.copy(); mdata.mod = {"prot": adata[::3].copy()}', 'mdata.mod["prot"].layers["counts"] = mdata.mod["prot"].X.copy()', 'visible_cells = mdata.obs_names[::2]']),
    ],
  },
  {
    // A modality's own column is `rna:n_counts` in Cellucid and `n_counts` in the modality; one of the whole object's is in no modality.
    id: 'a modality of a MuData, with columns of its own, of the other and of the whole object', dataset: 'pancreas', needs: ['mudata', 'skmisc'], steps: [
      muDataStep('pca', { values: 'log1p', target_sum: 10000, n_comps: 20, totals: { source: 'stored', key: 'rna:n_counts' }, cells: { field: 'sample', categories: ['a'] } },
        { ...matrixOf('rna'), mask: read('var', null) },
        `set(subset.obs["sample"]) == {"a"} and subset.obsm["X_pca"].shape == (subset.n_obs, 20) and ${scaled('subset.obs["n_counts"]', 'subset')}`, [MUDATA]),
      muDataStep('highly-variable-genes', { flavor: 'seurat_v3', n_top_genes: 500, batch_key: 'sample' }, { ...matrixOf('rna'), batches: read('obs', 'sample') },
        'adata is mdata.mod["rna"] and adata.var["highly_variable"].sum() == 500'),
      muDataStep('neighbors', {}, { rep: read('obsm', 'rna:X_pca') }, 'adata is mdata.mod["rna"] and adata.obsp["connectivities"].shape == (adata.n_obs, adata.n_obs)', [], 'neighbors'),
      // What the line before made is in the modality it ran on, whatever `adata` is by now.
      muDataStep('label-propagation', { labels: 'rna:clusters', keep_labels: false, key_added: 'spread' }, { ...graph('connectivities', RECORDED), labels: read('obs', 'rna:clusters') },
        'mdata.mod["rna"].obs["spread"].notna().all()', ['adata = None'], 'spread'),
      muDataStep('label-agreement', { labels: 'spread', reference: 'rna:clusters' }, { labels: read('obs', 'spread', { result: 'spread' }), reference: read('obs', 'rna:clusters') },
        'adata is mdata and mdata.obs["spread_vs_rna:clusters_agreement"].isna().sum() == mdata.n_obs - rna.n_obs and mdata.uns["spread_vs_rna:clusters_agreement"]["matched_cells"] == rna.n_obs'),
      muDataStep('score-genes', { gene_list: ENDOCRINE_GENES, ...ENDOCRINE_FOUND, flavor: 'module', values: 'normalized_log1p', target_sum: 10000, totals: { source: 'stored', key: 'nCount_RNA' }, cells: { field: 'prot:measured', categories: [true] } },
        { ...matrixOf('rna'), genes: read('var', null) },
        'set(subset.obs_names) == set(mdata.mod["prot"].obs_names) & set(mdata.mod["rna"].obs_names) and "Endocrine" in subset.obs'),
      muDataStep('value-axes', { x: gene('prot:p0'), y: { type: 'continuous_obs', key: 'rna:n_counts' }, x_values: { ...LOGNORM, field: 'prot:depth' } },
        { x: shown('p0', { modality: 'prot' }), y: read('obs', 'rna:n_counts') },
        `adata is mdata and mdata.obsm["X_p0_rna_n_counts"].shape == (mdata.n_obs, 2) and np.allclose(pd.Series(mdata.obsm["X_p0_rna_n_counts"][:, 0], mdata.obs_names)[prot.obs_names], np.log1p(prot.X[:, 0].toarray().ravel() * 10000 / prot.obs["depth"]), rtol=1e-4)`),
    ],
  },
  {
    id: 'the results of a modality of a MuData as a saved copy holds them, on the whole object', dataset: 'pancreas', needs: ['mudata'], steps: [
      muDataStep('neighbors', {}, { rep: read('obsm', 'rna:X_pca') }, 'True', [MUDATA, 'sc.pp.pca(rna, n_comps=20)'], 'neighbors'),
      muDataStep('label-propagation', { labels: 'rna:clusters', key_added: 'spread' }, { ...graph('connectivities', RECORDED), labels: read('obs', 'rna:clusters') }, 'True', [], 'spread'),
      muDataStep('umap', {}, { ...graph('connectivities', RECORDED), rep: read('obsm', 'rna:X_pca') }, 'adata is rna and rna.obsm["X_umap"].shape == (rna.n_obs, 2)', [SAVED]),
      muDataStep('diffmap', {}, graph('connectivities', RECORDED), 'rna.obsm["X_diffmap"].shape == (rna.n_obs, 15)', [], 'map'),
      muDataStep('dpt', { root: { ...DUCTAL, field: 'rna:clusters' } }, { root: read('obs', 'rna:clusters'), ...graph('connectivities', RECORDED), ...diffmapOf('X_diffmap', 'diffmap_evals', { result: 'map' }) },
        'np.nanmax(rna.obs["dpt_pseudotime"].replace(np.inf, np.nan)) == 1', [SAVED_MAP]),
      muDataStep('qc-metrics', {}, { ...matrixOf('rna'), ...families }, '"total_counts_mt" in rna.obs'),
      muDataStep('qc-flags', {}, { metrics: { ...metrics.metrics, key: `rna:${metrics.metrics.key}`, keys: Object.fromEntries(Object.entries(metrics.metrics.keys).map(([role, key]) => [role, `rna:${key}`])) } },
        'adata is mdata and mdata.obs["outlier"].sum() > 0 and "mt_outlier" in mdata.obs'),
      muDataStep('score-genes', { gene_list: ENDOCRINE_GENES, ...ENDOCRINE_FOUND, flavor: 'module', values: 'stored', cells: { field: 'spread', categories: ['Alpha', 'Beta'] } }, { ...matrixOf('rna'), genes: read('var', null) },
        'adata is rna and set(subset.obs["clusters"]) == {"Alpha", "Beta"} and "Endocrine" in subset.obs'),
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
    id: 'the sections of a field side by side', dataset: 'pancreas', needs: [], steps: [
      sections({ section_key: 'clusters' }, 'spatial', 'len(adata.uns["spatial_sections"]["shift"]) == adata.obs["clusters"].nunique()', ['adata.obsm["spatial"] = adata.obsm["X_umap"].copy()']),
      sections({ section_key: 'clusters', section_order: { field: 'clusters', categories: ['Beta', 'Alpha'] }, key_added: 'ordered' }, 'spatial',
        'pd.DataFrame(adata.obsm["ordered"]).groupby(adata.obs["clusters"].to_numpy()).mean().sum(axis=1).idxmin() == "Beta" and not np.array_equal(adata.obsm["ordered"], adata.obsm["spatial_sections"])'),
      sections({ section_key: 'clusters', section_order: { field: 'clusters', categories: ['Epsilon'] }, within_key: 'clusters_coarse', within_order: { field: 'clusters_coarse', categories: ['Endocrine'] } }, 'X_umap_3d',
        'np.array_equal(adata.obsm["X_umap_3d_sections"][:, 2], adata.obsm["X_umap_3d"][:, 2].astype(np.float32)) and pd.DataFrame(adata.obsm["X_umap_3d_sections"][:, :2]).groupby(adata.obs["clusters"].to_numpy()).mean().sum(axis=1).idxmin() == "Epsilon"'),
      sections({ section_key: 'clusters', key_added: 'apart', cells: SOME }, 'X_umap', 'np.isfinite(subset.obsm["apart"]).all() and subset.uns["apart"]["columns"] == 2'),
    ],
  },
  {
    id: 'which cells of a tissue lie side by side', dataset: 'pancreas', needs: [], steps: [
      tissue({ rule: 'nearest', section_key: 'clusters' }, 'spatial', 'adata.obsp["spatial_connectivities"].nnz == 6 * adata.n_obs and adata.uns["spatial_neighbors"]["params"]["n_neighbors"] == 6', ['adata.obsm["spatial"] = adata.obsm["X_umap"].copy()']),
      tissue({ rule: 'nearest', n_neighs: 4, section_key: 'clusters', within_key: 'clusters_coarse', key_added: 'both' }, 'spatial', 'adata.obsp["both_connectivities"].nnz == 4 * adata.n_obs and adata.obs["tissue_section"].nunique() == adata.obs["clusters"].nunique()'),
      tissue({ rule: 'radius', radius: 0.5, section_key: false, key_added: 'near', cells: SOME }, 'spatial', '0 < subset.obsp["near_distances"].max() <= 0.5'),
      tissue({ rule: 'radius', radius: 0.5, micrometers: 2, section_key: 'clusters' }, 'spatial', '0 < adata.obsp["spatial_distances"].max() <= 0.25'),
      tissue({ rule: 'grid', n_rings: 2, section_key: 'clusters' }, 'spatial', 'adata.obsp["spatial_distances"].max() == 2'),
      nhood({ groupby: 'clusters', section_key: false }, 'spatial_connectivities', 'np.nanargmax(adata.uns["clusters_nhood_enrichment"]["zscore"][0]) == 0'),
      nhood({ groupby: 'clusters', section_key: 'clusters_coarse' }, 'both_connectivities', 'adata.uns["clusters_nhood_enrichment"]["count"].sum() == adata.obsp["both_connectivities"].nnz'),
      coOccurrence({ groupby: 'clusters', section_key: false, radius: null }, 'adata.uns["clusters_co_occurrence"]["occ"].shape == (8, 8, 20) and (np.diagonal(adata.uns["clusters_co_occurrence"]["occ"][:, :, 0]) > 1).all()'),
      coOccurrence({ groupby: 'clusters', section_key: 'clusters_coarse', radius: 4, n_steps: 5, micrometers: 2 }, 'np.allclose(adata.uns["clusters_co_occurrence"]["interval"], [0, 0.4, 0.8, 1.2, 1.6, 2]) and (np.diff(seen, axis=2) >= 0).all() and (seen == seen.transpose(1, 0, 2)).all()'),
      moran({ section_key: 'clusters_coarse', values: 'stored', use_mask: true, min_cells: 0 }, 'both_connectivities', '(adata.var["moranI"].notna() == adata.var["highly_variable"]).all()', [marked]),
      moran({ section_key: false, values: 'normalized_log1p', target_sum: 10000 }, 'spatial_connectivities', 'adata.var["moranI"].max() > 0.3 and adata.var["moranI"].isna().any() and adata.var["moranI_pval_norm_fdr_bh"].min() < 1e-3'),
      niches({ groupby: 'clusters', section_key: false, n_niches: 6 }, 'adata.obs["niche"].nunique() == 6 and np.allclose(adata.obsm["X_niche_shares"].sum(axis=1), 1) and adata.obsm["X_niche_shares"].shape[1] == adata.obs["clusters"].nunique()'),
      niches({ groupby: 'clusters', section_key: 'clusters_coarse', n_neighs: 8, n_niches: 4, n_init: 3, key_added: 'around', cells: SOME }, 'subset.obs["around"].nunique() == 4 and (subset.obsm["X_around_shares"] * 8 % 1 == 0).all()'),
    ],
  },
  {
    id: 'which cell types lie side by side more in one condition than in another, across planted donors and paired within planted slides', dataset: 'pancreas', needs: ['Matrix'], steps: [
      nhoodChange({ groupby: 'clusters', condition: { field: 'half', reference: 'first', test: 'second' }, sample_key: 'donor', section_key: false }, 'spatial_connectivities', pairsTested(6), DONORS),
      nhoodChange({ groupby: 'clusters', condition: { field: 'half', reference: 'first', test: 'second' }, sample_key: 'slide', paired: true, section_key: 'clusters_coarse', within_key: 'half' }, 'spatial_connectivities', `${pairsTested(6)} && identical(levels(design$sample), c("a", "b", "c"))`),
      ...[['number', 1, 2, 'sce$number <- as.integer(factor(sce$half))'], ['second', false, true, 'sce$second <- sce$half == "second"']].map(([field, reference, test, before]) => nhoodChange(
        { groupby: 'clusters', condition: { field, reference, test }, sample_key: 'donor', section_key: false }, 'spatial_connectivities', pairsTested(6), [before],
      )),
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
    id: 'the groups a step names, of a column of numbers and of one of yes and no', dataset: 'pancreas', needs: ['igraph'], steps: [
      cellsOf('batch', [1, 10], 'np.isin(number, [1, 10])', [KINDS]),
      cellsOf('dose', [0.5, 1], 'number <= 2'),
      cellsOf('late', [true], 'number > 10'),
      cellsOf('yes', [false], 'number <= 10'),
      step('diffmap', {}, graph('connectivities'), HOLDS.diffmap, ['adata.obs["cellucid_original_position"] = np.arange(adata.n_obs)']),
      from('batch', 10, 'number == 10'),
      from('dose', 1, 'number == 2'),
      from('late', true, 'number > 10'),
      within('batch', [10, 1], '10-1', 'np.isin(number, [1, 10])'),
      within('dose', [1], '1.0', 'number == 2'),
      within('late', [true], 'True', 'number > 10'),
      sections({ section_key: 'batch', section_order: { field: 'batch', categories: [10] }, key_added: 'by_batch' }, 'X_umap', 'pd.DataFrame(adata.obsm["by_batch"]).groupby(number).mean().sum(axis=1).idxmin() == 10'),
      sections({ section_key: 'dose', section_order: { field: 'dose', categories: [1] }, key_added: 'by_dose' }, 'X_umap', 'pd.DataFrame(adata.obsm["by_dose"]).groupby(number).mean().sum(axis=1).idxmin() == 2'),
      sections({ section_key: 'late', section_order: { field: 'late', categories: [true] }, key_added: 'by_late' }, 'X_umap', 'pd.DataFrame(adata.obsm["by_late"]).groupby(number > 10).mean().sum(axis=1).idxmin()'),
      ...[['batch', 2, 'number == 2'], ['late', false, 'number <= 10']].map(([field, category, which]) => step(
        'label-propagation', { labels: field, unlabeled: { field, categories: [category] } }, { labels: read('obs', field), unlabeled: read('obs', field), ...graph('connectivities') },
        `(codes[${which}] == -1).all() and (codes[~(${which})] >= 0).all()`,
      )),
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
    id: 'Palantir to the ends a column of numbers names, and one of yes and no', dataset: 'pancreas', needs: [], steps: [
      { ...palantirMaps(), before: [KINDS] },
      ...[['batch', [12, 13], ['12', '13']], ['late', [true], ['True']]].map(([field, categories, ends]) => step(
        'palantir', { root: CELL, terminal_states: { field, categories } }, { ...root, ...diffusion, terminals: read('obs', field) },
        `${HOLDS.palantir} and [str(each) for each in adata.obsm["palantir_fate_probabilities"].columns] == ${JSON.stringify(ends)}`,
      )),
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
    id: 'RNA velocity on a stored graph, and on neighbors of their own key', dataset: 'pancreas', needs: [], steps: [
      velocity({}, { ...graph('connectivities'), distances: read('obsp', 'connectivities') },
        'adata.obsm["velocity_umap"].shape == adata.obsm["X_umap"].shape and adata.var["velocity_genes"].sum() > 10 and adata.obs["velocity_confidence"].notna().all()', thousandMarked),
      step('neighbors', { key_added: 'near' }, { rep: read('obsm', 'X_pca') }, '"near_distances" in adata.obsp'),
      velocity({ matrix: 'X', mode: 'steady_state', basis2: 'layout', key_added: 'mine', cells: SOME }, {
        ...matrix(), ...graph('near_connectivities', RECORDED), distances: read('obsp', 'near_distances', RECORDED, { directed: true }), embedding2: read('obsm', 'layout'),
      }, 'subset.obsm["mine_umap"].shape[1] == 2 and subset.obsm["mine_layout"].shape[1] == 3 and subset.var["mine_genes"].sum() > 10 and np.isfinite(subset.obs["mine_length"]).all()',
      ['adata.obsm["layout"] = adata.obsm["X_pca"][:, :3].copy()']),
    ],
  },
  {
    id: 'the fates of RNA velocity on a stored graph, and of some of the cells', dataset: 'pancreas', needs: [], steps: [
      velocityFates({}, graph('connectivities'),
        'list(adata.obsm["velocity_fate_probabilities"].columns) == ["Alpha", "Beta", "Delta", "Epsilon"] and len(adata.obsm["velocity_fate_probabilities"].dropna()) > 3600 and np.allclose(adata.obsm["velocity_fate_probabilities"].dropna().sum(axis=1), 1, atol=1e-3)', thousandMarked),
      velocityFates({ mode: 'steady_state', n_cells: 10, connectivity_weight: 1, terminal_states: { field: 'clusters', categories: ['Ductal', 'Pre-endocrine'] }, cells: SOME }, graph('connectivities'),
        'subset.obsm["velocity_fate_probabilities"].shape == (subset.n_obs, 2)'),
      ...[['batch', [12, 13], ['12', '13'], [KINDS]], ['late', [true, false], ['True', 'False'], []]].map(([field, categories, ends, before]) => velocityFates(
        { terminal_states: { field, categories } }, { terminals: read('obs', field), ...graph('connectivities') },
        `list(adata.obsm["velocity_fate_probabilities"].columns) == ${JSON.stringify(ends)} and len(adata.obsm["velocity_fate_probabilities"].dropna()) > 3600`, before,
      )),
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
    // Pancreas holds some of its genes and each cell's total over all: a cell's genes sum to less than the target.
    id: 'a score of values normalized by the totals the file records', dataset: 'pancreas', needs: [], steps: [
      genesScore({ flavor: 'module', values: 'normalized_log1p', target_sum: 10000, totals: { source: 'stored', key: 'total_counts' } },
        `${scored('Endocrine')} and np.expm1(adata.X).sum(axis=1).max() < 9999`),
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
    id: 'activity by a network of one\'s own, and by the library\'s', dataset: 'pancreas', needs: [], steps: [
      activity({ network: OWN_NETWORK, values: 'stored' }, 'programs_ulm', '"score_ulm" not in adata.obsm', [networkFile]),
      activity({ network: 'progeny-mouse', top: 500, values: 'stored' }, 'progeny_ulm', 'True', [loaderStands('progeny')]),
      activity({ network: 'collectri-mouse', values: 'normalized_log1p', target_sum: 10000, padj: true, key_added: 'tf' }, 'tf', 'adata.obsm["tf_padj"].max(axis=None) <= 1', [loaderStands('collectri')]),
    ],
  },
  {
    id: 'gene programs, and several numbers of them in one run of some of the cells', dataset: 'pancreas', needs: [], steps: [
      programs({ n_programs: 5 }, matrix(), 'adata.varm["cnmf_k5_scores"].shape == (adata.n_vars, 5) and np.allclose(adata.obsm["X_cnmf_k5"].sum(axis=1), 1)',
        ['import os, tempfile; os.chdir(tempfile.mkdtemp())', 'adata.var["marked"] = np.asarray((adata.X > 0).mean(axis=0)).ravel() > 0.3']),
      programs({ numbers: [4, 6], matrix: 'layer:counts', cells: SOME }, matrix('layers', 'counts'), 'subset.varm["cnmf_k4_scores"].shape == (subset.n_vars, 4) and list(subset.obsm["X_cnmf_k6"].columns)[-1] == "Program 6"',
        ['adata.layers["counts"] = adata.X.copy()']),
    ],
  },
  {
    id: 'ligands and receptors of a table of one\'s own, and of LIANA\'s list', dataset: 'pancreas', needs: [], steps: [
      interactions({ resource: OWN_PAIRS, values: 'stored', n_perms: null, expr_prop: 0.01, matrix: 'layer:logged', key_added: 'mine' }, 'mine', '"cellphone_pvals" not in adata.uns["mine"]',
        [pairsFile, 'adata.layers["logged"] = sc.pp.log1p(adata.X.astype(np.float32), copy=True)'], matrix('layers', 'logged')),
      interactions({ resource: 'liana-consensus-mouse', values: 'normalized_log1p', target_sum: 10000, n_perms: 20, seed: 0 }, 'liana_res', 'adata.uns["liana_res"]["cellphone_pvals"].between(0, 1).all()'),
    ],
  },
  {
    id: 'copy number by positions of one\'s own, and by the library\'s', dataset: 'pancreas', needs: [], steps: [
      copyNumber({ positions: OWN_POSITIONS, values: 'normalized_log1p', target_sum: 10000 }, 'cnv', 'adata.obsm["X_cnv_pca"].shape == (adata.n_obs, 30)', [positionsFile]),
      // The same normal cells by number, of the values the lines before made: logged now.
      copyNumber({ positions: OWN_POSITIONS, values: 'stored', reference: { field: 'batch', categories: [1, 15] }, key_added: 'numbered' }, 'numbered', 'np.allclose(adata.obs["numbered_score"], adata.obs["cnv_score"])', [KINDS]),
      copyNumber({
        positions: 'gene-positions-mouse', values: 'stored', window_size: 50, step: 5, min_mean: 0.1, lfc_clip: 2, dynamic_threshold: null, sex_chromosomes: true, n_comps: null, key_added: 'mine',
      }, 'mine', '"X_mine_pca" not in adata.obsm'),
    ],
  },
  {
    id: 'cell types by a model of one\'s own, and by CellTypist\'s', dataset: 'pancreas', needs: [], steps: [
      predicted({ model: { file: 'Pancreas cells.pkl', sha256: 'a'.repeat(64) }, values: 'normalized_log1p', target_sum: 10000, over_clustering: 'clusters', min_prop: 0.9, conf_by: 'majority_voting', probabilities: true, key_added: 'mine' },
        { ...matrix(), clusters: read('obs', 'clusters') }, 'adata.obsm["mine_celltypist_probabilities"].shape == (adata.n_obs, 8) and "Heterogeneous" in set(adata.obs["mine_majority_voting"])', 'mine_', [modelFile]),
      // Of the values the lines before made: logged now, in a layer.
      predicted({ model: 'celltypist-immune-all-low', values: 'logged', majority_voting: false, mode: 'prob match', p_thres: 0.4, matrix: 'layer:logged' }, matrix('layers', 'logged'),
        '"majority_voting" not in adata.obs', '', ['adata.layers["logged"] = adata.X.copy()']),
      predicted({ model: 'celltypist-immune-all-low', values: 'logged' }, { ...matrix(), clusters: read('obs', 'over_clustering', MADE) }, 'adata.obs["majority_voting"].nunique() > 1', '',
        ['adata.obs["over_clustering"] = adata.obs["clusters"]']),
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
      // The names as the file gives them: two genes named MATR3, the first scored.
      step('score-genes', { gene_list: { name: 'Shared', genes: ['MATR3', 'CD3E'] }, gene_list_missing: [], gene_list_shared: ['MATR3'], values: 'stored', flavor: 'mean' }, { ...matrix(), genes: read('var', null) },
        'np.allclose(adata.obs["Shared"], np.asarray(adata.X[:, [twice[0], list(adata.var_names).index("CD3E")]].mean(axis=1)).ravel())',
        ['adata.var_names = ["MATR3" if name == "MATR3-1" else name for name in adata.var_names]', 'twice = np.flatnonzero(adata.var_names == "MATR3")']),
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
    id: 'ComBat of counts by sample, and of a layer under a name with a field kept', dataset: 'pbmc', needs: [], steps: [
      {
        ...step('combat', { batch_key: 'sample', values: 'log1p', target_sum: 10000 }, { ...matrix(), ...mask, batch: read('obs', 'sample') },
          'adata.obsm["X_pca_combat"].shape == (adata.n_obs, 50) and "highly_variable" in adata.var and adata.X.max() == adata.X.max().round()'),
        before: [samples, 'adata.var["highly_variable"] = np.asarray(adata.X.sum(axis=0)).ravel().argsort().argsort() >= adata.n_vars - 500'],
      },
      {
        ...step('combat', { batch_key: 'sample', covariates: ['kind'], matrix: 'layer:counts', values: 'log1p', target_sum: 10000, n_comps: 20, key_added: 'by_kind' },
          { ...matrix('layers', 'counts'), ...mask, batch: read('obs', 'sample') }, 'adata.obsm["by_kind"].shape == (adata.n_obs, 20)'),
        before: ['adata.obs["kind"] = pd.Categorical(np.where(np.arange(adata.n_obs) % 3, "c", "d"))', 'adata.layers["counts"] = adata.X.copy()'],
      },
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
    id: 'Harmony of a planted batch, read by the neighbors after it, of two fields under a name with its options given, and of some of the cells', dataset: 'pancreas', needs: [], steps: [
      step('harmony', { batch_key: ['batch'] }, joined, corrected('adata', 'X_pca_harmony'), [batches]),
      step('neighbors', {}, { rep: read('obsm', 'X_pca_harmony', MADE) }, 'adata.uns["neighbors"]["params"]["use_rep"] == "X_pca_harmony"'),
      step('harmony', { batch_key: ['batch', 'half'], theta: 1, nclust: 20, sigma: 0.2, lamb: 1, max_iter_harmony: 3, epsilon_harmony: 0, key_added: 'mine' }, joined, corrected('adata', 'mine'),
        ['adata.obs["half"] = pd.Categorical(np.where(np.arange(adata.n_obs) < adata.n_obs // 2, "one", "two"))']),
      step('harmony', { batch_key: ['batch'], cells: SOME }, joined, corrected('subset', 'X_pca_harmony')),
    ],
  },
  {
    id: 'neighbors that join a planted batch, read by a map and clusters, of some columns and with every edge kept, and of some of the cells', dataset: 'pancreas', needs: [], steps: [
      step('bbknn', { batch_key: 'batch' }, joined, `${joins('adata', 'bbknn', 'batch')} and adata.uns["bbknn"]["params"]["bbknn"]["trim"] == 60`, [batches]),
      step('umap', {}, graph('bbknn_connectivities', { result: 'bbknn' }), HOLDS.umap),
      step('leiden', {}, graph('bbknn_connectivities', { result: 'bbknn' }), HOLDS.leiden),
      step('bbknn', { batch_key: 'batch', neighbors_within_batch: 5, dimensions: 20, trim: 0, key_added: 'mine' }, joined, `${joins('adata', 'mine', 'batch')} and adata.uns["mine"]["params"]["n_pcs"] == 20`),
      step('bbknn', { batch_key: 'batch', cells: SOME }, joined, joins('subset', 'bbknn', 'batch')),
    ],
  },
  {
    // A Seurat object of the pancreas's components, its last ones standing for the proteins'.
    id: 'one graph of two latent spaces, as many neighbors and columns as Seurat takes, and other ones', dataset: 'pancreas', needs: [], steps: [
      step('weighted-neighbors', {}, twoSpaces, joinedInSeurat, [
        'components <- SingleCellExperiment::reducedDim(sce, "X_pca")',
        'counts <- Matrix::sparseMatrix(i = rep(1:2, ncol(sce)), j = rep(seq_len(ncol(sce)), each = 2), x = 1, dimnames = list(c("a", "b"), colnames(sce)))',
        'object <- Seurat::CreateSeuratObject(counts)',
        'object[["ADT"]] <- Seurat::CreateAssayObject(counts = counts)',
        'object[["pca"]] <- Seurat::CreateDimReducObject(components[, 1:30], key = "PC_", assay = "RNA")',
        'object[["apca"]] <- Seurat::CreateDimReducObject(components[, 31:50], key = "APC_", assay = "ADT")',
      ]),
      step('weighted-neighbors', { n_neighbors: 15, n_multineighbors: 100, rna_pcs: 20, protein_pcs: 10, key_added: 'mine' }, twoSpaces, `${joinedInSeurat} && ncol(object@neighbors$weighted.nn@nn.idx) == 15`),
    ],
  },
  {
    id: 'condition enrichment across planted samples, with a batch and a number adjusted for, across donors of both conditions, paired within them, and with no samples', dataset: 'pancreas', needs: [], steps: [
      enrichment({}, tested(8), PLANTED_SAMPLES),
      enrichment({ covariates: ['batch', 'age'], prop: 0.2, n_pcs: 20 }, `${tested(7)} && identical(colnames(design), c("unit", "sample", "batch", "age", "condition")) && is.numeric(design$age)`),
      enrichment({ sample_key: 'donor' }, tested(9)),
      enrichment({ sample_key: 'donor', paired: true }, `${tested(8)} && identical(levels(design$donor), c("d1", "d2", "d3", "d4"))`),
      enrichment({ sample_key: 'donor', paired: true, covariates: ['seq lane'] }, tested(8)),
      enrichment({ sample_key: false }, 'length(logratio) == ncol(miloR::nhoods(milo)) && all(is.finite(logratio))'),
      // The same two conditions as numbers, as a factor of them, and as yes and no.
      enrichment({ condition: { field: 'dose', reference: 1, test: 10 } }, tested(8), ['found <- res', 'sce$dose <- ifelse(sce$condition == "other", 5, ifelse(sce$condition == "stim", 10, 1))', 'sce$doses <- factor(sce$dose)', 'sce$treated <- sce$condition == "stim"']),
      enrichment({ condition: { field: 'doses', reference: 1, test: 10 }, sample_key: false }, 'sum(side == 10L) == sum(sce$condition == "stim") && all(is.finite(logratio))'),
      enrichment({ condition: { field: 'treated', reference: false, test: true } }, tested(9)),
      enrichment({ condition: { field: 'treated', reference: false, test: true }, sample_key: false }, 'sum(side) == sum(sce$condition == "stim") && all(is.finite(logratio))'),
    ],
  },
  {
    id: 'planted proteins by the empty droplets, with the isotype controls found by name, with one named and another range, and with the noise left in', dataset: 'pancreas', needs: [], steps: [
      step('dsb', {}, proteinCounts, `${normalizedBy(400)} && identical(isotypes, panel[11:12])`, PLANTED_PROTEINS),
      step('dsb', { isotype_controls: 'Rat IgG2b isotype', droplet_min: 150, droplet_max: 250 }, proteinCounts, `${normalizedBy(200)} && identical(isotypes, "Rat IgG2b isotype")`),
      step('dsb', { denoise_counts: false }, proteinCounts, normalizedBy(400)),
    ],
  },
  {
    id: 'planted hashtags among other antibodies, found by name, named, and of a modality of their own with a lower cutoff', dataset: 'pancreas', needs: ['fitdistrplus'], steps: [
      step('hashtags', {}, proteinCounts, hashedTo(0.95), PLANTED_HASHTAGS),
      step('hashtags', { tags: 'Hashtag_1, Hashtag_2, Hashtag_3, Hashtag_4' }, proteinCounts, hashedTo(0.95)),
      step('hashtags', { positive_quantile: 0.95 }, { matrix: read('X', null, FILE, { modality: 'hto' }) }, hashedTo(0.8), ['cells <- cells[tags, ]']),
    ],
  },
  {
    id: 'ambient RNA of planted counts by sample, and as one sample with its rounds given', dataset: 'pancreas', needs: [], steps: [
      step('decontx', { batch_key: 'sample', groupby: 'clusters' }, { ...matrix(), samples: read('obs', 'sample'), groups: read('obs', 'clusters') }, `${DECONTAMINATED} && length(S4Vectors::metadata(sce)$decontX$estimates) == 2`, PLANTED_COUNTS),
      step('decontx', { batch_key: false, groupby: 'clusters', max_iter: 20, convergence: 0.01 }, { ...matrix(), groups: read('obs', 'clusters') }, `${DECONTAMINATED} && length(S4Vectors::metadata(sce)$decontX$estimates) == 1`),
    ],
  },
  {
    id: 'the strength of planted perturbations, of two categories as one control in some of the columns, and of some of the cells', dataset: 'pancreas', needs: [], steps: [
      strength({}, 7, [planted]),
      strength({ control: { field: 'gene_target', categories: ['NT', 'Alpha'] }, n_pcs: 10, random_state: 3 }, 6),
      strength({ cells: SOME }, 3),
      strength({ control: { field: 'batch', categories: [1] } }, 7, [KINDS]),
      strength({ control: { field: 'batch', categories: [1, 2] } }, 6),
      strength({ control: { field: 'late', categories: [false] } }, 1),
    ],
  },
  {
    id: 'the perturbed cells of planted perturbations, against every cell of the control, within planted replicates and in each of them, and of some of the cells', dataset: 'pancreas', needs: [], steps: [
      perturbed({ values: 'normalized_log1p', target_sum: 10000 }, [planted]),
      perturbed({ values: 'stored', split_by: 'sample', n_neighbors: 10, min_de_genes: 10, perturbation_type: 'KD' }, [samples], 'adata', 'KD'),
      perturbed({ values: 'stored', split_by: 'sample', split_classes: true, logfc_threshold: 0.5, pval_cutoff: 0.01, cells: SOME }, [], 'subset'),
      step('mixscape', { control: { field: 'batch', categories: [1] }, split_by: false, dimensions: 10, values: 'stored' }, { ...matrix(), ...joined, control: read('obs', 'batch') },
        '((adata.obs["mixscape_class_global"].astype(str) == "control") == (number == 1)).all()', [KINDS]),
    ],
  },
].map(chain));

if (wasStarted(import.meta)) process.stdout.write(JSON.stringify(CHAINS));
