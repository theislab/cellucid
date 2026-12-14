/**
 * The first-class matrix, said once: for each structure a Compute method
 * writes, the fixture it runs on, the stored element of it the computed
 * one is held against (its twin),
 * the computation that makes one, and the walks that must show the same
 * thing on both. `helpers/compute-first-class-walks.mjs` runs the walks, in the specs `compute-first-class*.spec.mjs`;
 * `tests/compute-methods-contract.test.mjs` reads the rows, so a structure a
 * method adds has a row here or that contract fails.
 *
 * Every walk runs and must pass: a walk the app cannot do yet is a defect
 * of the app, never a walk marked as owed (a mark would hide any other
 * failure the walk meets behind the one it names). The walks
 * called `undo` are held once for all structures of a fixture (its spec takes
 * every computed step back and brings it again), and so are those called
 * `reread` (a share of the cells is read and then every cell while a view
 * wears the computed elements, and each row's walk is asked again after each
 * reading), and those called `session` and `anndata`.
 */
import { SAMPLE_ORIGIN } from './origins.mjs';

/**
 * The fixture of the latent-space methods' rows (neighbors, UMAP, Leiden):
 * 300 cells; it stores a twin of every structure those methods write
 * (`scripts/generate-data-mapping-fixtures.py` `first_class_fixture`: the
 * full data-mapping fixture with the record scanpy writes beside a graph).
 */
export const FIRST_CLASS_FIXTURE = 'compute-first-class.h5ad';
export const FIRST_CLASS_CELLS = 300;

/**
 * The fixture of the Prepare rows: the counts of 600 cells and 300 genes
 * with scanpy's stored twin of every structure QC metrics, QC flags, size
 * factors, gene selection and PCA write (`scripts/generate-counts-fixtures.py`
 * `first_class_anndata`).
 */
export const PREPARE_FIXTURE = 'compute-counts-first-class.h5ad';
export const PREPARE_CELLS = 600;

/**
 * The fixture of the raw-mapped row: `X` the log-normalised values of 150
 * selected genes, `raw` the counts of all 300 with the selection stored in
 * `raw.var` (`scripts/generate-counts-fixtures.py` `raw_anndata`). Its
 * expression is mapped to `raw`, so a selection computed on its counts is a
 * column of `raw.var`.
 */
export const RAW_FIXTURE = 'compute-counts-raw.h5ad';
export const RAW_CELLS = 600;

/** The computations that make the computed twins, in the order they run; each names what it writes on this fixture. */
export const FIRST_CLASS_RUNS = Object.freeze([
  // The file stores `distances` and `connectivities`: the usual name takes the first number it does not store.
  { type: 'compute.neighbors', params: { use_rep: 'X_scVI' } },
  { type: 'compute.leiden', params: { graph: 'neighbors_2_connectivities' } },
  { type: 'compute.umap', params: { graph: 'neighbors_2_connectivities', maxiter: 30 } },
]);

/**
 * The computations of the Prepare rows on their fixture, in order. The file
 * stores a twin of each set of keys, so each set is numbered as one
 * (`total_counts_2`, …).
 */
export const PREPARE_RUNS = Object.freeze([
  { type: 'compute.qc-metrics', params: {} },
  { type: 'compute.qc-flags', params: {} },
  { type: 'compute.normalize-total', params: {} },
  { type: 'compute.highly-variable-genes', params: { flavor: 'seurat', n_top_genes: 100, batch_key: 'sample' } },
  // The file stores scanpy's PCA under `pca`: the set takes `pca_2`, the key scanpy writes all three under
  // (`key_added`: obsm, varm and uns alike).
  { type: 'compute.pca', params: { n_comps: 20, mask_var: 'highly_variable_2' } },
]);

/** The computation of the raw-mapped row: a selection on the counts of `raw`, numbered as the file stores `raw.var['highly_variable']`. */
export const RAW_RUNS = Object.freeze([
  { type: 'compute.highly-variable-genes', params: { flavor: 'seurat', n_top_genes: 100 } },
]);

/**
 * The fixture of the trajectory's rows: 400 cells of a planted branching
 * path (a stem, then the arms Alpha and Beta), its rows stored in priority
 * order, with scanpy's stored twin of every structure the diffusion map,
 * DPT and PAGA write, and Palantir's outputs in the shape Palantir writes
 * them (`scripts/generate-trajectory-fixtures.py`): `X_diffmap`,
 * `diffmap_evals`, `dpt_pseudotime`, `iroot` (the root's row in this file),
 * `paga` with `pos`, `leiden_sizes`, `DM_EigenVectors`, `DM_EigenValues`,
 * `DM_EigenVectors_multiscaled`, `palantir_pseudotime`, `palantir_entropy`,
 * `palantir_fate_probabilities` (a data frame), `palantir_waypoints` (names)
 * and `gene_trends_Alpha`, `gene_trends_Beta` (data frames of the genes).
 */
export const TRAJECTORY_FIXTURE = 'compute-trajectory-first-class.h5ad';
export const TRAJECTORY_CELLS = 400;

/**
 * The same object, its text in pandas' own string type
 * (`nullable-string-array`), as anndata writes every index with pandas 3:
 * what Compute does of the one it does of the other.
 */
export const TRAJECTORY_NULLABLE_TEXT_FIXTURE = 'compute-trajectory-nullable-text.h5ad';

/**
 * The computations of the trajectory's rows on their fixture, in order:
 * the root is the stem's first cell, named outright with its category; the
 * fates are named by the arms. The file stores a twin of each set of keys,
 * so each set is numbered as one (`X_diffmap_2` with `diffmap_evals_2`,
 * `paga_2` with `leiden_sizes_2`, …); Palantir reads the diffusion maps made
 * before it, and gene trends follow the newest pseudotime (Palantir's, a
 * lineage a fate) over every gene.
 */
export const TRAJECTORY_RUNS = Object.freeze([
  { type: 'compute.diffmap', params: {} },
  { type: 'compute.dpt', params: { root: { field: 'cell_type', category: 'Stem', cell: 0 } } },
  { type: 'compute.paga', params: { groups: 'leiden' } },
  { type: 'compute.palantir-diffmap', params: {} },
  { type: 'compute.palantir', params: { root: { field: 'cell_type', category: 'Stem', cell: 0 }, terminal_states: { field: 'cell_type', categories: ['Alpha', 'Beta'] }, num_waypoints: 100 } },
  { type: 'compute.gene-trends', params: { use_mask: false } },
]);

/**
 * The fixture of the embeddings' rows: the trajectory's planted path, its
 * cells in their own order, with scanpy's stored twin of each embedding and
 * density Compute's layouts write (`scripts/generate-trajectory-fixtures.py`
 * `embeddings_anndata`): `X_tsne` with `tsne`, `X_draw_graph_fa` with
 * `draw_graph`, a layout in 3D (`X_umap_3d`), and `umap_density_cell_type`
 * with its record, beside `X_pca`, `X_umap` and the neighbors of `X_pca`.
 */
export const EMBEDDINGS_FIXTURE = 'compute-embeddings-first-class.h5ad';
export const EMBEDDINGS_CELLS = 400;

