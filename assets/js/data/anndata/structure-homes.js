/**
 * @fileoverview Where each kind of computed element lives outside an
 * AnnData, said once: its home in a Seurat object, a SingleCellExperiment
 * and a SummarizedExperiment, and the scanpy and Seurat calls that read it.
 *
 * cellucid-r writes an element to its home (`R/session-computed.R`
 * `.computed_place`) and reads it back from there (`R/dataset-from.R`); the
 * transcoders of an `.rds` (`transcode/seurat.js`, `transcode/sce.js`) read
 * the same homes. The packages read this table in `computed-structures.json`
 * (`app/compute/structures.js` `structuresDocument`), and the round-trip
 * matrix (`tests/fixtures/anndata-round-trip.json`) runs each structure's
 * consumers on what every writer wrote.
 *
 * Rows are keyed by structure id (`app/compute/structures.js` `STRUCTURES`,
 * which holds this table to its own ids when it loads). Every home and call
 * a row names is one its vocabulary says in words, checked here when the
 * module loads.
 *
 * scanpy's records that name an obs column (`GROUPINGS`: a Marker genes
 * record's `params.groupby`, a dendrogram's key and `groupby`, PAGA's
 * `groups` and its sizes' key, an embedding density's `covariate`, the
 * doublet scores' `batched_by`) are said here too: what follows a renamed
 * column in every writer, and how such a record is told from another.
 *
 * A leaf with no imports.
 *
 * @module data/anndata/structure-homes
 */

/**
 * The homes of an element in an R object, each in words: a Seurat object's
 * and a SingleCellExperiment's (a SummarizedExperiment's are the
 * SingleCellExperiment's it has).
 */
export const R_HOMES = Object.freeze({
  seurat: Object.freeze({
    'meta.data': 'A column of the object\'s meta.data.',
    features: 'A column of the feature metadata of the assay of its modality (the default assay\'s for a dataset\'s own genes).',
    VariableFeatures: 'The assay\'s variable features (VariableFeatures()), when the assay has none of its own.',
    reduction: 'reductions$<name>: its cell embeddings, the reduction named as Seurat names its own (X_pca is pca).',
    'reduction.columns': 'The reduction\'s misc$columns: the names of a data frame\'s columns, which Seurat names by its key.',
    'reduction.loadings': 'The feature.loadings of the reduction of the latent space it is written with.',
    'reduction.stdev': 'The stdev of the reduction of the latent space it is written with.',
    graphs: 'graphs$<key>: a Graph of the cells.',
    misc: 'misc$<key> of the object.',
  }),
  sce: Object.freeze({
    colData: 'A column of colData.',
    rowData: 'A column of rowData (of the altExp of its modality).',
    reducedDim: 'reducedDim(x, "<name>"), named as scater names its own (X_pca is PCA, X_umap UMAP).',
    'reducedDim.rotation': 'The "rotation" attribute of the reducedDim of the latent space it is written with.',
    'reducedDim.percentVar': 'The "percentVar" attribute of the reducedDim of the latent space it is written with.',
    colPair: 'colPair(x, "<key>"): a graph of the cells.',
    metadata: 'metadata(x)$<key>.',
    'rowData.matrix': 'A matrix column <key> of rowData, genes by the table\'s columns.',
  }),
});

/** The vocabulary of homes each kind of R object takes. */
const R_OBJECT_HOMES = Object.freeze({ seurat: R_HOMES.seurat, sce: R_HOMES.sce, se: R_HOMES.sce });

/**
 * What reads each structure outside Cellucid: the scanpy call and the
 * Seurat call that use an element of it, each in words.
 */
export const CONSUMERS = Object.freeze({
  scanpy: Object.freeze({
    'get.obs_df(keys=)': 'sc.get.obs_df reads the obs column.',
    'pl.embedding(color=)': 'sc.pl.embedding colors the cells by the column, its colors from uns[\'<key>_colors\'].',
    'tl.rank_genes_groups(groupby=)': 'sc.tl.rank_genes_groups groups the cells by the column.',
    'get.var_df(keys=)': 'sc.get.var_df reads the var column.',
    'pp.pca(mask_var=)': 'sc.pp.pca takes the genes the column marks.',
    'get.obs_df(obsm_keys=)': 'sc.get.obs_df reads the columns of the obsm element.',
    'pl.embedding(basis=)': 'sc.pl.embedding draws the cells at the embedding\'s first two columns.',
    'pp.neighbors(use_rep=)': 'sc.pp.neighbors finds each cell\'s neighbors in the representation.',
    'get.var_df(varm_keys=)': 'sc.get.var_df reads the columns of the varm element.',
    'Neighbors(neighbors_key=)': 'sc.Neighbors reads the graph through its record in uns (connectivities_key, distances_key).',
    'tl.umap(neighbors_key=)': 'sc.tl.umap lays out the cells by the graph its record in uns names.',
    'pl.paga': 'sc.pl.paga draws the graph of groups uns[\'paga\'] holds.',
    'pl.dendrogram(groupby=)': 'sc.pl.dendrogram draws uns[\'dendrogram_<groupby>\'].',
    'tl.dpt': 'sc.tl.dpt reads the root cell in uns[\'iroot\'] and the diffusion map\'s eigenvalues in uns[\'diffmap_evals\'].',
    'pl.pca_variance_ratio': 'sc.pl.pca_variance_ratio reads uns[\'pca\'][\'variance_ratio\'].',
    'pl.rank_genes_groups(key=)': 'sc.pl.rank_genes_groups and its violin, dot and matrix plots read the record under the key, and the cells\' groups from obs[params[\'groupby\']].',
    'get.rank_genes_groups_df(key=)': 'sc.get.rank_genes_groups_df reads the record under the key group by group: its names, scores, logfoldchanges, pvals and pvals_adj.',
    'pl.embedding_density(key=)': 'sc.pl.embedding_density reads obs[key] and the column its groups are by from uns[\'<key>_params\'][\'covariate\'].',
    'pl.scrublet_score_distribution': 'sc.pl.scrublet_score_distribution reads uns[\'scrublet\'] and, run by batch, the batches from obs[uns[\'scrublet\'][\'batched_by\']].',
  }),
  seurat: Object.freeze({
    'FetchData(vars=)': 'FetchData reads the meta.data column.',
    'DimPlot(group.by=)': 'DimPlot colors the cells by the meta.data column.',
    'FeaturePlot(features=)': 'FeaturePlot colors the cells by the meta.data column\'s numbers.',
    'assay[[]]': 'The assay\'s [[ ]] reads its feature metadata column.',
    'VariableFeatures()': 'VariableFeatures gives the assay\'s variable features.',
    'Embeddings(reduction=)': 'Embeddings reads the reduction\'s cell embeddings.',
    'DimPlot(reduction=)': 'DimPlot draws the cells at the reduction\'s first two columns.',
    'FindNeighbors(reduction=)': 'FindNeighbors finds each cell\'s neighbors in the reduction.',
    'Loadings(reduction=)': 'Loadings reads the reduction\'s feature loadings.',
    'Stdev(reduction=)': 'Stdev reads the reduction\'s standard deviations.',
    'FindClusters(graph.name=)': 'FindClusters clusters the cells on the Graph.',
    'RunUMAP(graph=)': 'RunUMAP lays out the cells by the Graph.',
    'Graphs()': 'Graphs names every Graph the object holds; [[ ]] reads one.',
    'Misc(slot=)': 'Misc reads the record misc holds under the key.',
  }),
});