/**
 * The computations of the embeddings' rows on their fixture, in order. The
 * file stores a twin of each set of keys, so each is numbered as one
 * (`X_tsne_2` with `tsne_2`, …); t-SNE makes its own neighbors first, under
 * keys the file does not hold (`tsne_neighbors_…`). The t-SNE is short, as
 * UMAP's of the first fixture is: what is walked is what it writes.
 * ForceAtlas2 runs in 2D: a fixture's runs are one a method (each is a test),
 * and its 3D layout is the same structure, held by the golden history and the
 * Pancreas test.
 */
export const EMBEDDINGS_RUNS = Object.freeze([
  { type: 'compute.tsne', params: { early_exaggeration_iter: 50, n_iter: 100 } },
  { type: 'compute.draw-graph', params: {} },
  { type: 'compute.embedding-density', params: { basis: 'X_umap', groupby: 'cell_type' } },
]);

/**
 * The fixture of the clusterings' and scores' rows: 400 cells of four
 * planted types and two batches, with scanpy's stored twin of every element
 * a sub-clustering, a ladder's rung, a gene score, the cell cycle and the
 * dendrogram write (`scripts/generate-clustering-fixtures.py`):
 * `leiden_R` (the T cells refined at 0.5), `leiden_r0.5`, `T markers`, `S_score`,
 * `G2M_score`, `phase` and `dendrogram_cell_type`, beside `X_pca`, `X_umap`
 * and the neighbors of `X_pca`.
 */
export const CLUSTERING_FIXTURE = 'compute-clustering-first-class.h5ad';
export const CLUSTERING_CELLS = 400;

/**
 * The computations of the clusterings' rows on their fixture, in order. The
 * file stores a twin of each, so each is numbered as one (`leiden_R_2`,
 * `leiden_r0.5_2` beside the ladder's `leiden`, `T markers_2`, `S_score_2`
 * with the rest of its set, `dendrogram_cell_type_2`). The score is the one
 * Gene signature's run of that set with scanpy's module score requires
 * (`signature-options.js` `signatureComputes`), so the analysis reads it
 * and computes nothing; the cell cycle takes Tirosh et al.'s lists, of which
 * the file holds the first ten genes each.
 */
export const CLUSTERING_RUNS = Object.freeze([
  { type: 'compute.leiden', params: { restrict_to: { field: 'cell_type', categories: ['T'] }, resolution: 0.5 } },
  { type: 'compute.leiden', params: { resolutions: [0.5, 1] } },
  { type: 'compute.score-genes', params: { gene_list: { name: 'T markers', genes: ['CD3E', 'CD3D', 'IL7R', 'CD2'] }, flavor: 'module', ctrl_size: 50, n_bins: 25, random_state: 0 } },
  { type: 'compute.score-genes-cell-cycle', params: {} },
  { type: 'compute.dendrogram', params: { groupby: 'cell_type', use_rep: 'X_pca' } },
]);

/**
 * The fixture of the quality checks' and graph tools' rows: 400 cells of
 * four planted types in four samples, the first two controls and the last
 * two stimulated (the NK cells enriched there), a clustering that mostly
 * follows the types and an annotation of the types (a third of the cells
 * none, one in eight given another type), with
 * the stored twin of every element doublets, layout quality, label purity,
 * label propagation, labeling agreement, batch mixing and condition
 * enrichment write (`scripts/generate-quality-fixtures.py`): scanpy's
 * Scrublet by sample (`doublet_score`, `predicted_doublet`, `scrublet`),
 * `umap_quality` with its Split and its other dimension's, `cell_type_purity`,
 * `annotation_propagated` with its confidence, `cluster_vs_cell_type_agreement`
 * (a column and a record), `sample_lisi`, and `condition_enrichment_logfc`,
 * `_significant`, its record and its index cells, beside `X_pca`, `X_umap`,
 * `X_umap_3d` and the neighbors of `X_pca`.
 */
export const QUALITY_FIXTURE = 'compute-quality-first-class.h5ad';
export const QUALITY_CELLS = 400;

/**
 * The computations of the quality rows on their fixture, in order. The file
 * stores a twin of each set of keys, so each set is numbered as one
 * (`doublet_score_2` with the rest of its set, `umap_quality_2`, …). Layout
 * quality compares `X_umap` with its other dimension (the second layout
 * left to Automatic) with Split; it, batch mixing and condition enrichment
 * make neighbors of their own first. Doublets take as many principal
 * components as the file's twin was made with.
 */
export const QUALITY_RUNS = Object.freeze([
  { type: 'compute.scrublet', params: { batch_key: 'sample', n_prin_comps: 10 } },
  { type: 'compute.layout-quality', params: { basis: 'X_umap', basis2: null, split: true } },
  { type: 'compute.label-purity', params: { labels: 'cell_type' } },
  { type: 'compute.label-propagation', params: { labels: 'annotation' } },
  { type: 'compute.label-agreement', params: { labels: 'cluster', reference: 'cell_type' } },
  { type: 'compute.batch-mixing', params: { batch_key: 'sample', label_key: 'cell_type' } },
  { type: 'compute.condition-enrichment', params: { condition: { field: 'condition', categories: ['ctrl', 'stim'] }, sample_key: 'sample' } },
]);

/**
 * The fixture of reference mapping's rows: 400 cells of the quality
 * fixture's planted model, with the stored twin of every element a mapping
 * writes, scanpy's `tl.ingest` of them onto the reference
 * (`scripts/generate-reference-fixtures.py`): `cell_type` (the labels
 * carried) with `cell_type_confidence`, `X_pca` (the projection), `X_umap`
 * (the placement) and `uns['ingest']`, beside `sample`, `condition` and
 * `cluster`.
 */
export const REFERENCE_FIXTURE = 'compute-reference-first-class.h5ad';
export const REFERENCE_CELLS = 400;

/**
 * The dataset the cells are mapped onto, named as a link a person gives:
 * 400 other cells of the same model, with scanpy's principal components of
 * their log-normalized values stored (`X_pca`, `varm['PCs']`, `uns['pca']`)
 * and its UMAP (`X_umap`, `uns['umap']`).
 */
export const REFERENCE_LINK = `${SAMPLE_ORIGIN}/tests/browser/fixtures/compute-reference.h5ad`;

/**
 * The computations of the reference rows on their fixture: the reference's
 * cell types carried and the cells placed on its UMAP, on its stored
 * components (the file stores a twin of each key, so the set is numbered as
 * one: `cell_type_2`, `cell_type_2_confidence`, `X_pca_2`, `X_umap_2`,
 * `ingest_2`); then QC metrics, the result of another method that lands
 * beside the mapping (the walk `markers`).
 */
export const REFERENCE_RUNS = Object.freeze([
  { type: 'compute.ingest', params: { reference: REFERENCE_LINK, labels: ['cell_type'], embedding: 'X_umap' } },
  { type: 'compute.qc-metrics', params: {} },
]);

/**
 * Each fixture of the matrix: the cells it opens with, the computations that
 * make its computed twins, the categorical field its walks group by, and
 * whether a session of it is applied in R too (`r`; workflow 1's spec
 * applies the other fixtures' structures there).
 */