/**
 * @typedef {{home: string, also: string | null}} RHome
 *   Where an element is written in one kind of R object; `also`, a second
 *   home the same element is written to.
 * @typedef {{call: string, key: string | null}} Consumer
 *   A call that reads the element; `key`, the key the call reads of its own
 *   (scanpy's `pl.dendrogram` reads `dendrogram_<groupby>`), else null (it
 *   reads the element's key it is given).
 * @typedef {{
 *   r: {seurat: RHome | null, sce: RHome | null, se: RHome | null},
 *   consumers: {scanpy: ReadonlyArray<Consumer> | {none: string}, seurat: ReadonlyArray<Consumer> | {none: string}},
 * }} StructureHomes
 *   A structure's homes (null where that kind of object holds no such
 *   element, which the R apply reports as not applied) and its readers
 *   outside Cellucid (`none` with the reason where no call of a library
 *   reads it).
 */

const META = { seurat: 'meta.data', sce: 'colData', se: 'colData' };
const FEATURES = { seurat: 'features', sce: 'rowData', se: 'rowData' };
const REDUCTION = { seurat: 'reduction', sce: 'reducedDim', se: null };
const GRAPH = { seurat: 'graphs', sce: 'colPair', se: null };
const RECORD = { seurat: 'misc', sce: 'metadata', se: 'metadata' };

/** Each structure's row as said: a home is its name or `[home, also]`; a consumer a call or `[call, key]`. */
const ROWS = {
  'obs.labels': { r: META, scanpy: ['get.obs_df(keys=)', 'pl.embedding(color=)', 'tl.rank_genes_groups(groupby=)'], seurat: ['FetchData(vars=)', 'DimPlot(group.by=)'] },
  'obs.numbers': { r: META, scanpy: ['get.obs_df(keys=)', 'pl.embedding(color=)'], seurat: ['FetchData(vars=)', 'FeaturePlot(features=)'] },
  'obs.counts': { r: META, scanpy: ['get.obs_df(keys=)', 'pl.embedding(color=)'], seurat: ['FetchData(vars=)', 'FeaturePlot(features=)'] },
  'obs.flags': { r: META, scanpy: ['get.obs_df(keys=)'], seurat: ['FetchData(vars=)'] },
  'var.numbers': { r: FEATURES, scanpy: ['get.var_df(keys=)'], seurat: ['assay[[]]'] },
  'var.selection': { r: { ...FEATURES, seurat: ['features', 'VariableFeatures'] }, scanpy: ['get.var_df(keys=)', 'pp.pca(mask_var=)'], seurat: ['assay[[]]', 'VariableFeatures()'] },
  'var.flags': { r: FEATURES, scanpy: ['get.var_df(keys=)'], seurat: ['assay[[]]'] },
  'obsm.embedding': { r: REDUCTION, scanpy: ['get.obs_df(obsm_keys=)', 'pl.embedding(basis=)'], seurat: ['Embeddings(reduction=)', 'DimPlot(reduction=)'] },
  'obsm.latent': { r: REDUCTION, scanpy: ['get.obs_df(obsm_keys=)', 'pp.neighbors(use_rep=)'], seurat: ['Embeddings(reduction=)', 'FindNeighbors(reduction=)'] },
  'obsm.components': { r: REDUCTION, scanpy: ['get.obs_df(obsm_keys=)', 'pp.neighbors(use_rep=)'], seurat: ['Embeddings(reduction=)'] },
  'obsm.space': { r: REDUCTION, scanpy: ['get.obs_df(obsm_keys=)'], seurat: ['Embeddings(reduction=)'] },
  'obsm.table': { r: { ...REDUCTION, seurat: ['reduction', 'reduction.columns'] }, scanpy: ['get.obs_df(obsm_keys=)'], seurat: ['Embeddings(reduction=)'] },
  'varm.loadings': { r: { seurat: 'reduction.loadings', sce: 'reducedDim.rotation', se: null }, scanpy: ['get.var_df(varm_keys=)'], seurat: ['Loadings(reduction=)'] },
  'varm.table': { r: { seurat: 'misc', sce: 'rowData.matrix', se: 'rowData.matrix' }, scanpy: ['get.var_df(varm_keys=)'], seurat: ['Misc(slot=)'] },
  'obsp.connectivities': { r: GRAPH, scanpy: ['Neighbors(neighbors_key=)', 'tl.umap(neighbors_key=)'], seurat: ['Graphs()', 'FindClusters(graph.name=)', 'RunUMAP(graph=)'] },
  'obsp.distances': { r: GRAPH, scanpy: ['Neighbors(neighbors_key=)'], seurat: ['Graphs()'] },
  'uns.record': {
    r: RECORD,
    scanpy: { none: 'A record of a result\'s parameters is read by the call that reads the element it describes (a graph\'s by Neighbors, a layout\'s by its plot), not on its own.' },
    seurat: ['Misc(slot=)'],
  },
  'uns.decomposition': { r: { seurat: ['misc', 'reduction.stdev'], sce: ['metadata', 'reducedDim.percentVar'], se: 'metadata' }, scanpy: [['pl.pca_variance_ratio', 'pca']], seurat: ['Misc(slot=)', 'Stdev(reduction=)'] },
  'uns.eigenvalues': { r: RECORD, scanpy: [['tl.dpt', 'diffmap_evals']], seurat: ['Misc(slot=)'] },
  'uns.cell': { r: RECORD, scanpy: [['tl.dpt', 'iroot']], seurat: ['Misc(slot=)'] },
  'uns.cells': { r: RECORD, scanpy: { none: 'Palantir\'s waypoints: no scanpy call reads them; Palantir reads them back by the cells\' names.' }, seurat: ['Misc(slot=)'] },
  'uns.abstraction': { r: RECORD, scanpy: [['pl.paga', 'paga']], seurat: ['Misc(slot=)'] },
  'uns.sizes': { r: RECORD, scanpy: { none: 'Each group\'s size is read with the graph of groups it follows (sc.pl.paga), not on its own.' }, seurat: ['Misc(slot=)'] },
  'uns.hierarchy': { r: RECORD, scanpy: [['pl.dendrogram(groupby=)', 'dendrogram_<groupby>']], seurat: ['Misc(slot=)'] },
};

/** A row's home in one kind of object, checked against that kind's vocabulary. */
function homeOf(id, kind, said) {
  if (said === null) return null;
  const [home, also = null] = Array.isArray(said) ? said : [said];
  for (const name of [home, also]) {
    if (name !== null && !Object.hasOwn(R_OBJECT_HOMES[kind], name)) throw new TypeError(`Structure '${id}': '${name}' is no home of a ${kind} object (R_HOMES).`);
  }
  return Object.freeze({ home, also });
}

/** A row's readers in one library, checked against its calls: the calls, or why none reads it. */
function consumersOf(id, library, said) {
  if (!Array.isArray(said)) {
    if (typeof said?.none !== 'string' || said.none.length === 0) throw new TypeError(`Structure '${id}' names no ${library} call that reads it, nor why none does.`);
    return Object.freeze({ none: said.none });
  }
  if (said.length === 0) throw new TypeError(`Structure '${id}' names no ${library} call that reads it, nor why none does.`);
  return Object.freeze(said.map(entry => {
    const [call, key = null] = Array.isArray(entry) ? entry : [entry];
    if (!Object.hasOwn(CONSUMERS[library], call)) throw new TypeError(`Structure '${id}': '${call}' is no ${library} call of CONSUMERS.`);
    return Object.freeze({ call, key });
  }));
}

/** @type {Readonly<Record<string, StructureHomes>>} Each structure's homes and readers, by structure id. */
export const STRUCTURE_HOMES = Object.freeze(Object.fromEntries(Object.entries(ROWS).map(([id, row]) => [id, Object.freeze({
  r: Object.freeze({ seurat: homeOf(id, 'seurat', row.r.seurat), sce: homeOf(id, 'sce', row.r.sce), se: homeOf(id, 'se', row.r.se) }),
  consumers: Object.freeze({ scanpy: consumersOf(id, 'scanpy', row.scanpy), seurat: consumersOf(id, 'seurat', row.seurat) }),
})])));