export const FIRST_CLASS_FIXTURES = Object.freeze({
  [FIRST_CLASS_FIXTURE]: Object.freeze({ cells: FIRST_CLASS_CELLS, runs: FIRST_CLASS_RUNS, groups: 'cell_type', r: false }),
  [PREPARE_FIXTURE]: Object.freeze({ cells: PREPARE_CELLS, runs: PREPARE_RUNS, groups: 'sample', r: false }),
  [RAW_FIXTURE]: Object.freeze({ cells: RAW_CELLS, runs: RAW_RUNS, groups: 'sample', r: false }),
  [TRAJECTORY_FIXTURE]: Object.freeze({ cells: TRAJECTORY_CELLS, runs: TRAJECTORY_RUNS, groups: 'cell_type', r: true }),
  [EMBEDDINGS_FIXTURE]: Object.freeze({ cells: EMBEDDINGS_CELLS, runs: EMBEDDINGS_RUNS, groups: 'cell_type', r: true }),
  [CLUSTERING_FIXTURE]: Object.freeze({ cells: CLUSTERING_CELLS, runs: CLUSTERING_RUNS, groups: 'cell_type', r: true }),
  [QUALITY_FIXTURE]: Object.freeze({ cells: QUALITY_CELLS, runs: QUALITY_RUNS, groups: 'cell_type', r: true }),
  [REFERENCE_FIXTURE]: Object.freeze({ cells: REFERENCE_CELLS, runs: REFERENCE_RUNS, groups: 'sample', r: true }),
});

/**
 * The spec that walks each fixture's rows, by its file name under `tests/browser/`: each spec takes its fixtures from
 * here (`fixturesOf`), and `tests/compute-methods-contract.test.mjs` holds the fixtures listed to those of
 * `FIRST_CLASS_FIXTURES`, so a fixture no spec walks fails there.
 */
export const FIRST_CLASS_SPECS = Object.freeze({
  'compute-first-class.spec.mjs': Object.freeze([FIRST_CLASS_FIXTURE]),
  'compute-first-class-prepare.spec.mjs': Object.freeze([PREPARE_FIXTURE, RAW_FIXTURE]),
  'compute-first-class-trajectory.spec.mjs': Object.freeze([TRAJECTORY_FIXTURE]),
  'compute-first-class-embeddings.spec.mjs': Object.freeze([EMBEDDINGS_FIXTURE]),
  'compute-first-class-clustering.spec.mjs': Object.freeze([CLUSTERING_FIXTURE]),
  'compute-first-class-quality.spec.mjs': Object.freeze([QUALITY_FIXTURE]),
  'compute-first-class-reference.spec.mjs': Object.freeze([REFERENCE_FIXTURE]),
});

/**
 * The fixtures a spec walks, by its own address (`import.meta.url`).
 *
 * @param {string} specUrl
 * @returns {ReadonlyArray<string>}
 */
export function fixturesOf(specUrl) {
  const name = new URL(specUrl).pathname.split('/').at(-1);
  if (!Object.hasOwn(FIRST_CLASS_SPECS, name)) throw new RangeError(`${name} walks no fixture of FIRST_CLASS_SPECS.`);
  return FIRST_CLASS_SPECS[name];
}

/** The walks of a column of an `obsm` element: a field of the cells. */
const COLUMN_WALKS = Object.freeze([
  { id: 'column-listed', says: 'each of its columns is a continuous field of the dataset, named by its key and the column' },
  { id: 'color-continuous', says: 'the view is colored by a column of it, every cell given a value, with its legend' },
  { id: 'range-filter', says: 'a visible range of a column shows only the cells whose value lies in it, as many as a summary within the range counts, and its reset shows every cell again' },
  { id: 'summarized', says: 'a column is summarized by the categories of another field, every cell counted once' },
  { id: 'highlight-range', says: 'a highlight page made from a range of a column holds the cells of the range' },
  { id: 'quick', says: 'Quick shows a column\'s statistics' },
  { id: 'read-only', says: 'a column is renamed and deleted nowhere, and a copy of it is a field of a person\'s own' },
]);

/** The walks of every element of the trajectory: its step taken back and brought again, its cells read again, and where it is written. */
const KEPT_WALKS = Object.freeze([
  { id: 'undo', says: 'Undo across the step that made it takes it out of every list, and Redo brings it back' },
  { id: 'reread', says: 'after the cells are read again it is what it was' },
  { id: 'session', says: 'a saved session reopens it, with its values and from its recipe alone' },
  { id: 'anndata', says: 'Save AnnData writes it, anndata reads it, cellucid-python and cellucid-r write the same onto the dataset, and each opens again' },
]);

/** The walks of a column of flags: a field of two values, missing where a cell has none. */
const FLAGS_WALKS = Object.freeze([
  { id: 'listed', says: 'it is a field of the dataset' },
  { id: 'color', says: 'the view is colored by it, and its legend counts every cell once' },
  { id: 'filter', says: 'hiding one of its values hides those cells, and showing it brings them back' },
  { id: 'highlight-page', says: 'a highlight page made from one of its values holds every cell of that value' },
]);

const NUMBERS_WALKS = Object.freeze([
  { id: 'listed-continuous', says: 'it is a continuous field of the dataset' },
  { id: 'color-continuous', says: 'the view is colored by it, every cell given a value, with its legend' },
  { id: 'range-filter', says: 'a visible range of it shows only the cells whose value lies in the range, as many as a summary within the range counts, and its reset shows every cell again' },
  { id: 'summarized', says: 'it is summarized by the categories of another field, every cell counted once' },
  { id: 'highlight-range', says: 'a highlight page made from a range of it holds the cells of the range' },
  { id: 'quick', says: 'Quick shows its statistics' },
]);

/**
 * @type {ReadonlyArray<{fixture: string, structure: string, run: string, stored: {slot: string, key: string}, computed: {slot: string, key: string},
 *   own?: number, floats?: 'own'|null, reopened?: string, again?: Object, walks: ReadonlyArray<{id: string, says: string, refused?: boolean, diagnostic?: string}>}>} `fixture`:
 *   the file the row runs on (a key of `FIRST_CLASS_FIXTURES`); `run`: the computation of the fixture's runs that
 *   makes the computed twin, by its action (the rows of one are a test); `stored`: the file's own element, with the `column` of
 *   an `obsm` element that is walked as a field, the `columns` of its layout, the `graph` a sizes element is of;
 *   `own`: the extents, from the last, its method chooses for itself (a stored and a computed one differ in them);
 *   `floats`: 'own' where the file's floats are of another width;
 *   `reopened`: the walk a reopened file asks of it, where it is not its structure's own; `again`: the params its own
 *   computation is run again with to put other labels under its key, so a Marker genes result made again of them differs
 *   (Leiden's resolution 2 when not said); `refused`: what the walk asks for is refused, of both twins alike; `diagnostic`: the one the walk draws
 */