/**
 * @typedef {{title: string, calls: ReadonlyArray<string>, key: string | null,
 *   names: ReadonlyArray<ReadonlyArray<string>>, holds: ReadonlyArray<ReadonlyArray<string>>}} Grouping
 *   A kind of scanpy record that names an obs column: `title`, the words a
 *   person reads it by in the note of a renamed column (`renamedColumnNote`;
 *   two kinds of one record, PAGA's and its sizes, share theirs); the scanpy calls that
 *   read a record of the kind, the first of them the column back by that
 *   name (`CONSUMERS.scanpy`); `key`, the root
 *   `uns` key scanpy names the record by the column (`<column>` its name),
 *   or null where the key is given (`key_added`); `names`, the members (each
 *   a path below the record) that hold the column's name, a text or a list
 *   of one text; `holds`, the members a record of the kind holds besides,
 *   by which it is told from another record.
 */

/** Where a key of `GROUPINGS` puts the column's name. */
const GROUPING_COLUMN = '<column>';

/**
 * scanpy's records that name an obs column, the one rule of what follows a
 * column an apply or a copy renames (the web copy, `write/copy.js`; the
 * plan, `app/history/exports/anndata-copy.js`; cellucid-python's and
 * cellucid-r's applies, from `computed-structures.json` `groupings`): a
 * root `uns` record of a kind here names the column by its new name, and
 * one scanpy names by the column (`key`) moves to the key of its new name,
 * replacing what the object held there as a renamed column's colors do.
 * A record is of the first kind whose `names` and `holds` it holds all; a
 * kind with no members is any record under its key. A column's colors
 * (`uns['<column>_colors']`) follow it by the colors rule of each writer.
 * Every other record is left as it is: its structure is not known, so
 * nothing in it is taken for a column's name.
 *
 * @type {Readonly<Record<string, Grouping>>}
 */
export const GROUPINGS = Object.freeze(Object.fromEntries(Object.entries({
  rank_genes_groups: { title: 'marker genes', calls: ['pl.rank_genes_groups(key=)', 'get.rank_genes_groups_df(key=)'], key: null, names: [['params', 'groupby']], holds: [['names']] },
  dendrogram: { title: 'dendrogram', calls: ['pl.dendrogram(groupby=)'], key: `dendrogram_${GROUPING_COLUMN}`, names: [['groupby']], holds: [['linkage']] },
  paga: { title: 'PAGA', calls: ['pl.paga'], key: null, names: [['groups']], holds: [['connectivities']] },
  paga_sizes: { title: 'PAGA', calls: ['pl.paga'], key: `${GROUPING_COLUMN}_sizes`, names: [], holds: [] },
  embedding_density: { title: 'embedding density', calls: ['pl.embedding_density(key=)'], key: null, names: [['covariate']], holds: [['components']] },
  scrublet: { title: 'doublet scores', calls: ['pl.scrublet_score_distribution'], key: null, names: [['batched_by']], holds: [['batches']] },
}).map(([id, row]) => {
  if (typeof row.title !== 'string' || row.title.trim() !== row.title || row.title === '') throw new TypeError(`Grouping '${id}' has no title a person reads it by.`);
  if (row.calls.length === 0) throw new TypeError(`Grouping '${id}' names no scanpy call that reads it.`);
  for (const call of row.calls) if (!Object.hasOwn(CONSUMERS.scanpy, call)) throw new TypeError(`Grouping '${id}': '${call}' is no scanpy call of CONSUMERS.`);
  if (row.key !== null && row.key.split(GROUPING_COLUMN).length !== 2) throw new TypeError(`Grouping '${id}': its key names the column once (${GROUPING_COLUMN}).`);
  if (row.names.length === 0 && row.key === null) throw new TypeError(`Grouping '${id}' names the column neither by a member nor by its key.`);
  const paths = list => Object.freeze(list.map(path => Object.freeze([...path])));
  return [id, Object.freeze({ title: row.title, calls: Object.freeze([...row.calls]), key: row.key, names: paths(row.names), holds: paths(row.holds) })];
})));

/**
 * What goes with a column an apply or a copy renames, the note of its
 * `column-renamed` row: its colors, and the kinds of `GROUPINGS` by their
 * titles, each once in the table's order, so a kind added there is named
 * here. cellucid-python and cellucid-r make the same note from
 * `computed-structures.json` `groupings`.
 *
 * @param {Readonly<Record<string, {title: string}>>} [groupings]
 * @returns {string}
 */
export function renamedColumnNote(groupings = GROUPINGS) {
  const titles = [...new Set(Object.values(groupings).map(row => row.title))];
  return `Its colors and scanpy's records that name it (${titles.join(', ')}) name it anew; uns records of other structures are left as they are.`;
}

/**
 * The key a record under `key` moves to once the columns `names` renames
 * (old name to new) are renamed: a kind of `GROUPINGS` that scanpy keys by
 * the column (`dendrogram_<column>`, `<column>_sizes`), keyed by a column
 * renamed; null when it stays.
 *
 * @param {string} key - A root `uns` key
 * @param {ReadonlyMap<string, string>} names
 * @returns {string|null}
 */
export function movedGroupingKey(key, names) {
  for (const row of Object.values(GROUPINGS)) {
    if (row.key === null) continue;
    const [before, after] = row.key.split(GROUPING_COLUMN);
    if (key.length <= before.length + after.length || !key.startsWith(before) || !key.endsWith(after)) continue;
    const to = names.get(key.slice(before.length, key.length - after.length));
    if (to !== undefined) return `${before}${to}${after}`;
  }
  return null;
}

/**
 * The kind of `GROUPINGS` a record is of that names a column by a member,
 * told by `has` (whether the record holds a member, by its path); null for
 * none.
 *
 * @param {(path: ReadonlyArray<string>) => boolean} has
 * @returns {Grouping|null}
 */
export function groupingOf(has) {
  for (const row of Object.values(GROUPINGS)) {
    if (row.names.length > 0 && [...row.names, ...row.holds].every(path => has(path))) return row;
  }
  return null;
}

/**
 * A column's name as a member of a record holds it: a text, or a list of
 * one text (as scanpy keeps a dendrogram's `groupby`); null for anything
 * else (several columns among them).
 *
 * @param {unknown} value
 * @returns {string|null}
 */
export function groupingName(value) {
  if (typeof value === 'string') return value;
  return Array.isArray(value) && value.length === 1 && typeof value[0] === 'string' ? value[0] : null;
}

/**
 * A record of plain values (`uns` as a reader gives it) with each member
 * of its kind of `GROUPINGS` that names a column `names` renames naming
 * the new one, in the form it was (a text, a list of one); the record
 * itself when it names none.
 *
 * @template T
 * @param {T} record
 * @param {ReadonlyMap<string, string>} names - Each column's old name to its new one
 * @returns {T}
 */
export function renamedGrouping(record, names) {
  const at = path => path.reduce((value, member) => (isMapping(value) && Object.hasOwn(value, member) ? value[member] : undefined), /** @type {unknown} */ (record));
  if (names.size === 0 || !isMapping(record)) return record;
  const row = groupingOf(path => at(path) !== undefined);
  if (row === null) return record;
  let out = record;
  for (const path of row.names) {
    const value = at(path);
    const name = groupingName(value);
    const to = name === null ? undefined : names.get(name);
    if (to === undefined) continue;
    out = withMember(out, path, typeof value === 'string' ? to : [to]);
  }
  return out;
}

/** Whether a value is a record of members (not a list, not an array of numbers). */
function isMapping(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !ArrayBuffer.isView(value);
}

/** `record` with the member at `path` set to `value`, every record on the way copied. */
function withMember(record, path, value) {
  const [member, ...rest] = path;
  return { ...record, [member]: rest.length === 0 ? value : withMember(record[member], rest, value) };
}