export const FIRST_CLASS_MATRIX = Object.freeze([
  {
    structure: 'obs.labels',
    run: 'compute.leiden',
    stored: { slot: 'obs', key: 'cell_type' },
    computed: { slot: 'obs', key: 'leiden' },
    walks: [
      { id: 'listed', says: 'it is a categorical field of the dataset' },
      // Before it is read a computed clustering says its count (the spec holds that as the runs land); a stored
      // column of an `.h5ad` says none until it is read, so the twins are compared once both are.
      { id: 'counted', says: 'once it is read, the field list says as many categories as it has' },
      { id: 'color', says: 'the view is colored by it, and its legend counts every cell once' },
      { id: 'filter', says: 'hiding one of its categories hides that category\'s cells, and showing it brings them back' },
      { id: 'rename', says: 'a category of it is renamed, and Undo takes the name back' },
      { id: 'summary', says: 'another field is summarized by its categories' },
      { id: 'undo', says: 'Undo across the step that made it takes it out of every list, and Redo brings it back' },
      { id: 'markers', says: 'Marker genes run on it: every one of its categories has its genes, and the run is out of date once other clusters are computed under its key (still so after another analysis changed and its result was drawn another way), not when another result lands' },
      // A result is the groups it ran on: what the column under its key holds since (other clusters, none) is
      // never read to say what the result is, when the analyses are captured or when a result is put back.
      { id: 'markers-kept', says: 'with Marker genes run on it, the result stays as it ran across other clusters computed under its key, Undo, the clustering removed, and a result put back while it is gone' },
      { id: 'composition', says: 'Composition runs on it as the field of cell types' },
      { id: 'composition-kept', says: 'with Composition run on it, the result stays as it ran across the same' },
      // What a person chose of the data is theirs: a setting that names the column is kept as it is while other
      // clusters are under its key or none, says so while the column is gone, and is put back by every move.
      { id: 'quick-set-kept', says: 'with Quick showing its composition, the choice stays across other clusters computed under its key (shown at once, the step that set it out of date), Undo, the clustering removed (said, the other fields still shown), a setting changed and undone while it is gone, and the removal undone' },
      { id: 'detailed-set-kept', says: 'with Detailed plotting it, the choice stays across the same' },
      { id: 'markers-set-kept', says: 'with Marker genes set to group by it, the option stays across the same, and a run while it is gone is refused' },
      { id: 'reread', says: 'after the cells are read again it is still a result the Computed list names, and the view colored by it still is' },
      { id: 'session', says: 'a saved session reopens it, with its values and from its recipe alone' },
      { id: 'anndata', says: 'Save AnnData writes it, anndata reads it, and the packages apply the session onto the object' },
    ],
  },
  {
    structure: 'obsm.embedding',
    run: 'compute.umap',
    stored: { slot: 'obsm', key: 'X_umap' },
    computed: { slot: 'obsm', key: 'X_umap_2' },
    walks: [
      { id: 'enabled', says: 'it is an embedding the data mapping offers' },
      { id: 'shown', says: 'a view shows it, every cell placed' },
      { id: 'undo', says: 'Undo across the step that made it takes it out of the mapping, and Redo brings it back' },
      { id: 'figure', says: 'the figure Export would download draws it' },
      { id: 'reread', says: 'after the cells are read again the view that shows it still shows it, every open cell placed' },
      { id: 'session', says: 'a saved session reopens it' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    structure: 'obsp.connectivities',
    run: 'compute.neighbors',
    stored: { slot: 'obsp', key: 'connectivities' },
    computed: { slot: 'obsp', key: 'neighbors_2_connectivities' },
    walks: [
      { id: 'mapped', says: 'it is mapped as the neighbor graph' },
      { id: 'read', says: 'a method reads it: clusters are computed from it' },
      { id: 'edges', says: 'its edges are drawn in a view: the screen with them on is another picture' },
      { id: 'reread', says: 'after the cells are read again it is still the mapped graph, and its edges are drawn among the open cells' },
      { id: 'session', says: 'a share carries it or computes it again on opening' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    structure: 'obsp.distances',
    run: 'compute.neighbors',
    stored: { slot: 'obsp', key: 'distances' },
    computed: { slot: 'obsp', key: 'neighbors_2_distances' },
    walks: [
      // A matrix of distances is no neighbor graph (it is not symmetric): the mapping refuses the file's and the computed one alike.
      { id: 'mapped', says: 'mapping it as the neighbor graph is refused the same way', refused: true },
      { id: 'session', says: 'a share carries it or computes it again on opening' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    structure: 'uns.record',
    run: 'compute.neighbors',
    stored: { slot: 'uns', key: 'scvi' },
    computed: { slot: 'uns', key: 'neighbors_2' },
    walks: [
      { id: 'record', says: 'it is read as the record of a neighbor graph: where its matrices are and how it was made' },
      { id: 'result', says: 'the result that holds it lists it among its elements' },
      { id: 'reread', says: 'after the cells are read again it is still read as that record' },
      { id: 'anndata', says: 'Save AnnData writes it and scanpy reads it' },
    ],
  },
  // The Prepare rows, on the counts fixture.
  {
    fixture: PREPARE_FIXTURE,
    structure: 'obs.numbers',
    run: 'compute.qc-metrics',
    stored: { slot: 'obs', key: 'total_counts' },
    computed: { slot: 'obs', key: 'total_counts_2' },
    walks: [
      { id: 'listed-continuous', says: 'it is a continuous field of the dataset' },
      { id: 'color-continuous', says: 'the view is colored by it, every cell given a value' },
      { id: 'range-filter', says: 'a visible range of it shows only the cells whose value lies in the range, as many as a summary within the range counts, and its reset shows every cell again' },
      { id: 'summarized', says: 'it is summarized by the categories of another field, every cell counted once' },
      { id: 'session', says: 'a saved session reopens it, with its values and from its recipe alone' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    fixture: PREPARE_FIXTURE,
    structure: 'obs.numbers',
    run: 'compute.normalize-total',
    stored: { slot: 'obs', key: 'size_factor' },
    computed: { slot: 'obs', key: 'size_factor_2' },
    walks: [
      { id: 'listed-continuous', says: 'it is a continuous field of the dataset' },
      { id: 'color-continuous', says: 'the view is colored by it, every cell given a value' },
      { id: 'session', says: 'a saved session reopens it, with its values and from its recipe alone' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    fixture: PREPARE_FIXTURE,
    structure: 'obs.counts',
    run: 'compute.qc-metrics',
    stored: { slot: 'obs', key: 'n_genes_by_counts' },
    computed: { slot: 'obs', key: 'n_genes_by_counts_2' },
    walks: [
      { id: 'listed-continuous', says: 'it is a continuous field of the dataset' },
      { id: 'color-continuous', says: 'the view is colored by it, every cell given a value' },
      { id: 'session', says: 'a saved session reopens it' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    fixture: PREPARE_FIXTURE,
    structure: 'obs.flags',
    run: 'compute.qc-flags',
    stored: { slot: 'obs', key: 'outlier' },
    computed: { slot: 'obs', key: 'outlier_2' },
    walks: [
      { id: 'listed', says: 'it is a field of the dataset' },
      { id: 'color', says: 'the view is colored by it, and its legend counts every cell once' },
      { id: 'filter', says: 'hiding one of its values hides those cells, and showing it brings them back' },
      { id: 'highlight-page', says: 'a highlight page made from one of its values holds every cell of that value' },
      { id: 'session', says: 'a saved session reopens it' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    fixture: PREPARE_FIXTURE,
    structure: 'var.numbers',
    run: 'compute.highly-variable-genes',
    stored: { slot: 'var', key: 'means' },
    computed: { slot: 'var', key: 'means_2' },
    walks: [
      // A column of numbers marks no genes: the mapping refuses the file's and the computed one alike.
      { id: 'mapped-genes', says: 'mapping it as the highly variable genes is refused the same way', refused: true },
      { id: 'session', says: 'a saved session reopens it' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    fixture: PREPARE_FIXTURE,
    structure: 'var.selection',
    run: 'compute.highly-variable-genes',
    stored: { slot: 'var', key: 'highly_variable' },
    computed: { slot: 'var', key: 'highly_variable_2' },
    walks: [
      { id: 'mapped-genes', says: 'it is mapped as the highly variable genes' },
      // Another selection under its key is asked of the computed twin alone (no computation replaces a column of the file).
      { id: 'markers-genes', says: 'mapped, Marker genes with "Only genes in: Highly variable" tests only the genes it marks, and the run is out of date once another selection is computed under its key, up to date again when that is undone' },
      { id: 'diagnostic', says: 'its gene plot draws the genes it marks apart from the others, with a row of its table for every gene' },
      { id: 'session', says: 'a saved session reopens it' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    fixture: RAW_FIXTURE,
    structure: 'var.selection',
    run: 'compute.highly-variable-genes',
    stored: { slot: 'raw.var', key: 'highly_variable' },
    computed: { slot: 'raw.var', key: 'highly_variable_2' },
    walks: [
      { id: 'candidate', says: 'with the expression mapped to raw, it is a highly variable genes candidate of raw.var, and mapped as the highly variable genes' },
      { id: 'session', says: 'a saved session reopens it' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    fixture: PREPARE_FIXTURE,
    structure: 'var.flags',
    run: 'compute.highly-variable-genes',
    stored: { slot: 'var', key: 'highly_variable_intersection' },
    computed: { slot: 'var', key: 'highly_variable_intersection_2' },
    walks: [
      { id: 'mapped-genes', says: 'it marks genes: it is mapped as the highly variable genes' },
      { id: 'session', says: 'a saved session reopens it' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    fixture: PREPARE_FIXTURE,
    structure: 'obsm.latent',
    run: 'compute.pca',
    stored: { slot: 'obsm', key: 'X_pca', column: 3 },
    computed: { slot: 'obsm', key: 'pca_2', column: 3 },
    walks: [
      ...COLUMN_WALKS,
      { id: 'mapped-latent', says: 'it is mapped as the latent space' },
      { id: 'latent-outliers', says: 'mapped as the latent space, the outlier filter of a field hides the cells of each category furthest from it there, as many of each, and its threshold of 1 shows them again' },
      { id: 'neighbors', says: 'a method reads it: neighbors are computed in it' },
      { id: 'layout', says: 'its first two columns are a layout Data mapping offers, and once enabled a view shows them, every cell placed' },
      { id: 'session', says: 'a saved session reopens it' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    fixture: PREPARE_FIXTURE,
    structure: 'varm.loadings',
    run: 'compute.pca',
    stored: { slot: 'varm', key: 'PCs' },
    computed: { slot: 'varm', key: 'pca_2' },
    walks: [
      { id: 'result', says: 'the result that holds it lists it among its elements' },
      { id: 'session', says: 'a saved session reopens it: saved again from there, the copy holds it as it holds the stored one' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    fixture: PREPARE_FIXTURE,
    structure: 'uns.decomposition',
    run: 'compute.pca',
    stored: { slot: 'uns', key: 'pca' },
    computed: { slot: 'uns', key: 'pca_2' },
    walks: [
      { id: 'decomposition', says: 'it is read as the record of a decomposition: its variance and the share of it each component explains' },
      { id: 'diagnostic', says: 'the variance plot draws from it: a bar a component, its share, the cumulative share, and a table row a component (for the computed twin, what its Computed details draw)' },
      { id: 'result', says: 'the result that holds it lists it among its elements' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  // The trajectory's rows, on the planted branching path.
  ...[
    ['dpt_pseudotime', 'dpt_pseudotime_2', 'compute.dpt'],
    ['palantir_pseudotime', 'palantir_pseudotime_2', 'compute.palantir'],
    ['palantir_entropy', 'palantir_entropy_2', 'compute.palantir'],
  ].map(([stored, computed, run]) => ({
    fixture: TRAJECTORY_FIXTURE,
    structure: 'obs.numbers',
    run,
    stored: { slot: 'obs', key: stored },
    computed: { slot: 'obs', key: computed },
    // Palantir writes float64, Cellucid float32 (as scanpy's pseudotime is).
    floats: run === 'compute.palantir' ? 'own' : null,
    walks: [...NUMBERS_WALKS, { id: 'drawn', diagnostic: 'by-group', says: 'its Computed details draw it by group, the numbers in a table' }, ...KEPT_WALKS],
  })),
  ...[['X_diffmap', 'X_diffmap_2', 'compute.diffmap'], ['DM_EigenVectors', 'DM_EigenVectors_2', 'compute.palantir-diffmap']].map(([stored, computed, run]) => ({
    fixture: TRAJECTORY_FIXTURE,
    structure: 'obsm.components',
    run,
    stored: { slot: 'obsm', key: stored, column: 1, columns: [1, 2] },
    computed: { slot: 'obsm', key: computed, column: 1, columns: [1, 2] },
    walks: [
      ...COLUMN_WALKS,
      { id: 'layout', says: 'its components from the second on are a layout Data mapping offers, and once enabled a view shows them, every cell placed' },
      { id: 'figure', says: 'the figure Export would download draws them' },
      ...KEPT_WALKS,
    ],
  })),
  {
    fixture: TRAJECTORY_FIXTURE,
    structure: 'obsm.space',
    run: 'compute.palantir-diffmap',
    stored: { slot: 'obsm', key: 'DM_EigenVectors_multiscaled', column: 0 },
    computed: { slot: 'obsm', key: 'DM_EigenVectors_multiscaled_2', column: 0 },
    // As many columns as the eigengap keeps.
    own: 1,
    walks: [...COLUMN_WALKS, { id: 'layout', says: 'its first two columns are a layout Data mapping offers, and once enabled a view shows them, every cell placed' }, ...KEPT_WALKS],
  },
  {
    fixture: TRAJECTORY_FIXTURE,
    structure: 'obsm.table',
    run: 'compute.palantir',
    stored: { slot: 'obsm', key: 'palantir_fate_probabilities', column: 'Beta' },
    computed: { slot: 'obsm', key: 'palantir_fate_probabilities_2', column: 'Beta' },
    walks: [
      ...COLUMN_WALKS,
      { id: 'layout', says: 'its first two columns are a layout Data mapping offers, and once enabled a view shows them, every cell placed' },
      { id: 'drawn', diagnostic: 'fates', says: 'its Computed details draw each fate by group, the numbers in a table' },
      ...KEPT_WALKS,
    ],
  },
  {
    fixture: TRAJECTORY_FIXTURE,
    structure: 'varm.table',
    run: 'compute.gene-trends',
    stored: { slot: 'varm', key: 'gene_trends_Beta' },
    computed: { slot: 'varm', key: 'gene_trends_Beta_2' },
    // As many columns as the run has bins.
    own: 1,
    walks: [
      { id: 'result', says: 'the result that holds it lists it among its elements' },
      { id: 'drawn', diagnostic: 'trends', says: 'its Computed details draw every gene\'s trend, and an agent reads those genes' },
      ...KEPT_WALKS,
    ],
  },
  {
    fixture: TRAJECTORY_FIXTURE,
    structure: 'uns.eigenvalues',
    run: 'compute.diffmap',
    stored: { slot: 'uns', key: 'diffmap_evals' },
    computed: { slot: 'uns', key: 'diffmap_evals_2' },
    walks: [
      { id: 'diagnostic', says: 'the eigenvalue plot draws from it: a bar a component, from the stationary one down, and a table row a component (for the computed twin, what its Computed details draw)' },
      { id: 'result', says: 'the result that holds it lists it among its elements' },
      ...KEPT_WALKS,
    ],
  },
  {
    fixture: TRAJECTORY_FIXTURE,
    structure: 'uns.eigenvalues',
    run: 'compute.palantir-diffmap',
    stored: { slot: 'uns', key: 'DM_EigenValues' },
    computed: { slot: 'uns', key: 'DM_EigenValues_2' },
    // No plot of Palantir's maps draws them: the dataset reopened is saved again, and its copy holds them.
    reopened: 'saved',
    walks: [{ id: 'result', says: 'the result that holds it lists it among its elements' }, ...KEPT_WALKS.filter(walk => walk.id !== 'reread')],
  },
  {
    fixture: TRAJECTORY_FIXTURE,
    structure: 'uns.cell',
    run: 'compute.dpt',
    stored: { slot: 'uns', key: 'iroot' },
    computed: { slot: 'uns', key: 'iroot_2' },
    walks: [
      { id: 'root', says: 'it is read as the cell it names, and a pseudotime is computed from it' },
      { id: 'result', says: 'the result that holds it lists it among its elements' },
      ...KEPT_WALKS,
    ],
  },
  {
    fixture: TRAJECTORY_FIXTURE,
    structure: 'uns.cells',
    run: 'compute.palantir',
    stored: { slot: 'uns', key: 'palantir_waypoints' },
    computed: { slot: 'uns', key: 'palantir_waypoints_2' },
    // As many as the search finds.
    own: 1,
    walks: [
      { id: 'cells', says: 'each cell it names is a cell of the dataset, and none is named twice' },
      { id: 'result', says: 'the result that holds it lists it among its elements' },
      ...KEPT_WALKS,
    ],
  },
  {
    fixture: TRAJECTORY_FIXTURE,
    structure: 'uns.abstraction',
    run: 'compute.paga',
    stored: { slot: 'uns', key: 'paga' },
    computed: { slot: 'uns', key: 'paga_2' },
    walks: [
      { id: 'overlay', says: 'it is offered as the PAGA overlay, drawn in the view and in the figure Export would download, a node a group' },
      { id: 'result', says: 'the result that holds it lists it among its elements' },
      { id: 'drawn', diagnostic: 'connectivity', says: 'its Computed details draw its connectivities, the pairs in a table' },
      ...KEPT_WALKS,
    ],
  },
  {
    fixture: TRAJECTORY_FIXTURE,
    structure: 'uns.sizes',
    run: 'compute.paga',
    stored: { slot: 'uns', key: 'leiden_sizes', graph: 'paga' },
    computed: { slot: 'uns', key: 'leiden_sizes_2', graph: 'paga_2' },
    walks: [
      { id: 'sizes', says: 'its graph of groups reads it as each group\'s cells, every cell counted once' },
      { id: 'result', says: 'the result that holds it lists it among its elements' },
      ...KEPT_WALKS,
    ],
  },
  // The embeddings' rows: each layout is an embedding as UMAP's is, the density a field of numbers as a pseudotime is.
  ...[['X_tsne', 'X_tsne_2', 'compute.tsne'], ['X_draw_graph_fa', 'X_draw_graph_fa_2', 'compute.draw-graph']].map(([stored, computed, run]) => ({
    fixture: EMBEDDINGS_FIXTURE,
    structure: 'obsm.embedding',
    run,
    stored: { slot: 'obsm', key: stored },
    computed: { slot: 'obsm', key: computed },
    walks: [
      { id: 'enabled', says: 'it is an embedding the data mapping offers' },
      { id: 'shown', says: 'a view shows it, every cell placed' },
      { id: 'figure', says: 'the figure Export would download draws it' },
      ...KEPT_WALKS,
    ],
  })),
  {
    fixture: EMBEDDINGS_FIXTURE,
    structure: 'obs.numbers',
    run: 'compute.embedding-density',
    stored: { slot: 'obs', key: 'umap_density_cell_type' },
    computed: { slot: 'obs', key: 'umap_density_cell_type_2' },
    // scanpy writes float64, Cellucid float32.
    floats: 'own',
    walks: [...NUMBERS_WALKS, ...KEPT_WALKS],
  },
  // The clusterings' and scores' rows: a refinement and a ladder's rung are clusterings as Leiden's is, a score and
  // the cell cycle's scores numbers of the cells, the phase a labeling, the dendrogram a record by its labeling.
  {
    fixture: CLUSTERING_FIXTURE,
    structure: 'obs.labels',
    run: 'compute.leiden',
    stored: { slot: 'obs', key: 'leiden_R' },
    computed: { slot: 'obs', key: 'leiden_R_2' },
    walks: [
      { id: 'listed', says: 'it is a categorical field of the dataset' },
      { id: 'counted', says: 'once it is read, the field list says as many categories as it has' },
      { id: 'color', says: 'the view is colored by it, and its legend counts every cell once' },
      { id: 'filter', says: 'hiding one of its categories hides that category\'s cells, and showing it brings them back' },
      { id: 'rename', says: 'a category of it is renamed, and Undo takes the name back' },
      { id: 'merge', says: 'two of its categories are made one from its legend, every cell of both in it, and Undo takes it back' },
      { id: 'summary', says: 'another field is summarized by its categories' },
      { id: 'markers', says: 'Marker genes run on it: every one of its categories has its genes, and the run is out of date once other clusters are computed under its key, not when another result lands' },
      { id: 'differential', says: 'Differential expression runs between two of its sub-clusters: each side its cells, every gene tested, and the run is out of date once other sub-clusters are computed under its key, up to date again when that is undone' },
      { id: 'composition', says: 'Composition runs on it as the field of cell types' },
      ...KEPT_WALKS,
    ],
  },
  {
    fixture: CLUSTERING_FIXTURE,
    structure: 'obs.labels',
    run: 'compute.leiden',
    stored: { slot: 'obs', key: 'leiden_r0.5' },
    computed: { slot: 'obs', key: 'leiden_r0.5_2' },
    walks: [
      { id: 'listed', says: 'a rung of the ladder is a categorical field of the dataset' },
      { id: 'counted', says: 'once it is read, the field list says as many categories as it has' },
      { id: 'color', says: 'the view is colored by it, and its legend counts every cell once' },
      { id: 'filter', says: 'hiding one of its categories hides that category\'s cells, and showing it brings them back' },
      { id: 'scrub', says: 'colored by it, the Scrub\'s slider moves over its ladder, recoloring the view, and letting go records one coloring step' },
      ...KEPT_WALKS,
    ],
  },
  {
    fixture: CLUSTERING_FIXTURE,
    structure: 'obs.numbers',
    run: 'compute.score-genes',
    stored: { slot: 'obs', key: 'T markers' },
    computed: { slot: 'obs', key: 'T markers_2' },
    // scanpy writes float64, Cellucid float32.
    floats: 'own',
    walks: [
      ...NUMBERS_WALKS,
      { id: 'signature', says: 'Gene signature of the set it scored finds it computed, computes nothing, and plots it by each cell type' },
      ...KEPT_WALKS,
    ],
  },
  {
    fixture: CLUSTERING_FIXTURE,
    structure: 'obs.labels',
    run: 'compute.score-genes-cell-cycle',
    stored: { slot: 'obs', key: 'phase' },
    computed: { slot: 'obs', key: 'phase_2' },
    walks: [
      { id: 'listed', says: 'the phase is a categorical field of the dataset' },
      { id: 'color', says: 'the view is colored by it, and its legend counts every cell once' },
      { id: 'filter', says: 'hiding one of its phases hides those cells, and showing it brings them back' },
      { id: 'composition', says: 'Composition runs on it as the field of cell types' },
      ...KEPT_WALKS,
    ],
  },
  {
    fixture: CLUSTERING_FIXTURE,
    structure: 'obs.numbers',
    run: 'compute.score-genes-cell-cycle',
    stored: { slot: 'obs', key: 'S_score' },
    computed: { slot: 'obs', key: 'S_score_2' },
    floats: 'own',
    walks: [...NUMBERS_WALKS, ...KEPT_WALKS],
  },
  {
    fixture: CLUSTERING_FIXTURE,
    structure: 'uns.hierarchy',
    run: 'compute.dendrogram',
    stored: { slot: 'uns', key: 'dendrogram_cell_type' },
    computed: { slot: 'uns', key: 'dendrogram_cell_type_2' },
    walks: [
      { id: 'result', says: 'the result that holds it lists it among its elements' },
      { id: 'drawn', diagnostic: 'dendrogram', says: 'its Computed details draw the tree over its groups, the order in a table' },
      { id: 'dotplot', says: 'the dot plot of its groups ordered by a dendrogram takes its order, and says it is its' },
      // No list of the page reads a dendrogram: the dataset reopened is saved again, and its copy holds it.
      ...KEPT_WALKS.filter(walk => walk.id !== 'reread'),
    ],
  },
  // The quality checks' and graph tools' rows, on the quality fixture.
  {
    fixture: QUALITY_FIXTURE,
    structure: 'obs.numbers',
    run: 'compute.scrublet',
    stored: { slot: 'obs', key: 'doublet_score' },
    computed: { slot: 'obs', key: 'doublet_score_2' },
    // scanpy writes float64, Cellucid float32.
    floats: 'own',
    walks: [...NUMBERS_WALKS, ...KEPT_WALKS],
  },
  {
    fixture: QUALITY_FIXTURE,
    structure: 'obs.flags',
    run: 'compute.scrublet',
    stored: { slot: 'obs', key: 'predicted_doublet' },
    computed: { slot: 'obs', key: 'predicted_doublet_2' },
    walks: [...FLAGS_WALKS, { id: 'composition', says: 'Composition runs on it as the field of cell types' }, ...KEPT_WALKS],
  },
  {
    fixture: QUALITY_FIXTURE,
    structure: 'uns.record',
    run: 'compute.scrublet',
    stored: { slot: 'uns', key: 'scrublet' },
    computed: { slot: 'uns', key: 'scrublet_2' },
    // No list of the page reads a record of doublets: the dataset reopened is saved again, and its copy holds it.
    reopened: 'saved',
    walks: [
      { id: 'result', says: 'the result that holds it lists it among its elements' },
      { id: 'drawn', diagnostic: 'score-distribution', says: 'its Computed details draw the scores by sample, a row a sample in a table' },
      ...KEPT_WALKS.filter(walk => walk.id !== 'reread'),
    ],
  },
  {
    fixture: QUALITY_FIXTURE,
    structure: 'obs.numbers',
    run: 'compute.layout-quality',
    stored: { slot: 'obs', key: 'umap_quality' },
    computed: { slot: 'obs', key: 'umap_quality_2' },
    walks: [...NUMBERS_WALKS, ...KEPT_WALKS],
  },
  {
    fixture: QUALITY_FIXTURE,
    structure: 'obs.numbers',
    run: 'compute.layout-quality',
    stored: { slot: 'obs', key: 'umap_torn' },
    computed: { slot: 'obs', key: 'umap_torn_2' },
    walks: [NUMBERS_WALKS[0], NUMBERS_WALKS[1], ...KEPT_WALKS],
  },
  {
    fixture: QUALITY_FIXTURE,
    structure: 'obs.numbers',
    run: 'compute.layout-quality',
    stored: { slot: 'obs', key: 'umap_vs_umap_3d_quality' },
    computed: { slot: 'obs', key: 'umap_vs_umap_3d_quality_2' },
    walks: [NUMBERS_WALKS[0], NUMBERS_WALKS[1], ...KEPT_WALKS],
  },
  {
    fixture: QUALITY_FIXTURE,
    structure: 'obs.numbers',
    run: 'compute.label-purity',
    stored: { slot: 'obs', key: 'cell_type_purity' },
    computed: { slot: 'obs', key: 'cell_type_purity_2' },
    walks: [...NUMBERS_WALKS, ...KEPT_WALKS],
  },
  {
    fixture: QUALITY_FIXTURE,
    structure: 'obs.labels',
    run: 'compute.label-propagation',
    stored: { slot: 'obs', key: 'annotation_propagated' },
    computed: { slot: 'obs', key: 'annotation_propagated_2' },
    // Its own computation again of another labeling puts other labels under its key (another alpha can fill the same
    // labels, and a Marker genes result made again of them is the one already shown).
    again: { labels: 'cluster' },
    walks: [
      { id: 'listed', says: 'it is a categorical field of the dataset' },
      { id: 'counted', says: 'once it is read, the field list says as many categories as it has' },
      { id: 'color', says: 'the view is colored by it, and its legend counts every cell once' },
      { id: 'filter', says: 'hiding one of its categories hides that category\'s cells, and showing it brings them back' },
      { id: 'rename', says: 'a category of it is renamed, and Undo takes the name back' },
      { id: 'markers', says: 'Marker genes run on it: every one of its categories has its genes, and the run is out of date once other labels are carried under its key, not when another result lands' },
      ...KEPT_WALKS,
    ],
  },
  {
    fixture: QUALITY_FIXTURE,
    structure: 'obs.numbers',
    run: 'compute.label-propagation',
    stored: { slot: 'obs', key: 'annotation_propagated_confidence' },
    computed: { slot: 'obs', key: 'annotation_propagated_2_confidence' },
    walks: [...NUMBERS_WALKS, ...KEPT_WALKS],
  },
  {
    fixture: QUALITY_FIXTURE,
    structure: 'obs.flags',
    run: 'compute.label-agreement',
    stored: { slot: 'obs', key: 'cluster_vs_cell_type_agreement' },
    computed: { slot: 'obs', key: 'cluster_vs_cell_type_agreement_2' },
    walks: [...FLAGS_WALKS, ...KEPT_WALKS],
  },
  {
    fixture: QUALITY_FIXTURE,
    structure: 'uns.record',
    run: 'compute.label-agreement',
    stored: { slot: 'uns', key: 'cluster_vs_cell_type_agreement' },
    computed: { slot: 'uns', key: 'cluster_vs_cell_type_agreement_2' },
    reopened: 'saved',
    walks: [{ id: 'result', says: 'the result that holds it lists it among its elements' }, ...KEPT_WALKS.filter(walk => walk.id !== 'reread')],
  },
  {
    fixture: QUALITY_FIXTURE,
    structure: 'obs.numbers',
    run: 'compute.batch-mixing',
    stored: { slot: 'obs', key: 'sample_lisi' },
    computed: { slot: 'obs', key: 'sample_lisi_2' },
    walks: [...NUMBERS_WALKS, ...KEPT_WALKS],
  },
  {
    fixture: QUALITY_FIXTURE,
    structure: 'obs.numbers',
    run: 'compute.condition-enrichment',
    stored: { slot: 'obs', key: 'condition_enrichment_logfc' },
    computed: { slot: 'obs', key: 'condition_enrichment_logfc_2' },
    walks: [...NUMBERS_WALKS, ...KEPT_WALKS],
  },
  {
    fixture: QUALITY_FIXTURE,
    structure: 'obs.flags',
    run: 'compute.condition-enrichment',
    stored: { slot: 'obs', key: 'condition_enrichment_significant' },
    computed: { slot: 'obs', key: 'condition_enrichment_significant_2' },
    walks: [...FLAGS_WALKS, ...KEPT_WALKS],
  },
  {
    fixture: QUALITY_FIXTURE,
    structure: 'uns.record',
    run: 'compute.condition-enrichment',
    stored: { slot: 'uns', key: 'condition_enrichment' },
    computed: { slot: 'uns', key: 'condition_enrichment_2' },
    reopened: 'saved',
    walks: [{ id: 'result', says: 'the result that holds it lists it among its elements' }, ...KEPT_WALKS.filter(walk => walk.id !== 'reread')],
  },
  {
    fixture: QUALITY_FIXTURE,
    structure: 'uns.cells',
    run: 'compute.condition-enrichment',
    stored: { slot: 'uns', key: 'condition_enrichment_index' },
    computed: { slot: 'uns', key: 'condition_enrichment_index_2' },
    // As many as the refined sampling finds.
    own: 1,
    walks: [
      { id: 'cells', says: 'each cell it names is a cell of the dataset, and none is named twice' },
      { id: 'highlight-cells', says: 'the cells it names are highlighted as a group of a page, as many as it names, and Undo takes the group back' },
      { id: 'result', says: 'the result that holds it lists it among its elements' },
      ...KEPT_WALKS,
    ],
  },
  // Reference mapping's rows: the labels carried are a labeling as a clustering is, their confidence numbers of the
  // cells, the projection a latent space, the placement an embedding, the record its own.
  {
    fixture: REFERENCE_FIXTURE,
    structure: 'obs.labels',
    run: 'compute.ingest',
    stored: { slot: 'obs', key: 'cell_type' },
    computed: { slot: 'obs', key: 'cell_type_2' },
    // Its own mapping again by fewer neighbors carries other labels under its key.
    again: { n_neighbors: 3 },
    walks: [
      { id: 'listed', says: 'it is a categorical field of the dataset' },
      { id: 'counted', says: 'once it is read, the field list says as many categories as it has' },
      { id: 'color', says: 'the view is colored by it, and its legend counts every cell once' },
      { id: 'filter', says: 'hiding one of its categories hides that category\'s cells, and showing it brings them back' },
      { id: 'rename', says: 'a category of it is renamed, and Undo takes the name back' },
      { id: 'markers', says: 'Marker genes run on it: every one of its categories has its genes, and the run is out of date once other labels are carried under its key, not when another result lands' },
      { id: 'composition', says: 'Composition runs on it as the field of cell types' },
      ...KEPT_WALKS,
    ],
  },
  {
    fixture: REFERENCE_FIXTURE,
    structure: 'obs.numbers',
    run: 'compute.ingest',
    stored: { slot: 'obs', key: 'cell_type_confidence' },
    computed: { slot: 'obs', key: 'cell_type_2_confidence' },
    walks: [
      ...NUMBERS_WALKS,
      { id: 'drawn', diagnostic: 'confidence', says: 'its Computed details draw each label\'s confidence over its cells, a row a label in a table' },
      ...KEPT_WALKS,
    ],
  },
  {
    fixture: REFERENCE_FIXTURE,
    structure: 'obsm.latent',
    run: 'compute.ingest',
    stored: { slot: 'obsm', key: 'X_pca', column: 3 },
    computed: { slot: 'obsm', key: 'X_pca_2', column: 3 },
    walks: [
      ...COLUMN_WALKS,
      { id: 'mapped-latent', says: 'it is mapped as the latent space' },
      { id: 'neighbors', says: 'a method reads it: neighbors are computed in it' },
      ...KEPT_WALKS,
    ],
  },
  {
    fixture: REFERENCE_FIXTURE,
    structure: 'obsm.embedding',
    run: 'compute.ingest',
    stored: { slot: 'obsm', key: 'X_umap' },
    computed: { slot: 'obsm', key: 'X_umap_2' },
    walks: [
      { id: 'enabled', says: 'it is an embedding the data mapping offers' },
      { id: 'shown', says: 'a view shows it, every cell placed' },
      { id: 'figure', says: 'the figure Export would download draws it' },
      ...KEPT_WALKS,
    ],
  },
  {
    fixture: REFERENCE_FIXTURE,
    structure: 'uns.record',
    run: 'compute.ingest',
    stored: { slot: 'uns', key: 'ingest' },
    computed: { slot: 'uns', key: 'ingest_2' },
    // No list of the page reads a mapping's record: the dataset reopened is saved again, and its copy holds it.
    reopened: 'saved',
    walks: [
      { id: 'result', says: 'the result that holds it lists it among its elements' },
      { id: 'drawn', diagnostic: 'placement', says: 'its Computed details draw where the cells land over the reference, a row a bin in a table' },
      ...KEPT_WALKS.filter(walk => walk.id !== 'reread'),
    ],
  },
].map(row => Object.freeze({ fixture: FIRST_CLASS_FIXTURE, ...row, walks: Object.freeze(row.walks.map(walk => Object.freeze(walk))) })));
